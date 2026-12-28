import AppKit
import Darwin
import WebKit
import UniformTypeIdentifiers

enum ClubIdentity {
    #if SGS_OFFLINE_TEST
    static var testSupport: URL?
    #endif

    static func joinURL(_ body: Message?) -> URL? {
        guard let body, body.count == 1, let code = body["code"] as? String,
              code.utf8.count == 37, code.hasPrefix("sgse-") || code.hasPrefix("sgsv-"),
              code.utf8.dropFirst(5).allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
        else { return nil }
        return URL(string: "https://sgs-guandan-league.vastolive25.chatgpt.site/#join=" + code)
    }

    static func current() -> String? {
        #if SGS_OFFLINE_TEST
        let root = testSupport
        #else
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        #endif
        guard let root else { return nil }
        let folderFlags = O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC | O_RDONLY
        let base = open(root.path, folderFlags)
        guard base >= 0 else { return nil }
        defer { close(base) }
        let app = openat(base, "SGSGuandan", folderFlags)
        guard app >= 0 else { return nil }
        defer { close(app) }
        let online = openat(app, "Online", folderFlags)
        guard online >= 0 else { return nil }
        defer { close(online) }
        // Validate the opened descriptor, not the pathname, before reading any bytes.
        let fd = openat(online, "owner.access", O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              info.st_mode & 0o7777 == 0o600, info.st_uid == geteuid(), info.st_nlink == 1,
              (50...108).contains(info.st_size) else { return nil }
        var bytes = [UInt8](repeating: 0, count: 109)
        let count = Darwin.read(fd, &bytes, 109)
        guard count == info.st_size else { return nil }
        bytes.removeLast(bytes.count - count)
        if bytes.last == 10 {
            bytes.removeLast()
            if bytes.last == 13 { bytes.removeLast() }
        }
        let prefix = "SGS-OWNER-".utf8
        let suffix = bytes.dropFirst(prefix.count)
        guard bytes.starts(with: prefix), (40...96).contains(suffix.count),
              suffix.allSatisfy({ (48...57).contains($0) || (65...90).contains($0)
                  || (97...122).contains($0) || $0 == 45 || $0 == 95 }) else { return nil }
        return String(decoding: bytes, as: UTF8.self)
    }
}

private final class DragStrip: NSView {
    override var acceptsFirstResponder: Bool { false }
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { window?.performZoom(nil) }
        else { window?.performDrag(with: event) }
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class Board: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    #if SGS_OFFLINE_TEST
    var captureExport: ((String, Data) -> Bool)?
    #endif
    private static let limits = ["json": 24 * 1024 * 1024, "png": 24_000_000, "xlsx": 96 * 1024 * 1024]
    unowned let launcher: Launcher
    let window: NSWindow
    let secret: String?
    private let aiSettings: AISettings?
    private let web: WKWebView
    private var closed = false
    private var loadAlert = false

