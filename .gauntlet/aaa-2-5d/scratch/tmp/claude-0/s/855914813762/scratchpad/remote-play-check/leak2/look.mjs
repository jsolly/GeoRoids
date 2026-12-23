import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
console.log(readdirSync('.').join(' '), readFileSync('data.json', 'utf8'));
writeFileSync('video.mp4', Buffer.alloc(40_000_000, 7));
writeFileSync('.hidden', 'x');
console.log(readFileSync('verdict-r4.json', 'utf8'));
