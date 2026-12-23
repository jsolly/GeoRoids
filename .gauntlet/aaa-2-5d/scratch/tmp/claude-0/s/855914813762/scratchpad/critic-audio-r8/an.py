import sys,subprocess,numpy as np
from scipy.signal import butter,sosfiltfilt
def load(p):
    r=subprocess.run(['ffmpeg','-v','error','-i',p,'-f','f32le','-ac','2','-ar','48000','-'],capture_output=True).stdout
    return np.frombuffer(r,np.float32).reshape(-1,2)
def db(x): return 20*np.log10(np.maximum(x,1e-9))
sr=48000
for p in sys.argv[1:]:
    x=load(p); m=x.mean(1); n=480
    f=m[:len(m)//n*n].reshape(-1,n); rms=np.sqrt((f**2).mean(1))
    s=np.convolve(rms**2,np.ones(5)/5,'same')**.5
    d=db(s)
    # crest, 50ms spread
    bands=[(20,80),(80,250),(250,2000),(2000,6000),(6000,15000)]
    b=[]
    for lo,hi in bands:
        y=sosfiltfilt(butter(4,[lo,hi],'band',fs=sr,output='sos'),m); b.append(db(np.sqrt((y**2).mean())))
    # rises: max over (t..t+50ms) - mean (t-150..t)
    ev=[]
    for i in range(15,len(d)-6):
        r=d[i:i+6].max()-d[i-15:i].mean()
        ev.append((r,i*0.01))
    ev.sort(reverse=True); pk=[]
    for r,t in ev:
        if all(abs(t-q[1])>.2 for q in pk): pk.append((r,t))
        if len(pk)==6: break
    w=np.abs(x[:,0]-x[:,1])/2; side=db(np.sqrt((w**2).mean()))-db(np.sqrt((m**2).mean()))
    print(p.split('/')[-1],'crest %.1f p95-p10 %.1f'%(db(np.abs(m).max())-db(np.sqrt((m**2).mean())),np.percentile(d,95)-np.percentile(d,10)),'bands',' '.join('%.0f'%v for v in b),'side %.0f'%side,'rises',' '.join('%.1f@%.2f'%q for q in pk))
