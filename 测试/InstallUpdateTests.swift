import AppKit
import Darwin

@main
struct InstallUpdateTests {
    static func main() throws {
        let arguments = Array(CommandLine.arguments.dropFirst())
        if arguments == ["--sgs-install-update"] { exit(InstallUpdate.runHelper()) }
        let current = Bundle.main.bundleURL
        let base = current.deletingLastPathComponent()
        let mode = Bundle.main.object(forInfoDictionaryKey: "SGSFixture") as! String
        guard Bundle.main.bundleIdentifier == "local.sgs.guandan.install.fixture" else { exit(55) }
        if arguments.first == "--sgs-update-started" || arguments.first == "--sgs-update-failed" {
            if mode == "crash" { exit(31) }
            InstallUpdate.markReady()
            try mode.write(to: base.appendingPathComponent("launched"), atomically: true, encoding: .utf8)
            sleep(1)
            return
        }
        guard arguments.count == 4 else { exit(54) }
        let action = arguments[0]
        let image = URL(fileURLWithPath: arguments[1])
        let original = try Data(contentsOf: current.appendingPathComponent("Contents/Info.plist"))
        let staged: URL
        do {
            staged = try InstallUpdate.prepare(dmg: image, version: arguments[2], sha256: arguments[3], current: current)
        } catch {
            if action == "refuse" {
                precondition(error.localizedDescription.contains("更新包的版本、签名或内容不符"))
                let unchanged = try Data(contentsOf: current.appendingPathComponent("Contents/Info.plist"))
                precondition(unchanged == original)
                print("refused:", error.localizedDescription)
                return
            }
            fputs("prepare failed: \(error.localizedDescription)\n", stderr)
            exit(32)
        }
        if action == "refuse" { fatalError("accepted incorrect package") }
        if action == "discard" {
            InstallUpdate.discard(staged: current)
            precondition(FileManager.default.fileExists(atPath: current.path))
            InstallUpdate.discard(staged: staged)
            precondition(!FileManager.default.fileExists(atPath: staged.path))
            return
        }
        if action == "busy" {
            let fd = open(current.path, O_RDONLY | O_DIRECTORY)
            precondition(fd >= 0 && flock(fd, LOCK_EX | LOCK_NB) == 0)
            defer { close(fd) }
            do {
                try InstallUpdate.schedule(staged: staged, current: current)
                fatalError("accepted concurrent replacement")
            } catch {
                InstallUpdate.discard(staged: staged)
                print("refused:", error.localizedDescription)
            }
            return
        }
        do { try InstallUpdate.schedule(staged: staged, current: current) }
        catch {
            fputs("schedule failed: \(error.localizedDescription)\n", stderr)
            exit(33)
        }
        if action == "tamper" {
            try "corrupted".write(to: staged.appendingPathComponent("Contents/Resources/asset.txt"),
                                  atomically: true, encoding: .utf8)
        }
        usleep(250_000)
        let unchanged = try Data(contentsOf: current.appendingPathComponent("Contents/Info.plist"))
        precondition(unchanged == original, "helper replaced running application")
    }
}
