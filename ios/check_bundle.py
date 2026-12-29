"""Validate the native project on any host, then verify the built .app on macOS."""
import argparse
from base64 import b64encode
from html.parser import HTMLParser
import json
from pathlib import Path
import plistlib
import re
import struct
import subprocess
from urllib.parse import urlsplit

IOS = Path(__file__).resolve().parent
NATIVE = IOS / "StudyStudio"
WEB = IOS.parent / "web"


def require(ok, explanation):
    if not ok:
        raise SystemExit(explanation)


def check_icon():
    catalog = NATIVE / "Assets.xcassets" / "AppIcon.appiconset"
    spec = json.loads((catalog / "Contents.json").read_text(encoding="utf-8"))
    icon = catalog / spec["images"][0]["filename"]
    with icon.open("rb") as file:
        header = file.read(26)
    require(header[:8] == b"\x89PNG\r\n\x1a\n", "AppIcon.png must be a PNG")
    width, height, _, color_type = struct.unpack(">IIBB", header[16:])
    require((width, height, color_type) == (1024, 1024, 2), "Use an opaque 1024 × 1024 RGB app icon")


class StartupResources(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        key = {"link": "href", "img": "src", "script": "src"}.get(tag)
        if key and key in dict(attrs):
            self.paths.add(dict(attrs)[key])


def check_site():
    handler = (NATIVE / "BundledSite.swift").read_text(encoding="utf-8")
    types = set(re.findall(r'^\s*"([a-z0-9]+)":\s*"[a-z]+/', handler, re.MULTILINE))
    files = {}
    for path in WEB.rglob("*"):
        relative = path.relative_to(WEB).as_posix()
        require(not path.is_symlink(), f"Use a regular bundled file for {relative}")
        if not path.is_file():
            continue
        require(re.fullmatch(r"(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*", relative),
                f"Unsupported bundled path {relative}")
        require(path.suffix[1:].lower() in types, f"Missing native MIME type for {relative}")
        files[relative] = path
    for required in ("index.html", "core/engine.mjs", "data/catalog.json", "manifest.webmanifest", "vault.mjs",
                     "mark.svg", "playa.svg", "fire.svg"):
        require(required in files, f"Missing shared asset {required}")
    require(len(set(name.lower() for name in files)) == len(files), "Conflicting bundle names on macOS")
    startup = StartupResources()
    page = files["index.html"].read_text(encoding="utf-8")
    startup.feed(page)
    artwork = {name: "data:image/svg+xml;base64," + b64encode(files[name + ".svg"].read_bytes()).decode("ascii")
               for name in ("mark", "playa", "fire")}
    for name, value in artwork.items():
        require(page.count(value) == (2 if name == "mark" else 1), f"Rebuild embedded artwork for {name}.svg")
    manifest = json.loads(files["manifest.webmanifest"].read_text(encoding="utf-8"))
    startup.paths.update(icon["src"] for icon in manifest["icons"])
    for source in sorted(startup.paths):
        if source == artwork["mark"]:
            continue
        url = urlsplit(source)
        require(not url.scheme and not url.netloc, f"Bundle {source} for offline startup")
        name = url.path.removeprefix("./").removeprefix("/")
        require(name in files, f"The launch page references missing asset {name}")
    return files


def check_compiled(app, files, privacy):
    info = plistlib.loads((app / "Info.plist").read_bytes())
    require(info["CFBundleIdentifier"] == "co.atomic47.studystudio", "Unexpected bundle ID")
    require(info["CFBundleDisplayName"] == "Study Studio", "Unexpected display name")
    require(sorted(info["UIDeviceFamily"]) == [1, 2], "Enable both iPhone and iPad")
    require((app / "Assets.car").is_file(), "Missing compiled asset catalog")
    require(privacy == plistlib.loads((app / "PrivacyInfo.xcprivacy").read_bytes()), "Check the privacy manifest")
    for name, source in files.items():
        bundled = app / "web" / name
        require(bundled.is_file() and bundled.read_bytes() == source.read_bytes(),
                f"Missing or changed app resource {name}")
    print(f"Checked {info['CFBundleDisplayName']} {info['CFBundleShortVersionString']} ({info['CFBundleVersion']})")


def check_targets(objects):
    """Check each generated Sources phase, including tests, against its source tree."""
    targets = {obj["name"]: obj for obj in objects.values() if obj["isa"] == "PBXNativeTarget"}
    for target in ("StudyStudio", "StudyStudioTests", "StudyStudioUITests"):
        require(target in targets, f"The generated Xcode project lacks {target}")
        files = []
        for ref in targets[target]["buildPhases"]:
            phase = objects[ref]
            if phase["isa"] == "PBXSourcesBuildPhase":
                for item in phase["files"]:
                    file = objects[objects[item]["fileRef"]]
                    files.append(Path(file["path"]).name)
        expected = sorted(path.name for path in (IOS / target).rglob("*.swift"))
        require(expected and sorted(files) == expected,
                f"Check {target} sources. Missing {sorted(set(expected) - set(files))}, "
                f"extra {sorted(set(files) - set(expected))}.")
        print(f"{target} Swift file count = {len(files)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, help="Path to the .app product from Xcode")
    parser.add_argument("--project", type=Path, help="Verify XcodeGen's generated .xcodeproj on macOS")
    args = parser.parse_args()
    info = plistlib.loads((NATIVE / "Info.plist").read_bytes())
    privacy = plistlib.loads((NATIVE / "PrivacyInfo.xcprivacy").read_bytes())
    require("NSAppTransportSecurity" not in info, "Review the new transport exception")
    require(not privacy["NSPrivacyTracking"], "Unexpected tracking declaration")
    check_icon()
    files = check_site()
    if args.project:
        data = subprocess.check_output(["plutil", "-convert", "json", "-o", "-", "--",
                                        args.project / "project.pbxproj"])
        check_targets(json.loads(data)["objects"])
    if args.app:
        check_compiled(args.app, files, privacy)
    print(f"Validated {len(files)} shared assets, icon and metadata.")


if __name__ == "__main__":
    main()
