"""Run the release normally on a disposable GitHub Windows VM. Never handles a login URL."""
import ctypes as c
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

if sys.platform != "win32" or os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
    raise SystemExit("Use a disposable GitHub-hosted Windows test runner.")
exe = Path(sys.argv[1]).resolve(strict=True)
if Path(os.environ["RUNNER_TEMP"]).resolve() not in exe.parents:
    raise SystemExit("Expected a verified executable from the current runner.")
ui = c.WinDLL("user32", use_last_error=True)
P, D, S, I = c.c_void_p, c.c_uint, c.c_wchar_p, c.c_int


def api(name, restype, *args):
    call = getattr(ui, name)
    call.restype = restype
    call.argtypes = args
    return call


find = api("FindWindowW", P, S, S)
find_child = api("FindWindowExW", P, P, P, S, S)
control_id = api("GetDlgCtrlID", I, P)
visible = api("IsWindowVisible", I, P)
enabled = api("IsWindowEnabled", I, P)
control = api("GetDlgItem", P, P, I)
owner = api("GetWindow", P, P, D)
title = api("GetWindowTextW", I, P, S, I)
post = api("PostMessageW", I, P, D, c.c_size_t, c.c_ssize_t)
caption = "SGS 掼蛋积分板"
window = lambda: find("SGS.Guandan.Windows.Panel", caption)
if window():
    raise SystemExit("SGS already running. Aborting without interacting with it.")


def wait_for(predicate, description, seconds=24, *, watch_launcher=True):
    for _ in range(10 * seconds):
        match = predicate()
        if match:
            return match
        if watch_launcher and child.poll() is not None:
            raise RuntimeError(f"Application closed during {description} with {child.returncode}")
        time.sleep(.1)
    panel = window()
    if panel:
        popup = closed_dialog(panel)
        known = ["当前无需更新", "暂时无法更新，可稍后重试", "正在检查更新…"]
        print("Observed panel", bool(enabled(panel)), "status",
              next((s for s in known if find_child(panel, None, "Static", s)), "other"),
              "owned dialog", bool(popup), "buttons", list(buttons(popup)) if popup else [])
    raise TimeoutError(description)


def closed_dialog(parent):
    popup = find("#32770", caption)
    if popup and owner(popup, 4) == parent and visible(popup):
        return popup


def buttons(popup):
    button = None
    while button := find_child(popup, button, "Button", None):
        yield control_id(button), bool(visible(button)), bool(enabled(button))


def dialog_ready(parent, *ids):
    popup = closed_dialog(parent)
    if popup:
        ready = {num for num, shown, active in buttons(popup) if shown and active}
        if set(ids).issubset(ready):
            return popup


def notice_action(popup):
    # MB_OK can present its one dismiss button as IDCANCEL (2) on Server 2022.
    items = list(buttons(popup))
    if len(items) == 1:
        num, shown, active = items[0]
        if num in (1, 2) and shown and active:
            return num


def dismiss(parent, popup, button):
    assert post(popup, 0x111, button, control(popup, button))
    wait_for(lambda: not closed_dialog(parent) and enabled(parent), "return to control window")


def browser_title_visible():
    # On the disposable desktop we only report a boolean for the SGS tab.
    item = None
    while True:
        item = find_child(None, item, "Chrome_WidgetWin_1", None)
        if not item:
            return False
        text = c.create_unicode_buffer(160)
        if visible(item) and title(item, text, 160) and any(
                t in text.value for t in (caption, "SGS 联赛积分板 · 掼蛋与德州")):
            return True


