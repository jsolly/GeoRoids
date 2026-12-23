from PIL import Image, ImageChops
import math,sys
for b in ('gl','c2d'):
  for kit,r in (('scout',38),('hauler',48)):
    d=ImageChops.difference(Image.open(f'bd-{b}-{kit}.png').convert('RGB'),Image.open(f'bd-{b}-{kit}-empty.png').convert('RGB'))
    p=d.load(); W,H=d.size
    for i,name in enumerate(['level 0','level 37','level 90','turning']):
      cx,cy=(75+150*i)*4,300
      m={}
      for t in (24,48,96):
        m[t]=max((math.hypot(x+.5-cx,y+.5-cy)/4 for y in range(H) for x in range(cx-300,cx+300) if max(p[x,y])>t),default=0)
      print(b,kit,name,' '.join(f'>{t}: {v:.2f} ({v/r:.3f})' for t,v in m.items()))
