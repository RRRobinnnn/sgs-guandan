// swiftc -D SGS_OFFLINE_TEST 启动器/{AI,Analysis,CredentialStore,ServiceCheck}.swift 测试/test_check.swift -o <temporary path>
import Foundation

#if !SGS_OFFLINE_TEST
#error("This verification must use -D SGS_OFFLINE_TEST.")
#endif

@main struct ConnectionTests {
    typealias Object = [String: Any]
    static let dummy = "fixture-" + String(repeating: "q", count: 32)
    static let sentinel = "model-id-never-returned"
    static let oa: Object = ["provider": "openai", "model": "gpt-6.2-sol", "key": dummy]
    static let ds: Object = ["provider": "deepseek", "model": "deepseek-flash", "key": dummy]
    static var checks = 0

    static func simulate(_ body: Object, list: Any = [], status: Int = 200, expected: Int = 200,
                         found: Bool = false, oversized: Bool = false, redirect: Bool = false,
                         alternateHost: Bool = false, largeHeader: Bool = false, error: Error? = nil,
                         raw: Data? = nil) throws {
        var replies: [Object] = []
        let check = ServiceCheck(body: body) { replies.append($0) }!
        let req = check.request
        let expectedURL = body["provider"] as? String == "openai" ?
            "https://api.openai.com/v1/models" : "https://api.deepseek.com/models"
        precondition(req.url?.absoluteString == expectedURL && req.httpMethod == "GET")
        precondition(req.timeoutInterval == 10 && !req.httpShouldHandleCookies)
        precondition(req.httpBody == nil && req.httpBodyStream == nil)
        precondition(req.value(forHTTPHeaderField: "Authorization") == "Bearer " + dummy)
        precondition(req.value(forHTTPHeaderField: "Cache-Control") == "no-store")
        precondition(req.allHTTPHeaderFields?.count == 3)

        // Simulate only the delegate calls. This task is never resumed.
        let session = URLSession(configuration: .ephemeral)
        let task = session.dataTask(with: req)
        precondition(task.state == .suspended)
        let other = URL(string: "https://example.invalid/models")!
        let response = HTTPURLResponse(url: alternateHost ? other : req.url!, statusCode: status,
                                       httpVersion: nil, headerFields: largeHeader ? ["Content-Length":"999999"] : nil)!
        if redirect {
            check.urlSession(session, task: task, willPerformHTTPRedirection: response, newRequest: URLRequest(url: other)) {
                precondition($0 == nil)
            }
        } else {
            let accepted = status == 200 && !alternateHost && !largeHeader
            check.urlSession(session, dataTask: task, didReceive: response) {
                precondition($0 == (accepted ? .allow : .cancel))
            }
            if accepted {
                let data = try raw ?? JSONSerialization.data(withJSONObject: ["object": "list", "data": list, "metadata": dummy])
                check.urlSession(session, dataTask: task, didReceive: data.prefix(5))
                check.urlSession(session, dataTask: task, didReceive: data.dropFirst(5))
                if oversized { check.urlSession(session, dataTask: task, didReceive: Data(count: 512 * 1024)) }
            }
        }
        check.urlSession(session, task: task, didCompleteWithError: error)
        check.urlSession(session, task: task, didCompleteWithError: URLError(.cancelled))
        precondition(replies.count == 1)
        let responseBody = replies[0]
        precondition(!String(describing: responseBody).contains(dummy))
        precondition(!String(describing: responseBody).contains(sentinel))
        if expected == 200 {
            precondition(Set(responseBody.keys) == ["ok","data"] && responseBody["ok"] as? Bool == true)
            precondition(responseBody["data"] as? [String: Bool] == ["available": found])
        } else {
            precondition(Set(responseBody.keys) == ["ok","status","error"] && responseBody["ok"] as? Bool == false)
            precondition(responseBody["status"] as? Int == expected)
            precondition(!(responseBody["error"] as? String ?? "").isEmpty)
        }
        checks += 1
    }

    static func main() throws {
        for body in [oa, ds] {
            let model = body["model"] as! String
            try simulate(body, list: [["id": sentinel], ["id": model]], found: true)
            try simulate(body, list: [["id": sentinel], ["id": model + "-preview"]])
            try simulate(body, list: [])
            try simulate(body, list: [["id": 3]], expected: 502)
            try simulate(body, list: [["id": model], ["object": "model"]], expected: 502)
            try simulate(body, status: 307, expected: 502, redirect: true)
            try simulate(body, expected: 502, alternateHost: true)
            try simulate(body, expected: 502, largeHeader: true)
            try simulate(body, expected: 502, oversized: true)
            try simulate(body, expected: 502, error: URLError(.notConnectedToInternet))
            try simulate(body, expected: 504, error: URLError(.timedOut))
            try simulate(body, expected: 502, raw: Data("{".utf8))
            try simulate(body, expected: 502, raw: Data("{\"error\":\"\(dummy)\",\"data\":[]}".utf8))
            for status in [204, 302, 400, 401, 403, 404, 429, 500, 503] {
                try simulate(body, status: status, expected: status < 400 ? 502 : status)
            }
            let settings = AISettings()
            var saved = body
            saved["op"] = "set"
            precondition(settings.handle(saved)["ok"] as? Bool == true)
            var lookup = body
            lookup["key"] = ""
            var callbacks = 0
            ServiceCheck.verify(try settings.resolve(lookup)) { output in
                precondition(output["status"] as? Int == 503 && output["error"] as? String == "离线测试不会发送请求。")
                callbacks += 1
            }
            precondition(callbacks == 1)
            checks += 1
        }
        for extra: Object in [["provider":"deepseek"],["provider":"other"],["key":"bad\nkey123"],
                              ["key":""],["model":"deepseek-flash"],["url":"https://example.invalid/"],
                              ["rows":[]],["first":5],["analysis":[:]],["headers":[:]]] {
            let invalid = oa.merging(extra) { _,new in new }
            precondition(ServiceCheck(body: invalid) { _ in fatalError("unexpected response") } == nil)
            checks += 1
        }
        print("PASS \(checks) offline model-list checks")
    }
}
