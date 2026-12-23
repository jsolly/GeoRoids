import sys,subprocess,numpy as np
def load(f):
    r=subprocess.run(['ffmpeg','-v','error','-i',f,'-vn','-ac','2','-ar','48000','-f','f32le','-'],capture_output=True).stdout
    return np.frombuffer(r,np.float32).reshape(-1,2)
db=lambda p:10*np.log10(p+1e-12)
def band(X,f,a,b): m=(f>=a)&(f<b); return (np.abs(X[m])**2).sum()
if __name__=="__main__": print(f"{'clip':42s} LUFS  LRA | rms   sp50 sp95/5 | rel: 20-60 60-120 120-1k 1-4k 4k+ | onsets/s crest")
for f in (sys.argv[1:] if __name__=="__main__" else []):
    x=load(f); m=x.mean(1)
    if len(m)<48000: continue
    e=subprocess.run(['ffmpeg','-hide_banner','-nostats','-i',f,'-vn','-af','ebur128','-f','null','-'],capture_output=True,text=True).stderr
    s=e[e.rfind('Summary'):]
    g=lambda k:float(s.split(k)[1].split()[0])
    I=g('I:');L=g('LRA:')
    w=2400; r=db((m[:len(m)//w*w].reshape(-1,w)**2).mean(1))
    w2=19200; r2=db((m[:len(m)//w2*w2].reshape(-1,w2)**2).mean(1))
    X=np.fft.rfft(m); fr=np.fft.rfftfreq(len(m),1/48000); T=band(X,fr,20,20000)
    b=[db(band(X,fr,a,c)/T) for a,c in((20,60),(60,120),(120,1000),(1000,4000),(4000,20000))]
    # onsets: spectral flux
    n=1024; F=np.abs(np.lib.stride_tricks.sliding_window_view(m,n)[::480]*np.hanning(n)).astype(np.float32) if 0 else None
    print(f"{f[-42:]:42s} {I:5.1f} {L:4.1f} | {db((m**2).mean()):5.1f} {np.percentile(r,90)-np.percentile(r,10):5.1f} {np.percentile(r,95)-np.percentile(r,5):5.1f} | "+' '.join(f'{v:6.1f}' for v in b)+f" | {20*np.log10(np.abs(m).max()+1e-9)-db((m**2).mean()):4.1f}")
