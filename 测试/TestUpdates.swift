import Foundation
import CryptoKit

@main
struct TestUpdates {
    static func demand(_ value: @autoclosure () throws -> Bool, _ message: String = #function) throws {
        if try !value() { throw NSError(domain:"SGSTests",code:1,userInfo:[NSLocalizedDescriptionKey:message]) }
    }
    static func reject<T>(_ operation: () throws -> T) throws {
        do { _ = try operation() } catch { return }
        try demand(false,"Negative test accepted an invalid input")
    }

    static func offline() throws {
        let local = P256.Signing.PrivateKey()
        let key = local.publicKey.x963Representation
        let asset = SGSRelease.Asset(size:12,sha256:String(repeating:"1",count:64))
        let ok = SGSRelease(schema:1,product:"sgs-guandan",version:"1.10.0",notes:"版本说明\n本机自测",macos:asset,windows:asset)
        let encoder = JSONEncoder()
        func seal(_ payload: Data) throws -> Data {
            try encoder.encode(UpdateEnvelope(payload:payload,signature:local.signature(for:payload).rawRepresentation))
        }
        let raw = try encoder.encode(ok)
        let signed = try seal(raw)
        try demand(try SGSRelease.verified(signed,key:key) == ok)
        try demand(try ok.newer(than:"1.9.99"))
        try demand(try !ok.newer(than:"1.10.0"))
        try demand(try !ok.newer(than:"2.0.0"))
        for s in ["", "-1.0.1", "01.2.3", "0.9999999.0", "1..2", "1.2", "1.2.3.4", "1.0.0-rc",
                  "1.0.0\n", "2.0.１", "2.0.0/../x", "1234567.1.0"] {
            try reject { try SGSRelease.parts(s) }
        }
        try reject { try SGSRelease.verified(signed,key:P256.Signing.PrivateKey().publicKey.x963Representation) }
        let decoded = try JSONDecoder().decode(UpdateEnvelope.self,from:signed)
        var changed = decoded.signature
        changed[0] ^= 1
        for envelope in [UpdateEnvelope(payload:raw,signature:changed),
                         UpdateEnvelope(payload:raw + Data(" ".utf8), signature:decoded.signature)] {
            try reject { try SGSRelease.verified(encoder.encode(envelope),key:key) }
        }
        try reject { try SGSRelease.verified(signed + Data(repeating:32,count:32768),key:key) }
        let object = try JSONSerialization.jsonObject(with:raw) as! [String:Any]
        let bad: [(String,Any)] = [("product","other"),("version","1.1.0\n"),("schema",2),
                                 ("notes","bad\u{202e}note"),("notes",""),("notes",String(repeating:"x",count:1201)),
                                 ("windows",["size":0,"sha256":asset.sha256]),("macos",["size":12,"sha256":"zzz"])]
        for (field,value) in bad {
            var altered = object
            altered[field] = value
            let data = try seal(JSONSerialization.data(withJSONObject:altered))
            try reject { try SGSRelease.verified(data,key:key) }
        }
        for u in ["http://github.com/RRRobinnnn/sgs-guandan/releases/a",
                  "https://github.com/other/repo/releases/x","https://github.com@invalid.test/a",
                  "https://release-assets.githubusercontent.com.invalid.test/a","file:///tmp/example",
                  "https://github.com:9000/RRRobinnnn/sgs-guandan/releases/xyz"] {
            try demand(!UpdateTransfer.allowed(URL(string:u)!))
        }
        try demand(UpdateTransfer.allowed(SGSRelease.feed))
        try demand(ok.macURL.absoluteString == "https://github.com/RRRobinnnn/sgs-guandan/releases/download/v1.10.0/SGS-Guandan-1.10.0-macOS.dmg")
        try demand(UpdateTransfer.allowed(URL(string:"https://release-assets.githubusercontent.com/test?a=b")!))
        print("PASS signed feed, version ordering, signature, tampering, oversized responses, control characters and URL restrictions")


        #if SGS_UPDATE_TEST
        let directory = URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
        let body = Data("hello macOS!".utf8)
        let sample = SGSRelease.Asset(size:body.count,sha256:SHA256.hash(data:body).map{ String(format:"%02x",$0) }.joined())
        let cases: [(Data,Int)] = [(body,200),(Data(body.dropLast()),200),(body+Data([0]),200),
                                   (Data([0])+body.dropFirst(),200),(body,206),(body,404)]
        for (index, example) in cases.enumerated() {
            FixtureResponse.response = example
            let path = directory.appendingPathComponent("probe-\(index).dmg")
            let result = Result { try fetch(ok.macURL,sample,path) }
            if index == 0 {
                _ = try result.get()
                try demand(try SGSRelease.Asset.scan(path) == sample)
                try demand(try Data(contentsOf:path) == body)
            } else {
                try reject { try result.get() }
            }
        }
        FixtureResponse.response = (signed,200)
        let output = try fetch(SGSRelease.feed)
        try demand(try SGSRelease.verified(output,key:key) == ok)
        FixtureResponse.response = (Data(repeating:0,count:32769),200)
        try reject { try fetch(SGSRelease.feed) }
        print("PASS streamed update written exactly, truncation, overflow, modified byte, HTTP 206/404 and excessive feed rejected")
        #endif
    }

    static func fetch(_ url: URL, _ asset: SGSRelease.Asset? = nil, _ dest: URL? = nil) throws -> Data {
        let done = DispatchSemaphore(value:0)
        var result: Result<Data,Error>?
        let transfer = UpdateTransfer(asset:asset) { r in result = r; done.signal() }
        let task = try transfer.start(url,to:dest)
        guard done.wait(timeout:.now()+(asset == nil ? 35:600)) == .success,let response = result else {
            task.cancel()
            throw UpdateIssue.server
        }
        return try response.get()
    }

    static func main() {
        do { try run() } catch {
            fputs("FAIL " + error.localizedDescription + "\n",stderr)
            exit(1)
        }
    }
    static func run() throws {
        let args = CommandLine.arguments
        try offline()
        #if !SGS_UPDATE_TEST
        if args.count == 2, args[1] == "--probe" {
            let data = try fetch(SGSRelease.releases.appendingPathComponent("latest/download/SHA256SUMS.txt"))
            try demand(String(decoding:data,as:UTF8.self).contains("SGS-Guandan-Windows-x64.exe"))
            print("PASS real GitHub latest asset over HTTPS")
        }
        if args.count == 3, args[1] == "--published" {
            let output = URL(fileURLWithPath:args[2],isDirectory:true)
            let key = try SGSRelease.key(at:URL(fileURLWithPath:"更新/public-key.txt"))
            let manifest = try fetch(SGSRelease.feed)
            let release = try SGSRelease.verified(manifest,key:key)
            try demand(try release.newer(than:"1.0.1"))
            let file = output.appendingPathComponent(release.macFile)
            try manifest.write(to:output.appendingPathComponent("sgs-update.json"),options:.withoutOverwriting)
            _ = try fetch(release.macURL,release.macos,file)
            try demand(try SGSRelease.Asset.scan(file) == release.macos)
            print("PASS public signed feed \(release.version) and verified macOS download \(release.macos.size) bytes")
        }
        #endif
    }
}

#if SGS_UPDATE_TEST
final class FixtureResponse: URLProtocol {
    static var response = (Data(),200)
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let (bytes,status) = Self.response
        let response = HTTPURLResponse(url:request.url!,statusCode:status,httpVersion:"HTTP/1.1",headerFields:[:])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:bytes.prefix(bytes.count/2))
        client?.urlProtocol(self,didLoad:bytes.suffix(bytes.count - bytes.count/2))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
#endif
