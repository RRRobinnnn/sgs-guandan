import AppKit
import WebKit
import Darwin
#if !SGS_OFFLINE_TEST
#error("Only build this test with SGS_OFFLINE_TEST.")
#endif

let productName = "SGS isolated test"
let root = URL(fileURLWithPath:CommandLine.arguments[1], isDirectory:true)

func check(_ condition: Bool, _ name: String) {
    if !condition { print("Failed:", name); exit(3) }
}

func verifyFiles() throws {
    check(ClubIdentity.current() == nil, "no default credential in test")
    let fm = FileManager.default
    let dir = root.appendingPathComponent("SGSGuandan/Online", isDirectory:true)
    let file = dir.appendingPathComponent("owner.access")
    try fm.createDirectory(at:dir, withIntermediateDirectories:true)
    ClubIdentity.testSupport = root
    check(ClubIdentity.current() == nil, "missing")
    func put(_ text: String, mode: mode_t = 0o600) throws {
        try Data(text.utf8).write(to:file, options:.atomic)
        check(chmod(file.path, mode) == 0, "fixture mode")
    }
    let owner = "SGS-OWNER-" + String(repeating:"abc-XYZ_42", count:4)
    let edit = "sgse-" + String(repeating:"19af", count:8)
    for code in [edit, "sgsv-" + String(repeating:"0", count:32)] {
        check(ClubIdentity.joinURL(["code":code])?.absoluteString ==
              "https://sgs-guandan-league.vastolive25.chatgpt.site/#join=" + code, "fixed join URL")
    }
    for code in [owner, edit.uppercased(), edit+"\n", edit+"f", String(edit.dropLast()),
                 "sgse-"+String(repeating:"G",count:32), "sgsx-"+String(repeating:"a",count:32)] {
        check(ClubIdentity.joinURL(["code":code]) == nil, "reject invalid invite")
    }
    check(ClubIdentity.joinURL(["code":edit,"url":"ignored"]) == nil, "reject extra fields")
    for sample in [owner, owner + "\n", owner + "\r\n", owner + String(repeating:"A", count:56)] {
        try put(sample)
        check(ClubIdentity.current() == sample.trimmingCharacters(in:.newlines), "valid synthetic credential")
    }
    for sample in [String(owner.dropLast()), owner + String(repeating:"x",count:57),
                   owner + "\n\n", owner + "\0", owner + " ", owner + "/",
                   owner + "é", owner.lowercased(), owner + "\nfoo", owner + "\r"] {
        try put(sample)
        check(ClubIdentity.current() == nil, "syntax")
    }
    for mode:mode_t in [0o400, 0o640, 0o644, 0o666, 0o700] {
        try put(owner, mode:mode)
        check(ClubIdentity.current() == nil, "reject wrong mode")
    }
    try put(owner)
    let other = dir.appendingPathComponent("other")
    try fm.moveItem(at:file,to:other)
    try fm.createSymbolicLink(at:file,withDestinationURL:other)
    check(ClubIdentity.current() == nil, "symlink")
    try fm.removeItem(at:file)
    try fm.linkItem(at:other,to:file)
    check(ClubIdentity.current() == nil, "hard link")
    try fm.removeItem(at:file)
    check(mkfifo(file.path, 0o600) == 0, "create fifo")
    check(ClubIdentity.current() == nil, "reject fifo without blocking")
    try fm.removeItem(at:file)
    try fm.moveItem(at:other,to:file)
    print("Owner file checks passed.")
}

@MainActor final class Launcher: NSObject, NSApplicationDelegate {
    let index = root.appendingPathComponent("index.html")
    let service = LocalService(script:root.appendingPathComponent("missing.py"),dataDirectory:root)
    var boards = [Board]()
    func openPhone(_ key:String) { exit(9) }
    func closed(_ board: Board) {}
    func applicationDidFinishLaunching(_ note:Notification) {
        DispatchQueue.main.asyncAfter(deadline:.now()+25){ exit(7) }
        Task {
            do {
                try Data("<!doctype html><title>fixture</title>".utf8).write(to:index, options:.withoutOverwriting)
                for mobile in [false,true] {
                    let board = Board(launcher:self, secret:mobile ? String(repeating:"q", count:32) : nil)
                    boards.append(board)
                    let web = board.window.contentView!.subviews.compactMap { $0 as? WKWebView }.first!
                    for _ in 0..<100 {
                        if !web.isLoading && web.url == index { break }
                        try await Task.sleep(nanoseconds:50_000_000)
                    }
                    let code = """
                        const api = (path,body={}) => window.webkit.messageHandlers.sgs.postMessage({path,body});
                        const exists = await api('native/club-available');
                        const access = await api('native/club-identity');
                        const release = await api('native/releases');
                        const joined = await api('native/club-open',{code:'sgse-'+'a'.repeat(32)});
                        const denied = await api('native/club-open',{code:'SGS-OWNER-'+'a'.repeat(64)});
                        if (window.SGSDevice==='phone') {
                            const save = await api('native/save',{name:'phone.json',base64:'e30='});
                            const art = await api('native/award-art'), match = await api('native/match-art');
                            const config = await api('native/ai-settings',{op:'status'});
                            return [exists,access,release,joined,denied,save,art,match,config]
                                .every(r=>!r.ok && r.status===403 && !r.data);
                        }
                        return exists.ok && exists.data.available && !exists.data.code &&
                            access.ok && access.data.code==='SGS-OWNER-'+'abc-XYZ_42'.repeat(4) &&
                            joined.ok && joined.data.done===false && !denied.ok && denied.status===400 &&
                            release.ok && release.data.done===false;
                        """
                    let result: Any? = try await withCheckedThrowingContinuation { continuation in
                        web.callAsyncJavaScript(code,arguments:[:],in:nil,in:.page) { result in
                            continuation.resume(with:result)
                        }
                    }
                    check(result as? Bool == true, mobile ? "deny phone" : "allow desktop")
                    if !mobile {
                        ClubIdentity.testSupport = nil
                        let denied: Any? = try await withCheckedThrowingContinuation { continuation in
                            web.callAsyncJavaScript("""
                                const r=await window.webkit.messageHandlers.sgs.postMessage({
                                    path:'native/club-open',body:{code:'sgsv-'+'0'.repeat(32)}
                                });
                                return !r.ok && r.status===403;
                                """, arguments:[:], in:nil, in:.page) { continuation.resume(with:$0) }
                        }
                        check(denied as? Bool == true, "deny join on unprovisioned desktop")
                        ClubIdentity.testSupport = root
                    }
                }
                print("Hidden WebKit desktop and phone checks passed.")
                exit(0)
            } catch {
                print("Hidden WebKit fixture could not complete.")
                exit(4)
            }
        }
    }
}

try verifyFiles()
if CommandLine.arguments.contains("--files-only") { exit(0) }
let app = NSApplication.shared
let launcher = MainActor.assumeIsolated { Launcher() }
app.setActivationPolicy(.prohibited)
app.delegate = launcher
app.run()
