import sys,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
for f in sys.argv[1:]:
    x=load(f);m=x.mean(1);s=(x[:,0]-x[:,1])/2;o=[]
    for a,b in((20,200),(200,1000),(1000,5000),(5000,16000)):
        q=signal.butter(3,(a,b),'bp',fs=48000,output='sos'); o.append(db((signal.sosfilt(q,s)**2).mean())-db((signal.sosfilt(q,m)**2).mean()))
    print('%-34s all %5.1f | 20-200 %5.1f 200-1k %5.1f 1-5k %5.1f 5k+ %5.1f | rms %5.1f'%('/'.join(f.split('/')[-2:]),db((s**2).mean()/(m**2).mean()),*o,db((m**2).mean())))
