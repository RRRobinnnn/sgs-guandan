"""Run with Python 3.10+, numpy and a C++17 compiler. No network, no player data."""
import ctypes as C
import subprocess, os, sys, pathlib, csv, itertools, math, collections
import numpy as np

ROOT=pathlib.Path(__file__).resolve().parent
os.chdir(ROOT)
DEV='--dev' in sys.argv
SEED=20261227 if DEV else 85170492
SAMPLES=5000 if DEV else 30000
SEASONS=10000 if DEV else 60000
OUT=ROOT/('试算' if DEV else '复测结果')
OUT.mkdir(exist_ok=True)
TMP=pathlib.Path(subprocess.check_output(['mktemp','-d'],text=True).strip())
CC=os.environ.get('CXX','c++')
def compile_cpp():
    common=[CC,'-std=c++17','-O3','deal.cpp']
    subprocess.run(common+['-DTEST','-o',str(TMP/'cardtest')],check=True)
    check=subprocess.check_output([str(TMP/'cardtest')],text=True)
    assert list(map(int,check.splitlines()[0].split()))==[1302540,1098240,123552,54912,10200,5108,3744,624,40]
    print(check,flush=True)
    subprocess.run(common+['-fPIC','-dynamiclib' if sys.platform=='darwin' else '-shared','-o',str(TMP/'deal.so')],check=True)
    fun=C.CDLL(str(TMP/'deal.so')).simulate
    fun.argtypes=[C.c_ulonglong]+[C.c_int]*5+[C.c_double,C.c_int,C.c_int,C.c_void_p]
    fun.restype=None
    return fun
def save(name, rows):
    with (OUT/(name+'.csv')).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=rows[0].keys())
        w.writeheader()
        for row in rows:w.writerow({k:round(v,7) if isinstance(v,(float,np.floating)) else v for k,v in row.items()})

def draw(n,mins=35,h=2,style=0,pace=1.,reserve=240,hero=0,m=SAMPLES,scenario=0,rotate=True):
    buf=np.zeros((m,24),np.int32)
    seed=SEED*100000+scenario*1000+100*hero+10*h+n
    fun(seed,m,n,mins,h,style+3*int(rotate),pace,reserve,hero,buf.ctypes.data)
    c=buf[:,:16].reshape(m,2,8)[:,:h,:n]
    assert np.all(c.sum(axis=-1)==400*n) and (c>=0).all() and (c%10==0).all()
    return buf,c.astype(float)-400

gaps=np.array(list(itertools.product([-5,-3,-1,1,3,5],repeat=4))).sum(axis=1)*2.5
SD=float(gaps.std())
SCALE=50/3
def convert(d):
    p=np.maximum(d,0).sum(axis=1,keepdims=True)
    m=abs(d).max(axis=1,keepdims=True)
    k=12+4*d.shape[1]
    return k*d/(10+np.maximum(60,(p+m)/2))

def methods(x):
    total=x.sum(axis=1)
    old=(50*x/np.maximum(400,abs(x).max(axis=-1,keepdims=True))).mean(axis=1)
    raw=50*total/np.maximum(400*x.shape[1],abs(total).max(axis=-1,keepdims=True))
    rms=np.sqrt((total**2).mean(axis=1,keepdims=True))
    scale=SCALE*total/np.maximum(60,rms)
    return {'逐段最大值':old,'合计最大值':raw,'均方根':scale,'桌内标准化':convert(total)}
def check(data,z):
    assert np.max(abs(z.sum(axis=1)))<1e-8 and np.max(abs(z))<=50.000001
    assert np.all(z[data==0]==0)
    assert (np.diff(np.take_along_axis(z,np.argsort(data),axis=1),axis=1)>-1e-8).all()
