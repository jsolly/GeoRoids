import json,sys,subprocess,numpy as np
from mix import load
db=lambda v:20*np.log10(v+1e-9)
c=json.load(open('rt/desktop/smash.cues.json'))['cues']
for q in c:
    if 13.95<q['t']<14.3: print(q)
