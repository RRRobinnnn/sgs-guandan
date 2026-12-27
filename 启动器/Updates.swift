import AppKit

@MainActor
final class DesktopUpdates: NSObject {
    private unowned let host: Launcher
    private let current = Bundle.main.bundleURL
    private let installed = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
    private let checkItem = NSMenuItem(title:"检查更新…", action:#selector(manual), keyEquivalent:"")
    private let autoItem = NSMenuItem(title:"启动时检查更新", action:#selector(toggle), keyEquivalent:"")
    private let preference = "SGSAutomaticUpdates"
    private var storedOffer: SGSRelease?
    private var outstanding: URLSessionDataTask?
    private var manualCheck = false
    private var checking = false
    private var beganCheck = false
    private var transferID: UUID?
    private var checkID: UUID?
    private var checkPanel: NSAlert?
    private var stopped = false
    private var presenting = false
    private(set) var installing = false
    private var automatic: Bool { UserDefaults.standard.bool(forKey:preference) }

    init(host: Launcher) {
        self.host = host
        super.init()
        UserDefaults.standard.register(defaults:[preference:true])
    }

    func addMenuItems(to menu: NSMenu) {
        checkItem.target = self
        autoItem.target = self
        autoItem.state = automatic ? .on : .off
        menu.addItem(checkItem)
        menu.addItem(autoItem)
    }
    @objc private func toggle() {
        UserDefaults.standard.set(!automatic,forKey:preference)
        autoItem.state = automatic ? .on : .off
        if !automatic && !manualCheck {
            storedOffer = nil
            if checking { outstanding?.cancel() }
            checkItem.title = "检查更新…"
        }
    }

    func start() {
        if CommandLine.arguments.contains("--sgs-update-started") { whenReady(0) }
        if CommandLine.arguments.contains("--sgs-update-failed") { InstallUpdate.markReady() }
        DispatchQueue.main.asyncAfter(deadline:.now()+4) { [weak self] in
            guard let self, self.automatic, !self.beganCheck, !self.stopped,
                  !self.checking, !self.installing, !self.presenting,
                  !CommandLine.arguments.contains("--sgs-update-failed") else { return }
            self.check()
        }
    }

    private func whenReady(_ attempt: Int) {
        guard !stopped, attempt < 150 else { return }
        host.scorebookReady { [weak self] ready in
            guard let self else { return }
            if ready { InstallUpdate.markReady() }
            else {
                DispatchQueue.main.asyncAfter(deadline:.now()+0.25) { self.whenReady(attempt+1) }
            }
        }
    }
    func stop() {
        stopped = true
        outstanding?.cancel()
    }

    private var window: NSWindow? {
        guard !stopped, let main = host.updateWindow, main.attachedSheet == nil else { return nil }
        return main
    }
    // NSAlert invokes its completion while the outgoing sheet can still be attached.
    private func afterSheet(_ sheet: NSWindow, _ completion: @escaping () -> Void) {
        guard !stopped, let main = host.updateWindow else { return }
        if main.attachedSheet === sheet {
            DispatchQueue.main.asyncAfter(deadline:.now()+0.05) { self.afterSheet(sheet, completion) }
        } else { completion() }
    }
    @objc private func manual() {
        guard !installing, !presenting, let main = window else { return }
        main.makeKeyAndOrderFront(nil)
        manualCheck = true
        if !checking { check() }
        guard let ticket = checkID else { return }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.4) {
            guard self.checkID == ticket, self.checkPanel == nil, let main = self.window else { return }
            let panel = NSAlert()
            self.checkPanel = panel
            panel.alertStyle = .informational
            panel.messageText = "正在检查更新"
            panel.informativeText = "当前版本 " + self.installed + "　·　正在连接 GitHub"
            let indicator = NSProgressIndicator(frame:NSRect(x:0,y:0,width:290,height:16))
            indicator.isIndeterminate = true
            indicator.startAnimation(nil)
            panel.accessoryView = indicator
            panel.addButton(withTitle:"取消").keyEquivalent = "\u{1b}"
            panel.beginSheetModal(for:main) { response in
                guard response == .alertFirstButtonReturn, self.checkID == ticket else { return }
                self.checkPanel = nil
                self.checkID = nil
                self.outstanding?.cancel()
                self.outstanding = nil
                self.manualCheck = false
                self.checking = false
                self.checkItem.title = "检查更新…"
            }
        }
    }
    private func check() {
        beganCheck = true
        let ticket = UUID()
        checkID = ticket
        checking = true
        storedOffer = nil
        checkItem.title = "正在检查更新…"
        do {
            let key = try SGSRelease.key(at: Bundle.main.resourceURL!.appendingPathComponent("public-key.txt"))
            let transfer = UpdateTransfer { result in
                let release = result.flatMap { data in Result { try SGSRelease.verified(data,key:key) } }
                DispatchQueue.main.async {
                    guard self.checkID == ticket else { return }
                    self.received(release)
                }
            }
            outstanding = try transfer.start(SGSRelease.feed)
        } catch { received(.failure(error)) }
    }

    private func received(_ result: Result<SGSRelease,Error>) {
        guard !stopped else { return }
        checkID = nil
        if let panel = checkPanel, let main = host.updateWindow {
            checkPanel = nil
            main.endSheet(panel.window,returnCode:.stop)
            afterSheet(panel.window) { self.received(result) }
            return
        }
        let manual = manualCheck
        manualCheck = false
        checking = false
        outstanding = nil
        checkItem.title = "检查更新…"
        guard manual || automatic else { return }
        do {
            let release = try result.get()
            guard try release.newer(than: installed) else {
                if manual { inform("已是最新版本", "SGS 掼蛋积分板 \(installed)\n已核对 GitHub 上的发布签名。") }
                return
            }
            storedOffer = release
            checkItem.title = "更新到 \(release.version)…"
            offer(manual:manual)
        } catch {
            if manual { inform("暂时无法检查更新", (error as? UpdateIssue ?? .server).localizedDescription, link:true) }
        }
    }
    func offerWhenIdle() {
        if automatic && storedOffer != nil { offer(manual:false) }
    }
    private func inform(_ title: String, _ text: String, link: Bool = false) {
        guard let main = window else { return }
        let alert = NSAlert()
        alert.alertStyle = .informational
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle:"好")
        if link { alert.addButton(withTitle:"查看发布页") }
        alert.beginSheetModal(for:main) { response in
            if link && response == .alertSecondButtonReturn {
                NSWorkspace.shared.open(SGSRelease.releases.appendingPathComponent("latest"))
            }
        }
    }
    private func explanation(_ status: String) -> String? {
        switch status {
        case "ready","offline": return nil
        case "editing": return "请先完成或取消当前编辑和头游选择，再检查更新。"
        case "pending": return "请先在联网联赛中核对待确认的提交与回执，防止重启丢失记录。"
        case "phones": return "请先核对未交记录并关闭本机模拟的手机记分窗口。"
        case "sharing": return "本机正在为手机提供记分服务。请先核对各桌回执并关闭手机接入。"
        case "presenting": return "请先退出投屏或演示，再检查更新。"
        default: return "积分板正在加载或处理操作，请稍后再检查。"
        }
    }

