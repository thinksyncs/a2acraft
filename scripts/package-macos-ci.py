#!/usr/bin/env python3
"""Produce a verified Developer ID ZIP from a freshly built arm64 Tauri app."""
import argparse
import filecmp
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
import time


CODESIGN = "/usr/bin/codesign"
DITTO = "/usr/bin/ditto"
XCRUN = "/usr/bin/xcrun"
OPENAI_TEAM = "2DC432GLL2"
MACH_HEADERS = {bytes.fromhex(value) for value in (
    "feedface", "cefaedfe", "feedfacf", "cffaedfe",
    "cafebabe", "bebafeca", "cafebabf", "bfbafeca",
)}


def run(*args, capture=False, **kwargs):
    return subprocess.run(args, check=True, capture_output=capture, text=True, **kwargs)


def verify_code(target, team):
    requirement = (f'=anchor apple generic and certificate leaf[subject.OU] = "{team}" '
                   'and certificate leaf[field.1.2.840.113635.100.6.1.13] exists')
    run(CODESIGN, "--verify", "--strict", "--all-architectures", "-R", requirement, target)
    details = run(CODESIGN, "--display", "--verbose=3", target, capture=True).stderr
    if not re.search(r"^Timestamp=(?!none$|not set$)\S", details, re.M | re.I):
        raise ValueError(f"No secure timestamp on {target}")


def sign(target, args, *options):
    command = [CODESIGN, "--force", "--options", "runtime", "--timestamp",
               "--keychain", args.keychain, "--sign", args.identity, *options, target]
    for delay in (0, 3, 10, 25):
        if delay:
            print(f"Retrying the timestamp for {target.name} in {delay}s.", flush=True)
            time.sleep(delay)
        result = subprocess.run(command, stderr=subprocess.PIPE, text=True)
        if result.stderr:
            print(result.stderr.rstrip(), flush=True)
        if result.returncode == 0:
            verify_code(target, args.team_id)
            return
        if not any(s in result.stderr.lower() for s in (
                "a timestamp was expected but was not found", "the timestamp service is not available")):
            result.check_returncode()
    raise RuntimeError(f"No secure timestamp after four signing attempts: {target}")


