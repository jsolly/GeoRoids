import sys,numpy as np
from PIL import Image
d,l=sys.argv[1:3]; box=eval(sys.argv[3]) if len(sys.argv)>3 else None
o=lambda n:np.asarray(Image.open(f'out/{d}/{l}-{n}.png').convert('RGB').crop(box) if box else Image.open(f'out/{d}/{l}-{n}.png').convert('RGB')).astype(float)
t=o('lead-truth'); r=o('lead-rock1look')
for n in sys.argv[4:] or ['lead-all','lead-rock1look','new-all']:
    e=np.abs(o(n)-t).max(2); print(l,n,'rms',round(float(np.sqrt((e**2).mean())),2),'p99',np.percentile(e,99),'>24',int((e>24).sum()),'>48',int((e>48).sum()))
