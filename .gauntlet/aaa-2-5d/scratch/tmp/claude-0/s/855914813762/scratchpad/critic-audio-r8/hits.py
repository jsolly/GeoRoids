import json,subprocess,numpy as np
from scipy.signal import butter,sosfiltfilt
sr=48000
def load(p):
    r=subprocess.run(['ffmpeg','-v','error','-i',p,'-f','f32le','-ac','1','-ar','48000','-'],capture_output=True).stdout
    return np.frombuffer(r,np.float32)
db=lambda x:20*np.log10(max(x,1e-9))
def ana(p,groups):
    x=load(p)
    bs={'full':x}
    for n,(lo,hi) in {'40-120':(40,120),'120-400':(120,400),'2-6k':(2000,6000),'6-15k':(6000,15000)}.items(): bs[n]=sosfiltfilt(butter(4,[lo,hi],'band',fs=sr,output='sos'),x)
    for g,ts in groups.items():
        row=[]
        for n,y in bs.items():
            v=[db(np.sqrt((y[int(t*sr):int((t+.08)*sr)]**2).mean())) for t in ts]
            w=[db(np.sqrt((y[int((t-.1)*sr):int((t-.01)*sr)]**2).mean())) for t in ts if t>.12]
            row.append('%s %.0f(%+.1f)'%(n,np.mean(v),np.mean(v)-np.mean(w)))
        print(p.split('/')[0],g,len(ts),' | '.join(row))
p='wide-mine-damage/wide/clips/mine-damage.wav'
ana(p,{'own hits':[1.35,1.82,2.28,2.82,3.28,3.75,4.22,4.75,5.22,5.68],'partner hits':[1.67,2.42,3.17,3.92,4.67,5.42,6.92,7.67],'own shot':[.47,.93,1.40,1.93,2.40,2.87,3.33,3.87,4.33,4.80,5.33,5.80],'BREAK':[6.22]})
ana('wide-mine/wide/clips/mine.wav',{'own break':[1.5],'partner hits':[3.10,3.85,4.60,5.35,6.10,6.85,7.60]})
ana('wide-take-damage-crew/wide/clips/take-damage-crew.wav',{'HULL HIT':[3.0],'partner hits':[3.83,4.58,5.33,6.08,6.83,7.58]})
ana('wide-smash-crew/wide/clips/smash-crew.wav',{'SMASH':[10.0],'latch':[.43]})
ana('wide-title-screen/wide/clips/title-screen.wav',{'select':[1.78,2.68],'launch downbeat':[4.91],'spawn breaks':[5.33,6.82]})
