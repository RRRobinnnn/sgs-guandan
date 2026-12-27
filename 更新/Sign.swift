import Foundation
import CryptoKit

@main
struct SignRelease {
    private struct Package: Decodable { let version: String }
    static func main() {
        do {
            let args = CommandLine.arguments
            guard args.count == 3, ["sign","verify"].contains(args[1]) else {
                print("用法  sgs-release sign|verify 发行文件目录")
                exit(2)
            }
            let dir = URL(fileURLWithPath: args[2], isDirectory: true)
            let publicKey = try SGSRelease.key(at: URL(fileURLWithPath:"更新/public-key.txt"))
            let package = try JSONDecoder().decode(Package.self, from: Data(contentsOf: URL(fileURLWithPath:"package.json")))
            _ = try SGSRelease.parts(package.version)
            let mac = dir.appendingPathComponent("SGS-Guandan-\(package.version)-macOS.dmg")
            let windows = dir.appendingPathComponent("SGS-Guandan-Windows-x64.exe")
            let feed = dir.appendingPathComponent("sgs-update.json")
            let sums = dir.appendingPathComponent("SHA256SUMS.txt")
            let notes = try String(contentsOfFile:"更新/notes.txt",encoding:.utf8)
                .replacingOccurrences(of:"\r\n",with:"\n").trimmingCharacters(in:.whitespacesAndNewlines)
            for file in [mac,windows] {
                let v = try file.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey])
                guard v.isRegularFile == true, v.isSymbolicLink != true else { throw UpdateIssue.mismatch }
            }
            let release = SGSRelease(schema:1, product:"sgs-guandan", version:package.version, notes:notes,
                                     macos:try .scan(mac), windows:try .scan(windows))
            try release.validate()
            if args[1] == "sign" {
                let key = try ReleaseKey.read()
                guard key.publicKey.x963Representation == publicKey else { throw ReleaseKey.Failure.mismatch }
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.sortedKeys,.withoutEscapingSlashes]
                let raw = try encoder.encode(release)
                let signed = UpdateEnvelope(payload:raw, signature:try key.signature(for:raw).rawRepresentation)
                let result = try encoder.encode(signed)
                guard try SGSRelease.verified(result, key:publicKey) == release else { throw UpdateIssue.invalid }
                guard !FileManager.default.fileExists(atPath:sums.path) else { throw ReleaseKey.Failure.unsafe }
                try result.write(to:feed,options:.withoutOverwriting)
            }
            guard try SGSRelease.verified(Data(contentsOf:feed),key:publicKey) == release else { throw UpdateIssue.mismatch }
            let list = "\(release.macos.sha256)  \(mac.lastPathComponent)\n" +
                       "\(release.windows.sha256)  \(windows.lastPathComponent)\n" +
                       "\(try SGSRelease.Asset.scan(feed).sha256)  \(feed.lastPathComponent)\n"
            if args[1] == "sign" { try Data(list.utf8).write(to:sums,options:.withoutOverwriting) }
            guard try String(contentsOf:sums,encoding:.utf8) == list else { throw UpdateIssue.mismatch }
            print("PASS \(release.version) • P-256 signature • macOS DMG + Windows x64 EXE • SHA256SUMS")
        } catch {
            fputs(error.localizedDescription + "\n",stderr)
            exit(1)
        }
    }
}