def check_panel(client):
    main = wait_for(window, "first launch")
    wait_for(lambda: visible(main), "window visibility")
    legacy = hashlib.sha256(exe.read_bytes()).hexdigest() == "ba0f3302fa80f26221964d60e7b7a5f17dfb48f989145ecab1590770e63bcb3e"
    labels = ["打开积分板", "数据文件夹", "退出积分板"]
    if not legacy:
        labels.append("检查更新")
    for i, text in enumerate(labels, start=101):
        button = control(main, i)
        buffer = c.create_unicode_buffer(48)
        if not button or not visible(button) or not title(button, buffer, 48) or buffer.value != text:
            raise RuntimeError(f"Missing visible control {i}")
    if os.environ.get("SGS_VERIFY_RELEASE_FEED") == "1":
        wait_for(lambda: find_child(main, None, "Static", "当前无需更新"), "embedded HTTPS and signed feed")
        print("PASS installed Windows EXE checked the public feed itself and accepted the pinned signature")
        assert post(main, 0x111, 104, 0)
        response = wait_for(lambda: closed_dialog(main), "Check for updates response")
        version = json.loads((Path(__file__).resolve().parent.parent / "package.json").read_bytes())["version"]
        wait_for(lambda: find_child(response, None, "Static", f"当前版本 {version}，没有更新的正式版。"), "release message")
        action = wait_for(lambda: notice_action(response), "single update notice button")
        dismiss(main, response, action)
        print("PASS manual check in Windows control window")
    book = base / "SGSGuandan" / "MVP" / "scorebook-v1.json"
    data = json.loads(book.read_bytes())
    term = data["terms"][0]
    if data["selected"] != term["id"] or term["first"] != 5 or len(data["terms"]) != 1:
        raise RuntimeError("Unexpected initial term or scoring rule")
    if legacy:
        assert term["demo"] and len(term["teams"]) == 4
    elif term["demo"] or term["teams"] or term["desks"] or term.get("unified") or term["name"] != "新学期":
        raise RuntimeError("A fresh local fallback must not contain demo games or teams")
    print(f"Normal startup: visible panel, {len(labels)} labelled controls, {len(term['teams'])} local pairs, first place 5.")
    if client is not None:
        (base / "book-checked.txt").write_bytes(b"ready")
    # Only dismiss a no-browser warning owned by our test panel. No browser result is inferred.
    time.sleep(2)
    warning = closed_dialog(main)
    if warning and find_child(warning, None, "Static", "请设置默认浏览器后点“打开积分板”。"):
        print("No system browser handler available in this VM.")
        dismiss(main, warning, wait_for(lambda: notice_action(warning), "no-browser notice button"))
    elif client is None:
        for _ in range(40):
            if browser_title_visible():
                print("The default browser shows the SGS page title.")
                break
            time.sleep(.15)
        else:
            print("No SGS browser title observed. No browser interaction claimed.")
    if client is not None:
        if client.wait(timeout=180):
            raise RuntimeError("UI check failed in its isolated browser")
        term = json.loads(book.read_bytes())["terms"][0]
        if not any([g["result"] for g in d["games"]] == ["A2", "B3"] for d in term["desks"]):
            raise RuntimeError("Scores were not saved by the Windows app.")
    old = book.read_bytes()

    def request_exit():
        assert enabled(main) and post(main, 0x111, 103, control(main, 103))
        return wait_for(lambda: dialog_ready(main, 6, 7), "visible Yes and No on exit confirmation")

    dismiss(main, request_exit(), 7)
    assert window() == main and book.read_bytes() == old
    print("PASS exit cancelled, control panel active and scorebook unchanged")
    confirm = request_exit()
    assert post(confirm, 0x111, 6, control(confirm, 6))
    code = child.wait(timeout=20)
    if code != 0 or window() or book.read_bytes() != old:
        raise RuntimeError(f"Exit failed or modified the book ({code})")
    print("Normal exit confirmed: no remaining SGS window, unchanged scorebook.")


