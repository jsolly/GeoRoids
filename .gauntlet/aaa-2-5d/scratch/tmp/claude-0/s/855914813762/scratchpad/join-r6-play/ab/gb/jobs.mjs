const t = ['all', 'noRocks', 'noMesh', 'noLines'].flatMap((m) => [['base', m], ['new', m]]);
const cases = (k) => [
  { label: 'desk', rounds: 40 * k, count: 4, takes: t },
  { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, rounds: 40 * k, count: 4, takes: t },
  { label: 'dense', frame: { extra: 60 }, rounds: 16 * k, count: 3, takes: t.slice(0, 4) },
];
export const jobs = { cmp: { builds: ['base', 'new'], cases: cases(1) }, tiny: { builds: ['base', 'new'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: t }] } };
