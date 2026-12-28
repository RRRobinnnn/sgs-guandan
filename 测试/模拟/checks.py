"""Independent table checks. Run after verify.py. No personal data."""
import csv, itertools, json
from pathlib import Path
import numpy as np
import verify as v
from math import sqrt
rng=np.random.default_rng(80913)
def scalar(row):
    pool=sum(max(x,0) for x in row)
    peak=max(abs(x) for x in row)
    d=10+max(60,(pool+peak)/2)
    return [50+(12+4*len(row))*x/d for x in row]
def previous(b):
    return 50+(50/3)*b/np.maximum(60,np.sqrt((b*b).mean(axis=1,keepdims=True)))
def winrate(s):
    champ=s>=s.max(axis=1,keepdims=True)-1e-9
    return (champ[:,:8].sum(axis=1)/champ.sum(axis=1)).mean()
counter=np.array([[200,-100,-40,-30,-20,-10],[300,-200,-40,-30,-20,-10]])
print('counterexample', previous(counter)[:,0],(50+v.convert(counter))[:,0])
assert np.diff(previous(counter)[:,0])[0]<0
assert np.diff(v.convert(counter)[:,0])[0]>0
cross=[]
for n in range(4,9):
    m=200000
    # Deliberately choose a wide range of zero-sum transfers, not an estimate of their incidence.
    d=rng.integers(-20,21,(m,n))*10
    d[:,0]-=d.sum(axis=1)
    d=d[(d[:,0]>=-790)]
    d[:len(d)//2,[0,1]]=d[:len(d)//2,[1,0]]
    moved=d.copy()
    change=rng.integers(1,np.minimum(80,(800+d[:,1])//10)+1)*10
    moved[:,0]+=change
    moved[:,1]-=change
    for data in [d,moved]:
        assert data.min()>=-800
        v.check(data,v.convert(data))
        assert np.allclose([scalar(row) for row in data[:400]],50+v.convert(data[:400]),rtol=0,atol=1e-11)
    x=v.convert(moved)-v.convert(d)
    old=previous(moved)-previous(d)
    fail=lambda a:int(((a[:,0]<=1e-10)|(a[:,1]>=-1e-10)).sum())
    assert not fail(x)
    cross.append(dict(n=n,tested=len(x),old_fail=fail(old),new_fail=fail(x)))
print(cross)
v.save('单调性',cross)
# Each simulated member sees independent opponents. Extra choice is counterfactual,
# not a frequency assumption about real players. Two possible opponents/team strengths.
rows=[]
for p in [.50,.52,.55]:
    size=60000
    def gen(n,prob):
        return (rng.choice([1,3,5],(size,n,4))*np.where(rng.random((size,n,4))<prob,1,-1)).sum(axis=2)*2.5
    neutral=sum(gen(24,.5) for _ in range(8))
    targeted=np.zeros((size,8));chosen=targeted.copy();normal=targeted.copy()
    for w in range(8):
        mag=rng.choice([1,3,5],(size,8,4))*2.5
        u=rng.random(mag.shape)
        base=(mag*np.where(u<.5,1,-1)).sum(2)
        normal+=base
        targeted+=(mag*np.where(u<p,1,-1)).sum(2)
        chosen+=np.maximum(base,gen(8,.5))
    for label,a in [('盲选',normal),('能先看对手',targeted),('事后择优',chosen)]:
        neutral[:,:8]=a
        rows.append(dict(p=p,policy=label,champ=winrate(neutral)))
v.save('选桌',rows)
print(rows)
