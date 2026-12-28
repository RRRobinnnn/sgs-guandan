import Foundation
import Darwin

typealias Message = [String: Any]

func failure(_ message: String, _ status: Int = 503) -> Message {
    ["ok": false, "error": message, "status": status]
}

/// Each line is one complete transaction. A failed write may already be durable,
/// so only a subsequent caller may start another request.
final class LocalService {
    private let worker = DispatchQueue(label: "sgs.score.local", qos: .userInitiated)
    private let script: URL
    let dataDirectory: URL
    private var child: Process?
    private var input: FileHandle?
    private var output: FileHandle?
    private var stopping = false
    private var nextLaunch: TimeInterval = 0
    private enum Fault: Error { case unavailable, lost, timeout }

    init(script: URL, dataDirectory: URL) {
        self.script = script
        self.dataDirectory = dataDirectory
        signal(SIGPIPE, SIG_IGN)
    }

    func send(path: String, body: Message?, secret: String?, reply: @escaping (Message) -> Void) {
        worker.async {
            let response = self.request(["path": path, "body": body ?? NSNull() as Any,
                                         "secret": secret ?? NSNull() as Any])
            DispatchQueue.main.async { reply(response) }
        }
    }

    private func start() throws {
        let python = script.deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("runtime/bin/python3")
        guard FileManager.default.isExecutableFile(atPath: python.path),
              FileManager.default.isReadableFile(atPath: script.path) else { throw Fault.unavailable }
        let process = Process()
        process.executableURL = python
        process.arguments = ["-I", "-B", "-S", "-u", script.path, "--data-dir", dataDirectory.path, "--blank"]
        process.currentDirectoryURL = script.deletingLastPathComponent()
        // The scoring process never needs provider credentials.
        process.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "zh_CN.UTF-8"]
        let calls = Pipe(), replies = Pipe()
        process.standardInput = calls
        process.standardOutput = replies
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { throw Fault.unavailable }
        child = process
        input = calls.fileHandleForWriting
        output = replies.fileHandleForReading
        for file in [calls.fileHandleForWriting, replies.fileHandleForReading] {
            let fd = file.fileDescriptor
            if fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK) == -1 { throw Fault.lost }
        }
    }

    private func request(_ message: Message) -> Message {
        guard !stopping else { return failure("积分板正在退出。") }
        guard JSONSerialization.isValidJSONObject(message),
              var payload = try? JSONSerialization.data(withJSONObject: message) else {
            return failure("提交内容格式不正确，请检查后再试。", 400)
        }
        payload.append(10)
        do {
            if child?.isRunning != true {
                close()
                guard ProcessInfo.processInfo.systemUptime >= nextLaunch else {
                    return failure("正在恢复本机服务，请稍后刷新。")
                }
                try start()
            }
            guard let tx = input?.fileDescriptor, let rx = output?.fileDescriptor else { throw Fault.lost }
            let deadline = ProcessInfo.processInfo.systemUptime + 20
            try payload.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
                var offset = 0
                while offset < bytes.count {
                    try wait(tx, POLLOUT, deadline)
                    let n = Darwin.write(tx, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                    if n > 0 { offset += n }
                    else if n == 0 || (errno != EINTR && errno != EAGAIN) { throw Fault.lost }
                }
            }
            var line = Data()
            var chunk = [UInt8](repeating: 0, count: 65536)
            while true {
                try wait(rx, POLLIN, deadline)
                // read(2) returns available bytes immediately on a live pipe.
                let n = Darwin.read(rx, &chunk, chunk.count)
                if n < 0 && (errno == EINTR || errno == EAGAIN) { continue }
                guard n > 0, line.count + n <= 128 * 1024 * 1024 else { throw Fault.lost }
                line.append(contentsOf: chunk[..<n])
                if chunk[n - 1] == 10 { break }
            }
            guard let reply = try JSONSerialization.jsonObject(with: line) as? Message,
                  reply["ok"] is Bool else { throw Fault.lost }
            return reply
        } catch {
            close()
            nextLaunch = ProcessInfo.processInfo.systemUptime + 1
            if case Fault.unavailable = error {
                return failure("无法启动内置记分服务。请重新打开或安装完整的积分板。")
            }
            let reason = (error as? Fault) == .timeout ? "本机服务响应超时。" : "本机服务已断开。"
            return failure(reason + "请稍后刷新，核对记录后再提交。")
        }
    }

    private func wait(_ fd: Int32, _ event: Int32, _ deadline: TimeInterval) throws {
        var pollItem = pollfd(fd: fd, events: Int16(event), revents: 0)
        while true {
            let remaining = deadline - ProcessInfo.processInfo.systemUptime
            guard remaining > 0 else { throw Fault.timeout }
            let n = Darwin.poll(&pollItem, 1, Int32(remaining * 1000) + 1)
            if n == 0 { throw Fault.timeout }
            if n > 0 && pollItem.revents & Int16(event) != 0 { return }
            if n > 0 || errno != EINTR { throw Fault.lost }
        }
    }

    private func close() {
        try? input?.close()
        input = nil
        try? output?.close()
        output = nil
        if let process = child {
            for _ in 0..<100 where process.isRunning { usleep(20_000) }
            if process.isRunning { process.terminate() }
        }
        child = nil
    }

    func stop(completion: @escaping () -> Void) {
        worker.async {
            self.stopping = true
            self.close()
            DispatchQueue.main.async { completion() }
        }
    }
}
