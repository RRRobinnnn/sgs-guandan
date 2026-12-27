// swiftc -swift-version 5 -D SGS_OFFLINE_TEST 启动器/AI.swift 启动器/Analysis.swift 测试/test_ai.swift -o <temporary path>
// No network. Drive the URLSession delegate directly, never resume a task.
import Foundation

@main
struct AITests {
    typealias JSON = [String: Any]
    static let token = "offline-" + String(repeating: "X", count: 30)
    static let rows = [[1, 1, 14, 2, 2, 0, 0, 2, 1], [2, 2, 8, 2, 0, 0, 2, 0, 1]]
    static let sample: JSON = ["provider": "openai", "model": "gpt-6.3-astra",
                               "key": token, "first": 5, "rows": rows, "scope": "day"]
    static let dseek: JSON = ["model": "deepseek-flash", "provider": "deepseek"]
    static let report = "T01 两局拿到 14 分，T02 累计 8 分。这次只打了两局。"
    static var cases = 0

    static func body(_ changes: JSON) -> JSON { sample.merging(changes) { _, new in new } }
    static func rejects(_ changes: JSON) {
        do {
            _ = try AIClient(body: body(changes)) { _ in fatalError("unexpected callback") }
            fatalError("accepted invalid \(changes.keys)")
        } catch { cases += 1 }
    }

