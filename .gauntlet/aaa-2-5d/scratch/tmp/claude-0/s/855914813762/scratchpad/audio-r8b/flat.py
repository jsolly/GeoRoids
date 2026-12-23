# per event: 10ms peak envelope + crest in successive windows + share of samples near clip max
import sys,json,numpy as np
from mix import load
db=lambda p:20*np.log10(p+1e-9)
for f in sys.argv[1:]:
    x=load(f);m=x.mean(1);top=np.abs(m).max();print('==',f,'top %.1f'%db(top))
    try:
        c=json.load(open(f[:-4]+'.cues.json'))['cues'];ts=sorted({round(q['t'],2) for q in c if q['sound'].startswith(('burst-','furnace-swallow'))})
        t2=[];[t2.append(t) for t in ts if not t2 or t-t2[-1]>.1];ts=t2
    except Exception:
        n=480;e=np.sqrt((m[:len(m)//n*n].reshape(-1,n)**2).mean(1));d=np.array([db(e[i:i+3].max())-db(np.median(e[max(0,i-20):i+1])+1e-4) for i in range(len(e)-3)]);ts=[]
        for i in np.argsort(-d):
            if all(abs(i/100-t)>.4 for t in ts): ts.append(i/100)
            if len(ts)==4: break
        ts.sort()
    for t in ts:
        i=int(t*48000);w=[0,.02,.05,.1,.15,.2,.3,.4,.6]
        r=[db(np.sqrt((m[i+int(a*48000):i+int(b*48000)]**2).mean())) for a,b in zip(w,w[1:])];s=m[i:i+14400]
        print('%6.2f rms'%t,' '.join('%5.1f'%v for v in r),' crest300 %.1f'%(db(np.abs(s).max())-db(np.sqrt((s**2).mean()))),'near-top %.0f%%'%(100*(np.abs(m[i:i+9600])>.8*np.abs(s).max()).mean()))
