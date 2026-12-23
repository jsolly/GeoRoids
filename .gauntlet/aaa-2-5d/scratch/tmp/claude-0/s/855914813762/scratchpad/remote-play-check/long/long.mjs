import { writeFileSync } from 'node:fs';
let i = 0;
setInterval(() => { writeFileSync(`tick-${String(i).padStart(3, '0')}.txt`, 'x'); console.log('tick', i++); }, 5000);
