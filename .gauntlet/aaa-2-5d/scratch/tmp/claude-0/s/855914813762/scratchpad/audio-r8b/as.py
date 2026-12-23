import sys,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-14)
for f in sys.argv[1:]:
    x=load(f);m=x.mean(1);s=(x[:,0]-x[:,1])/2;o=[];T=(m**2).mean()+(s**2).mean()
    for a,b in((20,200),(200,1000),(1000,5000),(5000,16000)):
        q=signal.butter(3,(a,b),'bp',fs=48000,output='sos');M=(signal.sosfilt(q,m)**2).mean();Z=(signal.sosfilt(q,s)**2).mean();o+= [db(Z)-db(M),db((M+Z)/T)]
    print('%-26s'%f.split('/')[-1],' '.join('w%6.1f e%6.1f |'%(o[i],o[i+1]) for i in range(0,8,2)))