def table(n,name,cfg,idx):
    b,x=draw(n,**cfg,scenario=idx)
    h=x.shape[1];mins=cfg.get('mins',35)
    valid=(b[:,16:16+h]>0).all(axis=1)
    x=x[valid]
    d=x.sum(axis=1)
    pool=methods(x)
    for key,z in pool.items():
        if key!='逐段最大值':check(d,z)
    zero_missed=((d==0)&(abs(pool['逐段最大值'])>1e-6)).any(axis=1)
    assert np.max(b[:,19])<n
    row=dict(scene=name,n=n,rows=len(b),valid=len(d),mins=mins,halves=h,hands=np.median(b[:,16]+b[:,17]),hands_p10=np.percentile(b[:,16]+b[:,17],10),
        active_miss_bb=(b[:,23]>0).mean(),miss_bb=(b[:,22]>0).mean(),empty_second=(b[:,17]==0).mean() if h==2 else 0,finish=((b[:,18]<=mins*60)&valid).mean(),
        duration_p90=np.percentile(b[:,18],90)/60,first_bust=b[:,19].mean()/n,wait5=(b[:,20]>300).mean(),
        wait10=(b[:,20]>600).mean(),wait_p90=np.percentile(b[:,20],90)/60,min_plays_median=np.median(b[:,21]),
        fair_zero_fail=zero_missed.mean(),rms_floor=(np.sqrt((d*d).mean(axis=1))<60).mean())
    for k,z in pool.items():
        row[k+'_SD']=z.std()
        row[k+'_skew']=np.mean((z/z.std())**3)
    return row,pool
def g_table(rng,count,teams):
    pts=rng.choice(gaps,size=(count,teams))
    return (pts[:,:,None]*[1,1,-1,-1]).reshape(count,-1)
def seasons(pool,methods_to_run,total,seed,local=0,fixed=False):
    rng=np.random.default_rng(seed)
    # Primary comparison: independent profiles. Secondary: one real-sized club per replication.
    sizes=[2,local-2,4] if local else [8,8,8]
    cuts=np.cumsum([0]+sizes)
    sums={m:np.zeros((total,sum(sizes))) for m in methods_to_run}
    results=[]
    for w in range(1,13):
        if local:
            gi=[0,1,local+2*(w%2),local+2*(w%2)+1]
            pi=[*range(2,local),local+2*(1-w%2),local+2*(1-w%2)+1]
            gt=g_table(rng,total,1)
            g=gt if fixed else np.take_along_axis(gt,rng.random((total,4)).argsort(axis=1),axis=1)
            perm=rng.random((total,local)).argsort(axis=1)
            idx=rng.integers(0,len(pool[local][methods_to_run[0]]),total)
            sample={m:np.take_along_axis(pool[local][m][idx],perm,axis=1) for m in methods_to_run}
        else:
            gi=[*range(8),*range(16+(w%2)*4,20+(w%2)*4)]
            pi=[*range(8,16),*range(20-(w%2)*4,24-(w%2)*4)]
            g=rng.choice(gaps,(total,12))
            sample={m:np.empty_like(g) for m in methods_to_run}
            shape=rng.choice([4,5,6,7,8],(total,12),p=[.25,.3,.3,.1,.05])
            for n in range(4,9):
                mask=shape==n
                idx=rng.integers(0,pool[n][methods_to_run[0]].size,int(mask.sum()))
                for m in methods_to_run: sample[m][mask]=pool[n][m].ravel()[idx]
        for m,s in sums.items():
            s[:,gi]+=g
            s[:,pi]+=sample[m]
            if w in (4,8,12):
                if local:assert abs(s.sum(axis=1)).max()<1e-7
                wins=s>=s.max(axis=1,keepdims=True)-1e-8
                shares=wins/wins.sum(axis=1,keepdims=True)
                out=dict(method=m,weeks=w,seasons=total)
                for j,key in enumerate(['G','T','mix']):
                    a=shares[:,cuts[j]:cuts[j+1]].sum(axis=1)
                    out[key]=a.mean()
                    out[key+'_target']=sizes[j]/sum(sizes)
                    out[key+'_se']=a.std()/np.sqrt(total)
                    out[key+'_sd']=s[:,cuts[j]:cuts[j+1]].std()
                results.append(out)
    return results
