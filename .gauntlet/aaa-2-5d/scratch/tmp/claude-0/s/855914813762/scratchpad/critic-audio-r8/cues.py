import json,sys,glob
for p in sys.argv[1:]:
    j=json.load(open(p)); c=j if isinstance(j,list) else j.get('cues',j.get('starts'))
    print('==',p.split('/')[0],len(c))
    out=[]
    for q in sorted(c,key=lambda q:q['t']):
        s=q.get('sound') or q.get('type') or q.get('kind')
        out.append(f"{q['t']:.2f}:{str(s).split('/')[-1]}")
    print(' '.join(out)[:3500])
