import AppKit
import WebKit
#if !SGS_OFFLINE_TEST
#error("Compile the WebKit fixture with -D SGS_OFFLINE_TEST to disable external services.")
#endif

// Never activates. --display opts into a faint, click-through window. Use only a private fixture directory for the test book.
let productName = "SGS Smoke Test"
let display = CommandLine.arguments.contains("--display")
let directory = URL(fileURLWithPath:CommandLine.arguments[2], isDirectory:true)
let score = URL(fileURLWithPath:CommandLine.arguments[1], isDirectory:true).appendingPathComponent("Contents/Resources/score")

@MainActor final class Launcher: NSObject, NSApplicationDelegate {
    let index=score.appendingPathComponent("static/index.html")
    let service=LocalService(script:score.appendingPathComponent("local.py"),dataDirectory:directory.appendingPathComponent("private-db"))
    var desktop: Board?
    var phone: Board?
    var phase = "boot"
    var ending = false
    func isolatedBoard(_ key:String?) -> Board {
        let board=Board(launcher:self,secret:key)
        // Only this test page sees the temporary scene preference, never the user's file:// store.
        let web=view(board)
        // Exercise foreground media scheduling without showing a window on the user's desktop.
        if #available(macOS 14.0, *) {web.configuration.preferences.inactiveSchedulingPolicy = .none}
        let isolated = """
            const fixturePrefs = new Map();
            Object.defineProperty(window,'localStorage',{value:{
                getItem:key=>fixturePrefs.get(key)??null,setItem:(key,value)=>fixturePrefs.set(key,String(value)),
                removeItem:key=>fixturePrefs.delete(key)
            }});
            window.sgsFixture=true;
            if(window.SGSDevice==='desktop'&&!sessionStorage.getItem('fixture/checked')){
              sessionStorage.removeItem('sgs/local-window/1');
              window.fetch=async (path,options)=>{
                const url=new URL(path);
                if(url.pathname!=='/api/public'||options.method!=='GET'||options.headers['X-SGS-Invite'])throw Error('unexpected read');
                const term={id:'a'.repeat(16),name:'新学期',demo:false};
                const clubRoster=Array.from({length:27},(_,i)=>({id:'m-'+i,linked:true,role:i?'player':'teacher',
                  name:i?'测试社员'+String.fromCharCode(64+i):'指导老师'}));
                return new Response(JSON.stringify({public:true,publicPlayerNames:true,rosterVisibilityVersion:1,rev:2,
                  role:'viewer',selected:term.id,clubRosterVersion:1,unifiedVersion:1,unifiedSeasonVersion:1,
                  today:'2026-12-27',lan:'',bin:[],standings:[],terms:[term],term:{...term,first:5,teams:[],desks:[],clubRoster}}));
              };
            }
            window.fixturePaint={draws:0,flips:0,fallbacks:0,poses:[],aligned:true};
            // Hidden WKWebViews can suspend requestAnimationFrame even with scheduling enabled.
            // Let WebKit deliver frames first and record each timer-assisted frame separately.
            if(!\(display ? "true" : "false")) {
            const raf=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window);
            const rescue=new Map();
            window.requestAnimationFrame=function(callback){
              const n=raf(time=>{if(rescue.has(n)){clearTimeout(rescue.get(n));rescue.delete(n);callback(time)}});
              rescue.set(n,setTimeout(()=>{
                if(!rescue.has(n))return;
                rescue.delete(n);cancel(n);fixturePaint.fallbacks++;callback(performance.now());
              },40));
              return n;
            };
            window.cancelAnimationFrame=n=>{clearTimeout(rescue.get(n));rescue.delete(n);cancel(n)};
            }
            const originalDraw=CanvasRenderingContext2D.prototype.drawImage;
            CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
              const result=originalDraw.call(this,image,...args);
              if(this.canvas.classList.contains('venueCanvas')){
                if(image instanceof HTMLImageElement){
                  fixturePaint.frame=image.src.split('/').pop();
                  fixturePaint.width=image.naturalWidth;fixturePaint.height=image.naturalHeight;
                  fixturePaint.draws++;
                  if(fixturePaint.frame.startsWith('dolly-')&&window.SGSDolly){
                    const n=Number(fixturePaint.frame[6])*5+Math.round(5*args[1]/image.naturalHeight);
                    fixturePaint.poses.push(n);
                    const box=this.canvas.getBoundingClientRect();
                    if(window.SGSDolly[n]&&typeof venue!=='undefined'&&venue?.canvas===this.canvas){
                      fixturePaint.aligned=fixturePaint.aligned&&window.SGSDolly[n].leaves.every((q,i)=>{
                        const x=box.left+box.width*q.reduce((s,p)=>s+p[0],0)/4;
                        const y=box.top+box.height*(.36+q.reduce((s,p)=>s+p[1],0)/4)/1.36;
                        return venue.hit(x,y)===(i<2?'A':'B');
                      });
                    }
                  }
                }else if(image instanceof HTMLCanvasElement)fixturePaint.flips++;
              }
              return result;
            };
            """
        web.configuration.userContentController.addUserScript(WKUserScript(source:isolated,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        board.load()
        return board
    }
    func openPhone(_ key:String){ phone=isolatedBoard(key) }
    func closed(_ board:Board) {}
    func view(_ board:Board)->WKWebView{ board.window.contentView!.subviews.compactMap{$0 as? WKWebView}.first! }
    func applicationDidFinishLaunching(_ note:Notification) {
        guard !FileManager.default.fileExists(atPath:service.dataDirectory.path),
              FileManager.default.fileExists(atPath:index.path) else {exit(8)}
        do {
            try FileManager.default.moveItem(at: directory.appendingPathComponent("fixture-book"),
                                             to: service.dataDirectory)
        } catch { exit(8) }
        desktop=isolatedBoard(nil)
        if display, let window=desktop?.window {
            // Opt-in occlusion test. Never activate, take focus, or intercept user clicks.
            window.ignoresMouseEvents=true
            window.alphaValue=0.025
            window.orderFrontRegardless()
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+90){self.finish(12)}
        Task { do {try await exercise();finish(0)} catch {finish(11)} }
    }
    func finish(_ status:Int32) {
        if ending{return}
        ending=true
        if status != 0 { print("failed phase:",phase) }
        desktop?.window.orderOut(nil)
        service.stop {exit(status)}
    }
    func set(_ label:String){phase=label;print("checking",label);fflush(stdout)}
    func pause(_ delay:UInt64=100) async throws {try await Task.sleep(nanoseconds:delay*1_000_000)}
    func wait(_ web:WKWebView, _ predicate:String) async throws {
        for _ in 0..<70 {
            if ((try? await web.evaluateJavaScript("!!("+predicate+")")) as? Bool)==true{return}
            try await pause()
        }
        let info=try? await web.evaluateJavaScript("({ready:document.readyState,hidden:document.hidden,stage:!!document.querySelector('.arenaDesk'),canvas:!!document.querySelector('.venueCanvas'),dialog:!!document.querySelector('dialog[open]'),draws:window.fixturePaint?.draws,flips:window.fixturePaint?.flips,rescues:window.fixturePaint?.fallbacks,canvasWidth:document.querySelector('.venueCanvas')?.width,stageReady:!!document.querySelector('.scorerReady')})")
        print("Timed out:",predicate,info ?? "no page")
        if let video = try? await web.evaluateJavaScript("""
            (()=>{const v=document.querySelector('.recruitReel video');if(!v)return null;
              return {reelTime:document.querySelector('.recruitReel input')?.value,videoTime:v.currentTime,
               ready:v.readyState,error:v.error?.code||0,paused:v.paused,frames:v.getVideoPlaybackQuality?.().totalVideoFrames||0,
               w:v.videoWidth,h:v.videoHeight,opacity:getComputedStyle(v).opacity}})()
            """) as? Message { print("Video state:",video) }
        throw NSError(domain:"smoke",code:1)
    }
    func snap(_ web:WKWebView, _ name:String) async throws {
        _=try await web.evaluateJavaScript("document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).forEach(a=>a.finish());true")
        try await pause(220)
        let cfg=WKSnapshotConfiguration()
        cfg.afterScreenUpdates=false
        let img=try await web.takeSnapshot(configuration:cfg)
        guard let tiff=img.tiffRepresentation,let bmp=NSBitmapImageRep(data:tiff),
              let data=bmp.representation(using:.png,properties:[:]), data.count>1024
        else { throw NSError(domain:"snapshot",code:27) }
        try data.write(to: directory.appendingPathComponent(name+".png"),options:.withoutOverwriting)
        let width=try await web.evaluateJavaScript("document.documentElement.scrollWidth-innerWidth") as? Int
        if let width = width, width > 1 { throw NSError(domain:"overflow",code:6) }
        print(name,Int(web.bounds.width),Int(web.bounds.height),"overflow px",width ?? -1)
    }
    func evalAsync(_ web:WKWebView,_ code:String) async throws -> Any? {
        try await withCheckedThrowingContinuation { c in
            web.callAsyncJavaScript(code,arguments:[:],in:nil,in:.page) { result in
                c.resume(with:result)
            }
        }
    }
    private let ready = "document.querySelector('.arenaDesk .scorerReady canvas.venueCanvas')?.width>0"
    private let selected = "[...document.querySelectorAll('[data-action=result]')].map(b=>b.dataset.code).join(',')==='A2,A3,A4'"
    func click(_ web:WKWebView, _ selector:String) async throws {
        try await wait(web,"document.querySelector('\(selector)') && !document.querySelector('\(selector)').disabled")
        _ = try await web.evaluateJavaScript("document.querySelector('\(selector)').click();true")
    }
    func checkScene(_ main:WKWebView) async throws {
        set("default arena, calibrated canvas and no legacy stage videos")
        try await wait(main,ready+" && fixturePaint.frame==='score-16.webp' && !document.querySelector('.arenaDesk video')")
        if display, try await main.evaluateJavaScript("document.hidden") as? Bool == true {
            print("The --display test requires a visible desktop. WebKit has hidden this view and may stop its frame clock. Run without --display for background checks.")
        }
        set("use calibrated camera exposures while the score remains selectable")
        let exposure=try await evalAsync(main,"""
          if(minimalMotion())return {quiet:true};
          await Tabletop.prepareCamera();
          fixturePaint.poses=[];fixturePaint.aligned=true;
          startEntrance();
          await new Promise(r=>setTimeout(r,1380));
          return {quiet:false,positions:new Set(fixturePaint.poses).size,aligned:fixturePaint.aligned,samples:fixturePaint.poses.length};
        """) as? Message
        print("native camera calibration",exposure ?? [:])
        guard exposure?["quiet"] as? Bool==true || (exposure?["positions"] as? Int ?? 0)>9 && exposure?["aligned"] as? Bool==true
          else{throw NSError(domain:"calibrated scorer motion",code:30)}
        let hits=try await main.evaluateJavaScript("""
            (()=>{
              const rect=venue.canvas.getBoundingClientRect();
              return ['A','B'].every((side,i)=>{
                const leaf=window.SGSFrames[16].leaves[i*2+1];
                const x=rect.left+rect.width*leaf.reduce((s,p)=>s+p[0],0)/4;
                const y=rect.top+rect.height*(.36+leaf.reduce((s,p)=>s+p[1],0)/4)/1.36;
                return venue.hit(x,y)===side && !!document.elementFromPoint(x,y)?.closest('.angleControl');
              });
            })()
            """)
        guard hits as? Bool==true else {throw NSError(domain:"hit targets",code:16)}
        try await snap(main,"home")
        for (key,n,value) in [("Home","00","-18"),("End","32","18"),("Enter","16","0"),
                              ("ArrowLeft","15","-1"),("ArrowRight","16","0")] {
            set("slider "+key+" requests score-"+n+".webp")
            _=try await main.evaluateJavaScript("""
                document.querySelector('.angleControl').dispatchEvent(new KeyboardEvent('keydown',{key:'\(key)',bubbles:true,cancelable:true}));true
                """)
            try await wait(main,"""
                document.querySelector('.angleControl').getAttribute('aria-valuenow')==='\(value)' &&
                fixturePaint.frame==='score-\(n).webp' && fixturePaint.width>500 && fixturePaint.height>300
                """)
            if key=="Home" || key=="End" {try await snap(main,"angle_"+n)}
        }
        set("double-click re-centers the dial")
        _=try await main.evaluateJavaScript("""
            const dial=document.querySelector('.angleControl');
            dial.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));
            dial.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));true
            """)
        try await wait(main,"fixturePaint.frame==='score-16.webp' && document.querySelector('.angleControl').getAttribute('aria-valuenow')==='0'")
        set("pick A, preserve choice in classic and back in 3D")
        try await click(main,".arenaDesk [data-action=winner][data-side=A]")
        try await wait(main,selected)
        try await click(main,"[data-action=scene]")
        try await wait(main,"document.querySelector('.felt .fanArt img')?.naturalWidth>0 && !document.querySelector('.arenaDesk') && "+selected)
        try await snap(main,"classic")
        try await click(main,".themeButton[data-action=scene]")
        try await wait(main,ready+" && "+selected)
        try await click(main,"[data-action=backPick]")
        try await wait(main,"document.querySelector('[data-action=winner]') && [...document.querySelectorAll('.scoreNum')].map(e=>e.textContent).join(':')==='0:0'")
        set("offline club entry: blank form, no host identity")
        try await click(main,"[data-action=club]")
        try await wait(main,"document.querySelector('dialog[open] #leagueJoin #joinCode')?.value==='' && !document.querySelector('[data-action=hostAccess]')")
        try await snap(main,"online_entry")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
    }

    func checkCinema(_ main: WKWebView) async throws {
        set("recruitment reel opens, can seek and exit")
        try await click(main,"[data-action=cineOpen]")
        try await wait(main,"document.querySelector('.recruitReel [data-action=cineExit]')")
        try await snap(main,"reel")
        let seek = "document.querySelector('.recruitReel input[type=range]')"
        let play = ".recruitReel [data-action=cinePlay]"
        let video = "document.querySelector('video#cutaway, #cutaway video, .recruitReel video')"
        let frame = """
            (()=>{const v=\(video);
              if(!v)return null;
              return {width:v.videoWidth,height:v.videoHeight,time:v.currentTime,clock:Number(\(seek).value),seeking:v.seeking,
                  frames:v.getVideoPlaybackQuality?.().totalVideoFrames||v.webkitDecodedFrameCount||0,
                  presented:v.fixtureCount ?? -1,
                  paused:v.paused,error:v.error?.code||0,visible:v.offsetWidth>0&&getComputedStyle(v).opacity>0};
            })()
            """
        func scrub(_ t: Double) async throws {
            _=try await main.evaluateJavaScript("""
                (()=>{const s=\(seek);s.value='\(t)';s.dispatchEvent(new Event('input',{bubbles:true}))})();true
                """)
        }
        func observe(_ t: Double) async throws {
            set("cutaway playback at reel \(t) seconds")
            try await wait(main,"(() => {const f=\(frame);return f && !f.error && !f.seeking && !f.paused && f.visible && f.frames>1 && f.width>0 && f.height>0 && Math.abs(f.clock-5-f.time)<.42 && Math.abs(f.clock-\(t))<1.2})()")
            let info=try await main.evaluateJavaScript(frame) as? Message
            print("cutaway playback",info ?? [:])
            // Scrubbing can advance currentTime on a frozen frame. Require uninterrupted decoding too.
            // WebKit updates totalVideoFrames in batches, so observe each presented frame where available.
            guard let t0=info?["time"] as? Double, let count=info?["presented"] as? Int else {throw NSError(domain:"video",code:1)}
            try await wait(main,"(() => {const f=\(frame);return f && !f.paused && f.time>\(t0)+.09 && (f.presented<0||f.presented>\(count))})()")
        }
        func fallback() async throws {
            set("recruitment still or painted scoreboard fallback")
            try await wait(main,"""
                (()=>{const node=document.querySelector('.recruitReel');
                  const visible=e=>e?.offsetWidth>0&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).opacity>.4;
                  const image=node.querySelector('.reelCanvas img'),canvas=node.querySelector('.scorerReady canvas');
                  return !!node.querySelector('h1')?.textContent &&
                    ((image?.naturalWidth>0&&visible(image))||(canvas?.width>0&&visible(canvas)))})()
                """)
            try await snap(main,"reel_fallback")
        }
        if try await main.evaluateJavaScript("document.querySelector('\(play)').dataset.running==='false'") as? Bool == true {
            try await click(main,play)
        }
        _=try await main.evaluateJavaScript("""
            (()=>{const v=\(video);
              if(!v?.requestVideoFrameCallback)return;
              v.fixtureCount=0;
              v.requestVideoFrameCallback(function count(){
                v.fixtureCount++;if(v.isConnected)v.requestVideoFrameCallback(count);
              })
            })();true
            """)
        try await scrub(6.3)
        let hasVideo = try await main.evaluateJavaScript("!!"+video) as? Bool == true
        let supported = try await main.evaluateJavaScript("!!document.createElement('video').canPlayType('video/mp4') && !minimalMotion()") as? Bool == true
        if display && hasVideo && supported {
            try await observe(6.3)
            try await click(main,play)
            set("recruitment pause freezes film and clock")
            try await wait(main,"\(video).paused && document.querySelector('.recruitReel.paused')")
            let paused=try await main.evaluateJavaScript(frame) as? Message
            guard let time=paused?["time"] as? Double, let clock=paused?["clock"] as? Double else {throw NSError(domain:"video",code:2)}
            try await snap(main,"reel_paused")
            try await wait(main,"Math.abs(\(video).currentTime-\(time))<.05 && Math.abs(Number(\(seek).value)-\(clock))<.05")
            set("recruitment resume, seek and replay")
            try await click(main,play)
            try await wait(main,"!\(video).paused && \(video).currentTime>\(time)+.1")
            try await scrub(7.7)
            try await observe(7.7)
            try await click(main,".recruitReel [data-action=cineReset]")
            try await wait(main,"Number(\(seek).value)<1 && (!\(video) || \(video).paused)")
            set("replay continuously through both fades, check compositing every animation frame")
            try await scrub(4.8)
            _=try await main.evaluateJavaScript("""
                (()=>{const v=\(video),desk=document.querySelector('.onFilm'),timeline=\(seek);
                  const stats=window.fixtureFade={samples:0,blank:0,dropouts:0,peak:0};
                  requestAnimationFrame(function sample(){
                    const t=Number(timeline.value),a=Number(getComputedStyle(v).opacity);
                    if(t>=5&&t<=9.33){
                      stats.samples++;
                      const b=Number(getComputedStyle(desk).opacity);
                      if(Math.abs(a+b-1)>.01)stats.blank++;
                      if(t>5.5&&t<8.9&&a<.95)stats.dropouts++;
                      stats.peak=Math.max(stats.peak,a);
                    }
                    if(t<9.55&&v.isConnected)requestAnimationFrame(sample);
                  })
                })();true
                """)
            try await wait(main,"Number(\(seek).value)>=6.3")
            try await observe(6.3)
            try await wait(main,"Number(\(seek).value)>=9.55 && \(video).paused")
            let stats = try await main.evaluateJavaScript("fixtureFade") as? Message
            print("replay fade",stats ?? [:])
            guard let sampleCount=stats?["samples"] as? Int, sampleCount>10,
                  stats?["blank"] as? Int == 0, stats?["dropouts"] as? Int == 0,
                  stats?["peak"] as? Double == 1 else {throw NSError(domain:"video",code:4)}
            set("force a local decode error and verify the fallback")
            try await scrub(6.3)
            _=try await main.evaluateJavaScript("\(video).src='data:video/mp4;base64,AA==';true")
            try await wait(main,"\(video).error && getComputedStyle(\(video)).opacity==='0' && getComputedStyle(document.querySelector('.onFilm')).opacity==='1'")
            try await fallback()
        } else if !hasVideo || !supported {
            print("Canvas or still fallback. No compatible cutaway player.")
            try await fallback()
        } else {
            print("Hidden WebKit: use --display to check media playback.")
        }
        try await scrub(13.5)
        set("recruitment returns to scoreboard at 13.5 seconds")
        try await wait(main,"document.querySelector('.recruitReel .onFilm.scorerReady canvas')?.width>0 && (!\(video) || \(video).paused)")
        try await snap(main,"reel_seek")
        try await click(main,"[data-action=cineExit]")
        try await wait(main,"!document.querySelector('.recruitReel') && "+ready)
    }
    func checkAPIForm(_ host:Board, _ main:WKWebView) async throws {
        set("API settings menu, default model IDs, reset on provider change")
        host.command("apiSettings")
        let form = "dialog[open] [data-form=apiSettings]"
        try await wait(main,"document.querySelector('\(form) [name=model]')?.value==='gpt-6.2-sol' && document.querySelector('\(form) [data-provider=openai]')?.textContent.includes('GPT-6.2 Sol') && document.querySelector('\(form) [data-provider=deepseek]')?.textContent.includes('DeepSeek V4.1 Flash')")
        try await snap(main,"api_openai")
        _=try await main.evaluateJavaScript("document.querySelector('\(form) [name=key]').value='dummy-field';document.querySelector('\(form) [data-provider=deepseek]').click();true")
        try await wait(main,"document.querySelector('\(form) [name=model]')?.value==='deepseek-flash' && document.querySelector('\(form) [name=key]')?.value==='' && document.querySelector('#modelID')?.textContent==='deepseek-flash'")
        try await snap(main,"api_deepseek")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
    }
    func checkAPI(_ main:WKWebView) async throws {
        set("desktop settings, separate temporary keys, empty-key fallback, clear and offline generation")
        let verified = try await evalAsync(main,"""
            const call=(path,body)=>window.webkit.messageHandlers.sgs.postMessage({path,body});
            const setting=body=>call('native/ai-settings',body);
            const ds={provider:'deepseek',model:'deepseek-flash'};
            const oa={provider:'openai',model:'gpt-6.2-sol'};
            const first='fixture-A-'+ 'x'.repeat(24),second='fixture-B-'+ 'y'.repeat(24);
            const clean=r=>![first,second].some(k=>JSON.stringify(r).includes(k));
            const check=async(body,expected,active)=>{
                const r=await setting(body), d=r.data;
                return clean(r)&&r.ok&&d.provider===expected.provider&&d.model===expected.model&&
                    d.configured===active&&d.sources[expected.provider]===(active?'session':'none');
            };
            const run=async service=>call('native/ai',{...service,key:'',first:5,scope:'day',
                rows:[[1,1,8,1,1,0,0,1,1],[2,2,3,1,0,0,1,0,1]]});
            if(!await check({op:'status'},oa,false))return 'default';
            if(!await check({op:'set',...ds,key:''},ds,false))return 'empty';
            if(!await check({op:'set',...ds,key:first},ds,true))return 'deepseek';
            if(!await check({op:'set',...oa,key:''},oa,false))return 'switch';
            const missing=await run(oa);
            if(!clean(missing)||missing.ok||missing.status===503)return 'cross-provider';
            if(!await check({op:'set',...oa,key:second},oa,true))return 'openai';
            const both=await setting({op:'status'});
            if(!clean(both)||both.data.sources.deepseek!=='session'||both.data.sources.openai!=='session')return 'shared';
            for(const vendor of [oa,ds]) {
                if(!await check({op:'set',...vendor,key:''},vendor,true))return 'reuse';
                const r=await run(vendor);
                if(!clean(r)||r.status!==503||r.error!=='离线测试不会发送请求。')return 'network guard';
                if(!await check({op:'clear'},vendor,false))return 'clear';
            }
            const end=await setting({op:'status'});
            return clean(end)&&!end.data.configured&&end.data.sources.openai==='none'&&end.data.sources.deepseek==='none'?'ok':'cleanup';
            """) as? String
        guard verified=="ok" else {
            print("offline settings failed at",verified ?? "bridge")
            throw NSError(domain:"api-settings",code:24)
        }
    }
    func checkRoster(_ host:Board, _ main:WKWebView, _ mobile:WKWebView) async throws {
        // Keep the existing undo test independent of its 12-second undo window.
        set("record an active A2 after undo, verify 8:3")
        _=try await mobile.evaluateJavaScript("document.querySelector('[data-action=winner][data-side=A]').click();true")
        try await wait(mobile,"document.querySelector('[data-action=result][data-code=A2]')")
        _=try await mobile.evaluateJavaScript("document.querySelector('[data-action=result][data-code=A2]').click();true")
        let totals = "[...document.querySelectorAll('.scoreNum')].map(x=>x.textContent).join(':')==='8:3'"
        let score = totals+" && document.querySelector('.codes strong')?.textContent==='A2' && !document.querySelector('.queueBox')"
        try await wait(mobile,score)

        // Offscreen WKWebViews are hidden. Exercise the app's normal visibilitychange
        // listener with its incremental read, without reloading the page or reissuing a key.
        let foreground = """
            if(document.hidden)Object.defineProperty(document,'hidden',{configurable:true,value:false});
            document.dispatchEvent(new Event('visibilitychange'));true
            """
        _=try await main.evaluateJavaScript(foreground)
        try await wait(main,totals)
        host.command("teams")
        try await wait(main,"document.querySelector('.sideNav.current[data-to=teams]')")
        let setup=try await evalAsync(main,"""
            const read=async()=> (await window.webkit.messageHandlers.sgs.postMessage({path:'read',body:null})).data;
            const data=await read(), term=data.term;
            const desk=term.desks.find(d=>!d.closed && d.games.some(g=>!g.void&&g.result==='A2'));
            const team=term.teams.find(t=>t.id===desk.a);
            const edit=()=>document.querySelector('.personRow [data-action=team][data-id="'+team.id+'"]');
            const row=()=>edit().closest('.personRow');
            const form=()=>document.querySelector('dialog[open] [data-form=team]');
            const field=(which,value)=>{
                const el=form().querySelector('input[name='+which+']');
                el.value=value;
                for(const event of ['input','change'])el.dispatchEvent(new Event(event,{bubbles:true}));
            };
            const scores=state=>JSON.stringify([
                state.term.desks.map(d=>[d.id,d.a,d.b,d.day,d.closed,d.games.map(g=>[g.id,g.result,g.void,g.time])]),
                state.standings.map(s=>[s.team.id,s.points,s.n,s.rank])
            ]);
            window.rosterTest={read,edit,row,form,field,scores,team,before:scores(data),
                duplicate:term.teams.find(t=>t.id===desk.b).p1,
                tally:row().querySelector('.personStats').textContent};
            edit().click();return true;
            """)
        guard setup as? Bool==true else {throw NSError(domain:"roster",code:20)}
        set("both player fields editable for an open table with scores")
        try await wait(main,"rosterTest.form()")
        let controls=try await main.evaluateJavaScript("""
            ['p1','p2'].map(k=>{
                const el=rosterTest.form().querySelector('input[name='+k+']');
                return k+'='+(el?.readOnly?'readonly':el?.disabled?'disabled':el?.type==='text'||el?.type==='search'?'editable':'missing');
            }).join(', ')
            """) as? String
        print("roster inputs:",controls ?? "unavailable")
        guard controls=="p1=editable, p2=editable" else {throw NSError(domain:"roster",code:21)}
        set("save two player names without changing the team label or scores")
        _=try await main.evaluateJavaScript("""
            rosterTest.field('p1','测试南杉');rosterTest.field('p2','测试萤舟');
            rosterTest.form().querySelector('[type=submit]').click();true
            """)
        try await wait(main,"!rosterTest.form() && rosterTest.row().textContent.includes('测试南杉') && rosterTest.row().textContent.includes('测试萤舟') && rosterTest.row().querySelector('.personStats').textContent===rosterTest.tally")
        let persisted=try await evalAsync(main,"""
            const r=rosterTest,data=await r.read(),t=data.term.teams.find(x=>x.id===r.team.id);
            r.saved=data.rev;
            return t.name===r.team.name&&t.p1==='测试南杉'&&t.p2==='测试萤舟'&&r.scores(data)===r.before;
            """)
        guard persisted as? Bool==true else {throw NSError(domain:"roster",code:22)}
        try await snap(main,"teams_renamed")
        set("same phone refreshes both names automatically with active A2 and 8:3 intact")
        _=try await mobile.evaluateJavaScript(foreground)
        try await wait(mobile,score+" && document.querySelector('.competitor.a .names')?.textContent.includes('测试南杉') && document.querySelector('.competitor.a .names')?.textContent.includes('测试萤舟') && document.querySelector('[data-action=winner]')")
        try await snap(mobile,"phone_renamed")
        set("duplicate player from opposing team is rejected and previous save remains")
        _=try await main.evaluateJavaScript("rosterTest.edit().click();true")
        try await wait(main,"rosterTest.form()")
        _=try await main.evaluateJavaScript("rosterTest.field('p1',rosterTest.duplicate);rosterTest.form().querySelector('[type=submit]').click();true")
        try await wait(main,"rosterTest.form() && document.querySelector('dialog[open] .dialogError:not([hidden])')?.textContent.trim().length>0")
        let intact=try await evalAsync(main,"""
            const r=rosterTest,data=await r.read(),t=data.term.teams.find(x=>x.id===r.team.id);
            return data.rev===r.saved&&t.name===r.team.name&&t.p1==='测试南杉'&&t.p2==='测试萤舟'&&r.scores(data)===r.before;
            """)
        guard intact as? Bool==true else {throw NSError(domain:"roster",code:23)}
        try await snap(main,"teams_duplicate")
    }
    func checkAwards(_ host:Board,_ main:WKWebView) async throws {
        set("standings podium and native poster")
        host.command("rank")
        try await wait(main,"document.querySelector('.ranking .nameLink') && document.querySelector('.podiumImage')?.naturalWidth>0")
        try await click(main,"[data-action=poster]")
        try await wait(main,"document.querySelector('dialog canvas:not([hidden])')?.width===2160")
        let ok=try await main.evaluateJavaScript("""
            (()=>{const c=document.querySelector('dialog canvas'), d=c.toDataURL('image/png');
                return d.startsWith('data:image/png;base64,iVBOR') && d.length>250000 && c.width===2160 && c.height>1200;})()
            """)
        guard ok as? Bool==true else {throw NSError(domain:"poster",code:18)}
        try await snap(main,"native_poster")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
        set("award screen completes with no legacy ceremony movie")
        try await click(main,"[data-action=honors]")
        try await wait(main,"document.querySelector('.awardScreen:not(.rolling) .podSlots') && document.querySelectorAll('.honorDetail').length===3 && !document.querySelector('.awardScreen video')")
        try await snap(main,"native_honors")
        try await click(main,".hallExit")
        try await wait(main,"document.querySelector('.sideNav.current') && !document.querySelector('.awardScreen')")
        host.command("home")
        try await wait(main,ready)
    }
    func checkMatch(_ host:Board,_ main:WKWebView) async throws {
        set("take two hands via the native 3D scoreboard")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
        host.command("home")
        try await wait(main,ready+" && document.querySelector('.arenaDesk .scoreNum')?.textContent==='8'")
        for (hand,expected) in [("A4","14:8"),("B2","17:16")] {
            set("actual painted frames on "+hand)
            try await click(main,"[data-action=winner][data-side=\(hand.prefix(1))]")
            try await wait(main,"document.querySelector('[data-action=result][data-code=\(hand)]')")
            _=try await main.evaluateJavaScript("fixturePaint.draws=0;fixturePaint.flips=0;true")
            try await click(main,"[data-action=result][data-code=\(hand)]")
            try await wait(main,"[...document.querySelectorAll('.scoreNum')].map(s=>s.textContent).join(':')==='\(expected)' && !document.querySelector('.arenaDesk video')")
            try await wait(main,ready+" && fixturePaint.draws>0 && (minimalMotion() || fixturePaint.flips>=2)")
            try await pause(750)
            let measured=try await main.evaluateJavaScript("({draws:fixturePaint.draws,flips:fixturePaint.flips,quiet:minimalMotion(),fallbacks:fixturePaint.fallbacks,visible:!document.hidden})") as? Message
            print("score animation",measured ?? [:])
            if display {
                guard measured?["fallbacks"] as? Int == 0, measured?["visible"] as? Bool == true,
                      measured?["quiet"] as? Bool == true || (measured?["draws"] as? Int ?? 0) >= 2
                else { throw NSError(domain:"WebKit render clock",code:28) }
            }
        }
        try await snap(main,"scored")
        try await click(main,"[data-action=closeDesk]")
        try await click(main,"dialog[open] [data-action=closeNow]")
        try await wait(main,"document.querySelector('.arenaDesk.closed .scorerReady') && !document.querySelector('.arenaDesk video')")
        try await snap(main,"native_finished")
    }
    func checkIndividual(_ main: WKWebView) async throws {
        set("individual league, two projects, native file roundtrip")
        try await click(main,"[data-action=nav][data-to=unified]")
        try await click(main,"[data-action=un-add]")
        let signup = try await evalAsync(main, """
            const form = document.querySelector('dialog[open] form');
            form.elements.names.value=Array.from({length:8},(_,i)=>'测试席'+i).join(String.fromCharCode(10));
            await SGSLeague.submit(form);
            return T.unified?.players.length===8;
        """)
        guard signup as? Bool == true else {throw NSError(domain:"signup",code:42)}
        try await click(main,"[data-action=un-draw]")
        let roundtrip = try await evalAsync(main, """
            const form = document.querySelector('dialog[open] form');
            // Native message dictionaries may cross the bridge in a different key order.
            const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
              Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
            const previous=canonical(T.desks);
            [...form.querySelectorAll('[data-seat]')].forEach((sel,i)=>sel.value=i<4?'gd':'tx');
            form.elements.by.value='记分员';
            await SGSLeague.submit(form);
            if(T.unified.matches.length!==2)return 'draw';
            for(const [i,chips] of [[520,440,360,280],[460,420,380,340]].entries()){
              document.querySelector('#root [data-action=un-round]').click();
              const f=document.querySelector('dialog[open] form');
              [...f.querySelectorAll('[name=chip'+i+']')].forEach((input,j)=>input.value=chips[j]);
              for(const k of ['hands','wait','missed'])f.elements[k+i].value=k==='hands'?6:0;
              f.elements.by.value='记分员';
              await SGSLeague.submit(f);
            }
            document.querySelector('#root [data-action=un-confirm]').click();
            const f=document.querySelector('dialog[open] form');
            f.elements.by.value='复核员';
            await SGSLeague.submit(f);
            const term=T.id,m=T.unified.matches[1];
            if(m.status!=='confirmed'||SGSScore.result(m).scores[0].toFixed(2)!=='72.91')return 'points';
            const other=T.unified.matches[0];
            const act=async fields=>accept(await api('write',{term,rev:state.rev,req:uid(),by:'记录甲',...fields}));
            for(const result of ['A2','B2','A4','B3']){
              await act({op:'uRound',match:other.id,version:T.unified.matches[0].version,round:result});
            }
            await act({op:'uConfirm',match:other.id,version:T.unified.matches[0].version,by:'记录乙'});
            await act({op:'uReview',by:'公示负责人'});
            render();
            if(!SGSScore.phase(T.unified).locked||document.querySelector('#root [data-action=un-open]'))return 'unlocked';
            document.querySelector('#root [data-action=un-section][data-key=season]').click();
            if(!document.querySelector('[data-action=un-uSeal]')?.disabled)return 'seal';
            const xlsx=await api('export?term='+term);
            if(!xlsx.base64.startsWith('UEsD'))return 'excel';
            const snapshot=await api('archive/export',{term});
            const file=new TextDecoder().decode(Uint8Array.from(atob(snapshot.base64),x=>x.charCodeAt(0)));
            const preview=await api('archive/preview',{file});
            if(preview.matches!==2||preview.players!==8)return 'preview';
            const recovered=await api('archive/recover',{id:preview.id,name:'综合赛核对副本'});
            const again=await api('read?term='+term);
            if(again.term.id!==term)return 'wrong active id';
            if(recovered.term.id===term)return 'copied over active';
            if(canonical(again.term.desks)!==previous)return 'legacy';
            return canonical(again.term.unified)===canonical(recovered.term.unified)?'ok':'snapshot';
        """)
        guard roundtrip as? String == "ok" else {
            print("individual test failed", roundtrip as? String ?? "missing result")
            throw NSError(domain:"unified",code:43)
        }
        try await snap(main,"native_individual")
        print("PASS native multi-table draw, both games, review lock, Excel, separate archive restore and legacy preservation")
    }
    func exercise() async throws {
        let host=desktop!, main=view(host)
        set("WebKit named spectator first launch without credentials, then explicit local book")
        try await wait(main,"window.sgsFixture && guest() && state.public && document.querySelectorAll('.u-standing.u-unplayed').length===26 && !document.querySelector('.u-standing strong,.u-standing .u-num,#joinCode')")
        _=try await main.evaluateJavaScript("""
          (()=>{const x=document.querySelector('[data-rank-search]');x.value='社员ｚ';x.dispatchEvent(new Event('input',{bubbles:true}));
          sessionStorage.setItem('fixture/checked','1');return true})()
          """)
        try await wait(main,"document.querySelectorAll('.u-standing:not([hidden])').length===1 && document.querySelector('.u-standing:not([hidden]) .u-name').textContent==='测试社员Z'")
        try await snap(main,"public_names")
        try await click(main,"[data-action=club]")
        try await click(main,"dialog[open] [data-action=clubLocal]")
        set("real index, native bridge, local.py, initial dashboard")
        try await wait(main,"window.sgsFixture && window.SGSDevice==='desktop' && typeof window.sgsCommand==='function' && document.querySelector('[data-action=winner]')")
        try await checkScene(main)
        try await checkCinema(main)
        host.command("help")
        try await wait(main,"document.querySelector('dialog.clubGuide[open] .guideKeys')?.textContent.includes('⌘ J')")
        try await snap(main,"guide")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
        try await checkAwards(host,main)
        try await checkAPIForm(host,main)
        try await checkAPI(main)
        set("verify backup metadata, recap, class mode and escape")
        host.command("backup")
        try await wait(main,"document.querySelector('dialog[open] input#archiveFile')")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
        host.command("project")
        try await wait(main,"document.querySelector('.bigScreen') && !document.querySelector('.sideNav')")
        try await snap(main,"screen")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=dismissProject]').click();true")
        try await wait(main,"document.querySelector('.sideNav.current[data-to=home]')")
        for tab in ["fixtures","rank","history","teams","review","home"] {
            set("native command "+tab)
            host.command(tab)
            try await wait(main,"document.querySelector('.sideNav.current[data-to="+tab+"]')")
            if tab != "home" {try await snap(main,tab)}
        }
        set("anonymous preview and key reset, no network")
        host.command("review")
        try await wait(main,"document.querySelector('[data-action=askAI]')")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=askAI]').click();true")
        try await wait(main,"document.querySelector('dialog [name=key]')")
        _=try await main.evaluateJavaScript("var fakeKey=document.querySelector('dialog [name=key]'), prov=document.querySelector('dialog [name=provider]');fakeKey.value='dummy-field';prov.value='openai';prov.dispatchEvent(new Event('change',{bubbles:true}));true")
        try await wait(main,"fakeKey.value==='' && document.querySelector('dialog [type=submit]')?.textContent.includes('OpenAI')")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
        host.command("home")
        try await wait(main,"document.querySelector('.sideNav.current[data-to=home]')")
        set("rules dialog")
        host.command("rules")
        try await wait(main,"document.querySelector('dialog[open]')")
        try await snap(main,"rules")
        _=try await main.evaluateJavaScript("document.querySelector('dialog').close();true")
        set("table invitation")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=invite]').click();true")
        try await wait(main,"document.querySelector('dialog[open] [data-action=simulate]')")
        try await snap(main,"invite")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=simulate]').click();true")
        set("native/phone")
        for _ in 0..<60 {
            if phone != nil {break}
            try await pause()
        }
        guard let second=phone else {throw NSError(domain:"smoke",code:2)}
        let mobile=view(second)
        try await wait(mobile,"window.sgsFixture && window.SGSDevice==='phone' && window.SGSPhoneID?.length===12 && document.querySelector('[data-action=winner][data-side=A]')")
        try await snap(mobile,"phone")
        set("phone controls and result")
        _=try await mobile.evaluateJavaScript("document.querySelector('[data-action=winner][data-side=A]').click();true")
        try await wait(mobile,"document.querySelector('[data-action=result][data-code=A3]')")
        _=try await mobile.evaluateJavaScript("document.querySelector('[data-action=result][data-code=A3]').click();true")
        try await wait(mobile,"document.querySelector('.codes')?.textContent.includes('A3') && !document.querySelector('.queueBox')")
        try await snap(mobile,"phone_saved")
        set("re-read result and verify restrictions")
        let js="""
            const api=async path=>window.webkit.messageHandlers.sgs.postMessage({path,body:null});
            const result=await api('read'), data=result?.data?.term;
            if(data?.desks?.length!==1||data.teams.length!==2||data.desks[0].games[0]?.result!=='A3')return false;
            for (const path of ['export','invite','network','archive/list','archive/export','archive/recover','native/ai','native/ai-settings','native/ai-check','native/phone','native/save','native/print','native/club-available','native/club-identity','native/club-open','native/award-art','native/match-art','native/releases']) {
                if((await api(path))?.status!==403)return false;
            }
            return true;
            """
        let ok:Any?=try await evalAsync(mobile,js)
        guard ok as? Bool==true else {throw NSError(domain:"smoke",code:3)}
        let result:Any?=try await evalAsync(main,"""
            const {data}=await window.webkit.messageHandlers.sgs.postMessage({path:'read',body:null});
            return data.term.desks.filter(d=>!d.closed&&d.games.length===1&&d.games[0].result==='A3').length;
            """)
        guard result as? Int==1,host.window.isVisible==display,!second.window.isVisible else {throw NSError(domain:"smoke",code:4)}
        set("phone undo and read-back")
        _=try await mobile.evaluateJavaScript("document.querySelector('[data-action=undoHand]').click();true")
        try await wait(mobile,"document.querySelector('.logRow.void') && document.querySelector('.scoreNum')?.textContent==='0'")
        let corrected=try await evalAsync(main,"return (await window.webkit.messageHandlers.sgs.postMessage({path:'read',body:null})).data.term.desks.filter(d=>!d.closed&&d.games.some(g=>g.void)).length;")
        guard corrected as? Int==1 else {throw NSError(domain:"undo",code:7)}
        try await checkRoster(host,main,mobile)
        try await checkMatch(host,main)
        set("native closed-desk replay, ignore void game and restore")
        _=try await main.evaluateJavaScript("document.querySelector('.closedLine [data-action=watchDesk]').click();true")
        try await wait(main,"document.querySelectorAll('.castStop').length===3 && document.querySelector('.castSide strong').textContent==='8'")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=castJump][data-step=\"2\"]').click();true")
        try await wait(main,"[...document.querySelectorAll('.castSide strong')].map(x=>x.textContent).join(':')==='14:8'")
        try await snap(main,"cast_step")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=castLive]').click();true")
        try await wait(main,"[...document.querySelectorAll('.castSide strong')].map(x=>x.textContent).join(':')==='17:16'")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=projectScope][data-value=tables]').click();true")
        try await wait(main,"document.querySelector('.theatreCover')?.naturalWidth>0")
        try await snap(main,"theatre")
        _=try await main.evaluateJavaScript("document.querySelector('[data-action=dismissProject]').click();true")
        try await wait(main,"document.querySelector('.arenaDesk.closed')")
        host.command("scene")
        try await wait(main,"document.querySelector('.felt.closed')")
        try await checkIndividual(main)
        print("PASS: WebKit animated scoreboard, angles and classic state, club entry, recruitment, awards, six views, settings, archives, invitation, phone A3 undo, roster correction, scoring, projection and replay.")
    }
}
let app=NSApplication.shared
app.setActivationPolicy(display ? .accessory : .prohibited)
let instance=MainActor.assumeIsolated { Launcher() }
app.delegate=instance
app.run()
