import Foundation

/// One explicit user check. No score data leaves the Mac and no catalog enters the page.
final class ServiceCheck: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    typealias Object = [String: Any]
    typealias Reply = (Object) -> Void
    private static let limit = 512 * 1024
    private let model: String
    let request: URLRequest
    private var completion: Reply?
    private var receivedOK = false
    private var buffer = Data()

    static func verify(_ body: Object, completion: @escaping Reply) {
        guard let check = ServiceCheck(body: body, completion: completion) else {
            return completion(["ok": false, "status": 400, "error": "请检查服务商、模型和 API Key。"])
        }
        #if SGS_OFFLINE_TEST
        _ = check
        completion(["ok": false, "status": 503, "error": "离线测试不会发送请求。"])
        #else
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.waitsForConnectivity = false
        configuration.timeoutIntervalForRequest = 10
        configuration.timeoutIntervalForResource = 15
        let session = URLSession(configuration: configuration, delegate: check, delegateQueue: .main)
        session.dataTask(with: check.request).resume()
        #endif
    }

    init?(body: Object, completion: @escaping Reply) {
        guard Set(body.keys) == ["provider", "model", "key"],
              let provider = body["provider"] as? String, let model = body["model"] as? String,
              AIClient.validModel(model, provider), let key = body["key"] as? String, AIClient.validKey(key)
        else { return nil }
        let endpoint = provider == "openai" ? "https://api.openai.com/v1/models" : "https://api.deepseek.com/models"
        var get = URLRequest(url: URL(string: endpoint)!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        get.httpMethod = "GET"
        get.httpShouldHandleCookies = false
        get.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        get.setValue("application/json", forHTTPHeaderField: "Accept")
        get.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        self.model = model
        self.request = get
        self.completion = completion
        super.init()
    }

    private func finish(_ session: URLSession, _ response: Object) {
        guard let reply = completion else { return }
        completion = nil
        buffer.removeAll()
        session.invalidateAndCancel()
        reply(response)
    }

    private func fail(_ session: URLSession, _ status: Int, _ message: String) {
        finish(session, ["ok": false, "status": status, "error": message])
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
        fail(session, 502, "服务请求重定向，已停止验证。")
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse, http.url == request.url,
              http.expectedContentLength <= Self.limit, completion != nil, !receivedOK else {
            completionHandler(.cancel)
            return fail(session, 502, "模型列表响应异常或过大，已停止验证。")
        }
        let code = http.statusCode
        if code == 200 {
            receivedOK = true
            return completionHandler(.allow)
        }
        completionHandler(.cancel)
        let reason: String
        switch code {
        case 401: reason = "验证未通过，请检查 API Key 和服务商。"
        case 403: reason = "当前密钥无权读取模型列表，请检查账户权限。"
        case 429: reason = "验证请求受限，请稍后再试。"
        default: reason = "暂时无法读取服务商的模型列表，请稍后再试。"
        }
        fail(session, (400...599).contains(code) ? code : 502, reason)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard completion != nil else { return }
        guard receivedOK && data.count <= Self.limit - buffer.count else {
            return fail(session, 502, "模型列表响应异常或过大，已停止验证。")
        }
        buffer.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard completion != nil else { return }
        if let error = error {
            if (error as? URLError)?.code == .timedOut {
                return fail(session, 504, "验证连接超时，请检查网络后再试。")
            }
            return fail(session, 502, "无法连接服务商，请检查网络后再试。")
        }
        guard receivedOK, let json = (try? JSONSerialization.jsonObject(with: buffer)) as? Object,
              json["error"] == nil, let entries = json["data"] as? [Object],
              entries.allSatisfy({ ($0["id"] as? String)?.isEmpty == false }) else {
            return fail(session, 502, "没有收到有效的模型列表。")
        }
        let available = entries.contains { $0["id"] as? String == model }
        finish(session, ["ok": true, "data": ["available": available]])
    }
}
