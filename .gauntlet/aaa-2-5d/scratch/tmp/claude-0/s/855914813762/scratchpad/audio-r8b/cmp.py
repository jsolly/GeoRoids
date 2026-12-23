"""critic-like table: LUFS, side/mid by band, onset counts by band, punch above bed, spread hp250"""
import sys,subprocess,numpy as np
from mix import load
from scipy import signal
db=lambda p:10*np.log10(p+1e-12)
def hp(x,a,b=None):
    s=signal.butter(4,a,'hp',fs=48000,output='sos') if b is None else signal.butter(3,(a,b),'bp',fs=48000,output='sos')
    return signal.sosfilt(s,x,axis=0)
def onsets(y,th=6):
    e=db(np.convolve(y**2,np.ones(960)/960,'same')[::480]+1e-9)
    r=np.array([e[k:k+4].max()-np.median(e[max(0,k-15):k+1]) for k in range(len(e)-4)])
    p,_=signal.find_peaks(r,height=th,distance=8); return len(p)/(len(y)/48000), np.percentile(r[p],80) if len(p) else 0
print('%-34s LUFS | S/M all <250 .25-2k 2k+ | on/s: low mid high (p80 rise) | hp250 sp95-5 '%'')
for f in sys.argv[1:]:
    x=load(f)
    if len(x)<96000: continue
    e=subprocess.run(['ffmpeg','-hide_banner','-nostats','-i',f,'-vn','-af','ebur128','-f','null','-'],capture_output=True,text=True).stderr
    I=float(e[e.rfind('Summary'):].split('I:')[1].split()[0])
    m=x.mean(1);s=(x[:,0]-x[:,1])/2
    sm=lambda a,b=None:db((hp(s,a,b)**2).mean()/(hp(m,a,b)**2).mean())
    o=[onsets(hp(m,a,b)) for a,b in((30,120),(120,2500),(2500,None))]
    h=hp(m,250);r=db((h[:len(h)//2400*2400].reshape(-1,2400)**2).mean(1))
    print('%-34s %5.1f | %5.1f %5.1f %5.1f %5.1f | '%(f[-34:],I,db((s**2).mean()/(m**2).mean()),sm(30,250),sm(250,2000),sm(2000)),' '.join('%4.1f(%4.1f)'%q for q in o),'| %5.1f'%(np.percentile(r,95)-np.percentile(r,5)))
