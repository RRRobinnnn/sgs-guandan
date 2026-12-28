import verify as v
v.fun=v.compile_cpp()
rows=[]
for k,(minutes,pace,reserve) in enumerate([(30,1.,240),(35,1.,240),(40,1.,240),(35,1.35,330),(40,1.35,330)]):
 for n in [4,5,6,7,8]:
    for s in [0,3]:
        b,x=v.draw(n,mins=minutes,style=0,rotate=bool(s),pace=pace,reserve=reserve,m=12000,scenario=201+k)
        r=dict(minutes=minutes,pace=pace,n=n,mode='大盲' if s else '庄位',any_miss=(b[:,22]>0).mean(),active_miss=(b[:,23]>0).mean(),finish=((b[:,18]<=minutes*60)&(b[:,17]>0)).mean())
        rows.append(r)
        if n==8: print(r,flush=True)
v.save('大盲轮转',rows)
