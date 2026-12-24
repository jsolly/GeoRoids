import sys
from PIL import Image, ImageChops
a,b=[Image.open(p).convert('RGB') for p in sys.argv[1:3]]
r,g,bl=ImageChops.difference(a,b).split(); d=ImageChops.lighter(ImageChops.lighter(r,g),bl)
h=d.histogram(); n=sum(h)
print(sys.argv[2],'mean',round(sum(i*v for i,v in enumerate(h))/n,4),'>8:',sum(h[9:]),'>40:',sum(h[41:]),'of',n)
if len(sys.argv)>3: d.point(lambda v:min(255,v*4)).save(sys.argv[3])
