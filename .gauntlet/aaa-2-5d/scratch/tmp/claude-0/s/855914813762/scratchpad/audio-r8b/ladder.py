# median HP250 50ms-RMS peak per event kind in the first W ms, from sim or mix wavs with .cues.json
import sys,json,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
kinds=[('smash','smash-roll'),('swallow','furnace-swallow'),('damage','hull-plate'),('break','burst-'),('reward','furnace-reward'),('latch','tow-latch'),('chip','hit-'),('shot','laser-'),('count','ui-tick'),('hover','ui-')]
R={k:[] for k,_ in kinds}
for f in sys.argv[1:]:
    x=load(f);h=signal.sosfilt(signal.butter(4,250,'hp',fs=48000,output='sos'),x,axis=0)
    e=np.convolve((h**2).mean(1),np.ones(2400)/2400,'full')
    c=json.load(open(f[:-4]+'.cues.json'))['cues'];c.sort(key=lambda q:q['t'])
    used=[]
    for k,p in kinds:
        for q in c:
            if q['sound'].startswith(p) and not any(abs(q['t']-u)<.1 for u in used):
                W=.11 if k in('shot','chip','count') else .3
                a=int(q['t']*48000);R[k].append(db(e[a:a+int(W*48000)].max()));used.append(q['t'])
for k,v in R.items():
    if v: print('%-8s n=%2d median %.1f  range %.1f..%.1f'%(k,len(v),np.median(v),min(v),max(v)))
