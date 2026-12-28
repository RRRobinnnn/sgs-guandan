import AppKit
import WebKit
import ImageIO
#if !SGS_OFFLINE_TEST
#error("This fixture requires SGS_OFFLINE_TEST.")
#endif

let productName = "SGS Offline"
let root = URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
let score = root.appendingPathComponent("score",isDirectory:true)

@MainActor final class Launcher:NSObject,NSApplicationDelegate {
    let index=score.appendingPathComponent("static/index.html")
    let service=LocalService(script:score.appendingPathComponent("local.py"),dataDirectory:root.appendingPathComponent("data"))
    private var board:Board!
    private var web:WKWebView!
    private var stage="launch"
    private var exports=[String]()
    func openPhone(_ key:String){exit(8)}
    func closed(_ board:Board){}
    func finish(_ result:Int32){
        if result != 0 { print("FAILED:",stage) }
        service.stop { exit(result) }
    }
    func applicationDidFinishLaunching(_ notification:Notification){
        board=Board(launcher:self,secret:nil)
        board.captureExport={ [weak self] name,bytes in
            guard let self else { return false }
            do {
                let ext=(name as NSString).pathExtension
                let output=root.appendingPathComponent("out-\(self.exports.count)."+ext)
                try bytes.write(to:output,options:.withoutOverwriting)
                if ext=="png" {
                    guard let src=CGImageSourceCreateWithData(bytes as CFData,nil),
                          let image=CGImageSourceCreateImageAtIndex(src,0,nil),
                          image.width==2160, image.height>1000 else {return false}
                    print("Decoded PNG",image.width,image.height,bytes.count,"bytes")
                } else { print("Saved",ext,bytes.count,"bytes") }
                self.exports.append(ext)
                return true
            } catch {return false}
        }
        web=board.window.contentView!.subviews.compactMap{$0 as? WKWebView}.first!
        if #available(macOS 14.0, *) {web.configuration.preferences.inactiveSchedulingPolicy = .none}
        DispatchQueue.main.asyncAfter(deadline:.now()+60){self.finish(7)}
        Task { do {try await self.test();self.finish(0)} catch { self.finish(4) } }
    }
    func require(_ condition:Bool) throws {
        if !condition {throw NSError(domain:"fixture",code:1)}
    }
    func step(_ name:String,_ code:String) async throws {
        stage=name
        let result:Any?=try await withCheckedThrowingContinuation { c in
            web.callAsyncJavaScript(code,arguments:[:],in:nil,in:.page) { c.resume(with:$0) }
        }
        try require(result as? Bool == true)
        print("PASS",name)
    }
    func test() async throws {
        stage="bundle startup"
        for _ in 0..<200 {
            if (try? await web.evaluateJavaScript("!!(window.SGSDevice==='desktop'&&T?.desks?.length)")) as? Bool == true {break}
            try await Task.sleep(nanoseconds:100_000_000)
        }
        let isReady = await withCheckedContinuation { c in board.scorebookReady { c.resume(returning:$0) } }
        let canUpdate = await withCheckedContinuation { c in board.updateStatus { c.resume(returning:$0) } }
        try require(isReady && canUpdate=="ready")
        try await step("rendered scorebook handshake and update blockers","""
            if(!window.sgsScorebookReady()||window.sgsUpdateStatus()!=='ready')return false;
            const old=T,lan=state.lan;
            try {
                T=null;clubSwitching=true;
                if(window.sgsScorebookReady())return false;
                T=old;clubSwitching=false;
                state.lan='fixture';if(window.sgsUpdateStatus()!=='sharing')return false;
                state.lan=null;
                projecting=true;if(window.sgsUpdateStatus()!=='presenting')return false;
                projecting=false;
                busy=true;if(window.sgsUpdateStatus()!=='busy')return false;
                busy=false;
                cloudUnsent={};if(window.sgsUpdateStatus()!=='pending')return false;
                cloudUnsent=null;
                dialog.showModal();if(window.sgsUpdateStatus()!=='editing')return false;
                dialog.close();
                return window.sgsUpdateStatus()==='ready';
            } finally {
                T=old;state.lan=lan;busy=false;cloudUnsent=null;projecting=false;clubSwitching=false;
                if(dialog.open)dialog.close();
            }
            """)
        try await step("isolated book, no owner, OpenAI first, DeepSeek option","""
            if(location.protocol!=='file:' || !T.demo || isClub() || (await api('native/club-available',{})).available) return false;
            await apiSettings();
            const form=dialog.querySelector('[data-form=apiSettings]');
            if(form.elements.model.value!=='gpt-6.2-sol')return false;
            form.elements.key.value='fake-stand-in';
            form.querySelector('[data-provider=deepseek]').click();
            const next=dialog.querySelector('[data-form=apiSettings]');
            const ok=next.elements.model.value==='deepseek-flash' && !next.elements.key.value;
            dialog.close();
            return ok;
            """)
        try await step("local image files decoded","""
            for(const file of ['afternoon.jpg','score-16.webp','medals.jpg']){
                const img=new Image();img.src=file;await img.decode();
                if(img.naturalWidth<500||img.naturalHeight<300)return false;
            }
            return true;
            """)
        try await step("actual match canvas and save action","""
            const desk=T.desks.find(d=>active(d).length);
            await snapshotMatch(desk);
            const c=dialog.querySelector('canvas');
            if(!c || !c.toDataURL('image/png').startsWith('data:image/png;base64,'))return false;
            await saveMatchPhoto();
            dialog.close();return true;
            """)
        try require(exports==["png"])
        try await step("poster canvas and save during simulated cloud session","""
            const before=cloudCode,beforeRole=cloudRole;
            try{
                cloudCode='offline-fixture';cloudRole='owner';
                if(!isClub())return false;
                await previewPoster();
                const c=dialog.querySelector('canvas');
                if(!c||c.hidden||!c.toDataURL('image/png').startsWith('data:image/png;base64,'))return false;
                await storePoster();
                await exportClubXlsx();
                return true;
            }finally{cloudCode=before;cloudRole=beforeRole;if(dialog.open)dialog.close()}
            """)
        try require(exports==["png","png","xlsx"])
        try await step("local workbook and JSON backup","""
            const book=await api('export?term='+T.id);
            const archive=await api('archive/export',{term:T.id});
            return (await api('native/save',{name:'fixture.xlsx',base64:book.base64})).done &&
              (await api('native/save',{name:'fixture.json',base64:archive.base64})).done;
            """)
        try require(exports==["png","png","xlsx","xlsx","json"])
        try await step("reject invalid paths, file types, oversized PNG and bad signatures","""
            for (const [name,base64,expected] of [
              ['../book.json','e30=',400],['secret.txt','e30=',400],['bad.png','e30=',400],
              ['bad.xlsx','e30=',400],['large.png','A'.repeat(32000004),413]]) {
                const r=await window.webkit.messageHandlers.sgs.postMessage({path:'native/save',body:{name,base64}});
                if(r.ok || r.status!==expected)return false;
            }
            return true;
            """)
        stage="archive file bounds"
        let limit=24*1024*1024
        let file=root.appendingPathComponent("large.json")
        try Data("{}".utf8).write(to:file,options:.withoutOverwriting)
        let fd=try FileHandle(forWritingTo:file)
        defer { try? fd.close() }
        try fd.truncate(atOffset:UInt64(limit))
        try require(Board.regularFile(file,limit:limit))
        try fd.truncate(atOffset:UInt64(limit+1))
        try require(!Board.regularFile(URL(fileURLWithPath:file.path),limit:limit))
        let link=root.appendingPathComponent("link.json")
        try FileManager.default.createSymbolicLink(at:link,withDestinationURL:root.appendingPathComponent("out-4.json"))
        try require(!Board.regularFile(link,limit:limit))
        print("PASS archive 24 MiB boundary and link rejection")
    }
}
let app=NSApplication.shared
app.setActivationPolicy(.prohibited)
let instance=MainActor.assumeIsolated{Launcher()}
app.delegate=instance
app.run()
