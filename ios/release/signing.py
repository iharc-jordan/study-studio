"""Validate Apple's profile and inspect the signed export. Never log signing data."""
import datetime
import hashlib
from pathlib import Path
import plistlib
import re
import subprocess
import sys
from uuid import UUID

BUNDLE_ID = "co.atomic47.studystudio"


def require(ok):
    if not ok:
        raise ValueError("Signing metadata check failed")


def checked_profile(plist, team, identities):
    profile = plistlib.loads(plist)
    entitlements = profile["Entitlements"]
    require(re.fullmatch(r"[A-Z0-9]{10}", team))
    require(team in profile["TeamIdentifier"])
    require(entitlements["application-identifier"] == team + "." + BUNDLE_ID)
    require(entitlements["com.apple.developer.team-identifier"] == team)
    require("iOS" in profile["Platform"])
    require(not entitlements.get("get-task-allow"))
    require(not profile.get("ProvisionedDevices") and not profile.get("ProvisionsAllDevices"))
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    require(profile["ExpirationDate"] > now)
    uuid = profile["UUID"]
    require(str(UUID(uuid)).upper() == uuid.upper())
    # macOS lists identities by the SHA-1 fingerprint of each public certificate.
    installed = set(re.findall(r'\)\s+([0-9A-Fa-f]{40})\s+"Apple Distribution:', identities))
    certificates = {
        hashlib.sha1(der, usedforsecurity=False).hexdigest().upper()
        for der in profile["DeveloperCertificates"]
    }
    matches = [digest for digest in installed if digest.upper() in certificates]
    require(len(matches) == 1)
    return uuid, matches[0]


def configure(work, team):
    # Both inputs come from Apple's security tool on the isolated runner.
    data = (work / "profile.plist").read_bytes()
    identities = (work / "identities.txt").read_text(encoding="utf-8")
    uuid, identity = checked_profile(data, team, identities)
    options = {
        "method": "app-store-connect",
        "destination": "export",
        "teamID": team,
        "signingStyle": "manual",
        "signingCertificate": identity,
        "provisioningProfiles": {BUNDLE_ID: uuid},
        "manageAppVersionAndBuildNumber": False,
        "stripSwiftSymbols": True,
        "uploadSymbols": False,
    }
    (work / "ExportOptions.plist").write_bytes(plistlib.dumps(options))
    (work / "identity").write_text(identity, encoding="ascii")
    (work / "uuid").write_text(uuid, encoding="ascii")


def check_export(work, number):
    products = list((work / "export").glob("*.ipa"))
    require(len(products) == 1)
    package = work / "StudyStudio.ipa"
    products[0].rename(package)
    unpacked = work / "unpacked"
    subprocess.run(["ditto", "-x", "-k", package, unpacked], check=True)
    app = unpacked / "Payload" / "StudyStudio.app"
    subprocess.run(["codesign", "--verify", "--strict", "--deep", app], check=True)
    subprocess.run([sys.executable, Path(__file__).resolve().parents[1] / "check_bundle.py",
                    "--app", app], check=True)
    info = plistlib.loads((app / "Info.plist").read_bytes())
    require(info["CFBundleVersion"] == number and info["CFBundleIdentifier"] == BUNDLE_ID)
    require((app / "embedded.mobileprovision").read_bytes() == (work / "distribution.mobileprovision").read_bytes())


if __name__ == "__main__":
    _, action, folder, value = sys.argv
    if action == "prepare":
        configure(Path(folder), value)
    elif action == "verify":
        check_export(Path(folder), value)
    else:
        raise SystemExit("Unknown signing step")
