"""Small Win32 control window. All privileged URLs stay in the serving process."""
import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path
from queue import Empty, SimpleQueue
from threading import Thread

import updater

TITLE = "SGS 掼蛋积分板"
CLASS = "SGS.Guandan.Windows.Panel"
user = c.WinDLL("user32", use_last_error=True)
kernel = c.WinDLL("kernel32", use_last_error=True)
gdi = c.WinDLL("gdi32", use_last_error=True)
P, S, U, I, WP, LP = c.c_void_p, c.c_wchar_p, c.c_uint, c.c_int, c.c_size_t, c.c_ssize_t
Proc = c.WINFUNCTYPE(LP, P, U, WP, LP)


class WindowClass(c.Structure):
    _fields_ = [("style", U), ("proc", Proc), ("clsExtra", I), ("winExtra", I),
                ("instance", P), ("icon", P), ("cursor", P), ("brush", P),
                ("menu", S), ("name", S)]


def api(library, name, result, *params):
    func = getattr(library, name)
    func.argtypes, func.restype = params, result
    return func


box = api(user, "MessageBoxW", I, P, S, S, U)
show = api(user, "ShowWindow", I, P, I)
post = api(user, "PostMessageW", I, P, U, WP, LP)
send = api(user, "SendMessageW", LP, P, U, WP, LP)
destroy = api(user, "DestroyWindow", I, P)
default = api(user, "DefWindowProcW", LP, P, U, WP, LP)
quit_loop = api(user, "PostQuitMessage", None, I)
create = api(user, "CreateWindowExW", P, U, S, S, U, I, I, I, I, P, P, P, P)
wait = api(kernel, "WaitForSingleObject", U, P, U)


def error(text):
    box(None, text, TITLE, 0x10)


def reopen():
    window = api(user, "FindWindowW", P, S, S)(CLASS, TITLE)
    if window:
        show(window, 9)  # SW_RESTORE
        api(user, "SetForegroundWindow", I, P)(window)
        post(window, 0x111, 101, 0)
    else:
        error("积分板正在启动或退出，请稍候再试。")


