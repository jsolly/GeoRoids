export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
D=/tmp/claude-0/s/855914813762/scratchpad/p2r5c
node $D/tool/sheet.mjs $D/ring.json $D/r2
node $D/tool/sheet.mjs $D/big.json $D/r2
timeout 200 node $D/fly.mjs desktop scout $D/f1 8 700
timeout 200 node $D/fly.mjs phone hauler $D/f1 6 700
