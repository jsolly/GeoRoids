
const both = [['base', 'all'], ['new', 'all']];
const rail = { fly: 'rail', seconds: 2.5, at: { x: 2400, y: 1000 } };
const parts = [['r6', 'all'], ['base', 'all'], ['new', 'all'], ...['fSurge', 'fCatch', 'fHue', 'fNoSurges'].map((m) => ['new', m])];
const free = { fly: 'free', seconds: 2.5, at: { x: 1500, y: 400 } };
export const jobs = {
  partsS: { builds: ['r6', 'base', 'new'], cases: [{ label: 'x', w: 320, h: 200, frame: rail, rounds: 1, count: 1, takes: parts }] },
  parts: { builds: ['r6', 'base', 'new'], cases: [
    { label: 'rail', frame: rail, rounds: 80, count: 4, takes: parts },
    { label: 'cruise', frame: free, rounds: 80, count: 4, takes: parts },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, frame: { ...free }, rounds: 80, count: 4, takes: parts },
  ] },
  s1: { builds: ['base', 'new'], cases: [
    { label: 'slope', w: 1200, h: 675, frame: { fly: 'free', seconds: 2 , at: { x: 2500, y: 1000 } }, shots: true, takes: both },
    { label: 'rail', w: 1200, h: 675, frame: { ...rail, zoom: 0.92 }, shots: true, takes: both },
    { label: 'cruise', w: 1200, h: 675, frame: { fly: 'free', seconds: 2 , at: { x: 1500, y: 400 } }, shots: true, takes: both },
  ] },
  town: { builds: ['base', 'new'], cases: [{ label: 'wide', w: 900, h: 700, frame: { at: { x: -260, y: 120 }, seconds: 2, zoom: 1.1 }, shots: true, takes: both },
    { label: 'town', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, frame: { at: { x: -60, y: 60 }, seconds: 1.5 }, shots: true, takes: both },
  ] },
  burst: { builds: ['base', 'new'], cases: [10, 20, 32].map((n) => ({ label: 'burst' + n, w: 1200, h: 675, frame: { burst: n + 3, seconds: 1.5 }, shots: true, takes: both })) },
  lum: { builds: ['base', 'new'], cases: [
    ...[[1500, 400], [2500, 1000], [-1800, 900], [600, -2200]].map(([x, y], i) => ({ label: 'c' + i, w: 1200, h: 675, frame: { fly: 'free', seconds: 1.5, at: { x, y }, zoom: 0.92 }, shots: true, takes: both })),
    { label: 'p0', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, frame: { fly: 'free', seconds: 1.5, at: { x: 1500, y: 400 } }, shots: true, takes: both },
    { label: 'rl', w: 1200, h: 675, frame: { ...rail, zoom: 0.92 }, shots: true, takes: both } ] },
  lock: { builds: ['base', 'new'], cases: [0, 1, 2, 4, 6, 9, 13, 20].map((n) => ({ label: 'l' + String(n).padStart(2, '0'), w: 900, h: 620, frame: { fly: 'script', script: { lock: 60, course: 0.9 }, seconds: (61 + n) / 60, at: { x: 2400, y: 1000 }, zoom: 0.92 }, shots: true, takes: n === 0 ? both : [['new', 'all'], ['base', 'all']] })) },
  let: { builds: ['base', 'new'], cases: [1, 3, 6, 10, 16, 24].map((n) => ({ label: 'r' + String(n).padStart(2, '0'), w: 900, h: 620, frame: { fly: 'script', script: { lock: 30, release: 130, course: 0.9 }, seconds: (131 + n) / 60, at: { x: 2400, y: 1000 }, zoom: 0.92 }, shots: true, takes: both })) },
  marks: { builds: ['new'], cases: [['lot',1500,420],['court',700,-560]].map(([label,x,y]) => ({ label, w: 1200, h: 675, frame: { fly: 'free', seconds: 1.5, at: { x, y }, zoom: 0.92 }, shots: true, takes: [['new','all']] })) },
  rock: { builds: ['base', 'new'], cases: [{ label: 'x', w: 900, h: 700, shots: true, takes: both }] },
  perf: { builds: ['base', 'new'], cases: [
    { label: 'cruise', frame: { fly: 'free', seconds: 2 }, rounds: 80, count: 4, takes: both },
    { label: 'rail', frame: rail, rounds: 80, count: 4, takes: both },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, frame: { fly: 'free', seconds: 2 }, rounds: 60, count: 4, takes: both },
    { label: 'cruise2', frame: { fly: 'free', seconds: 2 }, rounds: 80, count: 4, takes: both },
  ] },
};
