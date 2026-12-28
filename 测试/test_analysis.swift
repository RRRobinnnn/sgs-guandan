import Foundation

#if !SGS_OFFLINE_TEST
#error("Run test_analysis.sh. These fixtures may only be used in the offline build.")
#endif

// Only construct requests. Do not create URLSession tasks, call generate, or provision credentials.
@main struct AnalysisRegression {
    typealias Object = [String:Any]
    static var checks = 0
    static var failures = 0
    static let ds = "deepseek", oa = "openai"
    static let fakeDS = "fixture-DS-" + String(repeating: "a", count: 24)
    static let fakeOA = "sk-proj-fixture-" + String(repeating: "b", count: 24)
    static let temporary = "fixture-session-" + String(repeating: "c", count: 24)
    static let vendors = [("deepseek","deepseek-flash"), ("openai","gpt-6.2-sol")]
    static let tasks = ["overview", "duel", "team", "pivots", "equity", "whatif", "pairing", "question"]
    static let environment = ["DEEPSEEK_API_KEY":fakeDS, "OPENAI_API_KEY":fakeOA]

    static func check(_ pass: Bool, _ label: String, line: Int = #line) {
        checks += 1
        if !pass {
            failures += 1
            // Only static labels and the fixture's numeric index may be printed.
            print("FAIL line \(line) \(label)")
        }
    }
    static func with(_ base:Object, _ fields:Object) -> Object { base.merging(fields) { _,new in new } }
    static func request(_ vendor:String, _ token:String = "") -> Object {
        ["provider":vendor, "model":vendor==oa ? "gpt-6.2-sol" : "deepseek-flash", "key":token]
    }
    static func response(_ settings:AISettings, _ body:Object, status:Int = 200) -> Object {
        let reply=settings.handle(body)
        let encoded = String(describing:reply)
        check(![fakeDS, fakeOA, temporary].contains(where:encoded.contains), "no credential in settings reply")
        check(reply["ok"] as? Bool == (status==200), "settings response")
        if status != 200 {check(reply["status"] as? Int==status,"settings status")}
        return reply["data"] as? Object ?? [:]
    }
    static func source(_ settings:AISettings, _ provider:String, _ expected:String) {
        let current = response(settings,with(request(provider),["op":"set"]))
        check(current["provider"] as? String==provider, "selected provider")
        check(current["configured"] as? Bool == ["session","environment"].contains(expected),"configured flag")
        check((current["sources"] as? [String:String])?[provider]==expected, "credential source "+expected)
        check((current["stored"] as? [String])?.isEmpty==true, "Keychain disabled")
    }
    static func credentials() {
        let empty = AISettings(testEnvironment:[:])
        source(empty,ds,"none")
        source(empty,oa,"none")
        check((try? empty.resolve(request(oa)))==nil,"no ambient credentials")
        let conflict = AISettings(testEnvironment:["OPENAI_API_KEY":fakeDS, "DEEPSEEK_API_KEY":fakeDS])
        for (v,_) in vendors {
            source(conflict,v,"invalid")
            check((try? conflict.resolve(request(v)))==nil,"same credential in two providers")
        }
        for value in [fakeOA,"SK-PROJ-fixture-abcdef","sk-" + "svcacct-fixture-abcdef","x","fixture has spaces"] {
            let invalid = AISettings(testEnvironment:["DEEPSEEK_API_KEY":value])
            source(invalid,ds,"invalid")
            check((try? invalid.resolve(request(ds)))==nil,"invalid DeepSeek environment")
            check((try? invalid.resolve(request(ds,value)))==nil,"invalid one-off DeepSeek token")
            _=response(invalid,with(request(ds,value),["op":"set"]),status:400)
        }
        let configured = AISettings(testEnvironment:environment)
        let status=response(configured,["op":"status"])
        check(status["provider"] as? String==oa && status["model"] as? String=="gpt-6.2-sol","initial OpenAI model")
        let existing = AISettings(testEnvironment:[:], testPreferences:["sgs.provider":ds,"sgs.model.deepseek":"deepseek-v4-pro"])
        let prior = response(existing,["op":"status"])
        check(prior["provider"] as? String==ds && prior["model"] as? String=="deepseek-v4-pro","retain previous selection")
        let unknown = AISettings(testEnvironment:[:], testPreferences:["sgs.provider":"old","sgs.model.openai":"deepseek-flash"])
        let fallback = response(unknown,["op":"status"])
        check(fallback["provider"] as? String==oa && fallback["model"] as? String=="gpt-6.2-sol","invalid defaults ignored")
        check(status["models"] as? [String:String]==Dictionary(uniqueKeysWithValues:vendors),"both default models")
        for (v,_) in vendors {
            let expected = v==oa ? fakeOA : fakeDS
            let other = v==oa ? ds : oa
            source(configured,v,"environment")
            check((try? configured.resolve(request(v)))?["key"] as? String==expected,"resolve environment")
            check((try? configured.resolve(request(other,expected)))==nil,"cross-service token")
            check((try? configured.resolve(with(request(v),["provider":other])))==nil,"cross-service model")
            _=response(configured,with(request(other,expected),["op":"set"]),status:400)
            check((try? configured.resolve(request(v,temporary)))?["key"] as? String==temporary,"one-time override")
            check((try? configured.resolve(request(v)))?["key"] as? String==expected,"one-time key never persisted")
        }
        _=response(configured,with(request(ds,temporary),["op":"set","save":false]))
        source(configured,ds,"session")
        source(configured,oa,"environment")
        check((try? configured.resolve(request(ds)))?["key"] as? String==temporary,"session before environment")
        check((try? configured.resolve(request(oa,temporary)))==nil,"cross-service session")
        _=response(configured,["op":"clear","provider":NSNull()],status:400)
        _=response(configured,with(request(oa,temporary),["op":"set"]),status:400)
        _=response(configured,with(request(ds,fakeDS),["op":"set","save":1]),status:400)
        _=response(configured,with(request(ds,fakeDS),["op":"set","save":true]),status:500)
        check((try? configured.resolve(request(ds)))?["key"] as? String==temporary,"failed save preserves session")
        _=response(configured,["op":"clear","provider":ds])
        source(configured,ds,"environment")
        check((try? configured.resolve(request(ds)))?["key"] as? String==fakeDS,"clear falls back to environment")
        source(AISettings(testEnvironment:[:]),ds,"none")
    }

