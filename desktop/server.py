"""Study Studio desktop. One loopback origin, no progress database or public listener."""
import argparse
import asyncio
from contextlib import suppress
from datetime import datetime
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys
import time

if __package__ in (None, ""):
    # The Windows launcher uses Python isolated mode. Resolve only the sibling
    # package, never a Python module installed in the user's working directory.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from desktop.bridge import Bridge, InvalidRequest
from desktop.pairing import read_pairing
from desktop.tutor_ai import TutorAI, TutorError


WEB = Path(__file__).resolve().parents[1] / "web"
HOST = "127.0.0.1"
PORT = 17658
HEALTH = b"study-studio-desktop-v2"
IDLE = 4 * 60 * 60
WAKE_GRACE = 10 * 60
MAX_BODY = 1024 * 1024
MAX_RECEIPT = 256
STATIC_TYPES = {
    ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
    ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json",
    ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain",
    ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
    ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4",
}
TUTOR_PATHS = ("/chat", "/voice", "/poll", "/stop", "/usage")
PATHS = {"/desktop" + part: part for part in (*TUTOR_PATHS, "/bootstrap", "/quit", "/status")}
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "connect-src 'self' https://cedvrkjawyhcuawtajsh.supabase.co; "
    "media-src 'self' blob: data:; img-src 'self' blob: data:; font-src 'self' data:; "
    "frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; "
    "worker-src 'none'; form-action 'none'"
)


def _load_assets(root, token):
    """An immutable allowlist. Request targets never become filesystem paths."""
    root = root.resolve(strict=True)
    assets = {}
    for file in root.rglob("*"):
        suffix = file.suffix.lower()
        if suffix not in STATIC_TYPES or not file.is_file() or file.resolve() != file:
            continue
        name = file.relative_to(root).as_posix()
        if not all(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part) for part in name.split("/")):
            continue
        if suffix == ".html" and name != "index.html":
            continue
        if suffix == ".json" and name != "data/catalog.json":
            continue
        if suffix == ".txt" and not name.lower().endswith("license.txt"):
            continue
        data = file.read_bytes()
        if name == "index.html":
            if data.count(b"<!--DESKTOP-->") != 1:
                raise ValueError("Missing desktop entry point.")
            meta = '<meta name="studio-desktop" content="' + token + '">'
            data = data.replace(b"<!--DESKTOP-->", meta.encode("ascii"))
        mime = STATIC_TYPES[suffix]
        if mime.startswith("text/") or suffix in (".json", ".webmanifest"):
            mime += "; charset=utf-8"
        assets["/" + name] = (mime, data)
    if "/index.html" not in assets or "/data/catalog.json" not in assets:
        raise ValueError("Study Studio needs its bundled course files.")
    assets["/"] = assets["/index.html"]
    assets["/health"] = ("text/plain", HEALTH)
    return assets


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def _reject(_):
    raise ValueError


def _testflight_status():
    """Read only the optional local build number and UTC expiration."""
    root = Path(os.environ.get("LOCALAPPDATA", ""))
    if not root.is_absolute() or root.anchor.startswith("\\\\"):
        return None
    path = root / "StudyStudioSynced" / "testflight.json"
    try:
        # Avoid following links or Windows junctions, including in the parent folders.
        for item in (*reversed(path.parents), path):
            info = item.lstat()
            if stat.S_ISLNK(info.st_mode) or (
                os.name == "nt" and info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT
            ):
                return None
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= MAX_RECEIPT:
            return None
        with path.open("rb") as source:
            if not os.path.samestat(info, os.fstat(source.fileno())):
                return None
            raw = source.read(MAX_RECEIPT + 1)
        if len(raw) != info.st_size:
            return None
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_reject)
        if not isinstance(data, dict) or data.keys() != {"build", "expires"}:
            return None
        build, expires = data["build"], data["expires"]
        if type(build) is not int or build < 1:
            return None
        if not isinstance(expires, str) or not re.fullmatch(
            r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", expires, re.ASCII
        ):
            return None
        datetime.fromisoformat(expires)  # Reject impossible dates and times.
        return data
    except (OSError, ValueError):
        return None


def _headers(raw):
    lines = raw[:-4].decode("latin1").split("\r\n")
    method, target, version = lines[0].split(" ")
    if method not in ("GET", "HEAD", "POST") or version not in ("HTTP/1.0", "HTTP/1.1"):
        raise ValueError
    fields = []
    for line in lines[1:]:
        key, value = line.split(":", 1)
        if not re.fullmatch("[a-zA-Z0-9-]+", key) or "\r" in value or "\n" in value or "\0" in value:
            raise ValueError
        fields.append((key.lower(), value.strip(" \t")))
    headers = _unique(fields)
    if "transfer-encoding" in headers or "expect" in headers:
        raise ValueError
    return method, target, headers


