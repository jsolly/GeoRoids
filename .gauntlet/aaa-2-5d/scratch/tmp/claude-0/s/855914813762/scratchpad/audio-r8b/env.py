import sys,numpy as np
from mix import load
from scipy import signal
f=sys.argv[1];w=float(sys.argv[2]) if len(sys.argv)>2 else 1
x=load(f);n=int(48000*w);h=signal.sosfilt(signal.butter(4,250,'hp',fs=48000,output='sos'),x,axis=0)
db=lambda p:10*np.log10(p+1e-12)
print(f);print(' '.join('%5.1f'%(i*w) for i in range(len(x)//n)))
for y in(x,h): print(' '.join('%5.1f'%db((y[i*n:(i+1)*n]**2).mean()) for i in range(len(x)//n)))
