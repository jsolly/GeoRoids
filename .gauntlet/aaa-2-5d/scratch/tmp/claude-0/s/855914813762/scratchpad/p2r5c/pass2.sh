export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
D=/tmp/claude-0/s/855914813762/scratchpad/p2r5c
node $D/tool/sheet.mjs $D/ring.json $D/r3
node $D/tool/sheet.mjs $D/big.json $D/r3
node /home/user/GeoRoids/.gauntlet/aaa-2-5d/harness/bounds.mjs --client-port 4460 --kits scout,hauler --backends webgl2 --out $D/bounds-gl
node $D/fly.mjs desktop hauler $D/f2 3 900
node $D/fly.mjs phone scout $D/f2 2 900
