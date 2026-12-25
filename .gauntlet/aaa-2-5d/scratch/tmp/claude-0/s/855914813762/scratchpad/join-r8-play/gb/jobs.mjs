const Z = 900 / 720, N = 900 / 550;
const P = { profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0 };
const kinds = ['rubble', 'ice', 'metal', 'crystal'];
const d = [['base', 'all', Z], ['join', 'all', N]], p = [['base', 'all', 1], ['join', 'all', 1]];
export const jobs = { gpu: { builds: ['base', 'join'], cases: [
  { label: 'phonefield', ...P, rounds: 60, count: 4, takes: p },
  ...kinds.map((only) => ({ label: 'phone' + only, ...P, frame: { only }, rounds: 40, count: 4, takes: p })),
  { label: 'phoneturns', ...P, frame: { scene: 'fly-turns' }, rounds: 60, count: 4, takes: p },
  { label: 'phonetown', ...P, frame: { at: { x: 40, y: 60 } }, rounds: 60, count: 4, takes: p },
  { label: 'phoneburst', ...P, frame: { burst: 16, seconds: 1.5 }, rounds: 40, count: 4, takes: p },
  { label: 'field', rounds: 60, count: 4, takes: d },
  { label: 'turns', frame: { scene: 'fly-turns' }, rounds: 60, count: 4, takes: d },
  { label: 'town', frame: { at: { x: 90, y: 60 } }, rounds: 60, count: 4, takes: d },
  { label: 'burst', frame: { burst: 16, seconds: 1.5 }, rounds: 40, count: 4, takes: d },
  { label: 'retina', dpr: 2, samples: 0, rounds: 40, count: 2, takes: d },
] } };