    private func offer(manual: Bool) {
        guard let release = storedOffer, !presenting, !installing, window != nil,
              manual || NSApp.isActive else { return }
        presenting = true
        host.inspectUpdateSession { [weak self] status in
            guard let self else { return }
            self.presenting = false
            guard let main = self.window, self.storedOffer == release else { return }
            if let reason = self.explanation(status) {
                if manual { self.inform("有新版本 \(release.version)", reason) }
                return
            }
            guard manual || (NSApp.isActive && main.isKeyWindow) else { return }
            self.presenting = true
            self.storedOffer = nil
            let alert = NSAlert()
            alert.alertStyle = .informational
            alert.messageText = "发现新版本 \(release.version)"
            let size = ByteCountFormatter.string(fromByteCount:Int64(release.macos.size), countStyle:.file)
            alert.informativeText = "当前版本 \(self.installed)　·　下载 \(size)\n\n" +
                String(release.notes.prefix(500)) +
                "\n\n更新后会自动重启。已保存的积分册和本机设置会保留。"
            alert.addButton(withTitle:"立即更新")
            alert.addButton(withTitle:"稍后").keyEquivalent = "\u{1b}"
            alert.beginSheetModal(for:main) { response in
                self.afterSheet(alert.window) {
                    self.presenting = false
                    guard response == .alertFirstButtonReturn else { return }
                    self.download(release)
                }
            }
        }
    }