    // Three A4 hands on day one and one B3 on day two. At 4, 5 and 6 points the leader
    // changes from T02 to a tie to T01, including three genuine draws when first is 4.
    static func fixture(_ kind:String, _ first:Int) -> Object {
        let draws = first==4 ? 3 : 0
        let a = 3*(first+1)+4, b = 15+first+2
        let rankA = a<b ? 2 : 1, rankB = b<a ? 2 : 1, beforeB = first==4 ? 1 : 2
        let total:[[Int]] = [[1,rankA,a,4,3-draws,draws,1,3,2,0,0,3],
                             [2,rankB,b,4,1,draws,3-draws,1,2,0,1,0]]
        let days = [[1,1,3,a-4,a-4,1],[1,2,3,15,15,beforeB],[2,1,1,4,a,rankA],[2,2,1,first+2,b,rankB]]
        var swings = [[1,1,1,1,2,4,0,1,0,beforeB]]
        if first != 6 {swings.append([2,1,1,1,2,-3,1,rankA,beforeB,rankB])}
        let focus = kind=="duel" ? [1,2] : kind=="team" ? [1] : []
        let prior = kind=="question" ? [["哪队多拿头游？","T01 拿到 3 次。"]] : []
        return ["kind":kind,"scope":"term","first":first,"size":3,"games":4,
                "totals":total,"meetings":[[1,2,4,3-draws,draws,1,a,b]],
                "chronology":days,"swings":swings,"pairs":kind=="pairing" ? [[1,2]] : [],
                "bye":kind=="pairing" ? 3 : 0,"focus":focus,"question":"请比较两队的表现。","history":prior]
    }

