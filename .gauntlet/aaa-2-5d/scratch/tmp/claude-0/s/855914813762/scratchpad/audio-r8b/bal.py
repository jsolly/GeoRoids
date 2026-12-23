import sys,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
B=[(30,120),(120,400),(400,1500),(1500,5000),(5000,15000)]
def L(x): return [db((signal.sosfilt(signal.butter(3,b,'bp',fs=48000,output='sos'),x,axis=0)[48000*2:]**2).mean()) for b in B]
for p in('desktop','phone'):
  for s in('haul','cruise','mine','damage'):
    a=L(load(f'rt/{p}-nm/{s}.wav'));b=L(load(f'rt/{p}-ns/{s}.wav'));c=L(load(f'rt/{p}-h/{s}.wav'))
    print('%-8s%-7s sfx'%(p,s),' '.join('%6.1f'%v for v in a),'| music',' '.join('%6.1f'%v for v in b),'| sfx-music',' '.join('%6.1f'%(u-v) for u,v in zip(a,b)),'| full',' '.join('%6.1f'%v for v in c))
