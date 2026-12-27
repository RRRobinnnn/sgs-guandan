import Foundation
import CryptoKit

/// One request per instance. Delegate callbacks run on a single serial queue.
final class UpdateTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private var buffer = Data()
    private var output: FileHandle?
    private var hasher = SHA256()
    private var count = 0, redirects = 0
    private var problem: Error?
    private let limit: Int
    private let expected: SGSRelease.Asset?
    private let progress: (Int) -> Void
    private let finish: (Result<Data,Error>) -> Void

    static func allowed(_ url: URL) -> Bool {
        guard url.scheme == "https", url.user == nil, url.password == nil, url.port == nil,
              url.fragment == nil, let host = url.host?.lowercased() else { return false }
        if host == "github.com" {
            return url.path.hasPrefix(SGSRelease.releases.path + "/")
        }
        return ["release-assets.githubusercontent.com","objects.githubusercontent.com","github-releases.githubusercontent.com"].contains(host)
    }

    init(asset: SGSRelease.Asset? = nil, progress: @escaping (Int)->Void = {_ in},
         finish: @escaping (Result<Data,Error>)->Void) {
        expected = asset
        limit = asset?.size ?? SGSRelease.maxEnvelope
        self.progress = progress
        self.finish = finish
    }

    func start(_ url: URL, to file: URL? = nil) throws -> URLSessionDataTask {
        guard Self.allowed(url), (expected == nil) == (file == nil) else { throw UpdateIssue.blocked }
        try expected?.validate()
        if let file {
            try Data().write(to:file, options:.withoutOverwriting)
            output = try FileHandle(forWritingTo: file)
        }
        let configuration = URLSessionConfiguration.ephemeral
        #if SGS_UPDATE_TEST
        configuration.protocolClasses = [FixtureResponse.self]
        #endif
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = file == nil ? 12 : 35
        configuration.timeoutIntervalForResource = file == nil ? 24 : 600
        configuration.httpAdditionalHeaders = ["Accept-Encoding":"identity", "Cache-Control":"no-cache"]
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.qualityOfService = .utility
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
        let task = session.dataTask(with: url)
        task.resume()
        session.finishTasksAndInvalidate()
        return task
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        redirects += 1
        guard redirects <= 5, let url = request.url, Self.allowed(url) else {
            problem = UpdateIssue.blocked
            return completionHandler(nil)
        }
        completionHandler(request)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let url = response.url, Self.allowed(url), (response as? HTTPURLResponse)?.statusCode == 200 else {
            problem = problem ?? UpdateIssue.server
            return completionHandler(.cancel)
        }
        guard response.expectedContentLength <= limit,
              expected == nil || response.expectedContentLength == -1 || response.expectedContentLength == limit else {
            problem = UpdateIssue.mismatch
            return completionHandler(.cancel)
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard problem == nil else { return }
        guard data.count <= limit - count else {
            problem = UpdateIssue.mismatch
            return dataTask.cancel()
        }
        do {
            count += data.count
            if let output {
                try output.write(contentsOf:data)
                hasher.update(data:data)
                progress(count)
            } else {
                buffer.append(data)
            }
        } catch {
            problem = error
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        do { try output?.close() } catch { problem = problem ?? error }
        if let issue = problem ?? error { return finish(.failure(issue)) }
        if let asset = expected {
            let digest = hasher.finalize().map { String(format:"%02x",$0) }.joined()
            guard count == asset.size, digest == asset.sha256 else { return finish(.failure(UpdateIssue.mismatch)) }
        }
        finish(.success(buffer))
    }
}
