import Foundation

// One instance per explicit request. Session settings never enter the response.
final class AIClient: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    typealias JSON = [String: Any]
    typealias Reply = (JSON) -> Void
    private static let maxBytes = 512 * 1024
    private let openAI: Bool
    private let maxCharacters: Int
    let request: URLRequest
    private var reply: Reply?
    private var buffer = Data()

    private enum Invalid: String, Error {
        case model = "服务与模型不匹配，请重新选择。"
        case key = "请在 API 设置中填写有效的 API Key，检查是否包含空格或换行。"
        case stats = "积分数据不完整或不一致。请核对已记分的队伍，再生成战报。"
        var response: JSON { ["ok": false, "error": rawValue, "status": 400] }
    }

    static func validKey(_ key: String) -> Bool {
        (8...512).contains(key.utf8.count) && key.utf8.allSatisfy { (33...126).contains($0) }
    }

    static func validModel(_ model: String, _ provider: String) -> Bool {
        switch provider {
        case "openai": return ["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6-luna"].contains(model)
        case "deepseek": return ["deepseek-flash", "deepseek-v4-pro"].contains(model)
        default: return false
        }
    }

    static func generate(_ body: JSON, completion: @escaping Reply) {
        do {
            let client = try AIClient(body: body, completion: completion)
            #if SGS_OFFLINE_TEST
            _ = client
            completion(["ok": false, "status": 503, "error": "离线测试不会发送请求。"])
            #else
            let configuration = URLSessionConfiguration.ephemeral
            configuration.urlCache = nil
            configuration.urlCredentialStorage = nil
            configuration.httpCookieStorage = nil
            configuration.httpShouldSetCookies = false
            configuration.timeoutIntervalForRequest = 45
            configuration.timeoutIntervalForResource = 75
            let session = URLSession(configuration: configuration, delegate: client, delegateQueue: .main)
            session.dataTask(with: client.request).resume()
            #endif
        } catch {
            let response = (error as? Invalid)?.response ?? ["ok": false, "error": "无法准备战报请求，未发送数据。", "status": 400]
            DispatchQueue.main.async { completion(response) }
        }
    }

    init(body: JSON, completion: @escaping Reply) throws {
        guard let provider = body["provider"] as? String,
              let model = body["model"] as? String, Self.validModel(model, provider) else { throw Invalid.model }
        openAI = provider == "openai"
        let endpoint = openAI ? "https://api.openai.com/v1/responses" : "https://api.deepseek.com/chat/completions"
        guard let key = body["key"] as? String, Self.validKey(key), !model.contains(key) else { throw Invalid.key }

        let prompt: String
        let analysis = body["analysis"] != nil
        if analysis {
            guard Set(body.keys) == ["provider", "model", "key", "analysis"],
                  let payload = body["analysis"] as? JSON else { throw Invalid.stats }
            prompt = try LeagueAnalysis.prompt(payload)
        } else {
            guard Set(body.keys) == ["provider", "model", "key", "scope", "first", "rows"]
            else { throw Invalid.stats }
            prompt = try Self.reportPrompt(body)
        }
        guard !prompt.contains(key) else { throw Invalid.key }
        maxCharacters = analysis ? 12000 : 2000
        var payload: JSON = ["model": model, "stream": false]
        if openAI {
            payload["input"] = prompt
            payload["store"] = false
            payload["max_output_tokens"] = analysis ? 4096 : 2048
        } else {
            payload["messages"] = [["role": "user", "content": prompt]]
            payload["thinking"] = ["type": "disabled"]
            payload["max_tokens"] = analysis ? 1800 : 900
        }
        var post = URLRequest(url: URL(string: endpoint)!, cachePolicy: .reloadIgnoringLocalCacheData)
        post.httpMethod = "POST"
        post.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        post.setValue("application/json", forHTTPHeaderField: "Content-Type")
        post.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        post.httpBody = try JSONSerialization.data(withJSONObject: payload)
        request = post
        reply = completion
        super.init()
    }

    private static func integer(_ raw: Any?) throws -> Int {
        // WKScriptMessage can bridge a whole JS number as a Double. A Bool is not a score.
        guard let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
              let value = Int(exactly: n.doubleValue), (0...900_000).contains(value)
        else { throw Invalid.stats }
        return value
    }

    private static func reportPrompt(_ body: JSON) throws -> String {
        let first = try integer(body["first"])
        guard (4...6).contains(first), let scope = body["scope"] as? String,
              ["day", "term"].contains(scope), let raw = body["rows"] as? [[Any]],
              (2...200).contains(raw.count) else { throw Invalid.stats }
        let rows = try raw.map { row -> [Int] in
            guard row.count == 9 else { throw Invalid.stats }
            return try row.map(integer)
        }
        var ids = Set<Int>(), totals = Array(repeating: 0, count: 9), lines = [String]()
        for row in rows {
            let (id, rank, points, n) = (row[0], row[1], row[2], row[3])
            let (w, d, l, heads, days) = (row[4], row[5], row[6], row[7], row[8])
            // A 4-point first finish paired with last is the only possible draw.
            let low = w * max(6, first + 1) + d * 5 + l * 3
            let high = w * (first + 3) + d * 5 + l * (first == 4 ? 4 : 5)
            guard (1...rows.count).contains(id), ids.insert(id).inserted,
                  rank == 1 + rows.filter({ $0[2] > points }).count,
                  n > 0, n <= 100_000, n == w + d + l,
                  days >= 1, days <= n, scope == "term" || days == 1,
                  d == 0 || first == 4, heads >= w, heads <= w + d,
                  (low...high).contains(points) else { throw Invalid.stats }
            for i in 2...7 { totals[i] += row[i] }
            let average = String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), Double(points) / Double(n))
            lines.append(String(format: "T%02d", id) + "," + row.dropFirst().map(String.init).joined(separator: ",") + "," + average)
        }
        let games = totals[7]
        guard totals[3] == games * 2, totals[4] == totals[6], totals[2] == games * (first + 6),
              rows.allSatisfy({ $0[3] <= games && $0[5] * 2 <= totals[5] }) else { throw Invalid.stats }
        return """
        请为掼蛋社写一段 150 到 250 字的中文\(scope == "term" ? "学期" : "单日")战报。仅输出一段纯文本。
        本范围共 \(games) 局，头游、二游、三游、末游各得 \(first)、3、2、1 分，双人队得分相加。
        只依据下表。队名严格用表中 T01、T02 等编号。沿用总分排名，并列要说明。比较累计积分和局均分，考虑出勤和局数差异，样本少时说明局限。不得推断个人资料、战术、对手、具体牌局或走势，不虚构数据或新排名。
        队号,总分排名,总积分,局数,胜,平,负,头游次数,出勤天数,局均分
        \(lines.joined(separator: "\n"))
        """
    }

    private func finish(_ result: JSON, _ session: URLSession) {
        guard let completion = reply else { return }
        reply = nil
        session.invalidateAndCancel()
        completion(result)
    }

    private func fail(_ session: URLSession, _ status: Int, _ message: String) {
        finish(["ok": false, "status": status, "error": message], session)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
        fail(session, 502, "已阻止服务重定向。请检查网络连接。")
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask,
                    didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse, http.url == request.url,
              http.expectedContentLength <= Self.maxBytes else {
            completionHandler(.cancel)
            return fail(session, 502, "服务响应异常或过大，请检查网络连接。")
        }
        let code = http.statusCode
        guard code != 200 else { return completionHandler(.allow) }
        completionHandler(.cancel)
        let message: String
        switch code {
        case 400, 404, 422: message = "服务未接受此请求，请检查所选模型是否可用。"
        case 401, 403: message = "验证未通过，请检查 API Key、服务商和模型权限。"
        case 402: message = "API 账户可用余额不足，请检查账户。"
        case 429: message = "请求受限或额度不足，请检查配额或稍后再试。"
        default: message = "AI 服务暂时不可用，请稍后再试。"
        }
        fail(session, (400...599).contains(code) ? code : 502, message)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard buffer.count + data.count <= Self.maxBytes else {
            return fail(session, 502, "战报响应过大，已停止接收。")
        }
        buffer.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard reply != nil else { return }
        if let error = error {
            if (error as? URLError)?.code == .timedOut {
                return fail(session, 504, "等待战报超时，服务可能已计费。请先检查用量。")
            }
            return fail(session, 502, "未收到完整战报。请检查网络和服务用量，本次不会自动重试。")
        }
        let json = (try? JSONSerialization.jsonObject(with: buffer)) as? JSON
        let text: String?
        if openAI, let items = json?["output"] as? [JSON],
           (json?["status"] as? String ?? "completed") == "completed" {
            text = items.filter { $0["type"] as? String == "message" }
                .flatMap { $0["content"] as? [JSON] ?? [] }
                .filter { $0["type"] as? String == "output_text" }
                .compactMap { $0["text"] as? String }.joined(separator: "\n")
        } else if !openAI, let choice = (json?["choices"] as? [JSON])?.first,
                  (choice["finish_reason"] as? String ?? "stop") == "stop" {
            text = (choice["message"] as? JSON)?["content"] as? String
        } else { text = nil }
        guard let result = text?.trimmingCharacters(in: .whitespacesAndNewlines),
              !result.isEmpty, result.count <= maxCharacters,
              let auth = request.value(forHTTPHeaderField: "Authorization"),
              !result.contains(String(auth.dropFirst(7))) else {
            return fail(session, 502, "服务未返回可用的完整战报。积分与排名未变。")
        }
        finish(["ok": true, "data": ["text": result]], session)
    }
}
