import sys
from PIL import Image, ImageChops
import numpy as np
a=Image.open(sys.argv[1]).convert('RGB'); b=Image.open(sys.argv[2]).convert('RGB')
d=np.abs(np.asarray(a).astype(int)-np.asarray(b).astype(int)).max(2)
print('mean',d.mean().round(3),'p99',np.percentile(d,99),'p99.9',np.percentile(d,99.9),'max',d.max(),'>8',(d>8).sum(),'>24',(d>24).sum())
for k,(x,y,w) in enumerate(eval(sys.argv[3]) if len(sys.argv)>3 else []):
    s=4
    A=a.crop((x,y,x+w,y+w)).resize((w*s,w*s),0); B=b.crop((x,y,x+w,y+w)).resize((w*s,w*s),0)
    D=Image.fromarray(np.clip(d[y:y+w,x:x+w]*4,0,255).astype('uint8')).resize((w*s,w*s),0).convert('RGB')
    o=Image.new('RGB',(w*s*3,w*s)); o.paste(A,(0,0)); o.paste(B,(w*s,0)); o.paste(D,(2*w*s,0)); o.save(f'{sys.argv[4]}-{k}.png')
