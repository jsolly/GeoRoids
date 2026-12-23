"""Per-event profile: loud events in a clip (or named cue groups) -> band shares of first 150 ms, HP250 peak, decay."""
import sys,json,subprocess,os,numpy as np
from scipy import signal
from mix import load
db=lambda p:10*np.log10(p+1e-12)
sos=signal.butter(4,250,'hp',fs=48000,output='sos')
B=[(20,100),(100,250),(250,600),(600,1500),(1500,6000),(6000,16000)]
def prof(m,h,i):
    seg=m[i:i+7200]; X=np.abs(np.fft.rfft(seg*np.hanning(len(seg))))**2; f=np.fft.rfftfreq(len(seg),1/48000)
    T=X[(f>=20)].sum(); sh=[db(X[(f>=a)&(f<b)].sum()/T) for a,b in B]; punch=db(X[(f>=100)&(f<500)].sum()/T)
    e=lambda x:np.sqrt(np.convolve(x[max(0,i-2400):i+72000]**2,np.ones(2400)/2400,'same')+1e-12)
    a=20*np.log10(e(m));b=20*np.log10(e(h)); o=2400 if i>=2400 else i
    pk=b[o-480:o+9600]; j=int(np.argmax(pk))+o-480
    dec=[b[min(len(b)-1,j+int(s*48000))]-b[j] for s in(.1,.2,.4,.8)]
    return sh,punch,a[o-480:o+9600].max(),b[j],(j-o)/48,dec
def events(m,h,n):
    e=db(np.convolve(m**2,np.ones(960)/960,'same')[::480]+1e-9); d=np.array([e[max(0,k):k+8].max()-np.median(e[max(0,k-20):k+1]) if k>3 else 0 for k in range(len(e)-10)])
    pk,_=signal.find_peaks(d,distance=30); pk=pk[np.argsort(-(d[pk]+.5*e[pk]))][:n]; return sorted(pk*480)
if __name__=='__main__':
    n=int(os.environ.get('N','5')); flt=[a[2:].split(',') for a in sys.argv[1:] if a.startswith('-g')]; bed=os.environ.get('BED')
    print('%-46s'%'',' '.join('%6s'%f'{a}-' for a,b in B),' punch | full  hp250 @ms | hp decay .1 .2 .4 .8')
    for f in [a for a in sys.argv[1:] if not a.startswith('-g')]:
        x=load(f);m=x.mean(1);h=signal.sosfiltfilt(sos,m) if 0 else signal.sosfilt(sos,m); s=(x[:,0]-x[:,1])/2
        print('##','/'.join(f.split('/')[-3:]),'side/mid %.1f'%db((s**2).mean()/(m**2).mean()))
        cj=f.replace('.mp4','.cues.json').replace('.wav','.cues.json')
        if os.path.exists(cj):
            d=json.load(open(cj)); cs=sorted(d['cues'],key=lambda c:c['t']); g=[]
            for c in cs:
                nme=(c.get('sound') or 'osc').split('/')[-1].replace('.mp3','')
                if g and c['t']-g[-1][0]<.04: g[-1][1].append(nme)
                else: g.append([c['t'],[nme]])
            ev=[(t,' '.join(s)) for t,s in g if 0<=t<len(m)/48000-.2 and (not flt or any(k in q for k in flt[0] for q in s))]
        else: ev=[(i/48000,'') for i in events(m,h,n)]
        for t,nme in ev:
            i=int((t+(.06 if f.endswith('mp4') and nme else 0))*48000)
            sh,p,a,b,at,dec=prof(m,h,i); print('%6.2f %-39s'%(t,nme[:39]),' '.join('%6.1f'%v for v in sh),'%6.1f | %5.1f %5.1f %4d |'%(p,a,b,at),' '.join('%5.1f'%v for v in dec))
