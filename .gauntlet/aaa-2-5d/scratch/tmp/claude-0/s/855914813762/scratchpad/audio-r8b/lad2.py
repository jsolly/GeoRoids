import sys,json,numpy as np,collections
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
K=[('smash','smash-roll'),('swallow','furnace-swallow'),('damage','hull-plate'),('break','burst-'),('reward','furnace-reward'),('latch','tow-latch'),('chip','hit-'),('shot','laser-')]
def pw(y,w):
    n=int(w*48000);c=np.cumsum(np.concatenate([np.zeros(n),(y.astype(float)**2).mean(1)]));return np.concatenate([(c[n:]-c[:-n])/n])
R=collections.defaultdict(list)
for f in sys.argv[1:]:
    x=load(f);h=signal.sosfilt(signal.butter(4,250,'hp',fs=48000,output='sos'),x,axis=0)
    c=sorted(json.load(open(f[:-4]+'.cues.json'))['cues'],key=lambda q:q['t']);used=[]
    P=pw
    E=[P(h,.05),P(h,.4),P(x,.05),P(x,.4)]
    for k,p in K:
        for q in c:
            if q['sound'].startswith(p) and not any(abs(q['t']-u)<.2 for u in used):
                a=int(q['t']*48000); a0=max(0,a-9600)
                W=.12 if k in('shot','chip') else .45
                R[k].append([db(e[a:a+int((W if i%2==0 else W+.1)*48000)].max()) for i,e in enumerate(E)]);used.append(q['t'])
print('kind       n | hp250 50ms: med min..max | hp 400ms | full 50ms | full 400ms')
for k,_ in K:
    if R[k]:
        a=np.array(R[k]);print('%-8s %3d |'%(k,len(a)),' | '.join('%6.1f %6.1f..%6.1f'%(np.median(a[:,i]),a[:,i].min(),a[:,i].max()) for i in range(4)))
