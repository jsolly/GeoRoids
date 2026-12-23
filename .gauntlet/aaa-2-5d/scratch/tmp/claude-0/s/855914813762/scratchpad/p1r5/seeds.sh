S=/tmp/claude-0/s/855914813762/scratchpad/p1r5
for w in wt-7d54f40 wt-2494321; do cd $S/$w
 sed -i "s/^      seed: 42,/      seed: Number(process.env.SEEDX ?? 42),/" tests/server/pilots-refit*.ts
 python3 - <<'P'
import re,glob
p=glob.glob('tests/server/rams-under*.ts')[0]; s=open(p).read()
i=s.index("test('A Hauler pilot can shove a rock into another and past"); s=s[:i]+re.sub(r"seed: \d+,","seed: Number(process.env.SEEDX ?? 31),",s[i:],count=1); open(p,'w').write(s)
p=glob.glob('tests/server/the-server-never*.ts')[0]; s=open(p).read()
i=s.index("test('A parked pilot a drifting boulder runs into is carried"); s=s[:i]+re.sub(r"seed: \d+,","seed: Number(process.env.SEEDX ?? 60),",s[i:],count=1); open(p,'w').write(s)
P
 for x in 23 31 42 43 44 45 60 61 62 63; do
  SEEDX=$x TEST_SUITE=server timeout 100 ../../gate-slot.sh npx vitest run --config config/testing/vitest.ts tests/server/pilots-refit* tests/server/rams-under* tests/server/the-server-never* -t "Whatever a pilot fits|shove a rock into another and past|runs into is carried off faster than a Scout" > $S/seed.log 2>&1
  echo "$w seed $x: $(grep -E '^AssertionError' $S/seed.log | cut -c1-140 | tr '\n' '|')"
 done; done
