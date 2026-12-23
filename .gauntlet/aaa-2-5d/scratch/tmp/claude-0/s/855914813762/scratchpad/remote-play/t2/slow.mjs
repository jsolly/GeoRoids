import { writeFileSync } from 'node:fs';
let n = 0; writeFileSync('first.txt', 'x'); console.log('started');
setInterval(() => { writeFileSync('ticks.txt', String(n++)); console.log('tick', n); }, 5000);
