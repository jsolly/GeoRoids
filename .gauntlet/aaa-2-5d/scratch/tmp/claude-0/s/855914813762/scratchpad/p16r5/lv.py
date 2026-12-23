import subprocess,numpy as np,sys
R='/home/user/wt-p16-hangar/public/audio/sfx/'
def load(a,semi=0):
    f=48000/ (2**(semi/12))
    d=subprocess.run(['ffmpeg','-v','error','-i',f'{R}{a}-1.mp3','-ac','1','-ar','48000','-f','f32le','-'],capture_output=True).stdout
    x=np.frombuffer(d,np.float32); r=2**(semi/12)
    return np.interp(np.arange(0,len(x),r),np.arange(len(x)),x)
def mix(ls,g):
    n=48000*3; o=np.zeros(n)
    for a,db,dl,s in ls:
        x=load(a,s)[:n]; i=int(dl*48); x=x[:n-i]; o[i:i+len(x)]+=x*10**((db+g)/20)
    return o
def rep(name,o):
    w=7200; e=np.convolve(o**2,np.ones(w)/w,'valid')[::240]; p=e.max()
    k=e.argmax()*240; late=lambda ms:10*np.log10((o[k+int(ms*48):k+int(ms*48)+4800]**2).mean()+1e-12)
    print(f"{name:12s} rms150 {10*np.log10(p):.1f} peak {20*np.log10(abs(o).max()):.1f}  +400ms {late(400):.1f} +900ms {late(900):.1f}")
rep('explode',mix([('hangar-whoosh',0,0,0)],-11)); rep('unlatch',mix([('hangar-unlatch',0,0,0)],-12)); rep('select',mix([('ui-confirm',0,0,0)],-13)); rep('swap',mix([('hangar-swap',0,0,0)],-9)); rep('servo',mix([('hangar-seat',0,0,0)],-5))
rep('lock',mix([('body-metal',0,0,-7),('hull-plate',-3,0,-5),('impact-sub',0,0,0),('smash-roll',-7,15,-3),('debris-metal',-13,70,-4)],0)); rep('ignite',mix([('thrust-burst',0,0,0)],-11)); rep('door',mix([('hangar-whoosh',0,0,-6),('hangar-unlatch',-4,0,-5)],-11))
