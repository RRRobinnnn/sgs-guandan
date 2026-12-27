import AppKit
import CryptoKit
import Darwin

/// Only the native updater creates a Ticket. Never accept an install path, URL or command from the web UI.
enum InstallUpdate {
    #if SGS_INSTALL_FIXTURE
    private static let identifier = "local.sgs.guandan.install.fixture"
    #else
    private static let identifier = "local.sgs.guandan.scoreboard.preview"
    #endif
    private static let name = "SGS 掼蛋积分板.app"
    private static let fm = FileManager.default
    private static let lock = NSLock()
    private static var tickets: [String: Ticket] = [:]
    private struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }
    private static let invalid = Failure("更新包的版本、签名或内容不符，已停止安装。")
    private static let location = Failure("请先将积分板移出磁盘映像，放到你有写入权限的“应用程序”文件夹，再检查更新。")
    private static let busy = Failure("积分板正被使用或文件已变化，请关闭其他实例后重试。")

    private struct FileID: Codable, Equatable {
        let device: dev_t
        let inode: ino_t
        init(_ path: URL, directory: Bool = true, privateFolder: Bool = false) throws {
            var info = stat()
            guard lstat(path.path, &info) == 0,
                  (info.st_mode & S_IFMT) == (directory ? S_IFDIR : S_IFREG),
                  !privateFolder || (info.st_uid == getuid() && info.st_mode & 0o077 == 0)
            else { throw busy }
            device = info.st_dev
            inode = info.st_ino
        }
    }
    private struct Ticket: Codable {
        let uuid: UUID
        let parent: pid_t
        let old, new, folder: FileID
        let version, executableHash, originalHash: String
        func directory(_ app: URL) -> URL {
            app.deletingLastPathComponent().appendingPathComponent(".sgs-update-" + uuid.uuidString, isDirectory: true)
        }
        func staged(_ app: URL) -> URL { directory(app).appendingPathComponent(name, isDirectory: true) }
        func check(_ app: URL, swapped: Bool = false) throws {
            guard try FileID(directory(app), privateFolder: true) == folder,
                  try FileID(app) == (swapped ? new : old),
                  try FileID(staged(app)) == (swapped ? old : new) else { throw busy }
        }
    }
    private static func run(_ tool: String, _ arguments: [String]) throws {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: tool)
        task.arguments = arguments
        task.standardInput = FileHandle.nullDevice
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        try task.run()
        task.waitUntilExit()
        if task.terminationStatus != 0 { throw invalid }
    }
    private static func hash(_ url: URL) throws -> String {
        _ = try FileID(url, directory: false)
        let stream = try FileHandle(forReadingFrom: url)
        defer { try? stream.close() }
        var hash = SHA256()
        while let bytes = try stream.read(upToCount: 1024 * 1024), !bytes.isEmpty { hash.update(data: bytes) }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }
    private static func version(_ app: URL) throws -> String {
        _ = try FileID(app)
        let path = app.appendingPathComponent("Contents/Info.plist")
        _ = try FileID(path, directory: false)
        guard let info = try PropertyListSerialization.propertyList(from: Data(contentsOf: path), format: nil) as? [String: Any],
              info["CFBundleIdentifier"] as? String == identifier, info["CFBundleExecutable"] as? String == "SGS",
              info["CFBundlePackageType"] as? String == "APPL",
              let number = info["CFBundleShortVersionString"] as? String,
              number.range(of: #"^[0-9]{1,9}(\.[0-9]{1,9}){2}$"#, options: .regularExpression) != nil
        else { throw invalid }
        return number
    }
    private static func verify(_ app: URL, expected: String) throws -> String {
        // A Foundation enumerator stopped at a symlink can retain an open directory on the DMG.
        try autoreleasepool {
            var unreadable = false
            guard try version(app) == expected, let items = fm.enumerator(at: app, includingPropertiesForKeys: nil,
                    errorHandler: { _, _ in unreadable = true; return false }) else { throw invalid }
            while let item = items.nextObject() as? URL {
                var record = stat()
                guard lstat(item.path, &record) == 0,
                      (record.st_mode & S_IFMT) == S_IFDIR || (record.st_mode & S_IFMT) == S_IFREG
                else { throw invalid }
            }
            guard !unreadable else { throw invalid }
        }
        try run("/usr/bin/codesign", ["--verify", "--strict", "--deep", "--all-architectures", app.path])
        let binary = app.appendingPathComponent("Contents/MacOS/SGS")
        guard fm.isExecutableFile(atPath: binary.path) else { throw invalid }
        return try hash(binary)
    }
    private static func detach(_ volume: URL) throws {
        for attempt in 0...2 {
            do { try run("/usr/bin/hdiutil", ["detach", volume.path]); return }
            catch {
                if attempt == 2 { throw error }
                usleep(300_000)
            }
        }
    }
    private static func checkLocation(_ app: URL) throws {
        var fs = statfs()
        // Foundation shortens /private/var to /var, which is a symlink on macOS.
        guard let actual = realpath(app.path, nil) else { throw location }
        defer { free(actual) }
        guard app.isFileURL, app.pathExtension == "app",
              app.path == String(cString: actual),
              !app.pathComponents.contains("AppTranslocation"),
              !app.path.hasPrefix("/Volumes/"), statfs(app.path, &fs) == 0, fs.f_flags & UInt32(MNT_RDONLY) == 0,
              fm.isWritableFile(atPath: app.path), fm.isWritableFile(atPath: app.deletingLastPathComponent().path)
        else { throw location }
    }

    static func prepare(dmg: URL, version: String, sha256: String, current: URL) throws -> URL {
        do {
            try checkLocation(current)
            let old = try FileID(current)
            let previous = try self.version(current)
            guard previous.compare(version, options: .numeric) == .orderedAscending else { throw invalid }
            _ = try FileID(dmg, directory: false)
            let id = UUID()
            let folder = current.deletingLastPathComponent().appendingPathComponent(".sgs-update-" + id.uuidString, isDirectory: true)
            guard mkdir(folder.path, 0o700) == 0 else { throw location }
            var keep = false, mounted = false
            let volume = folder.appendingPathComponent("image", isDirectory: true)
            let copy = folder.appendingPathComponent("update.dmg")
            let next = folder.appendingPathComponent(name, isDirectory: true)
            defer {
                // Never recursively remove a path while an image is still mounted under it.
                if mounted { try? detach(volume) }
                if !keep && (!fm.fileExists(atPath: volume.path) || (try? FileID(volume).device) == old.device) {
                    try? fm.removeItem(at: folder)
                }
            }
            let folderID = try FileID(folder, privateFolder: true)
            guard folderID.device == old.device else { throw location }
            try fm.copyItem(at: dmg, to: copy)
            guard try hash(copy) == sha256 else { throw invalid }
            try fm.createDirectory(at: volume, withIntermediateDirectories: false)
            try run("/usr/bin/hdiutil", ["attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", volume.path, copy.path])
            mounted = true
            var fs = statfs()
            guard statfs(volume.path, &fs) == 0, fs.f_flags & UInt32(MNT_RDONLY) != 0,
                  try FileID(volume).device != old.device else { throw invalid }
            let source = volume.appendingPathComponent(name, isDirectory: true)
            let hashInImage = try verify(source, expected: version)
            try run("/usr/bin/ditto", [source.path, next.path])
            try detach(volume)
            mounted = false
            try fm.removeItem(at: copy)
            guard try verify(next, expected: version) == hashInImage else { throw invalid }
            let ticket = Ticket(uuid: id, parent: getpid(), old: old, new: try FileID(next),
                                folder: folderID, version: version, executableHash: hashInImage,
                                originalHash: try hash(current.appendingPathComponent("Contents/MacOS/SGS")))
            try ticket.check(current)
            lock.lock()
            tickets[next.path] = ticket
            lock.unlock()
            keep = true
            return next
        } catch let error as Failure { throw error }
        catch { throw Failure("无法准备更新。请检查可用空间与应用文件夹写入权限。") }
    }

    static func discard(staged: URL) {
        lock.lock()
        let ticket = tickets.removeValue(forKey: staged.path)
        lock.unlock()
        let folder = staged.deletingLastPathComponent()
        if let ticket, (try? FileID(folder, privateFolder: true)) == ticket.folder,
           (try? FileID(staged)) == ticket.new { try? fm.removeItem(at: folder) }
    }

    static func schedule(staged: URL, current: URL) throws {
        try checkLocation(current)
        lock.lock()
        let found = tickets[staged.path]
        lock.unlock()
        guard let ticket = found, ticket.staged(current).path == staged.path,
              Bundle.main.bundleURL.path == current.path, let binary = Bundle.main.executableURL
        else { throw invalid }
        try ticket.check(current)
        let request = Pipe(), reply = Pipe()
        let child = Process()
        child.executableURL = binary
        child.arguments = ["--sgs-install-update"]
        child.standardInput = request
        child.standardOutput = reply
        child.standardError = FileHandle.nullDevice
        do {
            try request.fileHandleForWriting.write(contentsOf: JSONEncoder().encode(ticket))
            try request.fileHandleForWriting.close()
            try child.run()
            let reader = reply.fileHandleForReading
            var fd = pollfd(fd: reader.fileDescriptor, events: Int16(POLLIN), revents: 0)
            guard poll(&fd, 1, 5000) > 0, try reader.read(upToCount: 1) == Data([1]) else { throw busy }
        } catch {
            if child.isRunning { child.terminate() }
            throw busy
        }
        lock.lock()
        tickets.removeValue(forKey: staged.path)
        lock.unlock()
    }

    private static func swap(_ app: URL, _ next: URL) throws {
        guard renamex_np(app.path, next.path, UInt32(RENAME_SWAP | RENAME_NOFOLLOW_ANY)) == 0 else { throw busy }
    }
    private static func launch(_ app: URL, args: [String]) throws -> Process {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        task.arguments = ["-n", "-W", app.path, "--args"] + args
        task.standardInput = FileHandle.nullDevice
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        try task.run()
        return task
    }
    private static func wait(_ seconds: Double, until ready: () -> Bool) -> Bool {
        let deadline = ProcessInfo.processInfo.systemUptime + seconds
        while !ready() && ProcessInfo.processInfo.systemUptime < deadline { usleep(100_000) }
        return ready()
    }
    static func runHelper() -> Int32 {
        let parent = getppid()
        var path = [CChar](repeating: 0, count: 4096), own = path
        guard parent > 1, proc_pidpath(parent, &path, UInt32(path.count)) > 0,
              proc_pidpath(getpid(), &own, UInt32(own.count)) > 0,
              String(cString: path) == String(cString: own),
              let real = realpath(Bundle.main.bundleURL.path, nil) else { return 11 }
        let app = URL(fileURLWithPath: String(cString: real), isDirectory: true)
        free(real)
        guard app.appendingPathComponent("Contents/MacOS/SGS").path == String(cString: own) else { return 11 }
        let handle = open(app.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard handle >= 0 else { return 12 }
        defer { close(handle) }
        guard flock(handle, LOCK_EX | LOCK_NB) == 0 else { return 13 }
        do {
            let ticket = try JSONDecoder().decode(Ticket.self, from: FileHandle.standardInput.readDataToEndOfFile())
            guard ticket.parent == parent else { throw invalid }
            try checkLocation(app)
            try ticket.check(app)
            let next = ticket.staged(app)
            try FileHandle.standardOutput.write(contentsOf: Data([1]))
            guard wait(60, until: { getppid() != parent }) else {
                try ticket.check(app)
                try? fm.removeItem(at: ticket.directory(app))
                return 14
            }
            do {
                try ticket.check(app)
                guard try verify(next, expected: ticket.version) == ticket.executableHash else { throw invalid }
                try ticket.check(app)
                try swap(app, next)
            } catch {
                if try FileID(app) == ticket.old,
                   try verify(app, expected: version(app)) == ticket.originalHash {
                    _ = try? launch(app, args: ["--sgs-update-failed"])
                }
                if (try? ticket.check(app)) != nil { try? fm.removeItem(at: ticket.directory(app)) }
                return 15
            }
            let signal = ticket.directory(app).appendingPathComponent("ready")
            let child = try? launch(app, args: ["--sgs-update-started", ticket.uuid.uuidString])
            let timeout = !wait(60) { fm.fileExists(atPath: signal.path) || child?.isRunning != true }
            try ticket.check(app, swapped: true)
            if fm.fileExists(atPath: signal.path) {
                try? fm.removeItem(at: ticket.directory(app))
                return 0
            }
            // Never remove either copy while an unresponsive app might still be editing a scorebook.
            if timeout { return 16 }
            guard try verify(next, expected: version(next)) == ticket.originalHash else { return 19 }
            try swap(app, next)
            _ = try launch(app, args: ["--sgs-update-failed"])
            try ticket.check(app)
            try? fm.removeItem(at: ticket.directory(app))
            return 17
        } catch { return 18 }
    }

    static func markReady() {
        let args = Array(CommandLine.arguments.dropFirst())
        if args == ["--sgs-update-failed"] {
            #if !SGS_INSTALL_FIXTURE
            DispatchQueue.main.async {
                let alert = NSAlert()
                alert.messageText = "更新未完成，已保留原版本"
                alert.informativeText = "可以继续记分。请稍后重新检查更新，或从正式发布页手动安装。"
                alert.runModal()
            }
            #endif
            return
        }
        guard args.count == 2, args[0] == "--sgs-update-started", let uuid = UUID(uuidString: args[1]) else { return }
        let root = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent(".sgs-update-" + uuid.uuidString)
        guard (try? FileID(root, privateFolder: true)) != nil else { return }
        let fd = open(root.appendingPathComponent("ready").path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        if fd >= 0 { close(fd) }
    }
}
