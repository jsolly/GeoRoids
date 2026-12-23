import subprocess,sys,re
def show(r,f):
    p=subprocess.run(['git','show',f'{r}:{f}'],capture_output=True,text=True); return p.stdout if p.returncode==0 else ''
for f in sys.argv[1:]:
    try: L=open(f).read().split('\n')
    except FileNotFoundError: continue
    ref=set()
    for r in ('HEAD','ebeb6e4','b6223a6'): ref|=set(show(r,f).split('\n'))
    n=0; ch=True
    while ch:
        ch=False
        for i,l in enumerate(L):
            if not l.endswith('{'): continue
            ind=len(l)-len(l.lstrip())
            for j in range(i+1,min(i+40,len(L))):
                m=L[j]
                if m.strip() and len(m)-len(m.lstrip())<=ind: break
            else: continue
            if not m.lstrip().startswith('}'): continue
            body=[x.strip() for x in L[i+1:j]]
            if any(x.startswith('//') or x.startswith('*') or x.startswith('/*') for x in body): continue
            for sep in (' ',):
                b=' '.join(body)
                if b.endswith(',') : b=b[:-1]
                c=l+' '+b+' '+m.strip()
                if c in ref and '\n'.join(L[i:j+1]) not in show('HEAD',f):
                    L[i:j+1]=[c]; n+=1; ch=True; break
            if ch: break
    open(f,'w').write('\n'.join(L)); print(f,n)