    init(launcher: Launcher, secret: String?) {
        self.launcher = launcher
        self.secret = secret
        let mobile = secret != nil
        aiSettings = mobile ? nil : AISettings()
        let config = WKWebViewConfiguration()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        #if SGS_OFFLINE_TEST
        config.websiteDataStore = .nonPersistent()
        #else
        if mobile { config.websiteDataStore = .nonPersistent() }
        #endif
        web = WKWebView(frame: .zero, configuration: config)
        var style: NSWindow.StyleMask = [.titled, .closable, .resizable, .miniaturizable]
        if !mobile { style.insert(.fullSizeContentView) }
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1420, height: 900)
        let requested = NSSize(width: mobile ? 390 : 1420, height: mobile ? 820 : 900)
        var frame = NSWindow.frameRect(forContentRect: NSRect(origin: .zero, size: requested), styleMask: style)
        frame.size.width = min(frame.width, screen.width)
        frame.size.height = min(frame.height, screen.height)
        frame.origin.x = mobile ? max(screen.minX, screen.maxX - frame.width - 36) : screen.midX - frame.width / 2
        frame.origin.y = screen.midY - frame.height / 2
        window = NSWindow(contentRect: .zero, styleMask: style, backing: .buffered, defer: false)
        super.init()
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.tabbingMode = .disallowed
        window.title = mobile ? "手机记分" : productName
        window.backgroundColor = NSColor(srgbRed: 0.064, green: 0.096, blue: 0.088, alpha: 1)
        window.delegate = self
        if !mobile {
            window.titleVisibility = .hidden
            window.titlebarAppearsTransparent = true
            window.titlebarSeparatorStyle = .none
        }
        window.minSize = mobile ? NSSize(width: 320, height: 460) : NSSize(width: 1030, height: 680)
        window.setFrame(frame, display: false)
        let container = window.contentView!
        web.frame = container.bounds
        web.autoresizingMask = [.width, .height]
        web.underPageBackgroundColor = .clear
        web.allowsBackForwardNavigationGestures = false
        web.navigationDelegate = self
        web.uiDelegate = self
        container.addSubview(web)
        if !mobile {
            let drag = DragStrip(frame: NSRect(x: 0, y: container.bounds.height - 36,
                                               width: container.bounds.width, height: 36))
            drag.autoresizingMask = [.width, .minYMargin]
            container.addSubview(drag)
        }
        let controller = web.configuration.userContentController
        #if SGS_OFFLINE_TEST
        controller.addUserScript(WKUserScript(source: "sessionStorage.setItem('sgs/local-window/1','1')",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        #endif
        let script = "window.SGSDevice='" + (mobile ? "phone" : "desktop") + "';" +
            (secret.map { "window.SGSPhoneID='" + String($0.suffix(12)) + "';" } ?? "")
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "sgs")
        load()
    }

    func show() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
    }

    func load() {
        guard !closed else { return }
        web.loadFileURL(launcher.index, allowingReadAccessTo: launcher.index.deletingLastPathComponent())
    }

    func command(_ action: String) {
        guard secret == nil else { return }
        web.callAsyncJavaScript("window.sgsCommand?.(command);", arguments: ["command": action],
                                in: nil, in: .page, completionHandler: nil)
    }

    // Return a status only. The update code never receives scorebook or login data.
    func scorebookReady(_ completion: @escaping (Bool) -> Void) {
        guard !closed, isPage(web.url), !web.isLoading else { return completion(false) }
        web.evaluateJavaScript("Boolean(window.sgsScorebookReady?.())") { result, _ in
            completion(result as? Bool ?? false)
        }
    }

    func updateStatus(_ completion: @escaping (String) -> Void) {
        guard !closed, isPage(web.url), !web.isLoading else { return completion("loading") }
        web.evaluateJavaScript("window.sgsUpdateStatus?.()") { result, _ in
            completion(result as? String ?? "loading")
        }
    }

    func windowWillClose(_ notification: Notification) {
        closed = true
        web.configuration.userContentController.removeScriptMessageHandler(forName: "sgs", contentWorld: .page)
        web.stopLoading()
        launcher.closed(self)
    }

    private func isPage(_ url: URL?) -> Bool {
        guard let url = url, url.isFileURL, (url.host ?? "").isEmpty else { return false }
        return url.standardizedFileURL.path == launcher.index.standardizedFileURL.path
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let accepted = navigationAction.targetFrame?.isMainFrame == true && isPage(navigationAction.request.url)
        decisionHandler(accepted ? .allow : .cancel)
    }