    private func download(_ release: SGSRelease) {
        guard let main = window, !installing else { return }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("SGS-" + UUID().uuidString, isDirectory:true)
        let file = directory.appendingPathComponent(release.macFile)
        let alert = NSAlert()
        let bar = NSProgressIndicator(frame:NSRect(x:0,y:0,width:300,height:16))
        let cancel = alert.addButton(withTitle:"取消下载")
        do {
            let room = try current.resourceValues(forKeys:[.volumeAvailableCapacityKey]).volumeAvailableCapacity
            if let room, room < 500_000_000 { throw UpdateIssue.space }
            try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        } catch { return inform("无法准备下载",error.localizedDescription) }
        installing = true
        let id = UUID()
        transferID = id
        alert.alertStyle = .informational
        alert.messageText = "正在下载 \(release.version)"
        alert.informativeText = "下载完成后会核对文件并自动重启。"
        bar.isIndeterminate = false
        bar.maxValue = Double(release.macos.size)
        alert.accessoryView = bar
        cancel.keyEquivalent = "\u{1b}"
        alert.beginSheetModal(for:main) { response in
            if response == .alertFirstButtonReturn && self.transferID == id {
                self.transferID = nil
                self.outstanding?.cancel()
                self.outstanding = nil
                self.installing = false
            }
        }
        let current = self.current
        var shown = 0
        let transfer = UpdateTransfer(asset:release.macos,progress:{ count in
            let percent = count * 100 / release.macos.size
            guard percent > shown else { return }
            shown = percent
            DispatchQueue.main.async {
                guard self.transferID == id else { return }
                bar.doubleValue = Double(count)
                alert.messageText = "正在下载 \(release.version)　\(percent)%"
            }
        }) { result in
            DispatchQueue.main.async {
                guard self.transferID == id else {
                    try? FileManager.default.removeItem(at:directory)
                    return
                }
                self.transferID = nil
                self.outstanding = nil
                guard self.installing, main.attachedSheet === alert.window else {
                    try? FileManager.default.removeItem(at:directory)
                    self.installing = false
                    return
                }
                cancel.isEnabled = false
                bar.isIndeterminate = true
                bar.startAnimation(nil)
                alert.messageText = "正在验证并安装更新"
                alert.informativeText = "请保持积分板打开。验证失败将保留原版本。"
                DispatchQueue.global(qos:.userInitiated).async {
                    let prepared = result.flatMap { _ in
                        Result { try InstallUpdate.prepare(dmg:file,version:release.version,
                                                           sha256:release.macos.sha256,current:current) }
                    }
                    try? FileManager.default.removeItem(at:directory)
                    DispatchQueue.main.async { self.finish(prepared, main:main, alert:alert) }
                }
            }
        }
        do {
            outstanding = try transfer.start(release.macURL,to:file)
        } catch {
            transferID = nil
            try? FileManager.default.removeItem(at:directory)
            finish(.failure(error),main:main,alert:alert)
        }
    }

    private func finish(_ result: Result<URL,Error>, main: NSWindow, alert: NSAlert) {
        host.inspectUpdateSession { [weak self] status in
            guard let self else { return }
            var problem: String?
            do {
                let staged = try result.get()
                if let reason = self.explanation(status) {
                    InstallUpdate.discard(staged:staged)
                    problem = reason
                } else {
                    do { try InstallUpdate.schedule(staged:staged,current:self.current) }
                    catch { InstallUpdate.discard(staged:staged); throw error }
                }
            } catch {
                problem = (error is URLError ? UpdateIssue.server.localizedDescription : error.localizedDescription)
            }
            main.endSheet(alert.window,returnCode:.stop)
            self.installing = false
            self.checkItem.title = "检查更新…"
            if let problem {
                self.afterSheet(alert.window) { self.inform("更新未完成，原版本仍可使用",problem,link:true) }
            } else {
                NSApp.terminate(nil)
            }
        }
    }
}
