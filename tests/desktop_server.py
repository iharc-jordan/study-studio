"""Loopback tests using disposable assets and an ephemeral port."""
import asyncio
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import stat
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
import uuid

from desktop import server


def fixture(root):
    web = root / "web"
    for sub in ("core", "data", "fonts", ".private"):
        (web / sub).mkdir(parents=True)
    (web / "index.html").write_text("<head><!--DESKTOP--></head>", encoding="utf-8")
    (web / "core/engine.mjs").write_bytes(b"export const active = true")
    (web / "data/catalog.json").write_bytes(b"{}")
    (web / "fonts/example.woff2").write_bytes(b"font data")
    (web / "fonts/example-LICENSE.txt").write_bytes(b"license")
    (web / "private.json").write_bytes(b"private")
    (web / "recovery.txt").write_bytes(b"private")
    (web / "testing.html").write_bytes(b"private")
    (web / ".private/notes.js").write_bytes(b"private")
    (root / "outside.mjs").write_bytes(b"private")
    return web


class TestFlightStatusTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.dict(os.environ, {"LOCALAPPDATA": str(root)}))
        self.path = root / "StudyStudioSynced" / "testflight.json"
        self.path.parent.mkdir()
        self.receipt = {"build": 7, "expires": "2028-02-29T23:59:59Z"}
        with patch.object(server, "TutorAI"):
            self.app = server.Desktop(fixture(root), production=True)

    async def test_status_is_optional_local_and_read_only(self):
        other = self.path.with_name("other.json")
        other.write_text(json.dumps(self.receipt), encoding="utf-8")
        with patch.object(server, "read_pairing") as pairing:
            self.assertEqual(await self.app.handle("/status", {"path": str(other)}), {"ok": True})
            self.assertFalse(self.path.exists())
            raw = other.read_bytes()
            self.path.write_bytes(raw)
            self.assertEqual(await self.app.handle("/status", {}), {"ok": True, "testFlight": self.receipt})
            self.assertEqual(self.path.read_bytes(), raw)
            pairing.assert_not_called()
        with patch.dict(os.environ, {"LOCALAPPDATA": ""}):
            self.assertEqual(await self.app.handle("/status", {}), {"ok": True})
        with patch.object(server, "_testflight_status") as read, patch.object(self.app, "production", False):
            self.assertEqual(await self.app.handle("/status", {}), {"ok": True})
            read.assert_not_called()

    async def test_status_ignores_invalid_or_oversized_receipts(self):
        valid = json.dumps(self.receipt).encode()
        invalid = [
            b"", b"\xff", b"{", b"[]", b"null", b"{}", b'{"build":7}',
            b'{"build":9,' + valid[1:], b'{"extra":true,' + valid[1:],
            valid + b" " * (server.MAX_RECEIPT + 1 - len(valid)),
        ]
        for build in (None, True, 0, -1, 7.0, "7"):
            invalid.append(json.dumps({**self.receipt, "build": build}).encode())
        for expires in (None, 7, "2027-02-29T05:00:00Z", "2027-01-02T24:00:00Z", "2027-1-2T05:00:00Z",
                        "2027-01-02T05:00:00+00:00", "2027-01-02T05:00:00.000Z", "2027-01-02T05:00:00"):
            invalid.append(json.dumps({**self.receipt, "expires": expires}).encode())
        for raw in invalid:
            with self.subTest(raw=raw):
                self.path.write_bytes(raw)
                self.assertEqual(await self.app.handle("/status", {}), {"ok": True})
        self.path.unlink()
        self.path.mkdir()
        self.assertEqual(await self.app.handle("/status", {}), {"ok": True})

    async def test_status_ignores_linked_file_or_folder(self):
        if os.name == "nt":
            # Standard Windows accounts may not be able to create links.
            self.path.write_text(json.dumps(self.receipt), encoding="utf-8")
            lstat = Path.lstat
            for linked in (self.path, self.path.parent):
                def describe(item):
                    info = lstat(item)
                    if item == linked:
                        return SimpleNamespace(st_mode=info.st_mode, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
                    return info
                with patch.object(Path, "lstat", describe):
                    self.assertEqual(await self.app.handle("/status", {}), {"ok": True})
            return
        other = self.path.parents[1] / "other"
        other.mkdir()
        target = other / self.path.name
        target.write_text(json.dumps(self.receipt), encoding="utf-8")
        self.path.symlink_to(target)
        self.assertEqual(await self.app.handle("/status", {}), {"ok": True})
        self.path.unlink()
        self.path.parent.rmdir()
        self.path.parent.symlink_to(other, target_is_directory=True)
        self.assertEqual(await self.app.handle("/status", {}), {"ok": True})


class DesktopTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.web = fixture(root)
        self.app = server.Desktop(self.web)
        self.listener = await self.app.listen()
        self.addAsyncCleanup(self.shutdown)
        self.headers = {
            "Origin": "http://" + self.app.host,
            "Content-Type": "application/json",
            "X-Studio": self.app.token
        }

    async def shutdown(self):
        self.listener.close()
        await self.listener.wait_closed()

    async def request(self, target, method="GET", body=None, headers=None):
        def send():
            conn = HTTPConnection(self.app.host, timeout=3)
            try:
                conn.request(method, target, body, headers or {})
                response = conn.getresponse()
                return (response.status, {k.lower(): v for k, v in response.getheaders()}, response.read())
            finally:
                conn.close()
        return await asyncio.to_thread(send)

    async def post(self, action, body=b"{}", headers=None):
        return await self.request("/desktop/" + action, "POST", body, self.headers if headers is None else headers)

    async def test_run_scoped_token_and_content_headers(self):
        addr, port = self.listener.sockets[0].getsockname()
        self.assertEqual(addr, "127.0.0.1")
        self.assertNotEqual(port, server.PORT)
        self.assertNotEqual(self.app.token, server.Desktop(self.web).token)
        for target in ("/", "/index.html", "/?v=3"):
            status, headers, page = await self.request(target)
            self.assertEqual(status, 200)
            self.assertEqual(page.count(self.app.token.encode()), 1)
            self.assertIn(b'name="studio-desktop"', page)
            self.assertNotIn(b"<!--DESKTOP-->", page)
            self.assertEqual(headers["cache-control"], "no-store")
            self.assertEqual(headers["x-frame-options"], "DENY")
            self.assertEqual(headers["referrer-policy"], "no-referrer")
            self.assertEqual(headers["cross-origin-resource-policy"], "same-origin")
            self.assertEqual(headers["x-content-type-options"], "nosniff")
            self.assertIn("microphone=(self)", headers["permissions-policy"])
            self.assertIn("worker-src 'none'", headers["content-security-policy"])
            self.assertIn("connect-src 'self' https://", headers["content-security-policy"])
            self.assertNotIn("access-control-allow-origin", headers)
        self.assertEqual((await self.request("/health"))[2], server.HEALTH)
        for target, mime in [
            ("/core/engine.mjs?build=4", "text/javascript"), ("/data/catalog.json", "application/json"),
            ("/fonts/example.woff2", "font/woff2"), ("/fonts/example-LICENSE.txt", "text/plain")
        ]:
            status, headers, body = await self.request(target)
            self.assertEqual(status, 200)
            self.assertIn(mime, headers["content-type"])
            self.assertNotIn(self.app.token.encode(), body)

    async def test_only_approved_static_assets(self):
        for path in [
            "/../outside.mjs", "/%2E%2e/outside.mjs", "/core/../../outside.mjs", "/private.json",
            "/.private/notes.js", "/recovery.txt", "/testing.html", "/desktop/bootstrap", "/commands",
            "/index.html:alternate", "/core\\engine.mjs", "/core//engine.mjs"
        ]:
            status, headers, body = await self.request(path)
            self.assertIn(status, [403, 404])
            self.assertNotIn(self.app.token.encode(), body)
            self.assertNotIn(b"private", body)
            self.assertNotIn("access-control-allow-origin", headers)
        status, headers, body = await self.request("/core/engine.mjs", "HEAD")
        self.assertEqual((status, body), (200, b""))
        self.assertGreater(int(headers["content-length"]), 0)
        (self.web / "index.html").write_bytes(b"No token marker")
        with self.assertRaises(ValueError):
            server.Desktop(self.web)

    async def test_only_same_origin_typed_authenticated_posts(self):
        before = self.app.last
        for change in [
            {"Host": "example.invalid"}, {"Origin": "http://localhost"}, {"X-Studio": "other"},
            {"Content-Type": "text/plain"}, {"Sec-Fetch-Site": "cross-site"}, {"Content-Length": "1048577"}
        ]:
            response = await self.post("bootstrap", headers={**self.headers, **change})
            self.assertEqual(response[0], 403)
        for removed in self.headers:
            response = await self.post("bootstrap", headers={k: v for k, v in self.headers.items() if k != removed})
            self.assertEqual(response[0], 403)
        for invalid in (b"null", b"[]", b"{", b'{"key":1,"key":2}', b'{"key":NaN}', b"\x80", b""):
            self.assertEqual((await self.post("bootstrap", invalid))[0], 403)
        for route in ["other", "bootstrap?copy=1", "../health"]:
            self.assertEqual((await self.post(route))[0], 403)
        self.assertEqual((await self.request("/", headers={"Sec-Fetch-Site": "cross-site"}))[0], 403)
        self.assertEqual((await self.request("/desktop/bootstrap", "OPTIONS"))[0], 403)
        self.assertFalse(self.app.exit.is_set())
        self.assertEqual(self.app.last, before)
        with patch.object(server, "read_pairing") as pairing:
            status, _, body = await self.post("bootstrap")
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), {"pairing": None})
            pairing.assert_not_called()

    async def test_duplicate_or_ambiguous_headers_fail_closed(self):
        for extra in [b"Host: other", b"Transfer-Encoding: chunked", b"Content-Length: 2",
                      b"X-Studio: extra", b" X-Studio: extra", b"Expect: 100-continue"]:
            reader, writer = await asyncio.open_connection(*self.listener.sockets[0].getsockname())
            try:
                raw = ("POST /desktop/bootstrap HTTP/1.1\r\nHost: " + self.app.host +
                       "\r\nContent-Length: 2\r\n" +
                       "".join(k + ": " + v + "\r\n" for k, v in self.headers.items())).encode()
                writer.write(raw + extra + b"\r\n\r\n{}")
                await writer.drain()
                response = await asyncio.wait_for(reader.read(), 3)
                self.assertTrue(response.startswith(b"HTTP/1.1 403"))
            finally:
                writer.close()
                await writer.wait_closed()

    async def test_status_keeps_listener_alive_and_quit_is_explicit(self):
        self.app.last = time.monotonic() - server.IDLE - 1
        response = await self.post("status")
        self.assertEqual(json.loads(response[2]), {"ok": True})
        self.assertLess(time.monotonic() - self.app.last, 3)
        status, _, body = await self.post("usage")
        self.assertEqual(status, 200)
        self.assertIn("test session", json.loads(body)["error"])
        response = await self.post("quit")
        self.assertTrue(json.loads(response[2])["ok"])
        self.assertTrue(self.app.exit.is_set())

    async def test_typed_and_voice_round_trip_through_the_http_contract(self):
        tutor = AsyncMock()
        tutor.action.side_effect = [
            {"text": "¿Con gas?", "usage": {"used": 7}},
            {"sdp": "answer", "usage": {"used": 7}},
            {"live": True, "items": [{"role": "user", "text": "Sin gas."}]},
            {"live": False, "items": [{"role": "assistant", "text": "Muy bien."}]}
        ]
        self.app.bridge = server.Bridge(tutor)
        self.addAsyncCleanup(self.app.bridge.close)
        run = "ab" * 10
        ticket = {"id": run, "rev": 2}
        context = {
            "course": "es", "key": run + ":practice", "instructions": "Reply briefly.",
            "lesson": {"phase": "practice"}, "history": []
        }
        voice = {**ticket, "voiceId": str(uuid.uuid4())}

        async def post(action, data):
            status, headers, response = await self.post(action, json.dumps(data).encode())
            self.assertEqual(status, 200)
            self.assertIn("application/json", headers["content-type"])
            self.assertNotIn(self.app.token.encode(), response)
            return json.loads(response)

        message = await post("chat", {**ticket, "context": context, "text": "Agua."})
        self.assertEqual(message["text"], "¿Con gas?")
        offer = await post("voice", {**voice, "context": context, "sdp": "v=0\r\nm=audio 9 example\r\n"})
        self.assertEqual(offer["voiceId"], voice["voiceId"])
        self.assertEqual(offer["sdp"], "answer")
        poll = await post("poll", voice)
        self.assertTrue(poll["live"])
        self.assertEqual(poll["items"][0]["text"], "Sin gas.")
        stop = await post("stop", voice)
        self.assertFalse(stop["live"])
        self.assertEqual(stop["items"][0]["text"], "Muy bien.")
        self.assertEqual((await post("stop", voice))["items"], [])
        self.assertEqual(tutor.action.await_count, 4)

    async def test_idle_shutdown_and_private_exception_redaction(self):
        with patch.object(self.app, "handle", AsyncMock(side_effect=OSError("private detail"))):
            status, _, body = await self.post("usage")
            self.assertEqual(status, 200)
            self.assertNotIn(b"private detail", body)
            self.assertIn("error", json.loads(body))
        self.app.last -= server.IDLE + 1
        await asyncio.wait_for(self.app.maintain(), 1)
        self.assertTrue(self.app.exit.is_set())

    async def test_waking_a_sleeping_pc_gives_open_tabs_time_to_reconnect(self):
        wake = self.app.last + 12 * 60 * 60
        self.assertFalse(self.app.idle(wake))
        for elapsed in range(1, server.WAKE_GRACE):
            self.assertFalse(self.app.idle(wake + elapsed))
        self.assertTrue(self.app.idle(wake + server.WAKE_GRACE))

    async def test_heartbeat_after_sleep_is_local_and_keeps_the_listener_alive(self):
        self.app.last -= server.IDLE * 2
        self.app.last_tick = self.app.last
        self.assertFalse(self.app.idle(time.monotonic()))
        with patch.object(server, "read_pairing") as pairing:
            status, headers, body = await self.post("status")
            self.assertEqual(status, 200)
            self.assertEqual(headers["cache-control"], "no-store")
            self.assertEqual(json.loads(body), {"ok": True})
            pairing.assert_not_called()
        for elapsed in range(0, server.IDLE, 60):
            self.assertFalse(self.app.idle(self.app.last + elapsed))
        self.assertTrue(self.app.idle(self.app.last + server.IDLE))

    async def test_bootstrap_only_releases_the_approved_file_value(self):
        with patch.object(server, "TutorAI"), patch.object(server, "read_pairing", return_value=None) as read:
            # No production listener, account or user directory is opened.
            app = server.Desktop(self.web, production=True)
            self.assertEqual(await app.handle("/bootstrap", {"path": "untrusted"}), {"pairing": None})
            read.assert_called_once_with()

    def test_app_launch_uses_only_a_fixed_loopback_url_and_no_pairing_data(self):
        chrome = self.web / "Google/Chrome/Application/chrome.exe"
        chrome.parent.mkdir(parents=True)
        chrome.touch()
        with patch.dict(os.environ, {"PROGRAMFILES": str(self.web)}), patch.object(server.subprocess, "Popen") as launch:
            server.open_chrome()
            launch.assert_called_once_with([str(chrome), "--app=http://127.0.0.1:17658/"], close_fds=True)


if __name__ == "__main__":
    unittest.main()
