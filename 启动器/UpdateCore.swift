import Foundation
import CryptoKit

enum UpdateIssue: LocalizedError {
    case invalid, signature, version, blocked, mismatch, server, space
    var errorDescription: String? {
        switch self {
        case .invalid: return "更新说明的格式不正确。已停止本次更新。"
        case .signature: return "无法验证发布签名，已拒绝这份更新。"
        case .version: return "无法确认版本号。请从项目发布页获取完整安装包。"
        case .blocked: return "下载地址不属于本项目的 GitHub 发布渠道，已停止连接。"
        case .mismatch: return "文件不完整或与发布签名不符。请重新检查更新。"
        case .server: return "无法从 GitHub 获取更新。请检查网络连接，稍后重试。"
        case .space: return "可用空间不足。请留出至少 500 MB 再更新。"
        }
    }
}

struct UpdateEnvelope: Codable {
    let payload: Data
    let signature: Data
}

struct SGSRelease: Codable, Equatable {
    struct Asset: Codable, Equatable {
        let size: Int
        let sha256: String

        func validate() throws {
            guard (1...SGSRelease.maxAsset).contains(size), sha256.utf8.count == 64,
                  sha256.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
            else { throw UpdateIssue.invalid }
        }
        static func scan(_ url: URL) throws -> Asset {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            var hash = SHA256()
            var size = 0
            while let data = try handle.read(upToCount: 1024*1024), !data.isEmpty {
                size += data.count
                guard size <= SGSRelease.maxAsset else { throw UpdateIssue.mismatch }
                hash.update(data: data)
            }
            let asset = Asset(size: size, sha256: hash.finalize().map { String(format: "%02x", $0) }.joined())
            try asset.validate()
            return asset
        }
    }

    static let maxEnvelope = 32 * 1024
    static let maxAsset = 256 * 1024 * 1024
    static let releases = URL(string: "https://github.com/RRRobinnnn/sgs-guandan/releases")!
    static let feed = releases.appendingPathComponent("latest/download/sgs-update.json")
    let schema: Int
    let product: String
    let version: String
    let notes: String
    let macos: Asset
    let windows: Asset

    var macFile: String { "SGS-Guandan-\(version)-macOS.dmg" }
    var macURL: URL { Self.releases.appendingPathComponent("download/v\(version)/\(macFile)") }

    static func parts(_ version: String) throws -> [Int] {
        let parts = version.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { throw UpdateIssue.version }
        return try parts.map {
            guard (1...6).contains($0.utf8.count), let n = Int($0), n >= 0,
                  String(n) == $0 else { throw UpdateIssue.version }
            return n
        }
    }
    func newer(than installed: String) throws -> Bool {
        try Self.parts(installed).lexicographicallyPrecedes(Self.parts(version))
    }
    func validate() throws {
        guard schema == 1, product == "sgs-guandan",
              (1...1200).contains(notes.unicodeScalars.count),
              !notes.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !notes.unicodeScalars.contains(where: { u in
                  switch u.value {
                  case 10: return false
                  case 0...31,127...159,0x061c,0x200e...0x200f,0x202a...0x202e,0x2066...0x2069: return true
                  default: return false
                  }
              }) else { throw UpdateIssue.invalid }
        _ = try Self.parts(version)
        try macos.validate()
        try windows.validate()
    }

    // Authenticate the original bytes before parsing any version, URL component or user-visible note.
    static func verified(_ bytes: Data, key: Data) throws -> SGSRelease {
        guard bytes.count <= maxEnvelope,
              let envelope = try? JSONDecoder().decode(UpdateEnvelope.self, from: bytes),
              let identity = try? P256.Signing.PublicKey(x963Representation: key),
              let signature = try? P256.Signing.ECDSASignature(rawRepresentation: envelope.signature),
              identity.isValidSignature(signature, for: envelope.payload) else { throw UpdateIssue.signature }
        guard let release = try? JSONDecoder().decode(SGSRelease.self, from: envelope.payload)
            else { throw UpdateIssue.invalid }
        try release.validate()
        return release
    }

    static func key(at file: URL) throws -> Data {
        let value = try String(contentsOf: file, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let key = Data(base64Encoded: value), key.count == 65, key.first == 4
            else { throw UpdateIssue.signature }
        return key
    }
}