    private func cannotLoad() {
        guard !loadAlert, !closed else { return }
        loadAlert = true
        let alert = NSAlert()
        alert.messageText = "积分板页面无法显示"
        alert.informativeText = "请尝试重新加载，或退出后再打开应用。"
        alert.addButton(withTitle: "重新加载")
        alert.addButton(withTitle: "关闭窗口")
        alert.beginSheetModal(for: window) { result in
            self.loadAlert = false
            if result == .alertFirstButtonReturn { self.load() } else { self.window.close() }
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { cannotLoad() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { cannotLoad() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { cannotLoad() }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let reply: (Message) -> Void = { replyHandler($0, nil) }
        guard !closed, message.frameInfo.isMainFrame, message.webView === web, isPage(web.url),
              isPage(message.frameInfo.request.url),
              let request = message.body as? Message, let path = request["path"] as? String else {
            return reply(failure("请重新打开积分板页面。", 403))
        }
        let body = request["body"] as? Message
        if secret != nil && !["read", "write", "native/copy"].contains(path) && !path.hasPrefix("read?") {
            return reply(failure("此操作仅限负责人。", 403))
        }
        switch path {
        case "native/club-available":
            reply(["ok": true, "data": ["available": ClubIdentity.current() != nil]])
        case "native/club-identity":
            guard let code = ClubIdentity.current() else {
                return reply(failure("这台 Mac 没有可用的负责人凭证。请使用社团邀请码加入。", 403))
            }
            reply(["ok": true, "data": ["code": code]])
        case "native/club-open":
            guard Set(request.keys) == ["path", "body"], let url = ClubIdentity.joinURL(body) else {
                return reply(failure("请使用有效的记分员或观众邀请码。", 400))
            }
            guard ClubIdentity.current() != nil else {
                return reply(failure("只有已验证的负责人可以从这里打开邀请链接。", 403))
            }
            #if SGS_OFFLINE_TEST
            reply(done(false))
            #else
            reply(done(NSWorkspace.shared.open(url)))
            #endif
        case "native/releases":
            #if SGS_OFFLINE_TEST
            reply(done(false))
            #else
            let releases = URL(string: "https://github.com/RRRobinnnn/sgs-guandan/releases/latest")!
            reply(done(NSWorkspace.shared.open(releases)))
            #endif
        case "native/copy":
            guard let text = body?["text"] as? String else { return reply(failure("没有可复制的内容。", 400)) }
            NSPasteboard.general.clearContents()
            reply(done(NSPasteboard.general.setString(text, forType: .string)))
        case "native/phone":
            guard let key = body?["key"] as? String, (12...128).contains(key.utf8.count),
                  key.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0)
                      || (97...122).contains($0) || $0 == 45 || $0 == 95 }) else {
                return reply(failure("桌号链接已失效，请重新开桌或获取链接。", 400))
            }
            launcher.openPhone(key)
            reply(done(true))
        case "native/award-art":
            guard let image = artwork("medals.jpg") else { return reply(failure("请重新打开颁奖台。", 400)) }
            reply(["ok": true, "data": ["base64": image]])
        case "native/match-art":
            guard let background = artwork("afternoon.jpg"), let board = artwork("score-16.webp") else {
                return reply(failure("请重新打开纪念照。", 400))
            }
            reply(["ok": true, "data": ["background": background, "board": board]])
        case "native/save":
            save(body, reply)
        case "native/print":
            let info = NSPrintInfo.shared.copy() as! NSPrintInfo
            info.horizontalPagination = .fit
            info.verticalPagination = .automatic
            info.isVerticallyCentered = false
            let operation = web.printOperation(with: info)
            operation.showsPrintPanel = true
            reply(done(operation.run()))
        case "native/ai-settings":
            guard let settings = aiSettings else { return reply(failure("此操作仅限负责人。", 403)) }
            reply(settings.handle(body ?? [:]))
        case "native/ai-check":
            guard let settings = aiSettings else { return reply(failure("此操作仅限负责人。", 403)) }
            guard let body = body, Set(body.keys) == ["provider", "model", "key"] else {
                return reply(failure("验证连接只需服务商、模型和 API Key。", 400))
            }
            do {
                ServiceCheck.verify(try settings.resolve(body), completion: reply)
            } catch {
                reply(failure("请检查 API 设置，确认所选服务商已有对应密钥。", 400))
            }
        case "native/ai":
            guard let settings = aiSettings else { return reply(failure("此操作仅限负责人。", 403)) }
            do {
                AIClient.generate(try settings.resolve(body ?? [:]), completion: reply)
            } catch {
                reply(failure("请检查 API 设置，确认所选服务商已有对应密钥。", 400))
            }
        default:
            guard !path.hasPrefix("native/") else { return reply(failure("未找到这个操作。", 404)) }
            launcher.service.send(path: path, body: body, secret: secret, reply: reply)
        }
    }

