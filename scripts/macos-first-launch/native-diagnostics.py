"""Launch the installed fixture once, emitting only approved startup markers."""

import os
import plistlib
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path


STAGES = (
    "LaunchRequested", "BootstrapNavigation", "BootstrapLoaded",
    "AppNavigation", "AppDocumentLoaded", "RendererReady",
)
ERRORS = {
    "invalid-session": ("Invalid desktop session",),
    "invalid-host": ("Invalid host",),
    "invalid-origin": ("Invalid origin",),
    "private-connection": ("Could not establish a private connection", "アプリ専用の接続を確認できませんでした"),
    "session-request": ("WebKit could not start the session request", "WebKitで接続を開始できませんでした"),
    "renderer-timeout": ("The app screen did not become ready", "アプリ画面の起動を確認できませんでした"),
}


def report(lines):
    seen = set()
    for raw in lines:
        line = raw.decode("utf-8", "replace").strip()
        for stage in STAGES:
            if line == "A2ACraft startup: " + stage:
                seen.add("stage=" + stage)
        if line.startswith("A2ACraft startup failed:"):
            seen.add("startup-failed")
            for stage in STAGES:
                if line.endswith("(" + stage + ")"):
                    seen.add("last-stage=" + stage)
        for code, messages in ERRORS.items():
            if any(message in line for message in messages):
                seen.add("error=" + code)
    for code in sorted(seen):
        print("NATIVE_START " + code)
    if not seen:
        print("NATIVE_START no-known-markers")


def signal_owned_group(child, sig):
    try:
        os.killpg(child.pid, sig)
    except ProcessLookupError:
        pass


def run(bundle):
    with (bundle / "Contents/Info.plist").open("rb") as f:
        info = plistlib.load(f)
    if info["CFBundleIdentifier"] != "com.thinksyncs.chatui.tauri":
        raise ValueError("unexpected bundle")
    name = info["CFBundleExecutable"]
    if Path(name).name != name:
        raise ValueError("unexpected executable")
    executable = bundle / "Contents/MacOS" / name
    ordinary_env = {k: os.environ[k] for k in ("PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "SHELL") if k in os.environ}
    with tempfile.TemporaryFile() as private_log:
        child = subprocess.Popen([executable], stdin=subprocess.DEVNULL,
                                 stdout=private_log, stderr=subprocess.STDOUT,
                                 env=ordinary_env, start_new_session=True)
        try:
            try:
                code = child.wait(timeout=35)
                print("NATIVE_START process-exited-cleanly" if code == 0 else "NATIVE_START process-exited-with-error")
            except subprocess.TimeoutExpired:
                print("NATIVE_START observation-complete")
        finally:
            # This private process group starts with our own application only.
            signal_owned_group(child, signal.SIGTERM)
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                pass
            # Give child companions a chance to exit after their owner's pipe closes.
            time.sleep(0.5)
            signal_owned_group(child, signal.SIGKILL)
            child.wait()
        private_log.seek(0)
        report(private_log)


if __name__ == "__main__":
    try:
        run(Path(sys.argv[1]))
    except (OSError, ValueError, KeyError, IndexError):
        sys.exit("NATIVE_START launch-or-bundle-error")