def skills():
    rows=[]
    rng=np.random.default_rng(SEED+300)
    for n in range(4,9):
        b,x=draw(n,hero=1,m=SAMPLES,scenario=70)
        z=methods(x[(b[:,16:18]>0).all(axis=1)])['桌内标准化']
        ix=rng.integers(0,len(z),(SEASONS,12))
        diff=z[ix,0]-z[ix,rng.integers(1,n,ix.shape)]
        row=dict(game='德州',n=n,mean=z[:,0].mean(),mean_se=z[:,0].std()/np.sqrt(len(z)))
        for k in [1,4,8,12]:
            cum=diff[:,:k].sum(axis=1)
            row['win'+str(k)]=(cum>1e-9).mean()+.5*(abs(cum)<1e-9).mean()
        rows.append(row)
    # 52% head-team probability. A random other seat is partner with probability one third.
    g=(rng.choice([1,3,5],(SEASONS,12,4))*rng.choice([1,-1],(SEASONS,12,4),p=[.52,.48])).sum(axis=2)*2.5
    row=dict(game='掼蛋',n=4,mean=g.mean(),mean_se=g.std()/np.sqrt(g.size))
    diff=2*g*(rng.random(g.shape)<2/3)
    for k in [1,4,8,12]:
        cum=diff[:,:k].sum(axis=1)
        row['win'+str(k)]=(cum>0).mean()+.5*(cum==0).mean()
    rows.append(row)
    save('优势者',rows)
    print('skill',[(r['game'],r['n'],round(float(r['win12']),3)) for r in rows])
