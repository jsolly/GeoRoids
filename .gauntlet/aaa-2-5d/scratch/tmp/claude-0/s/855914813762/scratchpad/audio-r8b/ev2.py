"""absolute low/mid/high 40ms peak (dBFS) and rise per cue group, critic's method"""
import sys,json,subprocess,numpy as np
from mix import load
def band(x,lo,hi):
    X=np.fft.rfft(x);f=np.fft.rfftfreq(len(x),1/48000);X[(f<lo)|(f>=hi)]=0;return np.fft.irfft(X,len(x))
db=lambda p:10*np.log10(p+1e-10)
flt=None
args=sys.argv[1:]
if args[0].startswith('-g'): flt=args[0][2:].split(','); args=args[1:]
for f in args:
    st=load(f);x=st.mean(1);d=json.load(open(f.replace('.mp4','.cues.json').replace('.wav','.cues.json')))
    cues=d['cues'] if isinstance(d,dict) else d
    print('\n==',f)
    B=[band(x,20,120),band(x,120,2500),band(x,2500,18000)]
    g=[]
    for c in sorted(cues,key=lambda c:c['t']):
        s=(c.get('sound') or 'osc').split('/')[-1].replace('.mp3','')
        if c['t']<-.05 or c['t']>len(x)/48000: continue
        if g and c['t']-g[-1][0]<.05: g[-1][1].append(s)
        else: g.append([c['t'],[s]])
    for t,ss in g:
        if flt and not any(k in s for s in ss for k in flt): continue
        i=int((t+(.06 if f.endswith('mp4') else 0))*48000); out=[]
        for b in B:
            pre=(b[max(0,i-14400):max(1,i-1440)]**2).mean() if i>2000 else 1e-9
            k=[(b[j:j+1920]**2).mean() for j in range(max(0,i-1440),min(len(b)-1920,i+9600),480)] or [1e-9]
            out.append((db(max(k))-db(pre),db(max(k)),int(np.argmax(k))*10-30))
        print('%6.2f lo%+5.1f(%5.1f@%3d) mid%+5.1f(%5.1f) hi%+5.1f(%5.1f)'%(t,*out[0],*out[1][:2],*out[2][:2]),','.join(ss)[:110])