    static func verify(_ payload:Object, label:String) {
        guard let prompt=try? LeagueAnalysis.prompt(payload),!prompt.isEmpty else {
            check(false,label+" prompt");return
        }
        for (vendor,model) in vendors {
            let settings=AISettings(testEnvironment:environment)
            let input=with(request(vendor),["analysis":payload])
            guard let resolved=try? settings.resolve(input), let client=try? AIClient(body:resolved,completion:{_ in
                check(false,"unexpected request callback")
            }) else {check(false,label+" request validation");continue}
            let req=client.request, openAI=vendor==oa
            check(req.url?.absoluteString==(openAI ? "https://api.openai.com/v1/responses" :
                                              "https://api.deepseek.com/chat/completions"),label+" endpoint")
            check(req.httpMethod=="POST" && req.value(forHTTPHeaderField:"Cache-Control")=="no-store",label+" request policy")
            check(req.value(forHTTPHeaderField:"Authorization")=="Bearer "+(openAI ? fakeOA : fakeDS),label+" correct vendor")
            guard let data=req.httpBody, let obj=(try? JSONSerialization.jsonObject(with:data)) as? Object else {
                check(false,label+" invalid JSON body");continue
            }
            let wire=String(decoding:data,as:UTF8.self)
            check(!wire.contains(fakeDS) && !wire.contains(fakeOA),label+" no credential in JSON")
            check(obj["model"] as? String==model && obj["stream"] as? Bool==false,label+" model and stream")
            if openAI {
                check(Set(obj.keys)==["model","stream","input","store","max_output_tokens"],label+" OpenAI fields")
                check(obj["store"] as? Bool==false && obj["max_output_tokens"] as? Int==4096,label+" no stored responses")
                check(obj["input"] as? String==prompt,label+" OpenAI prompt")
            } else {
                check(Set(obj.keys)==["model","stream","messages","thinking","max_tokens"],label+" DeepSeek fields")
                check(obj["max_tokens"] as? Int==1800 && (obj["thinking"] as? Object)?["type"] as? String=="disabled",label+" DeepSeek budget")
                check(obj["messages"] as? [[String:String]] == [["role":"user","content":prompt]],label+" DeepSeek prompt")
            }
        }
    }
    static func successCases() {
        let oracle = [
            "头游 4 分试算，队号,总分,名次\n1,19,2\n2,21,1",
            "头游 5 分试算，队号,总分,名次\n1,22,1\n2,22,1",
            "头游 6 分试算，队号,总分,名次\n1,25,1\n2,23,2"
        ]
        let markers=["overview":"前三名","duel":"真实交手","team":"头游率","pivots":"反超",
                     "whatif":"试算表","equity":"出勤","pairing":"候选配桌","question":"最后的问题"]
        for first in 4...6 {
            for kind in tasks {
                let item=fixture(kind,first), prompt=(try? LeagueAnalysis.prompt(item)) ?? ""
                verify(item,label:"\(kind) \(first)")
                check(prompt.contains(markers[kind]!),"task-specific instruction "+kind)
                if kind=="whatif" {for table in oracle {check(prompt.contains(table),"4/5/6 counterfactual totals and ranks")}}
                if kind=="question" {check(prompt.contains("T01 拿到 3 次。"),"prior context")}
                if kind=="duel" {check(prompt.contains("T01、T02"),"duel focus")}
            }
        }
        let emptyPair=with(fixture("pairing",5),["games":0,"totals":[],"chronology":[],"swings":[],"meetings":[]])
        verify(emptyPair,label:"pairing before first game")
    }

