import Foundation
import Security

/// Only the native host can read secrets. Each provider has its own local Keychain item.
final class AISettings {
    typealias Object = [String: Any]
    enum Invalid: Error { case settings, keychain }
    private static let service = "local.sgs.guandan.scoreboard.ai"
    private static let defaults = ["deepseek": "deepseek-flash", "openai": "gpt-6.2-sol"]
    private var vendor = "openai"
    private var models = AISettings.defaults
    private var session: [String: String] = [:]
    private var stored = Set<String>()
    private var environment: [String: String] = [:]
    private var invalidEnvironment = Set<String>()
    private let preferences: UserDefaults?
    private let label = "SGS 掼蛋积分板 · "

    init() {
        #if SGS_OFFLINE_TEST
        preferences = nil
        #else
        preferences = .standard
        readEnvironment(ProcessInfo.processInfo.environment)
        readPreferences { preferences?.string(forKey: $0) }
        for name in Self.defaults.keys where Self.contains(name) { stored.insert(name) }
        #endif
    }

    private func readPreferences(_ value: (String) -> String?) {
        for name in Self.defaults.keys {
            if let model = value("sgs.model." + name), AIClient.validModel(model, name) {
                models[name] = model
            }
        }
        if let current = value("sgs.provider"), models[current] != nil { vendor = current }
    }

    #if SGS_OFFLINE_TEST
    convenience init(testEnvironment: [String:String], testPreferences: [String:String] = [:]) {
        self.init()
        readEnvironment(testEnvironment)
        readPreferences { testPreferences[$0] }
    }
    #endif

    private static func plausible(_ value: String, for name: String) -> Bool {
        guard AIClient.validKey(value) else { return false }
        let lower = value.lowercased()
        return name != "deepseek" || (!lower.hasPrefix("sk-proj-") && !lower.hasPrefix("sk-svcacct-"))
    }

    private func readEnvironment(_ values: [String:String]) {
        for name in Self.defaults.keys {
            let other = name == "deepseek" ? "openai" : "deepseek"
            guard let value = values[name.uppercased() + "_API_KEY"], !value.isEmpty else { continue }
            if Self.plausible(value, for: name) && value != values[other.uppercased() + "_API_KEY"] {
                environment[name] = value
            } else {
                invalidEnvironment.insert(name)
            }
        }
    }

