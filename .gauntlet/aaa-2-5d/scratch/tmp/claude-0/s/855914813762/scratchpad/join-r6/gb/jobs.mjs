const names = ['base', 'floor', 'ships', 'rocks', 'head'];
const all = names.map((n) => [n, 'all']);
const shots = [['base', 'all'], ['head', 'all'], ['head', 'twin']];
export const jobs = {
  smoke: { builds: names, cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: all }, { label: 'x', w: 640, h: 400, shots: true, takes: shots }] },
  cost: { builds: names, cases: [
    { label: 'desk', rounds: 40, count: 4, takes: all },
    { label: 'dense', frame: { extra: 60 }, rounds: 25, count: 3, takes: all },
    { label: 'retina', dpr: 2, samples: 0, rounds: 25, count: 2, takes: all },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, rounds: 30, count: 4, takes: all },
    { label: 'desk', shots: true, takes: shots },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, shots: true, takes: shots },
  ] },
};
