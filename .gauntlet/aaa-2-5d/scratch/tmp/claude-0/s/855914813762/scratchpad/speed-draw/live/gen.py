import subprocess,json
W='/home/user/wt-speed-draw'
g=lambda *a: subprocess.run(['git','-C',W,*a],capture_output=True,text=True,check=True).stdout
BASE='e8c44aa'
names=[n for n in g('diff','--name-only',BASE,'--','src').split()]
o={n:(g('show',f'{BASE}:{n}') if subprocess.run(['git','-C',W,'cat-file','-e',f'{BASE}:{n}'],capture_output=True).returncode==0 else None) for n in names}
o.setdefault('src/rendering/scene/headlights.ts',None)
open('before-src.mjs','w').write('export const before = '+json.dumps(o,indent=0)+';\n'); print(list(o))
