import {writeFileSync} from "node:fs"; for(let i=0;;i++){writeFileSync(`t${i}.txt`,"x"); console.log("tick",i); await new Promise(r=>setTimeout(r,10000));}
