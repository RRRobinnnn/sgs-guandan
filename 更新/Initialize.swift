import Foundation

@main
struct Initialize {
    static func main() {
        do {
            guard CommandLine.arguments.count == 1 else { exit(2) }
            try ReleaseKey.initialize(publicFile: URL(fileURLWithPath:"更新/public-key.txt"))
            print("发布身份已就绪。项目中仅写入验签公钥。")
        } catch {
            fputs(error.localizedDescription + "\n",stderr)
            exit(1)
        }
    }
}
