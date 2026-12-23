import sys,subprocess,numpy as np
from scipy.signal import butter,sosfiltfilt
sr=48000
def load(p):
    r=subprocess.run(['ffmpeg','-v','error','-i',p,'-f','f32le','-ac','2','-ar','48000','-'],capture_output=True).stdout
    return np.frombuffer(r,np.float32).reshape(-1,2)
def db(x): return 20*np.log10(max(x,1e-9))
p=sys.argv[1]; ts=[float(a) for a in sys.argv[2:]]
x=load(p).mean(1)
def band(lo,hi): return sosfiltfilt(butter(4,[lo,hi],'band',fs=sr,output='sos'),x)
B={'full':x,'sub20-80':band(20,80),'80-250':band(80,250),'250-2k':band(250,2000),'2-6k':band(2000,6000),'6-15k':band(6000,15000)}
def r(y,a,b): 
    s=y[max(0,int(a*sr)):int(b*sr)]; return db(np.sqrt((s**2).mean()))
for t in ts:
    print('t',t,p.split('/')[0])
    for k,y in B.items():
        pre=r(y,t-.5,t-.02)
        print('  %-9s pre %.0f | 0-60ms %+.1f | 60-200 %+.1f | 200-500 %+.1f | .5-1.0 %+.1f'%(k,pre,r(y,t,t+.06)-pre,r(y,t+.06,t+.2)-pre,r(y,t+.2,t+.5)-pre,r(y,t+.5,t+1)-pre))
