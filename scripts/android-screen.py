"""Exercise the native Expo Go screen of the isolated Android CI device."""

import json
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=25).decode()


def screen():
    adb("shell", "uiautomator", "dump", "/sdcard/petstudio-ui.xml")
    return ET.fromstring(adb("exec-out", "cat", "/sdcard/petstudio-ui.xml"))


def center(node):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds", "")))
    return str((x1 + x2) // 2), str((y1 + y2) // 2)


def locate(value, *, exact_id=False, scroll=False, seconds=50):
    root = None
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        try:
            root = screen()
        except (ET.ParseError, subprocess.SubprocessError):
            time.sleep(1)
            continue
        for node in root.iter("node"):
            identity = node.get("resource-id", "").split("/")[-1]
            label = node.get("content-desc", "") + " " + node.get("text", "")
            if (identity == value if exact_id else value in label):
                return center(node)
        # Expo Go can present its developer menu over a fully loaded app on first launch.
        labels = {(n.get("text") or n.get("content-desc") or "").strip().lower()
                  for n in root.iter("node")}
        menu = "performance monitor" in labels and "reload" in labels
        # Expo Go's first-run tips and Android's local-network permission.
        for node in root.iter("node"):
            title = (node.get("text") or node.get("content-desc") or "").strip().lower()
            if (menu and title == "close") or title in {"continue", "got it", "allow", "continue without an account", "skip", "not now", "dismiss", "open"}:
                adb("shell", "input", "tap", *center(node))
                break
        else:
            if scroll:
                width, height = map(int, re.findall(r"(\d+)x(\d+)", adb("shell", "wm", "size"))[-1])
                adb("shell", "input", "swipe", str(width // 2), str(height * 3 // 4),
                    str(width // 2), str(height * 2 // 5), "350")
        time.sleep(1)
    findings = []
    if root is not None:
        for node in root.iter("node"):
            label = (node.get("text") or node.get("content-desc") or "").strip()
            if not label or "@" in label or node.get("password") == "true":
                continue
            if node.get("class") != "android.widget.EditText":
                findings.append(label[:80])
    diagnostic = " | ".join(dict.fromkeys(findings))[:360].replace("%", "%25").replace("\n", " ")
    print(f"::error title=Android UI::Waiting for {value}. Visible labels: {diagnostic}", flush=True)
    raise RuntimeError("Native screen did not expose " + value)


def tap_id(value, **opts):
    adb("shell", "input", "tap", *locate(value, exact_id=True, **opts))


if sys.argv[1] == "select":
    with Path(".demo/accounts.json").open() as f:
        account = json.load(f)[1]
    for field in ("email", "password"):
        tap_id("login-" + field, seconds=150 if field == "email" else 30)
        # Generated local credentials use only input-safe ASCII.
        assert re.fullmatch(r"[A-Za-z0-9@.\-_]+", account[field])
        adb("shell", "input", "text", account[field])
        if "mInputShown=true" in adb("shell", "dumpsys", "input_method"):
            adb("shell", "input", "keyevent", "KEYCODE_BACK")
    tap_id("login-submit")
    adb("shell", "input", "tap", *locate("#TEST-100", seconds=60))
    tap_id("candidate-A-choose", scroll=True)
    locate("candidate-A-selected", exact_id=True)
elif sys.argv[1] == "preview":
    locate("login-email", exact_id=True, seconds=140)
    locate("login-submit", exact_id=True)
    print("Hosted native bundle rendered the PetStudio sign-in form in Android Expo Go.")
elif sys.argv[1] == "send-fixture":
    # This mode is called only after the local backend and its synthetic fixture have been verified.
    adb("shell", "input", "tap", *locate("放大候选 C", scroll=True))
    adb("shell", "input", "tap", *locate("关闭对照"))
    tap_id("reply-body", scroll=True)
    adb("shell", "input", "keycombination", "113", "29")  # Ctrl+A
    adb("shell", "input", "keyevent", "KEYCODE_DEL")
    adb("shell", "input", "text", "My%sAndroid%scomposition%sreply.")
    if "mInputShown=true" in adb("shell", "dumpsys", "input_method"):
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
    tap_id("send-reply", scroll=True)
elif sys.argv[1] == "observe":
    locate("candidate-B-selected", exact_id=True, scroll=True)
else:
    raise ValueError("Unknown Android check")
