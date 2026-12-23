import { readFileSync, writeFileSync } from 'node:fs';
// reads findings.json and report.html; writes audit
console.log(readFileSync('data.json', 'utf8'));
writeFileSync('done.txt', 'ok');
