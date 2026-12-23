import sys,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
# hp150 level every 0.25 s
for f in sys.argv[1:]:
    x=load(f);h=signal.sosfilt(signal.butter(4,150,'hp',fs=48000,output='sos'),x,axis=0)
    r=db((h[:len(h)//12000*12000].reshape(-1,12000,2)**2).mean((1,2)))
    print(f[-24:],'p95-p5 %.1f'%(np.percentile(r[4:],95)-np.percentile(r[4:],5)));print(' '.join('%4.0f'%v for v in r))
