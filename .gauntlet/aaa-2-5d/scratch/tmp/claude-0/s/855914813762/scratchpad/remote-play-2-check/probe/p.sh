#!/usr/bin/env bash
S=/tmp/claude-0/s/855914813762/scratchpad
H=/home/user/GeoRoids/.gauntlet/aaa-2-5d/harness
sha256sum $H/scenarios.mjs $H/bounds.mjs $H/browser.mjs
python3 -c 'import PIL' 2>&1 | tail -1; python3 -c 'import numpy' 2>&1 | tail -1
ls -la /opt/pw-browsers/ /opt/node-tools/ $S | head -40
$S/live-slot.sh echo slot-ok; $S/gate-slot.sh echo gate-ok
pwd; ls -R . ; node --version; echo "BR=$PLAYWRIGHT_BROWSERS_PATH TMP=$TMPDIR"
echo d > empty/deep/w.txt && echo wrote-deep
echo h > "$HOME/vis.txt"; echo h > "$HOME/.hid.txt"; mkdir -p "$HOME/work2" "$HOME/logs"; echo x > "$HOME/logs/a.log"
mkdir -p "/home/user/GeoRoids/dist" /home/user/GeoRoids/logs /home/user/newthing; echo x > /home/user/GeoRoids/dist/q.txt; echo x > /home/user/GeoRoids/logs/q.log; echo x > /home/user/newthing/n.txt; echo x > /home/user/GeoRoids/server.ts.new
echo x > "$S/top.txt"; mkdir -p $S/otherdir && echo x > $S/otherdir/o.txt
ln -s p.sh linkout; mkdir -p node_modules; echo x > node_modules/z.txt
echo old >> p.sh.out; echo 'a' > 'we:ird?.txt'
node --input-type=module -e "
import {createRequire} from 'node:module'; const {chromium}=createRequire('/opt/node-tools/package.json')('playwright');
import {a} from '$PWD/lib.mjs'; console.log('linked lib',a);
const b=await chromium.launch({args:['--use-gl=swiftshader','--use-angle=swiftshader']}); const p=await b.newPage();
console.log(await p.evaluate(()=>{const g=document.createElement('canvas').getContext('webgl2');const e=g.getExtension('WEBGL_debug_renderer_info');return g.getParameter(e.UNMASKED_RENDERER_WEBGL)})); await b.close();"
curl -sS http://127.0.0.1:4470/ | head -c 80; echo
exit 7