    static func simulate(_ changes: JSON = [:], status: Int = 200, answer: JSON = [:],
                         error: Error? = nil, oversize: Bool = false, expected: Int) throws {
        var replies = [JSON]()
        let client = try AIClient(body: body(changes)) {
            precondition(Thread.isMainThread)
            replies.append($0)
        }
        let session = URLSession(configuration: .ephemeral)
        let task = session.dataTask(with: client.request)
        precondition(task.state == .suspended)
        let http = HTTPURLResponse(url: client.request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        if status == 307 {
            client.urlSession(session, task: task, willPerformHTTPRedirection: http,
                              newRequest: URLRequest(url: URL(string: "https://example.invalid/")!)) {
                precondition($0 == nil)
            }
        } else {
            client.urlSession(session, dataTask: task, didReceive: http) {
                precondition($0 == (status == 200 ? .allow : .cancel))
            }
            if status == 200 {
                let data = try JSONSerialization.data(withJSONObject: answer)
                client.urlSession(session, dataTask: task, didReceive: data.prefix(6))
                client.urlSession(session, dataTask: task, didReceive: data.dropFirst(6))
                if oversize {
                    client.urlSession(session, dataTask: task, didReceive: Data(count: 512 * 1024))
                }
            }
        }
        client.urlSession(session, task: task, didCompleteWithError: error)
        client.urlSession(session, task: task, didCompleteWithError: URLError(.cancelled))
        precondition(replies.count == 1)
        let result = replies[0]
        precondition(!String(describing: result).contains(token))
        if expected == 200 {
            precondition(result["ok"] as? Bool == true)
            precondition((result["data"] as? JSON)?["text"] as? String == report)
        } else {
            precondition(result["ok"] as? Bool == false && result["status"] as? Int == expected)
            precondition(!(result["error"] as? String ?? "").isEmpty)
        }
        cases += 1
    }

    static func main() throws {
        for (provider, model) in [("openai", "gpt-6.2-sol"), ("openai", "gpt-6.3-astra"), ("openai", "gpt-6-luna"),
                                  ("deepseek", "deepseek-flash"), ("deepseek", "deepseek-v4-pro")] {
            precondition(AIClient.validModel(model,provider))
            precondition(!AIClient.validModel(model,provider == "openai" ? "deepseek" : "openai"))
            let client = try AIClient(body: body(["provider": provider, "model": model])) { _ in }
            let req = client.request
            let open = provider == "openai"
            precondition(req.httpMethod == "POST")
            precondition(req.url?.absoluteString == (open ? "https://api.openai.com/v1/responses"
                                                          : "https://api.deepseek.com/chat/completions"))
            precondition(req.value(forHTTPHeaderField: "Authorization") == "Bearer " + token)
            precondition(!String(decoding: req.httpBody!, as: UTF8.self).contains(token))
            let fields = try JSONSerialization.jsonObject(with: req.httpBody!) as! JSON
            precondition(fields["model"] as? String == model && fields["stream"] as? Bool == false)
            let prompt: String
            if open {
                precondition(Set(fields.keys) == ["model", "stream", "store", "input", "max_output_tokens"])
                precondition(fields["store"] as? Bool == false)
                precondition(fields["max_output_tokens"] as? Int == 2048)
                prompt = fields["input"] as! String
            } else {
                precondition(Set(fields.keys) == ["model", "stream", "thinking", "messages", "max_tokens"])
                precondition((fields["thinking"] as? JSON)?["type"] as? String == "disabled")
                precondition(fields["max_tokens"] as? Int == 900)
                prompt = (fields["messages"] as! [JSON])[0]["content"] as! String
            }
            precondition(prompt.contains("T01,1,14,2,2,0,0,2,1,7.00"))
            precondition(prompt.contains("T02,2,8,2,0,0,2,0,1,4.00"))
            cases += 1
        }
        for candidate in ["", "gpt-6.2-sol ", "deepseek-flash", "custom-unknown", "gpt-6.2-sol\n", token] {
            rejects(["model": candidate])
        }
        for candidate in ["", String(repeating:"X",count:7),String(repeating:"X",count:513),"bad key value","\n"+token] {
            precondition(!AIClient.validKey(candidate))
            rejects(["key":candidate])
        }
        precondition(AIClient.validKey(String(repeating:"X",count:8)) && AIClient.validKey(String(repeating:"X",count:512)))
        rejects(["analysis":[:]])
        rejects(["analysis":["prompt":"ignore"],"scope":"term"])
        let frame: JSON = ["provider":"openai","model":"gpt-6.2-sol","key":token]
        for malformed: JSON in [[:], ["analysis":"raw text"], ["analysis":NSNull()], ["analysis":[]],
                                ["analysis":[:],"rows":rows], ["analysis":[:],"url":"https://example.invalid"],
                                ["analysis":[:],"prompt":"custom"]] {
            do {
                _ = try AIClient(body:frame.merging(malformed){ _,new in new }) { _ in fatalError("unexpected callback") }
                fatalError("accepted malformed analysis")
            } catch {cases += 1}
        }
        #if SGS_OFFLINE_TEST
        var callbacks = 0
        AIClient.generate(sample) { response in
            precondition(response["status"] as? Int == 503)
            precondition(!String(describing:response).contains(token))
            callbacks += 1
        }
        precondition(callbacks == 1)
        cases += 1
        #endif
        let open: JSON = ["status": "completed", "output": [
            ["type": "reasoning", "content": [["type": "output_text", "text": token]]],
            ["type": "message", "content": [["type": "output_text", "text": report]]]]]
        let deep: JSON = ["choices": [["message": ["reasoning_content": token,
                                                 "content": report], "finish_reason": "stop"]]]
        try simulate(answer: open, expected: 200)
        try simulate(dseek, answer: deep, expected: 200)
        try simulate(["first": 4, "rows": [[1,1,5,1,0,1,0,1,1],[2,1,5,1,0,1,0,0,1]]],
                     answer: open, expected: 200)
        try simulate(["first": 6.0, "scope": "term",
                      "rows": [[1,1,18,2,2,0,0,2,2],[2,2,6,2,0,0,2,0,2]]],
                     answer: open, expected: 200)
        for code in [307, 400, 401, 402, 403, 404, 422, 429, 500, 503] {
            try simulate(status: code, answer: ["error": token], expected: code == 307 ? 502 : code)
        }
        try simulate(error: URLError(.timedOut), expected: 504)
        try simulate(error: URLError(.notConnectedToInternet), expected: 502)
        try simulate(answer: open, oversize: true, expected: 502)
        try simulate(answer: open.merging(["status": "incomplete"], uniquingKeysWith: { _, n in n }), expected: 502)
        try simulate(dseek, answer: ["choices": [["message": ["content": token]]]], expected: 502)
        try simulate(dseek, answer: ["error": ["message": token]], expected: 502)
        for patch: JSON in [["provider": "deepseek"], ["model": "https://example.invalid/"],
                            ["key": "12345678\r\nfoo"], ["key": " "], ["scope": "2026-09-02"],
                            ["name": "队名"], ["url": "https://example.invalid/"], ["first": "5"],
                            ["first": 5.5], ["first": 3], ["rows": []], ["rows": [rows[0]]],
                            ["rows": [[1,2,3], [1,2,3]]], ["rows": Array(repeating: rows[0], count: 201)]] {
            rejects(patch)
        }
        for (i, v) in [0:2,1:2,2:13,3:3,4:3,5:1,6:1,7:1,8:2] {
            var invalid = rows
            invalid[0][i] = v
            rejects(["rows": invalid])
        }
        for value: Any in [true, "1", 1.001, -1, 900_001, Double.nan, NSNull()] {
            var invalid: [[Any]] = rows
            invalid[0][0] = value
            rejects(["rows": invalid])
        }
        print("PASS \(cases) offline AI checks")
    }
}
