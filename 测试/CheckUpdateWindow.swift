import AppKit
import CryptoKit

#if !SGS_UPDATE_TEST || !SGS_INSTALL_FIXTURE
#error("Use isolated update fixtures only.")
#endif

private let base = Bundle.main.bundleURL.deletingLastPathComponent()

// The test links the production menu, update controller, downloader and installer.
// This transport serves two fixed local fixtures and never makes a network connection.
final class FixtureResponse: URLProtocol {
    private static let lock = NSLock()
    private static var reads = 0, attempts = 0
    static var counts: (Int,Int) { lock.lock(); defer { lock.unlock() }; return (reads,attempts) }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { exit(81) }
        let index = url == SGSRelease.feed
        if !index && url.lastPathComponent != "SGS-Guandan-1.1.0-macOS.dmg" { exit(82) }
        Self.lock.lock()
        if index { Self.reads += 1 } else { Self.attempts += 1 }
        let attempt = Self.attempts
        let requestNumber = Self.reads
        Self.lock.unlock()
        let source = base.appendingPathComponent(index ? "signed.json" : "fixture.dmg")
        let bytes = try! Data(contentsOf:source)
        let http = HTTPURLResponse(url:url,statusCode:200,httpVersion:"HTTP/1.1",headerFields:["Content-Length":String(bytes.count)])!
        client?.urlProtocol(self,didReceive:http,cacheStoragePolicy:.notAllowed)
        if !index && attempt == 1 { usleep(1_500_000) }
        if index && requestNumber == 3 { usleep(900_000) }
        client?.urlProtocol(self,didLoad:bytes)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

@MainActor
final class Launcher: NSObject, NSApplicationDelegate {
    var updateWindow: NSWindow?
    private lazy var updates = DesktopUpdates(host:self)
    private let menu = NSMenu()
    private var state = "pending"
    private var step = 0
    private var last = Date()
    private var timer: Timer?
    func inspectUpdateSession(_ done: @escaping (String)->Void) { done(state) }
    func scorebookReady(_ done: @escaping (Bool)->Void) { done(state == "ready") }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let window = NSWindow(contentRect:NSRect(x:0,y:0,width:820,height:630),
                              styleMask:[.titled,.closable],backing:.buffered,defer:false)
        window.alphaValue = 0
        window.isReleasedWhenClosed = false
        window.ignoresMouseEvents = true
        window.orderBack(nil)
        updateWindow = window
        updates.addMenuItems(to:menu)
        updates.start()
        timer = Timer.scheduledTimer(timeInterval:0.12,target:self,selector:#selector(next),userInfo:nil,repeats:true)
    }
    private func buttons(_ view: NSView) -> [NSButton] {
        (view as? NSButton).map { [$0] } ?? view.subviews.flatMap { buttons($0) }
    }
    private func advance(_ info:String) {
        step += 1
        last = Date()
        print("step",step,info)
        fflush(stdout)
    }
    @objc private func next() {
        let duration = Date().timeIntervalSince(last)
        let visible = updateWindow?.attachedSheet?.contentView.map(buttons) ?? []
        let labels = visible.map { $0.title }
        if duration > 35 { print("fixture timeout",step,labels,menu.items[0].title,FixtureResponse.counts); exit(88) }
        let (reads,downloads) = FixtureResponse.counts
        let click: (String)->Void = { title in
            if let b = visible.first(where: { $0.title == title && $0.isEnabled }) {
                self.advance(title)
                b.performClick(nil)
            }
        }
        guard duration > 0.4 else { return }
        switch step {
        case 0:
            if reads > 0 && menu.items[0].title.contains("1.1.0") {
                precondition(downloads == 0 && visible.isEmpty)
                advance("automatic check, pending result protected")
                menu.performActionForItem(at:0)
            }
        case 1: click("好")
        case 2:
            if visible.isEmpty { state = "ready"; advance("manual recheck"); menu.performActionForItem(at:0) }
        case 3: click("稍后")
        case 4:
            if visible.isEmpty {
                precondition(downloads == 0)
                advance("deferred without download")
                menu.performActionForItem(at:0)
            }
        case 5: click("立即更新")
        case 6: if downloads == 1 { click("取消下载") }
        case 7:
            if visible.isEmpty && duration > 2 {
                precondition(downloads == 1 && !updates.installing)
                advance("cancelled and still usable")
                menu.performActionForItem(at:0)
            }
        case 8: click("立即更新")
        default:
            if labels.contains("查看发布页") { print("Unexpected error after download"); exit(89) }
        }
    }
}

@main
struct CheckUpdateWindow {
    @MainActor static func main() throws {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.first == "create", args.count == 2 {
            let folder = URL(fileURLWithPath:args[1])
            let key = P256.Signing.PrivateKey()
            let asset = try SGSRelease.Asset.scan(folder.appendingPathComponent("fixture.dmg"))
            let release = SGSRelease(schema:1,product:"sgs-guandan",version:"1.1.0",notes:"自动更新隔离演练",macos:asset,windows:asset)
            let payload = try JSONEncoder().encode(release)
            let signed = UpdateEnvelope(payload:payload,signature:try key.signature(for:payload).rawRepresentation)
            try JSONEncoder().encode(signed).write(to:folder.appendingPathComponent("signed.json"),options:.withoutOverwriting)
            try key.publicKey.x963Representation.base64EncodedData().write(to:folder.appendingPathComponent("public-key.txt"),options:.withoutOverwriting)
            return
        }
        guard Bundle.main.bundleIdentifier == "local.sgs.guandan.install.fixture" else { exit(70) }
        if args == ["--sgs-install-update"] { exit(InstallUpdate.runHelper()) }
        if args.first == "--sgs-update-started" {
            guard Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String == "1.1.0" else { exit(84) }
            InstallUpdate.markReady()
            try Data("1.1.0".utf8).write(to:base.appendingPathComponent("new-version"))
            sleep(1)
            return
        }
        if args.first == "--sgs-update-failed" { exit(86) }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let fixture = Launcher()
        app.delegate = fixture
        withExtendedLifetime(fixture) { app.run() }
    }
}
