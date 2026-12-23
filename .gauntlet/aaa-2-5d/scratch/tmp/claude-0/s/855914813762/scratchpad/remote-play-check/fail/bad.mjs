import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
const put = (label, path) => {
  try { writeFileSync(path, label); console.log('wrote', label, path); } catch (e) { console.log('CANNOT', label, e.message); }
};
put('cwd', 'before.txt');
put('existing-local-subfolder', 'outdir/a.txt');
put('other-tmp', '/tmp/rpc-elsewhere.txt');
put('tmpdir', `${tmpdir()}/rpc-tmpdir.txt`);
put('checkout-new', '/home/user/wt-p3-rocks/rpc-new.txt');
mkdirSync('/home/user/wt-p3-rocks/.gauntlet/aaa-2-5d/harness-out', { recursive: true });
put('checkout-harness-out', '/home/user/wt-p3-rocks/.gauntlet/aaa-2-5d/harness-out/rpc.txt');
mkdirSync('/home/user/wt-p3-rocks/logs', { recursive: true });
put('checkout-ignored', '/home/user/wt-p3-rocks/logs/rpc.log');
put('lead', '/home/user/GeoRoids/.gauntlet/aaa-2-5d/rpc-lead.txt');
put('home', `${homedir()}/rpc-home.txt`);
console.log('about to read');
readFileSync('needed.png');
