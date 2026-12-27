"""Small Win32 control window. All privileged URLs stay in the serving process."""
import ctypes as c
from ctypes import wintypes as w
import os
from pathlib import Path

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

    @Proc
    def events(hwnd, message, wp, lp):
        if message == 0x111:  # WM_COMMAND
            action = wp & 0xffff
            if action == 103:
                post(hwnd, 0x10, 0, 0)
            elif action in (101, 102) and not hidden:
                try:
                    os.startfile(url if action == 101 else str(directory))
                except OSError:
                    box(hwnd, "请设置默认浏览器后点“打开积分板”。" if action == 101
                        else "无法打开本机积分册目录。", TITLE, 0x30)
            return 0
        if message == 0x113 and parent and wait(parent, 0) == 0:  # Parent killed
            destroy(hwnd)
            return 0
        if message == 0x10:  # WM_CLOSE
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
    bounds = w.RECT(0, 0, px(480), px(186))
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

    control("本机积分板正在运行", 24, 19, 430, 35, face=title)
    control("成绩自动保存在本机，可将此窗口最小化。\n关闭浏览器不会停服，结束活动时请点“退出积分板”。",
            24, 61, 438, 52)
    control("打开积分板", 24, 125, 134, 37, 101)
    control("数据文件夹", 173, 125, 134, 37, 102)
    control("退出积分板", 322, 125, 134, 37, 103)
    if hidden:
        post(hwnd, 0x10, 0, 0)
    else:
        show(hwnd, 5)
        if parent:
            api(user, "SetTimer", WP, P, WP, U, P)(hwnd, 1, 1000, None)
        post(hwnd, 0x111, 101, 0)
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