    private static func query(_ name: String) -> Object {
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                kSecAttrAccount as String: name, kSecAttrSynchronizable as String: false]
    }

    private static func contains(_ name: String) -> Bool {
        #if SGS_OFFLINE_TEST
        return false
        #else
        var q = query(name)
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        q[kSecReturnAttributes as String] = true
        return SecItemCopyMatching(q as CFDictionary, nil) == errSecSuccess
        #endif
    }

    private func savedKey(_ name: String) throws -> String {
            #if SGS_OFFLINE_TEST
            throw Invalid.keychain
            #else
            var q = Self.query(name)
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            q[kSecReturnData as String] = true
            var value: CFTypeRef?
            guard SecItemCopyMatching(q as CFDictionary, &value) == errSecSuccess,
                  let data = value as? Data, let k = String(data: data, encoding: .utf8), AIClient.validKey(k)
            else { throw Invalid.keychain }
            return k
            #endif
    }

    private func key(_ name: String) throws -> String {
        if let active = session[name] { return active }
        if stored.contains(name) { return try savedKey(name) }
        if let active = environment[name] { return active }
        throw Invalid.settings
    }

    private func save(_ value: String, for name: String, update: Bool) throws {
        #if SGS_OFFLINE_TEST
        throw Invalid.keychain
        #else
        let query = Self.query(name)
        let data = Data(value.utf8)
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrLabel as String] = label + (name == "openai" ? "OpenAI" : "DeepSeek")
        var status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecDuplicateItem && update {
            status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        }
        guard status == errSecSuccess else { throw Invalid.keychain }
        stored.insert(name)
        session[name] = nil
        #endif
    }

    private func remove(_ name: String) throws {
        #if !SGS_OFFLINE_TEST
        if stored.contains(name) {
            let status = SecItemDelete(Self.query(name) as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw Invalid.keychain }
            stored.remove(name)
        }
        #endif
        session[name] = nil
    }

    private func source(_ name: String) -> String {
        if session[name] != nil { return "session" }
        if stored.contains(name) { return "keychain" }
        if invalidEnvironment.contains(name) { return "invalid" }
        return environment[name] == nil ? "none" : "environment"
    }

    private func status() -> Object {
        return ["provider": vendor, "model": models[vendor]!, "configured": !["none", "invalid"].contains(source(vendor)),
                "sources": ["deepseek": source("deepseek"), "openai": source("openai")],
                "stored": Array(stored), "models": models]
    }

    private func validate(_ value: String, for name: String) throws {
        guard Self.plausible(value, for: name) else { throw Invalid.settings }
        let other = name == "openai" ? "deepseek" : "openai"
        guard value != session[other], value != environment[other] else { throw Invalid.settings }
        if stored.contains(other), try savedKey(other) == value { throw Invalid.settings }
    }

    func handle(_ body: Object) -> Object {
        do {
            guard let op = body["op"] as? String else { throw Invalid.settings }
            switch op {
            case "status":
                guard body.count == 1 else { throw Invalid.settings }
            case "set":
                guard Set(body.keys).isSubset(of: ["op","provider","model","key","save"]),
                      let name = body["provider"] as? String, let model = body["model"] as? String,
                      AIClient.validModel(model, name), let token = body["key"] as? String,
                      body["save"] == nil || (body["save"] as? NSNumber).map({ CFGetTypeID($0) == CFBooleanGetTypeID() }) == true else { throw Invalid.settings }
                if !token.isEmpty {
                    try validate(token, for: name)
                    if body["save"] as? Bool == true { try save(token, for: name, update: true) }
                    else { session[name] = token }
                }
                vendor = name
                models[name] = model
                preferences?.set(name, forKey: "sgs.provider")
                preferences?.set(model, forKey: "sgs.model." + name)
            case "clear":
                guard body["provider"] == nil || body["provider"] is String else { throw Invalid.settings }
                let name = body["provider"] as? String ?? vendor
                guard models[name] != nil, Set(body.keys).isSubset(of: ["op","provider"]) else { throw Invalid.settings }
                try remove(name)
            default: throw Invalid.settings
            }
            return ["ok":true, "data":status()]
        } catch Invalid.keychain {
            return ["ok":false, "status":500, "error":"Mac 钥匙串未完成操作。请检查钥匙串权限，也可取消勾选，改为仅本次打开时使用。"]
        } catch {
            return ["ok":false, "status":400, "error":"请检查 API Key 和模型。两家服务请分别使用各自的密钥。"]
        }
    }

    func resolve(_ body: Object) throws -> Object {
        guard let name = body["provider"] as? String, let model = body["model"] as? String,
              AIClient.validModel(model, name), let provided = body["key"] as? String else { throw Invalid.settings }
        var result = body
        let chosen = provided.isEmpty ? try key(name) : provided
        try validate(chosen, for: name)
        result["key"] = chosen
        return result
    }

    // Provision through a pipe only. No credential is put on the command line or returned to the caller.
    static func provision() -> Int32 {
        #if SGS_OFFLINE_TEST
        return 64
        #else
        guard isatty(STDIN_FILENO) == 0 else { return 64 }
        let settings = AISettings()
        do {
            guard let data = try FileHandle.standardInput.read(upToCount: 4096), data.count < 4096,
                  let supplied = try JSONSerialization.jsonObject(with: data) as? [String:String],
                  Set(supplied.keys).isSubset(of: Set(defaults.keys)) else { return 65 }
            for name in ["deepseek", "openai"] {
                let requested = supplied[name] ?? settings.environment[name]
                guard let value = requested, !value.isEmpty else { continue }
                try settings.validate(value, for: name)
                if settings.stored.contains(name) {
                    guard try settings.key(name) == value else {
                        print(name + " already has a different Keychain item, preserved")
                        continue
                    }
                } else {
                    try settings.save(value, for: name, update: false)
                }
                guard try settings.key(name) == value else { return 74 }
                settings.preferences?.set(defaults[name], forKey: "sgs.model." + name)
            }
            for name in ["deepseek", "openai"] { print(name + ": " + settings.source(name)) }
            return 0
        } catch {
            print("Credential setup was not completed.")
            return 70
        }
        #endif
    }
}
