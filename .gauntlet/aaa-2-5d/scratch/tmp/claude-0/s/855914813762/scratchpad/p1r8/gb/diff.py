import sys; from PIL import Image, ImageChops
a,b,o=sys.argv[1:4]
A=Image.open(a).convert('RGB');B=Image.open(b).convert('RGB')
c=(150,20,800,600);D=ImageChops.difference(A,B).point(lambda v:min(255,v*3))
w=Image.new('RGB',(1950,580))
for i,m in enumerate((A,B,D)): w.paste(m.crop(c),(650*i,0))
w.save(o,quality=92)
