# hp250 & full 20ms... per 50ms window from t0
import sys,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
t0=float(sys.argv[1]);n=int(sys.argv[2])
for f in sys.argv[3:]:
    x=load(f);h=signal.sosfilt(signal.butter(4,250,'hp',fs=48000,output='sos'),x,axis=0);i=int(t0*48000)
    for nm,y in(('full',x),('hp',h)): print(f[-24:],nm,' '.join('%5.1f'%db((y[i+k*2400:i+(k+1)*2400]**2).mean()) for k in range(n)))
