import AppKit
import WebKit

let productName = "SGS 掼蛋积分板"

final class Launcher: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private let resources = Bundle.main.resourceURL!.appendingPathComponent("score", isDirectory: true)
    private let data = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("SGSGuandan/MVP", isDirectory: true)
    lazy var service = LocalService(script: resources.appendingPathComponent("local.py"), dataDirectory: data)
    lazy var index = resources.appendingPathComponent("static/index.html")
    private var desktop: Board?
    private var phones = [String: Board]()
    private var exiting = false
    @MainActor private lazy var updates = DesktopUpdates(host: self)
    var updateWindow: NSWindow? { exiting ? nil : desktop?.window }

    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.appearance = NSAppearance(named: .darkAqua)
        makeMenu()
        desktop = Board(launcher: self, secret: nil)
        desktop?.show()
        NSApp.activate(ignoringOtherApps: true)
        updates.start()
    }

    func scorebookReady(_ complete: @escaping (Bool) -> Void) {
        guard !exiting, let board = desktop else { return complete(false) }
        board.scorebookReady(complete)
    }

    func inspectUpdateSession(_ complete: @escaping (String) -> Void) {
        guard !exiting, let board = desktop else { return complete("loading") }
        board.updateStatus { [weak self] state in
            guard let self, !self.exiting else { return complete("loading") }
            complete(self.phones.isEmpty || state == "loading" ? state : "phones")
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) { updates.offerWhenIdle() }

    func openPhone(_ key: String) {
        if phones[key] == nil { phones[key] = Board(launcher: self, secret: key) }
        phones[key]?.show()
    }

    func closed(_ board: Board) {
        if let key = board.secret {
            phones.removeValue(forKey: key)
        } else {
            desktop = nil
            if !exiting { NSApp.terminate(nil) }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        desktop?.show()
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if updates.installing { return .terminateCancel }
        if !exiting {
            exiting = true
            updates.stop()
            service.stop { sender.reply(toApplicationShouldTerminate: true) }
        }
        return .terminateLater
    }

    @MainActor private func makeMenu() {
        let bar = NSMenu()
        func section(_ name: String) -> NSMenu {
            let heading = NSMenuItem()
            bar.addItem(heading)
            let menu = NSMenu(title: name)
            heading.submenu = menu
            return menu
        }
        func command(_ section: NSMenu, _ label: String, _ key: String, _ action: String) {
            let item = section.addItem(withTitle: label, action: #selector(sendCommand), keyEquivalent: key)
            item.target = self
            item.representedObject = action
        }
        let app = section(productName)
        app.addItem(withTitle: "关于" + productName, action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        updates.addMenuItems(to: app)
        app.addItem(.separator())
        command(app, "API 设置…", ",", "apiSettings")
        app.addItem(withTitle: "显示数据文件夹", action: #selector(showFolder), keyEquivalent: "").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏" + productName, action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出" + productName, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = section("牌局")
        command(file, "开新桌…", "n", "open")
        command(file, "导出 Excel…", "e", "export")
        command(file, "本机数据与备份…", "", "backup")
        file.addItem(.separator())
        command(file, "计分规则", "", "rules")
        command(file, "大屏展示", "l", "project")
        command(file, "切换经典版与 3D 赛场", "j", "scene")
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = section("编辑")
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        let pages = section("前往")
        let tabs = [("牌桌现场", "home"), ("联赛赛程", "fixtures"), ("积分榜", "rank"),
                    ("对局记录", "history"), ("固定搭档", "teams"), ("联赛复盘", "review"),
                    ("综合赛 · 掼蛋与德州", "unified")]
        for (i, tab) in tabs.enumerated() { command(pages, tab.0, String(i + 1), tab.1) }
        pages.addItem(.separator())
        pages.addItem(withTitle: "重新加载当前页面", action: #selector(reloadPage), keyEquivalent: "r").target = self

        let windows = section("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windows.addItem(withTitle: "显示主窗口", action: #selector(focusDesktop), keyEquivalent: "0").target = self
        NSApp.windowsMenu = windows
        let help = section("帮助")
        command(help, "活动指南与快捷键", "/", "help")
        NSApp.helpMenu = help
        NSApp.mainMenu = bar
    }

    private var active: Board? {
        if desktop?.window.isKeyWindow == true { return desktop }
        return phones.values.first { $0.window.isKeyWindow }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(sendCommand) { return desktop?.window.isKeyWindow == true }
        if item.action == #selector(reloadPage) { return active != nil }
        if item.action == #selector(showFolder) { return FileManager.default.fileExists(atPath: data.path) }
        return !exiting
    }

    @objc private func showFolder() { NSWorkspace.shared.open(data) }
    @objc private func focusDesktop() { desktop?.show() }
    @objc private func reloadPage() { active?.load() }
    @objc private func sendCommand(_ sender: NSMenuItem) {
        guard desktop?.window.isKeyWindow == true, let action = sender.representedObject as? String else { return }
        desktop?.command(action)
    }
}

if CommandLine.arguments.dropFirst().elementsEqual(["--sgs-install-update"]) {
    exit(InstallUpdate.runHelper())
}

if CommandLine.arguments.dropFirst().elementsEqual(["--configure-sgs"]) {
    exit(AISettings.provision())
}

let app = NSApplication.shared
let launcher = Launcher()
app.setActivationPolicy(.regular)
app.delegate = launcher
app.run()