    static func badCases() {
        let baseline=with(fixture("overview",5),["scope":"day","size":2,"games":1,
            "totals":[[1,1,8,1,1,0,0,1,1,1,0,0],[2,2,3,1,0,0,1,0,1,0,0,0]],
            "meetings":[[1,2,1,1,0,0,8,3]],"chronology":[[1,1,1,8,8,1],[1,2,1,3,3,2]],
            "swings":[[1,1,1,1,2,2,0,1,0,2]]])
        verify(baseline,label:"single day")
        func reject(_ label:String, _ patch:Object) {
            let test=with(baseline,patch)
            check((try? LeagueAnalysis.prompt(test))==nil,label)
            let body=with(request(ds,fakeDS),["analysis":test])
            check((try? AIClient(body:body,completion:{_ in}))==nil,"request rejects "+label)
        }
        reject("invalid task",["kind":"external"])
        reject("unknown scope",["scope":"all"])
        reject("extra field",["token":"fixture"])
        reject("name field",["name":"测试甲"])
        reject("credentials field",["key":fakeOA])
        reject("bool is not a count",["games":true])
        reject("fractional score",["first":5.01])
        reject("large totals",["games":200_001])
        reject("missing totals",["totals":[]])
        reject("invalid number type",["totals":[["1",1,8,1,1,0,0,1,1,1,0,0] as [Any]]])
        reject("pair repeated",["kind":"pairing","pairs":[[1,1]]])
        reject("paired bye",["kind":"pairing","pairs":[[1,2]],"bye":2])
        reject("duplicate focus",["kind":"duel","focus":[1,1]])
        reject("team without focus",["kind":"team"])
        reject("blank question",["kind":"question","question":"  \n"])
        reject("question length",["question":String(repeating:"测",count:601)])
        reject("history length",["history":[["a","b"],["c","d"],["e","f"]]])
        reject("invalid swing order",["swings":[[1,1,1,1,2,-1,0,1,0,2]]])
        reject("bad row width",["meetings":[[1,2,1]]])
        for hidden in ["sk-proj-fixture001", "SK_fixture-token", "Bearer offline_012345", "api_key: fake", "PASSWORD = hidden"] {
            reject("credential in question",["question":hidden])
            reject("credential in history",["history":[["前一问",hidden]]])
        }
        let rows=baseline["totals"] as! [[Int]]
        for (i,v) in [(0,2),(1,2),(2,7),(3,2),(4,0),(5,1),(6,1),(7,0),(8,2),(9,0),(10,1),(11,1)] {
            var broken=rows
            broken[0][i]=v
            reject("total column \(i)",["totals":broken])
        }
        reject("A4 cannot earn 8 under first=5",["totals":[[1,1,8,1,1,0,0,1,1,0,0,1],rows[1]]])
        reject("impossible meeting score",["meetings":[[1,2,1,1,0,0,0,11]]])
        reject("draw under first=5",["meetings":[[1,2,1,0,1,0,8,3]]])
        reject("impossible daily attendance and rank",["chronology":[[1,1,8,0,0,9999]]])
        let report=with(request(ds,fakeDS),["analysis":baseline])
        for extra:Object in [["rows":[]],["url":"https://example.invalid/"],["prompt":"free text"],
                             ["analysis":with(baseline,["question":fakeDS])]] {
            check((try? AIClient(body:with(report,extra),completion:{_ in}))==nil,"extra request field or embedded credential")
        }
    }
    static func unifiedCases() {
        let rows:[[Any]]=[[0,1,5000,0,0],[4,1,0,1,1],[5,0,0,0,0],[6,0,0,0,0],[7,0,0,0,0],[8,1,1708,0,1]]
        let sample:Object=["kind":"unified","groups":rows,"repeat":1]
        verify(sample,label:"unified")
        let prompt=(try? LeagueAnalysis.prompt(sample)) ?? ""
        check(prompt.contains("综合赛") && prompt.contains("不能修改积分") && prompt.contains("8,1,1708,0,1"),"unified prompt")
        check(!prompt.contains("用户提问") && !prompt.contains("队号"),"no legacy questions or team IDs")
        var texas=rows
        texas[0]=[0,0,0,0,0]
        verify(with(sample,["groups":texas,"repeat":0]),label:"texas only")
        func reject(_ patch:Object) {
            let payload=with(sample,patch)
            check((try? LeagueAnalysis.prompt(payload))==nil,"reject invalid unified stats")
            let body=with(request(oa,fakeOA),["analysis":payload])
            check((try? AIClient(body:body,completion:{_ in}))==nil,"no malformed unified request")
        }
        for patch:Object in [["repeat":false],["repeat":0],["repeat":2],["name":"private"],["history":[]],
                            ["question":"private"],["groups":Array(rows.prefix(5))],["groups":texas],
                            ["groups":[0,4,5,6,7,8].map { [$0,0,0,0,0] },"repeat":0]] {
            reject(patch)
        }
        let changes:[(Int,[Any])]=[(0,[0,1,5001,0,0]),(0,[0,1,0,1,0]),(0,[0,1,0,0,1]),(1,[4,1,0,0,0,1]),
            (1,[4,1]),(1,[4,1000,0,0,0]),(1,[4,1,0,2,1]),(1,[4,1,0,0,2]),(1,[4,1,1981,1,1]),
            (1,[4,true,0,0,0]),(1,[4,1,0.5,0,0]),(1,[4,1,"private",0,0]),(1,[5,1,0,0,0]),(2,[5,0,1,0,0])]
        for (i,row) in changes {
            var bad=rows
            bad[i]=row
            reject(["groups":bad])
        }
    }
    static func main() {
        credentials()
        successCases()
        badCases()
        unifiedCases()
        if CommandLine.arguments.count > 1 {
            guard CommandLine.arguments.count==2,
                  let data=try? Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1])),
                  let payloads=(try? JSONSerialization.jsonObject(with:data)) as? [Object],
                  !payloads.isEmpty else {
                print("Expected a nonempty JSON array of anonymous analysis payloads.");exit(2)
            }
            let before = failures
            for (index,payload) in payloads.enumerated() {verify(payload,label:"UI payload \(index+1)")}
            let covered=Set(payloads.compactMap { $0["kind"] as? String }).intersection(tasks + ["unified"])
            print("Checked \(payloads.count) UI inputs, \(covered.count) task types on both adapters, \(failures-before) UI failures.")
        }
        print("\(failures==0 ? "PASS":"FAIL") \(checks) offline assertions, \(failures) failures. No URL session created.")
        if failures>0 {exit(1)}
    }
}
