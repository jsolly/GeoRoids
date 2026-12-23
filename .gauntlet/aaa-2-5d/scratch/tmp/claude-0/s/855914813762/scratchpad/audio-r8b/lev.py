# 0.5s loudness contour, full and hp250, with log marks
import sys,json,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
for f in sys.argv[1:]:
    x=load(f);h=signal.sosfilt(signal.butter(4,250,'hp',fs=48000,output='sos'),x,axis=0);w=24000
    a=[db((x[i:i+w]**2).mean()) for i in range(0,len(x)-w+1,w)];b=[db((h[i:i+w]**2).mean()) for i in range(0,len(x)-w+1,w)]
    print('==',f);print('full',' '.join('%.0f'%v for v in a));print('hp  ',' '.join('%.0f'%v for v in b))
    try: print([ (round(l['t'],1),l['ev']) for l in json.load(open(f[:-4]+'.cues.json')).get('log',[])][:30])
    except Exception as e: print(e)