def macho_files(app):
    """The current Tauri build contains standalone Mach-Os and no nested bundles."""
    binaries = []
    for path in sorted(app.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Unexpected symlink in Tauri bundle: {path}")
        if path.is_dir():
            if path.suffix in {".app", ".framework", ".xpc", ".appex", ".bundle"}:
                raise ValueError(f"Nested bundle requires an explicit signing policy: {path}")
            continue
        if not path.is_file():
            raise ValueError(f"Unexpected file type: {path}")
        with path.open("rb") as source:
            if source.read(4) in MACH_HEADERS:
                binaries.append(path)
    return binaries


def bundle_version(app):
    with (app / "Contents/Info.plist").open("rb") as source:
        info = plistlib.load(source)
    version = info["CFBundleShortVersionString"]
    if (info["CFBundleIdentifier"] != "com.thinksyncs.chatui.tauri"
            or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){2}(?:[-+][a-zA-Z0-9.-]+)?", version)):
        raise ValueError("Unexpected A2ACraft bundle identifier or version")
    return version, info["CFBundleExecutable"]


def sign_bundle(app, work, args):
    binaries = macho_files(app)
    version, executable = bundle_version(app)
    main = app / "Contents/MacOS" / executable
    backend = app / "Contents/Resources/backend"
    runtime = backend / "runtime/chat-ui-node"
    if main.parent != app / "Contents/MacOS" or main not in binaries or runtime not in binaries:
        raise ValueError("Missing Tauri executable or bundled Node runtime")
    if run("/usr/bin/lipo", "-archs", main, capture=True).stdout.split() != ["arm64"]:
        raise ValueError("Expected an arm64 Tauri executable")

    modules = backend / "node_modules"
    openai_package = modules / "@openai/codex-darwin-arm64"
    xberg = modules / "@xberg-io/xberg-darwin-arm64"
    alias = xberg / "libonnxruntime.dylib"
    # The package can ship the exact same Mach-O twice under these names.
    # Compare unsigned input bytes before codesign modifies either copy.
    origin = next((b for b in binaries if alias in binaries and b.parent == xberg
                   and re.fullmatch(r"libonnxruntime\.[\d.]+\.dylib", b.name)
                   and filecmp.cmp(alias, b, shallow=False)), None)
    for binary in binaries:
        if binary in (main, runtime) or (origin and binary == alias):
            continue
        if openai_package in binary.parents:
            verify_code(binary, OPENAI_TEAM)
        else:
            sign(binary, args)
    if origin:
        if not origin.samefile(alias):
            shutil.copyfile(origin, alias)
        verify_code(alias, args.team_id)

    entitlements = work / "node.plist"
    entitlements.write_bytes(plistlib.dumps({"com.apple.security.cs.allow-jit": True}))
    sign(runtime, args, "--entitlements", entitlements)
    sign(app, args)
    run(CODESIGN, "--verify", "--strict", "--deep", app)
    # CI smoke-tests the runtime from the final ZIP after deleting the signing keychain.
    return version


def notarize(app, work, args):
    archive = work / "submission.zip"
    run(DITTO, "-c", "-k", "--keepParent", app, archive)
    auth = ["--keychain-profile", args.notary_profile, "--keychain", args.keychain]
    response = run(XCRUN, "notarytool", "submit", archive, *auth, "--output-format", "json",
                   capture=True)
    submission = json.loads(response.stdout)["id"]
    print(f"Apple notarization submission: {submission}", flush=True)
    response = subprocess.run([XCRUN, "notarytool", "wait", submission, *auth,
                               "--output-format", "json"], capture_output=True, text=True)
    if response.returncode or json.loads(response.stdout).get("status") != "Accepted":
        if response.stderr:
            print(response.stderr, flush=True)
        subprocess.run([XCRUN, "notarytool", "log", submission, *auth])
        raise RuntimeError(f"Apple did not accept submission {submission}")
    run(XCRUN, "stapler", "staple", app)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--phase", choices=("all", "sign", "notarize"), default="all")
    parser.add_argument("--identity", help="Developer ID Application certificate SHA-1")
    parser.add_argument("--team-id", required=True)
    parser.add_argument("--keychain", required=True, type=Path)
    parser.add_argument("--notary-profile")
    args = parser.parse_args()
    if (args.phase != "notarize" and not re.fullmatch(r"[A-Fa-f0-9]{40}", args.identity or "")) or not re.fullmatch(r"[A-Z0-9]{10}", args.team_id):
        parser.error("Expected a certificate SHA-1 and a 10-character Apple team ID")
    if args.phase != "sign" and not args.notary_profile:
        parser.error("A notarization profile is required")
    if args.app.name != "A2ACraft.app" or args.app.is_symlink() or not args.app.is_dir():
        parser.error("Expected an A2ACraft.app build directory")
    os.environ["LC_ALL"] = "C"
    args.output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".notarize-", dir=args.output_dir) as directory:
        work = Path(directory).resolve()
        if args.phase == "sign":
            sign_bundle(args.app, work, args)
            return
        app = work / "A2ACraft.app"
        run(DITTO, args.app, app)
        if args.phase == "notarize":
            version, _ = bundle_version(app)
            verify_code(app, args.team_id)
            run(CODESIGN, "--verify", "--strict", "--deep", app)
        else:
            version = sign_bundle(app, work, args)
        filename = f"A2ACraft-{version}-Tauri-mac-arm64-notarized.zip"
        destination = args.output_dir / filename
        if destination.exists():
            raise FileExistsError(destination)
        notarize(app, work, args)
        archive = work / filename
        run(DITTO, "-c", "-k", "--keepParent", app, archive)
        extracted = work / "verify"
        run(DITTO, "-x", "-k", archive, extracted)
        installed = extracted / app.name
        verify_code(installed, args.team_id)
        run(CODESIGN, "--verify", "--strict", "--deep", installed)
        run(XCRUN, "stapler", "validate", installed)
        run("/usr/sbin/spctl", "--assess", "--type", "execute", "--verbose=2", installed)
        os.link(archive, destination)
        print(f"Verified distributable: {destination}", flush=True)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        if error.stderr:
            print(error.stderr)
        raise SystemExit(str(error)) from None