def run(url, directory, *, hidden=False):
    api(user, "SetProcessDPIAware", I)()
    dpi = api(user, "GetDpiForSystem", U)() if hasattr(user, "GetDpiForSystem") else 96

    def px(n):
        return round(n * dpi / 96)

    module = api(kernel, "GetModuleHandleW", P, S)(None)
    parent = api(kernel, "OpenProcess", P, U, I, U)(0x100000, False, os.getppid())
    icon = api(user, "LoadImageW", P, P, S, U, I, I, U)(
        None, str(Path(__file__).with_name("sgs.ico")), 1, px(32), px(32), 0x10)
    cursor = api(user, "LoadCursorW", P, P, P)(None, 32512)
    label = api(user, "SetWindowTextW", I, P, S)
    enable = api(user, "EnableWindow", I, P, I)
    messages = SimpleQueue()
    mode, requested, pending = "", False, None

    def refresh(manual):
        nonlocal mode, requested
        if mode == "checking":
            requested |= manual
        elif not mode:
            mode, requested = "checking", manual
            label(status, "正在检查更新…")
            Thread(target=fetch, daemon=True).start()

    def fetch(release=None):
        try:
            if release is None:
                messages.put(("available", updater.latest()))
            else:
                def progress(n):
                    messages.put(("status", "正在下载  " + str(n) + "%" if n < 100 else "正在校验并自检…"))
                messages.put(("ready", updater.prepare(release, progress)))
        except Exception as exc:
            messages.put(("failure", str(exc) if isinstance(exc, updater.UpdateError) else
                          "无法检查更新，请检查网络后重试。" if release is None else
                          "下载或自检失败，请检查网络、磁盘空间和程序目录的写入权限。原版未改动。"))

    def process():
        nonlocal mode, pending
        while True:
            try:
                kind, data = messages.get_nowait()
            except Empty:
                return
            if kind == "status":
                label(status, data)
                continue
            was_download = mode == "downloading"
            mode = "dialog"
            if kind == "failure":
                label(status, "暂时无法更新，可稍后重试")
                if requested or was_download:
                    box(hwnd, data, TITLE, 0x30)
            elif kind == "ready":
                label(status, "校验通过，可以重启")
                if box(hwnd, "新版已通过校验和自检。现在安装并重启？\n\n"
                       "请先核对每桌是否收到记分回执，并退出联网窗口。控制窗无法检测浏览器中待提交的成绩。\n\n"
                       "重启将停止本机服务，原浏览器链接和桌码会失效。已有积分册不变。", TITLE, 0x124) == 6:
                    pending = data
                    destroy(hwnd)
                    return
                data.cancel()
                label(status, "已暂缓更新，仍使用 " + updater.VERSION)
            elif updater.version(data.number) > updater.version(updater.VERSION):
                label(status, "可更新至 " + data.number)
                preview = data.notes[:400] + ("…" if len(data.notes) > 400 else "")
                if box(hwnd, f"发现新版 {data.number}　·　{data.size / 1048576:.1f} MB\n\n{preview}\n\n"
                       "现在下载并校验？安装前会再次确认。选“否”可稍后再更新。", TITLE, 0x124) == 6:
                    mode = "downloading"
                    label(status, "正在连接下载服务…")
                    enable(check, 0)
                    Thread(target=fetch, args=(data,), daemon=True).start()
                    return
            else:
                label(status, "当前无需更新")
                if requested:
                    box(hwnd, f"当前版本 {updater.VERSION}，没有更新的正式版。", TITLE, 0x40)
            mode = ""
            enable(check, 1)

    @Proc
    def events(hwnd, message, wp, lp):
        if message == 0x111:  # WM_COMMAND
            action = wp & 0xffff
            if action == 103:
                post(hwnd, 0x10, 0, 0)
            elif action == 104 and not hidden:
                refresh(True)
            elif action in (101, 102) and not hidden:
                try:
                    os.startfile(url if action == 101 else str(directory))
                except OSError:
                    box(hwnd, "请设置默认浏览器后点“打开积分板”。" if action == 101
                        else "无法打开本机积分册目录。", TITLE, 0x30)
            return 0
        if message == 0x113 and not hidden:  # WM_TIMER
            if parent and wait(parent, 0) == 0:
                destroy(hwnd)
            elif mode in ("checking", "downloading"):
                process()
            return 0
        if message == 0x10:  # WM_CLOSE
            if mode in ("downloading", "dialog"):
                if mode == "downloading":
                    box(hwnd, "正在准备更新，请等待校验结束。安装前仍可取消。", TITLE, 0x40)
                return 0
            if hidden or box(hwnd, "退出后，本机记分和手机接入都会停止。\n已确认的成绩会保留。确定退出？",
                             TITLE, 0x124) == 6:
                destroy(hwnd)
            return 0
        if message == 2:  # WM_DESTROY
            quit_loop(0)
            return 0
        return default(hwnd, message, wp, lp)

    cls = WindowClass(0, events, 0, 0, module, icon, cursor, 6, None, CLASS)
    if not api(user, "RegisterClassW", c.c_ushort, c.POINTER(WindowClass))(c.byref(cls)):
        raise c.WinError(c.get_last_error())
    # Caption, system menu and minimize button, fixed client area.
    style = 0x00CA0000
    bounds = w.RECT(0, 0, px(480), px(232))
    api(user, "AdjustWindowRect", I, c.POINTER(w.RECT), U, I)(c.byref(bounds), style, False)
    width, height = bounds.right - bounds.left, bounds.bottom - bounds.top
    metric = api(user, "GetSystemMetrics", I, I)
    hwnd = create(0, CLASS, TITLE, style, max(0, (metric(0) - width) // 2),
                  max(0, (metric(1) - height) // 2), width, height, None, None, module, None)
    if not hwnd:
        raise c.WinError(c.get_last_error())

    font = api(gdi, "CreateFontW", P, I, I, I, I, I, U, U, U, U, U, U, U, U, S)
    title = font(-px(21), 0, 0, 0, 650, 0, 0, 0, 1, 0, 0, 5, 0, "Microsoft YaHei UI")
    normal = font(-px(15), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, "Microsoft YaHei UI")

    def control(text, x, y, width, height, num=0, face=normal):
        element = create(0, "BUTTON" if num else "STATIC", text, 0x50010000 if num else 0x50000000,
                         px(x), px(y), px(width), px(height), hwnd, num, module, None)
        if not element:
            raise c.WinError(c.get_last_error())
        send(element, 0x30, face or 0, 1)
        return element

    control("本机积分板正在运行", 24, 19, 430, 35, face=title)
    control("成绩自动保存在本机，可将此窗口最小化。\n关闭浏览器不会停服，结束活动时请点“退出积分板”。",
            24, 61, 438, 52)
    control("打开积分板", 24, 125, 134, 37, 101)
    control("数据文件夹", 173, 125, 134, 37, 102)
    control("退出积分板", 322, 125, 134, 37, 103)
    control("v" + updater.VERSION, 24, 184, 75, 26)
    status = control("启动时检查更新", 103, 184, 217, 26)
    check = control("检查更新", 322, 176, 134, 36, 104)
    if hidden:
        post(hwnd, 0x10, 0, 0)
    else:
        show(hwnd, 5)
        if not api(user, "SetTimer", WP, P, WP, U, P)(hwnd, 1, 250, None):
            raise c.WinError(c.get_last_error())
        restarted = updater.notify_ready()
        post(hwnd, 0x111, 101, 0)
        if restarted:
            label(status, "已重新启动")
        else:
            refresh(False)
    get = api(user, "GetMessageW", I, c.POINTER(w.MSG), P, U, U)
    translate = api(user, "TranslateMessage", I, c.POINTER(w.MSG))
    dispatch = api(user, "DispatchMessageW", LP, c.POINTER(w.MSG))
    message = w.MSG()
    while True:
        result = get(c.byref(message), None, 0, 0)
        if result == -1:
            raise c.WinError(c.get_last_error())
        if not result:
            break
        translate(c.byref(message))
        dispatch(c.byref(message))
    if parent:
        api(kernel, "CloseHandle", I, P)(parent)
    for obj in (title, normal):
        if obj:
            api(gdi, "DeleteObject", I, P)(obj)
    return pending