class Desktop:
    def __init__(self, web=WEB, *, production=False, tutor=None):
        self.token = secrets.token_urlsafe(32)
        self.assets = _load_assets(web, self.token)
        self.production = production
        if production:
            tutor = TutorAI()
        self.bridge = Bridge(tutor) if tutor is not None else None
        self.exit = asyncio.Event()
        self.last = time.monotonic()
        self.last_tick = self.last

    async def handle(self, path, body):
        if path == "/status":
            receipt = await asyncio.to_thread(_testflight_status) if self.production else None
            return {"ok": True, "testFlight": receipt} if receipt else {"ok": True}
        if path == "/bootstrap":
            return {"pairing": read_pairing() if self.production else None}
        if path == "/quit":
            self.exit.set()
            return {"ok": True}
        if path not in TUTOR_PATHS:
            raise InvalidRequest("Unknown desktop action.")
        if self.bridge is None:
            raise InvalidRequest("The tutor is unavailable in this test session.")
        return await self.bridge.handle(path, body)

    async def _request(self, reader):
        async with asyncio.timeout(8):
            raw = await reader.readuntil(b"\r\n\r\n")
            method, target, h = _headers(raw)
            origin = "http://" + self.host
            if (h.get("host") != self.host or h.get("origin", origin) != origin
                    or h.get("sec-fetch-site", "none") not in ("same-origin", "none")):
                raise ValueError
            if method in ("GET", "HEAD"):
                if h.get("content-length", "0") != "0":
                    raise ValueError
                path = target.split("?", 1)[0]
                if path not in self.assets:
                    return "404 Not Found", "text/plain", b"Not found", False
                mime, asset = self.assets[path]
                return "200 OK", mime, asset, method == "HEAD"
            if (target not in PATHS or h.get("origin") != origin or not h.get("x-studio", "").isascii()
                    or not secrets.compare_digest(h.get("x-studio", ""), self.token)
                    or h.get("content-type", "").lower() not in ("application/json", "application/json; charset=utf-8")
                    or not re.fullmatch(r"[0-9]{1,7}", h.get("content-length", ""))):
                raise ValueError
            size = int(h["content-length"])
            if not 0 < size <= MAX_BODY:
                raise ValueError
            raw = await reader.readexactly(size)
            body = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_reject)
            if not isinstance(body, dict):
                raise ValueError
        self.last = time.monotonic()
        try:
            result = await self.handle(PATHS[target], body)
        except (InvalidRequest, TutorError) as exc:
            result = {"error": str(exc)[:320]}
        except Exception:
            # A raw exception may contain a transcript, a local path or SDP.
            result = {"error": "Desktop service unavailable. Reopen the app or continue locally."}
        data = json.dumps(result, separators=(",", ":"), allow_nan=False).encode("utf-8")
        return "200 OK", "application/json; charset=utf-8", data, False

    async def respond(self, reader, writer):
        try:
            try:
                status, mime, data, head = await self._request(reader)
            except Exception:
                status, mime, data, head = "403 Forbidden", "text/plain", b"Invalid request", False
            headers = (
                f"HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {len(data)}\r\n"
                "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"
                "Referrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n"
                "Cross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Resource-Policy: same-origin\r\n"
                f"Permissions-Policy: camera=(), microphone=(self)\r\nContent-Security-Policy: {CSP}\r\n\r\n"
            )
            writer.write(headers.encode("ascii"))
            if not head:
                writer.write(data)
            async with asyncio.timeout(8):
                await writer.drain()
        except (OSError, TimeoutError):
            pass
        finally:
            writer.close()
            with suppress(OSError, TimeoutError):
                await asyncio.wait_for(writer.wait_closed(), 2)

    async def listen(self):
        # Isolated tests use random loopback ports and no real tutor or pairing.
        server = await asyncio.start_server(self.respond, HOST, PORT if self.production else 0,
                                            limit=32768, start_serving=False)
        self.host = HOST + ":" + str(server.sockets[0].getsockname()[1])
        await server.start_serving()
        return server

    def idle(self, now):
        # Windows can suspend both Chrome and this process overnight. Give
        # the tab two heartbeat intervals to reconnect before retiring the
        # listener, without resetting a full four hours on each wake.
        if now - self.last_tick >= 120:
            self.last = max(self.last, now - IDLE + WAKE_GRACE)
        self.last_tick = now
        return now - self.last >= IDLE

    async def maintain(self):
        while not self.exit.is_set():
            if self.idle(time.monotonic()):
                self.exit.set()
                break
            if self.bridge:
                await self.bridge.tick()
            with suppress(TimeoutError):
                await asyncio.wait_for(self.exit.wait(), 1)

    async def run(self, launch=False):
        server = await self.listen()
        try:
            async with server:
                if launch:
                    open_chrome()
                await self.maintain()
        finally:
            self.exit.set()
            if self.bridge:
                await self.bridge.close()


def open_chrome():
    for base in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
        parent = os.environ.get(base)
        if not parent:
            continue
        exe = Path(parent) / "Google" / "Chrome" / "Application" / "chrome.exe"
        if exe.is_file():
            subprocess.Popen([str(exe), f"--app=http://{HOST}:{PORT}/"], close_fds=True)
            return
    raise RuntimeError("Chrome is unavailable.")


def active():
    probe = http.client.HTTPConnection(HOST, PORT, timeout=1.5)
    try:
        probe.request("GET", "/health")
        response = probe.getresponse()
        return response.status == 200 and response.read(len(HEALTH) + 1) == HEALTH
    except (OSError, http.client.HTTPException):
        return False
    finally:
        probe.close()


def main():
    parser = argparse.ArgumentParser(description="Run Study Studio on this Windows account.")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--open", action="store_true", help="Open Chrome in app mode.")
    group.add_argument("--serve", action="store_true", help="Serve the application without opening a window.")
    group.add_argument("--check", action="store_true", help="Check application assets without starting a server.")
    args = parser.parse_args()
    if args.check:
        _load_assets(WEB, "check")
        print("Study Studio desktop assets are ready.")
        return
    if active():
        if args.open:
            open_chrome()
        return
    try:
        asyncio.run(Desktop(production=True).run(args.open))
    except OSError:
        # Another launcher may have acquired the loopback port first.
        if not active():
            raise
        if args.open:
            open_chrome()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception:
        # Report a safe error even if invoked manually in a visible console.
        sys.exit("Study Studio could not start. Check the application folder, Chrome and local port 17658.")
