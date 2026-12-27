import Foundation
import CryptoKit
import Darwin

// Developer tool only. No signing key, key path or signing code is bundled in the apps.
enum ReleaseKey {
    enum Failure: LocalizedError {
        case unavailable, unsafe, mismatch
        var errorDescription: String? {
            switch self {
            case .unavailable: return "找不到本机发布签名文件。请从受控备份恢复原签名文件。"
            case .unsafe: return "签名文件或目录不安全，或已有同名文件。拒绝覆盖。"
            case .mismatch: return "本机签名身份和应用内的公钥不匹配。"
            }
        }
    }
    private static var folder: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("SGSReleaseSigning", isDirectory: true)
    }
    private static var file: URL { folder.appendingPathComponent("release-p256.key") }
    private static func checkedFolder() throws {
        var st = stat()
        guard lstat(folder.path, &st) == 0, st.st_uid == geteuid(), st.st_mode & S_IFMT == S_IFDIR,
              st.st_mode & 0o077 == 0 else { throw Failure.unsafe }
    }
    static func initialize(publicFile: URL) throws {
        guard !FileManager.default.fileExists(atPath: publicFile.path) else { throw Failure.unsafe }
        if mkdir(folder.path, 0o700) != 0 && errno != EEXIST { throw Failure.unsafe }
        try checkedFolder()
        var st = stat()
        if lstat(file.path, &st) != 0 && errno == ENOENT {
            let data = P256.Signing.PrivateKey().rawRepresentation
            let fd = open(file.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
            guard fd >= 0 else { throw Failure.unsafe }
            defer { close(fd) }
            guard data.withUnsafeBytes({ Darwin.write(fd,$0.baseAddress!,data.count) }) == data.count,
                  fsync(fd) == 0 else { throw Failure.unsafe }
        }
        let key = try read()
        let line = key.publicKey.x963Representation.base64EncodedString() + "\n"
        try Data(line.utf8).write(to: publicFile, options: .withoutOverwriting)
    }
    static func read() throws -> P256.Signing.PrivateKey {
        try checkedFolder()
        let fd = open(file.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
        guard fd >= 0 else { throw Failure.unavailable }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var st = stat()
        guard fstat(fd, &st) == 0, st.st_uid == geteuid(), st.st_mode & S_IFMT == S_IFREG,
              st.st_mode & 0o077 == 0, st.st_size == 32, st.st_nlink == 1,
              let data = try handle.read(upToCount: 32), data.count == 32 else { throw Failure.unsafe }
        return try P256.Signing.PrivateKey(rawRepresentation: data)
    }
}