    private func done(_ result: Bool) -> Message { ["ok": true, "data": ["done": result]] }

    static func regularFile(_ url: URL, limit: Int) -> Bool {
        guard url.isFileURL,
              let details = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
              details.isRegularFile == true, details.isSymbolicLink != true, let size = details.fileSize
        else { return false }
        return size > 0 && size <= limit
    }

    // Drawing a file URL into WKWebView taints the canvas. Only the three bundled assets
    // named by the native handlers are made available as data URLs.
    private func artwork(_ name: String) -> String? {
        let url = launcher.index.deletingLastPathComponent().appendingPathComponent(name)
        guard Self.regularFile(url, limit: 4_000_000), let bytes = try? Data(contentsOf: url),
              bytes.count <= 4_000_000 else { return nil }
        return bytes.base64EncodedString()
    }

    private func save(_ body: Message?, _ reply: @escaping (Message) -> Void) {
        guard let name = body?["name"] as? String, name == (name as NSString).lastPathComponent,
              !name.hasPrefix("."), name.rangeOfCharacter(from: .controlCharacters) == nil,
              let limit = Self.limits[(name as NSString).pathExtension.lowercased()],
              let type = UTType(filenameExtension: (name as NSString).pathExtension),
              let base64 = body?["base64"] as? String else {
            return reply(failure("导出内容无效，请重新生成。", 400))
        }
        guard base64.utf8.count <= (limit + 2) / 3 * 4 else {
            return reply(failure("文件过大，请缩小导出范围，或打开数据文件夹备份。", 413))
        }
        guard let bytes = Data(base64Encoded: base64), !bytes.isEmpty, bytes.count <= limit else {
            return reply(failure("导出内容无效，请重新生成。", 400))
        }
        if type == .png {
            guard bytes.count > 32, bytes.starts(with:[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]) else {
                return reply(failure("海报内容无效，请重新生成。", 400))
            }
        }
        if name.lowercased().hasSuffix(".xlsx") && !bytes.starts(with: [80,75,3,4]) {
            return reply(failure("Excel 内容无效，请重新生成。", 400))
        }
        #if SGS_OFFLINE_TEST
        return reply(done(captureExport?(name, bytes) ?? false))
        #else
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.allowedContentTypes = [type]
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return reply(self.done(false)) }
            do {
                try bytes.write(to: url, options: .atomic)
                reply(self.done(true))
            } catch { reply(failure("无法保存文件。请检查目标文件夹权限，或改存到其他位置。", 500)) }
        }
        #endif
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard !closed, secret == nil, webView === web, frame.isMainFrame, isPage(frame.request.url),
              isPage(web.url) else { return completionHandler(nil) }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = false
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let url = panel.url else { return completionHandler(nil) }
            guard url.pathExtension.lowercased() == "json",
                  Self.regularFile(url, limit: Self.limits["json"]!) else {
                completionHandler(nil)
                let alert = NSAlert()
                alert.messageText = "请选择 24 MB 以内的 JSON 积分册备份文件。"
                alert.beginSheetModal(for: self.window)
                return
            }
            completionHandler([url])
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "知道了")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消").keyEquivalent = "\u{1b}"
        alert.beginSheetModal(for: window) { response in completionHandler(response == .alertFirstButtonReturn) }
    }
}
