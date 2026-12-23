import subprocess,re,sys
d=subprocess.run(['git','diff','-U0'],capture_output=True,text=True).stdout
f='';h=[]
def flush():
    a=re.sub(r'[\s,]','',''.join(x[1:] for x in h if x[0]=='-')); b=re.sub(r'[\s,]','',''.join(x[1:] for x in h if x[0]=='+'))
    if h and a==b: print(f); print('\n'.join(h))
for l in d.split('\n'):
    if l.startswith('+++'): flush(); h=[]; f=l
    elif l.startswith('---') or l.startswith('diff'): flush(); h=[]
    elif l.startswith('@@'): flush(); h=[]
    elif l[:1] in '+-' and l: h.append(l)
flush()