def live_upgrade(variables):
    """Give the normal panel a lower test version. No substitute feed, key, transfer or installer."""
    global child
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import build
    import updater

    assert not window()
    updater.KEY = build.HERE.parent / "更新" / "public-key.txt"
    release = updater.latest()
    assert release.number == updater.VERSION
    assert release.digest == hashlib.sha256(exe.read_bytes()).hexdigest()
    book = base / "SGSGuandan" / "MVP" / "scorebook-v1.json"
    scores = book.read_bytes()
    target = base / "积分板 升级演练.exe"
    files = build.runtime(None)
    files.update(build.app_files())
    files["sgs-version.txt"] = b"1.0.9"
    llvm = Path(os.environ["PROGRAMFILES"]) / "LLVM" / "bin"
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        payload = build.stage(folder, files)
        raw = build.build(folder, str(llvm / "clang.exe"), str(llvm / "lld-link.exe"))
        build.check_pe(raw, payload, files)
        with target.open("xb") as output:
            output.write(raw)
    child = subprocess.Popen([target], cwd=base, env=variables)
    try:
        panel = wait_for(window, "lower-version panel")
        def status(value):
            return find_child(panel, None, "Static", value)

        def offer():
            if status("可更新至 " + release.number):
                return dialog_ready(panel, 6, 7)

        wait_for(lambda: status("v1.0.9"), "simulation version")
        dismiss(panel, wait_for(offer, "automatic offer"), 7)
        assert target.read_bytes() == raw and book.read_bytes() == scores
        print("PASS automatic signed offer and defer on a lower-version test build", flush=True)
        assert post(panel, 0x111, 104, control(panel, 104))
        dismiss(panel, wait_for(offer, "manual offer"), 6)

        def ready():
            if status("校验通过，可以重启"):
                return dialog_ready(panel, 6, 7)

        confirmation = wait_for(ready, "GitHub download and embedded preflight", 180)
        assert target.read_bytes() == raw and book.read_bytes() == scores
        print("PASS live EXE download and self-test before the second confirmation", flush=True)
        assert post(confirmation, 0x111, 6, control(confirmation, 6))
        assert child.wait(timeout=75) == 0
        panel = wait_for(window, "updated panel", watch_launcher=False)
        assert status("v" + release.number) and status("已重新启动")
        assert target.read_bytes() == exe.read_bytes()
        backup, = base.glob("SGS-1.0.9-backup-*.exe")
        assert backup.read_bytes() == raw and not list(base.glob(".sgs-upgrade-*"))
        assert post(panel, 0x111, 103, control(panel, 103))
        final = wait_for(lambda: dialog_ready(panel, 6, 7), "updated exit confirmation", watch_launcher=False)
        assert post(final, 0x111, 6, control(final, 6))
        wait_for(lambda: not window(), "updated app close", watch_launcher=False)
        assert book.read_bytes() == scores
        print("PASS normal Windows update UI installed the published executable, relaunched and preserved backup and scores")
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=10)


def run_normal_launch():
    global child, base
    # The browser can remain open after the launcher exits. Its own temporary
    # profile belongs to the disposable runner and must not be deleted while open.
    base = Path(tempfile.mkdtemp(prefix="SGS 窗口 ", dir=os.environ["RUNNER_TEMP"])).resolve()
    variables = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "PATH", "USERPROFILE", "PROGRAMFILES", "PROGRAMFILES(X86)") if k in os.environ}
    for k in ("LOCALAPPDATA", "APPDATA", "TEMP", "TMP"):
        target = base if k == "LOCALAPPDATA" else base / k
        target.mkdir(exist_ok=True)
        variables[k] = str(target)
    # Do not give a spawned browser any workflow authentication variables.
    client = None
    if sys.argv[2:] in (["--edge"], ["--edge-league"]):
        client_env = {**variables, **{k: os.environ[k] for k in ("SGS_PLAYWRIGHT", "RUNNER_ENVIRONMENT", "RUNNER_TEMP")}}
        if sys.argv[2:] == ["--edge-league"]:
            client_env.update({k: os.environ[k] for k in ("SGS_TRIAL_ID", "SGS_TRIAL_EDITOR")})
        client = subprocess.Popen(["node", Path(__file__).with_name("check-edge.cjs")], cwd=base, env=client_env)
        for _ in range(400):
            if (base / "ready.txt").exists():
                break
            if client.poll() is not None:
                raise RuntimeError("No isolated browser available")
            time.sleep(.1)
        else:
            client.terminate()
            raise TimeoutError("Browser startup timed out.")
    child = subprocess.Popen([exe], cwd=base, env=variables)
    try:
        check_panel(client)
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=10)
            time.sleep(1.5)
        if client is not None and client.poll() is None:
            client.terminate()
            client.wait(timeout=10)
    if os.environ.get("SGS_VERIFY_RELEASE_FEED") == "1" and sys.argv[2:] == ["--edge"]:
        live_upgrade(variables)


run_normal_launch()
