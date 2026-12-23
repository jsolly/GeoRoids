import sys,subprocess,numpy as np
# largest frame-to-frame visual changes vs strongest audio rises
sr=48000
for p in sys.argv[1:]:
    v=np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',p,'-vf','scale=184:104','-f','rawvideo','-pix_fmt','gray','-'],capture_output=True).stdout,np.uint8).reshape(-1,104,184).astype(float)
    a=np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',p,'-f','f32le','-ac','1','-ar','48000','-'],capture_output=True).stdout,np.float32)
    fps=30; ch=np.abs(np.diff(v,axis=0)).mean((1,2)); med=np.median(ch)
    hop=240; fr=a[:len(a)//hop*hop].reshape(-1,hop); d=20*np.log10(np.sqrt((fr**2).mean(1))+1e-6)
    fl=[]
    rise=[(max(d[i:i+8])-np.mean(d[max(0,i-20):i]),i*hop/sr) for i in range(20,len(d)-8)]
    order=np.argsort(-ch); pk=[]
    for i in order:
        t=(i+1)/fps
        if all(abs(t-q[0])>.3 for q in pk): pk.append((t,ch[i]))
        if len(pk)==5: break
    out=[]
    for t,c in pk:
        r=max([x for x in rise if abs(x[1]-t)<.15],default=(0,0))
        out.append('vis %.2f(x%.1f) aud %+.1fdB lag %+.0fms'%(t,c/max(med,.01),r[0],(r[1]-t)*1000))
    print(p.split('/')[-1],'; '.join(out))
