'use strict';
// Build one synchronized semester locally. Use only records visible to this role.
(() => {
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg='http://schemas.openxmlformats.org/package/2006';
  const mime='application/vnd.openxmlformats-officedocument.spreadsheetml';
  const encoder=new TextEncoder();
  const text=0, integer=1, decimal=2, percent=3, date=4;

  function tables(term) {
    const teams=new Map(term.teams.map(t=>[t.id,t]));
    const pair=t=>t.p1+' / '+t.p2;
    const log=[];
    if(![4,5,6].includes(term.first))throw Error();
    const desks=[...term.desks].sort((a,b)=>a.day.localeCompare(b.day)||a.number-b.number);
    for(const m of desks){
      const a=teams.get(m.a), b=teams.get(m.b);
      m.games.forEach((g,i)=>{
        if(!/^[AB][234]$/.test(g.result)||g.pending)throw Error();
        const [x,y]=g.void?[0,0]:points(g.result,term.first);
        log.push([m.day,m.number,i+1,a.name,pair(a),b.name,pair(b),
          g.result[0]==='A'?a.name:b.name,partner[g.result[1]],x,y,
          g.void?'作废':g.changed?'已更正':'有效',g.source+(g.signer?' · '+g.signer:'')+(g.latestChange?' / '+({edit:'更正',restore:'恢复',void:'作废'}[g.latestChange.kind])+' '+(g.latestChange.signer||g.latestChange.by):''),g.time.slice(0,19).replace('T',' '),m.id,g.id]);
      });
    }
    const standings=rank(stats(term.desks));
    if(!checkTotals(term.desks,standings).valid)throw Error();
    const sheets=[
      {name:'学期积分榜',columns:[
        ['排名',9,integer],['固定队',21,text],['队员一',16,text],['队员二',16,text],
        ['总积分',12,integer],['活动日',11,integer],['小局',10,integer],['头游',10,integer],
        ['胜',9,integer],['平',9,integer],['负',9,integer],['局均分',12,decimal],
        ['胜率',11,percent],['局均净胜分',16,decimal]
      ],rows:standings.map(r=>[r.rank,r.team.name,r.team.p1,r.team.p2,r.points,r.days,r.n,
        r.firsts,r.wins,r.draws,r.losses,r.points/r.n,r.wins/r.n,r.margin/r.n])},
      {name:'每局明细',columns:[
        ['活动日期',16,date],['桌号',9,integer],['局号',9,integer],['A 队',20,text],
        ['A 队搭档',26,text],['B 队',20,text],['B 队搭档',26,text],['头游队',20,text],
        ['搭档名次',15,text],['A 队积分',13,integer],['B 队积分',13,integer],['状态',13,text],
        ['录入来源',14,text],['录入时间（北京时间）',25,text],['场次编号',23,text],['小局编号',23,text]
      ],rows:log},
      {name:'固定搭档',columns:[['队名',24,text],['队员一',20,text],['队员二',20,text],['状态',12,text]],
        rows:term.teams.map(t=>[t.name,t.p1,t.p2,t.retired?'停用':'在用'])}
    ];
    if(term.unified){
      const {rows,details,audit,stage}=SGSScore.board(term.unified);
      sheets.push({name:'个人综合榜',columns:[
        ['组别',14,text],['排名',9,integer],['社员',20,text],['综合积分',14,decimal],
        ['已计场次',12,integer],['占位待核',12,integer],['评奖场次',12,integer],
        ['掼蛋场次',12,integer],['掼蛋场均',12,decimal],['德州场次',12,integer],
        ['德州场均',12,decimal],['社员编号',23,text],['本季状态',14,text]
      ],rows:rows.map(p=>[p.group,p.rank,p.name,p.score,p.n,p.pending,term.unified.target,p.gd.length,
        SGSScore.mean(p.gd),p.tx.length,SGSScore.mean(p.tx),p.id,stage])},
      {name:'个人比赛明细',columns:[
        ['活动日期',16,date],['桌号',9,integer],['项目',12,text],['类型',12,text],
        ['状态',12,text],['座位',9,integer],['社员',20,text],['表现分',13,decimal],
        ['综合榜',12,text],['纪律零分',12,text],['掼蛋赛果',18,text],
        ['上段余额',12,integer],['下段余额',12,integer],['净赢',12,integer],
        ['记分员',20,text],['复核人',20,text],['比赛编号',23,text],['社员编号',23,text],
        ['上段时长秒',16,integer],['上段首次出局秒',18,integer],['下段时长秒',16,integer],['下段首次出局秒',18,integer],
        ['上段手数',12,integer],['上段最长等待分',18,integer],['上段漏大盲人数',18,integer],
        ['下段手数',12,integer],['下段最长等待分',18,integer],['下段漏大盲人数',18,integer],['登记顺序',13,integer]
      ],rows:details},{name:'变更记录',columns:[
        ['比赛编号',23,text],['版本',9,integer],['时间',30,text],['操作',17,text],['署名',20,text],
        ['复核人',20,text],['原因',48,text]
      ],rows:audit});
    }
    return sheets;
  }

  function styles(){
    const xf=(font,fill,num,align)=>'<xf numFmtId="'+num+'" fontId="'+font+'" fillId="'+fill+
      '" borderId="0" xfId="0" applyAlignment="1" applyNumberFormat="1" applyFill="1" applyFont="1">'+
      '<alignment horizontal="'+align+'" vertical="center" wrapText="1"/></xf>';
    const xfs=[xf(0,0,0,'left'),xf(1,2,0,'left'),xf(2,3,0,'center')];
    for(const fill of [0,4])for(const fmt of [0,1,2,10,164])xfs.push(xf(0,fill,fmt,fmt?'center':'left'));
    const fills=['10294C','FFCF37','EDF3F9'].map(c=>'<fill><patternFill patternType="solid">'+
        '<fgColor rgb="FF'+c+'"/><bgColor indexed="64"/></patternFill></fill>').join('');
    return '<styleSheet xmlns="'+ns+'">'+
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>'+
      '<fonts count="3"><font><name val="PingFang SC"/><sz val="11"/><color rgb="FF10294C"/></font>'+
      '<font><name val="PingFang SC"/><b/><sz val="15"/><color rgb="FFFFFFFF"/></font>'+
      '<font><name val="PingFang SC"/><b/><sz val="11"/><color rgb="FF10294C"/></font></fonts>'+
      '<fills count="5"><fill><patternFill patternType="none"/></fill>'+
      '<fill><patternFill patternType="gray125"/></fill>'+fills+'</fills>'+
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'+
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
      '<cellXfs count="'+xfs.length+'">'+xfs.join('')+'</cellXfs>'+
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  function cell(ref,style,value,kind=text){
    const open='<c r="'+ref+'" s="'+style+'"';
    if(value==null||value==='')return open+'/>';
    if(kind===text){
      // Excel treats inline strings as text even when a name begins with =, +, - or @.
      const xml=String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu,'�')
        .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      return open+' t="inlineStr"><is><t xml:space="preserve">'+xml+'</t></is></c>';
    }
    // The league accepts dates from 2000 onwards. All are after Excel's 1900 leap-day offset.
    if(kind===date)value=Date.parse(value+'T00:00:00Z')/86400000+25569;
    if(!Number.isFinite(value))throw Error();
    return open+'><v>'+value+'</v></c>';
  }
  function width(value){
    let units=0;
    for(const ch of String(value))units+=ch.codePointAt(0)>255?2:1;
    return units;
  }
  function sheet(title,{columns,rows}){
    const letter=i=>{
      let label='';
      for(let n=i+1;n>0;n=Math.floor((n-1)/26))label=String.fromCharCode(65+(n-1)%26)+label;
      return label;
    };
    const last=letter(columns.length-1),end=last+(rows.length+2);
    const widths=columns.map(([name,w])=>Math.max(w,width(name)+5));
    const cols=widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('');
    const headers=columns.map(([name],i)=>cell(letter(i)+'2',2,name)).join('');
    const height=Math.max(36,27*Math.ceil(1.6*width(title)/widths.reduce((a,b)=>a+b,0)));
    const xml=['<worksheet xmlns="'+ns+'"><sheetPr><tabColor rgb="FF10294C"/><pageSetUpPr fitToPage="1"/></sheetPr>'+
      '<dimension ref="A1:'+end+'"/><sheetViews><sheetView showGridLines="0" workbookViewId="0">'+
      '<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>'+
      '<selection pane="bottomLeft" activeCell="A3" sqref="A3"/></sheetView></sheetViews>'+
      '<cols>'+cols+'</cols><sheetData><row r="1" ht="'+height+'" customHeight="1">'+cell('A1',1,title)+'</row>'+
      '<row r="2" ht="27" customHeight="1">'+headers+'</row>'];
    rows.forEach((row,j)=>{
      const n=j+3,base=3+5*(j%2);
      let lines=1;
      const cells=row.map((value,i)=>{
        const kind=columns[i][2];
        if(kind===text)lines=Math.max(lines,Math.ceil(width(value)/(widths[i]-2)));
        return cell(letter(i)+n,base+kind,value,kind);
      });
      xml.push('<row r="'+n+'" ht="'+Math.min(408,6+18*lines)+'" customHeight="1">'+cells.join('')+'</row>');
    });
    xml.push('</sheetData><autoFilter ref="A2:'+end+'"/><mergeCells count="1"><mergeCell ref="A1:'+last+'1"/></mergeCells>'+
      '<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>'+
      '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>');
    return xml.join('');
  }

  // ZIP STORE works synchronously inside a browser click, including on older WebKit.
  // All member paths are fixed by the writer. No filesystem names, times or extra metadata.
  const crcTable=Uint32Array.from({length:256},(_,v)=>{
    for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);
    return v;
  });
  function zip(files){
    let offset=0,dirSize=0;
    const parts=[],directory=[];
    for(const [path,xml] of files){
      const filename=encoder.encode(path),data=encoder.encode(xml);
      let crc=-1;
      for(const b of data)crc=(crc>>>8)^crcTable[(crc^b)&255];
      const head=new DataView(new ArrayBuffer(30));
      head.setUint32(0,0x04034b50,true);
      head.setUint16(4,20,true);
      head.setUint16(12,33,true); // 1980-01-01
      head.setUint32(14,~crc,true);
      head.setUint32(18,data.length,true);
      head.setUint32(22,data.length,true);
      head.setUint16(26,filename.length,true);
      const entry=new DataView(new ArrayBuffer(46));
      entry.setUint32(0,0x02014b50,true);
      entry.setUint16(4,20,true);
      new Uint8Array(entry.buffer,6,26).set(new Uint8Array(head.buffer,4));
      entry.setUint32(42,offset,true);
      parts.push(head,filename,data);
      directory.push(entry,filename);
      offset+=head.byteLength+filename.length+data.length;
      dirSize+=entry.byteLength+filename.length;
    }
    const end=new DataView(new ArrayBuffer(22));
    end.setUint32(0,0x06054b50,true);
    end.setUint16(8,files.length,true);
    end.setUint16(10,files.length,true);
    end.setUint32(12,dirSize,true);
    end.setUint32(16,offset,true);
    return new Blob([...parts,...directory,end],{type:mime+'.sheet'});
  }
  function workbook(term){
    const relation=(i,type,path)=>'<Relationship Id="r'+i+'" Type="'+rel+'/'+type+'" Target="'+path+'"/>';
    const links=body=>'<Relationships xmlns="'+pkg+'/relationships">'+body+'</Relationships>';
    const type=(path,kind)=>'<Override PartName="/xl/'+path+'" ContentType="'+mime+'.'+kind+'+xml"/>';
    const title='  SGS   /   '+(term.demo?'【示例】':'')+term.name+'   ·   掼蛋 '+term.first+' / 3 / 2 / 1   ·   ';
    const entries=[['_rels/.rels',links(relation(1,'officeDocument','xl/workbook.xml'))],['xl/styles.xml',styles()]];
    let refs='',rels=relation(0,'styles','styles.xml');
    let types=type('workbook.xml','sheet.main')+type('styles.xml','styles');
    tables(term).forEach((s,index)=>{
      const i=index+1,path='worksheets/sheet'+i+'.xml';
      entries.push(['xl/'+path,sheet((index<3?title:'  SGS   /   '+(term.demo?'【示例】':'')+term.name+'   ·   综合赛   ·   ')+s.name,s)]);
      refs+='<sheet name="'+s.name+'" sheetId="'+i+'" r:id="r'+i+'"/>';
      rels+=relation(i,'worksheet',path);
      types+=type(path,'worksheet');
    });
    entries.push(['xl/workbook.xml','<workbook xmlns="'+ns+'" xmlns:r="'+rel+'">'+
      '<bookViews><workbookView activeTab="0"/></bookViews><sheets>'+refs+'</sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels',links(rels)],
      ['[Content_Types].xml','<Types xmlns="'+pkg+'/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Default Extension="xml" ContentType="application/xml"/>'+types+'</Types>']);
    return zip(entries);
  }

  async function encodeFile(file){
    const bytes=new Uint8Array(await file.arrayBuffer());
    // Keep chunks divisible by three, so only the last base64 fragment needs padding.
    const chunks=[],step=3*8192;
    for(let i=0;i<bytes.length;i+=step)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+step))));
    return chunks.join('');
  }

  window.encodeClubFile=encodeFile;
  window.exportClubXlsx=async function exportClubXlsx(){
    if(!T||!state?.term||T.id!==state.term.id)return explain('请先打开需要导出的联赛学期。');
    if(typeof cloudUnsent!=='undefined'&&cloudUnsent)return explain('有一笔记分还未收到确认，请先核对记录再导出。');
    let file,name;
    try{
      name=(T.unified?'SGS 综合赛 · ':'SGS 掼蛋 · ')+T.name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_')+'.xlsx';
      file=workbook(T);
    }catch{
      return explain('学期成绩未能核对完整，请刷新积分板再导出。');
    }
    try{
      if(native){
        const result=await api('native/save',{name,base64:await encodeFile(file)});
        if(!result.done)return;
      }else{
        const a=document.createElement('a'),u=URL.createObjectURL(file);
        try{
          a.href=u;a.download=name;
          document.body.append(a);a.click();
        }finally{
          a.remove();setTimeout(()=>URL.revokeObjectURL(u),15000);
        }
      }
      const label=typeof connected!=='undefined'&&!connected?'上次同步的成绩':T.unified?'固定搭档与综合赛六张表':'学期积分榜、每局明细和固定搭档';
      toast((native?'已保存 Excel，含':'已发起 Excel 下载，含')+label+'。');
    }catch{
      explain(native?'Excel 保存失败，请换一个可写入的文件夹再试。':'无法下载 Excel，请检查浏览器下载权限再试。');
    }
  };
})();