def attendance(pool):
    rng=np.random.default_rng(SEED+501)
    rows=[]
    for game in ['掼蛋','德州','混合']:
        s=np.zeros((SEASONS,24))
        for i in range(12):
            groups=np.arange(i//4*8,24)
            if game=='掼蛋' or (game=='混合' and i%2==0):
                scores=rng.choice(gaps,(SEASONS,len(groups)))
            else:
                scores=np.empty((SEASONS,len(groups)))
                n=rng.choice([4,5,6,7,8],size=scores.shape,p=[.25,.30,.30,.10,.05])
                for j in range(4,9):
                    mask=n==j
                    scores[mask]=rng.choice(pool[j]['桌内标准化'].ravel(),mask.sum())
            s[:,groups]+=scores
        num=np.repeat([4,8,12],8)
        for k,v in [('累计',.8*s),('平均',8*s/num),('八场中性',8*s/(num+8)),('平方根',s/np.sqrt(num))]:
            win=v>=v.max(axis=1,keepdims=True)-1e-8
            shares=(win/win.sum(axis=1,keepdims=True)).reshape(SEASONS,3,8).sum(axis=2).mean(axis=0)
            rows.append(dict(game=game,rule=k,**{'n'+str(a):b for a,b in zip([4,8,12],shares)}))
    save('出勤',rows)
    print('attendance',' '.join('%.2f/%.2f/%.2f'%(r['n4'],r['n8'],r['n12']) for r in rows))
def sensitivity(pool):
    global gaps
    orig=gaps
    rng=np.random.default_rng(SEED+1501)
    rows=[]
    for i,(label,p) in enumerate([('小分差',[.4,.4,.2]),('大分差',[.25,.3,.45])]):
        gaps=2.5*(rng.choice([1,3,5],size=(200000,4),p=p)*rng.choice([-1,1],size=(200000,4))).sum(axis=1)
        newpool={}
        for n,x in pool.items():
            z=x['桌内标准化']
            newpool[n]={'固定':z,'次季模拟校准':z*min(gaps.std()/SD,50/44)}
        for r in seasons(newpool,['固定','次季模拟校准'],SEASONS,SEED+511+i):
            rows.append(dict(scene=label,guandan_sd=gaps.std(),**r))
    gaps=orig
    save('掼蛋敏感性',rows)
def stop_risk(pool):
    rng=np.random.default_rng(SEED+2354)
    rows=[]
    for game in ['掼蛋','混合']:
        s=np.zeros((SEASONS,24))
        locked=np.full((SEASONS,8),-np.inf)
        for i in range(1,13):
            if i%2 or game=='掼蛋':
                s+=rng.choice(gaps,size=s.shape)
            else:
                shape=rng.choice([4,5,6,7,8],s.shape,p=[.25,.30,.30,.10,.05])
                for n in range(4,9):
                    mask=shape==n
                    s[mask]+=rng.choice(pool[n]['桌内标准化'].ravel(),mask.sum())
            v=s/np.sqrt(i)
            if i>=4:
                hit=(locked==-np.inf)&(v[:,:8]>=1.5*SD)
                locked[hit]=v[:,:8][hit]
            if i==8: fixed=v.copy()
        opt=v.copy()
        opt[:,:8]=np.maximum(locked,np.where(locked==-np.inf,v[:,:8],-np.inf))
        for label,score in [('打满十二',v),('达标停赛',opt),('统一前八',fixed)]:
            winners=score>=score.max(axis=1,keepdims=True)-1e-8
            rate=(winners[:,:8].sum(axis=1)/winners.sum(axis=1)).mean()
            rows.append(dict(game=game,rule=label,win=rate))
    save('选择性停赛',rows)
def physical():
    inventory=np.array([40,20,20,20])
    den=np.array([10,20,50,100])
    a=np.array([4,3,2,2])
    b=np.array([3,1,1,3])
    assert a@den==b@den==400
    for n in range(4,9):
        assert min(inventory-min(n,6)*a-max(0,n-6)*b)>=0
    for n in range(4,9):
        test=np.array([[0]*n,[400*(n-1)]+[-400]*(n-1),[10,-10]+[0]*(n-2),[10]*(n-1)+[-10*(n-1)]],float)
        check(test*2,methods(np.stack([test,test],axis=1))['桌内标准化'])
    assert len(gaps)==1296 and math.isclose(SD,math.sqrt(875/3))

def main():
    physical()
    cases=[('常规',{}),('连续一场',dict(h=1)),('30分钟',dict(mins=30)),('40分钟',dict(mins=40)),('保守',dict(style=1)),('激进',dict(style=2)),('慢速',dict(pace=1.35)),('短慢保守',dict(mins=30,pace=1.35,style=1)),('慢速预留',dict(pace=1.35,reserve=330)),('短慢保守预留',dict(mins=30,pace=1.35,style=1,reserve=330)),('慢速40分',dict(mins=40,pace=1.35,reserve=330))]
    table_rows=[];season_rows=[]
    for idx,(name,cfg) in enumerate(cases):
        pool={}
        for n in range(4,9):
            r,pool[n]=table(n,name,cfg,idx)
            table_rows.append(r)
        if idx==0:attendance(pool);sensitivity(pool);stop_risk(pool)
        rows=table_rows[-5:]
        print(name,'SD,finish,median hands,wait10',' '.join('%.2f/%.3f/%d/%.2f'%(r['桌内标准化_SD'],r['finish'],r['hands'],r['wait10']) for r in rows),flush=True)
        for local in [0,4,5,6,7,8,-6]:
            if name!='常规' and local:continue
            for r in seasons(pool,list(pool[4]),SEASONS,SEED+idx*10+abs(local),abs(local),local<0):
                key='独立' if not local else ('固定搭档6' if local<0 else '同场'+str(local))
                season_rows.append(dict(scene=name,layout=key,**r))
                if r['weeks']==12 and (not local or r['method']=='桌内标准化'):
                    print(key,r['method'],' '.join('%.2f'%(r[k]*100) for k in ['G','T','mix']),flush=True)
        save('桌次',table_rows);save('学期',season_rows)
if __name__=='__main__':
    fun=compile_cpp()
    main()
    skills()
