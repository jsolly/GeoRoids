const Z = 900 / 720, N = 900 / 550;
const desk = [['base', 'all', Z], ['new', 'all', N], ['new', 'all', Z]];
const cuts = ['noRocks', 'noRockShadow', 'noMesh', 'noLines', 'noFloor'];
const both = (a, b) => ['all', 'noRock', 'noRockShadow', 'noShip', 'noRibbon', 'noLines'].flatMap((m) => [['base', m, a], ['new', m, b]]);
const phone = [['base', 'all', 1], ['new', 'all', 1]];
const P = { profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0 };
const kinds = ['rubble', 'ice', 'metal', 'crystal'];
export const jobs = {
  psmoke: { builds: ['h2'], cases: [{ label: 'x', ...P, w: 160, h: 340, dpr: 1, rounds: 1, count: 1, takes: ['all', 'pTwo', 'pLoop', 'pBoth', 'pNoGold', 'pNoAway', 'pNoSteep', 'pAll'].map((m) => ['h2', m, 1]) }] },
  same3: { builds: ['h2', 'h3'], cases: [...kinds.map((only) => ({ label: only, ...P, dpr: 1, shots: true, frame: { only }, takes: [['h2', 'all', 1], ['h3', 'all', 1]] }))] },
  steep: { builds: ['base', 'h2', 'h3'], cases: [
    ...[undefined, ...kinds].map((only) => ({ label: only ?? 'mixed', ...P, frame: only ? { only } : {}, rounds: 60, count: 4, takes: [['base', 'all', 1], ['h2', 'all', 1], ['h3', 'all', 1], ['h2', 'pNoSteep', 1]] })),
    { label: 'phoneturns', ...P, frame: { scene: 'fly-turns' }, rounds: 60, count: 4, takes: [['base', 'all', 1], ['h2', 'all', 1], ['h3', 'all', 1]] },
    { label: 'phonetown', ...P, frame: { at: { x: 40, y: 60 } }, rounds: 60, count: 4, takes: [['base', 'all', 1], ['h2', 'all', 1], ['h3', 'all', 1]] },
    { label: 'field', rounds: 60, count: 4, takes: [['base', 'all', Z], ['h2', 'all', N], ['h3', 'all', N]] },
    { label: 'town', frame: { at: { x: 90, y: 60 } }, rounds: 60, count: 4, takes: [['base', 'all', Z], ['h2', 'all', N], ['h3', 'all', N]] },
    { label: 'retina', dpr: 2, samples: 0, rounds: 30, count: 2, takes: [['base', 'all', Z], ['h2', 'all', N], ['h3', 'all', N]] },
  ] },
  hold: { builds: ['base', 'new', 'h2'], cases: [
    ...[undefined, ...kinds].map((only) => ({ label: only ?? 'mixed', ...P, frame: only ? { only } : {}, rounds: 50, count: 4, takes: [['base', 'all', 1], ['new', 'all', 1], ...['all', 'pTwo', 'pLoop', 'pBoth', 'pNoGold', 'pNoAway', 'pNoSteep', 'pAll'].map((m) => ['h2', m, 1])] })),
    { label: 'phoneturns', ...P, frame: { scene: 'fly-turns' }, rounds: 50, count: 4, takes: [['base', 'all', 1], ['new', 'all', 1], ['h2', 'all', 1], ['h2', 'pBoth', 1]] },
    { label: 'field', rounds: 50, count: 4, takes: [['base', 'all', Z], ['new', 'all', N], ['h2', 'all', N], ['h2', 'pBoth', N]] },
    { label: 'turns', frame: { scene: 'fly-turns' }, rounds: 50, count: 4, takes: [['base', 'all', Z], ['new', 'all', N], ['h2', 'all', N], ['h2', 'pBoth', N]] },
    { label: 'retina', dpr: 2, samples: 0, rounds: 30, count: 2, takes: [['base', 'all', Z], ['new', 'all', N], ['h2', 'all', N], ['h2', 'pBoth', N]] },
  ] },
  jsmoke: { builds: ['new'], cases: [{ label: 'x', ...P, w: 160, h: 340, dpr: 1, rounds: 1, count: 1, frame: { only: 'ice' }, takes: ['all', 'jBubbles', 'jBubble1', 'jRime', 'jVeil', 'jNoGold', 'kNoise', 'xNoPits', 'xNoFine', 'xShape'].map((m) => ['new', m, 1]) }] },
  mins: { builds: ['base', 'new'], cases: [
    ...kinds.map((only) => ({ label: 'all ' + only, ...P, frame: { only }, rounds: 50, count: 4, takes: [['base', 'all', 1], ['new', 'all', 1], ['base', 'xShape', 1], ['new', 'xShape', 1]] })),
    { label: 'cuts', ...P, rounds: 50, count: 4, takes: ['all', 'noRock', 'jBubbles', 'jBubble1', 'jRime', 'jVeil', 'kNoise', 'xNoPits', 'xNoFine', 'xShape'].map((m) => ['new', m, 1]) },
  ] },
  osmoke: { builds: ['opt'], cases: [{ label: 'x', ...P, w: 160, h: 340, dpr: 1, rounds: 1, count: 1, takes: ['all', 'oOnly0', 'oOnly1', 'oOnly2', 'oOnly3', 'oNoIce', 'oNoGem', 'oNoGold', 'oNoWorn', 'oNoTorn', 'oNoFires'].map((m) => ['opt', m, 1]) }] },
  regs: { builds: ['base', 'new', 'opt'], cases: kinds.map((only, i) => ({ label: only, ...P, frame: { only }, rounds: 50, count: 4, takes: [['base', 'all', 1], ['new', 'all', 1], ...['all', 'oOnly' + i, 'oNoIce', 'oNoGem', 'oNoGold', 'oNoWorn', 'oNoTorn', 'oNoFires'].map((m) => ['opt', m, 1])] })) },
  bisect: { builds: ['base', 'r0', 'r1', 'r2', 'r3', 'r4', 'new'], cases: [...['rubble', 'crystal', 'ice', undefined].map((only) => ({ label: only ?? 'mixed', ...P, frame: only ? { only } : {}, rounds: 50, count: 4, takes: ['base', 'r0', 'r1', 'r2', 'r3', 'r4', 'new'].flatMap((b) => [[b, 'all', 1], [b, 'noRock', 1]]) }))] },
  bsmoke: { builds: ['base', 'r0', 'r1', 'r2', 'r3', 'r4', 'new'], cases: [{ label: 'x', ...P, w: 160, h: 340, dpr: 1, rounds: 1, count: 1, takes: ['base', 'r0', 'r1', 'r2', 'r3', 'r4', 'new'].flatMap((b) => [[b, 'all', 1], [b, 'noRock', 1]]) }] },
  same: { builds: ['new', 'opt'], cases: [...kinds.map((only) => ({ label: only, ...P, dpr: 1, shots: true, frame: { only }, takes: [['new', 'all', 1], ['opt', 'all', 1]] }))] },
  opt: { builds: ['base', 'new', 'opt'], cases: [
    { label: 'phone', ...P, rounds: 60, count: 4, takes: [['base', 'all', 1], ['new', 'all', 1], ['opt', 'all', 1]] },
    { label: 'phoneice', ...P, frame: { only: 'ice' }, rounds: 60, count: 4, takes: [['base', 'all', 1], ['new', 'all', 1], ['opt', 'all', 1]] },
    { label: 'field', rounds: 60, count: 4, takes: [['base', 'all', Z], ['new', 'all', N], ['opt', 'all', N]] },
  ] },
  smoke: { builds: ['base', 'new'], cases: [{ label: 'field', w: 700, h: 440, dpr: 1, shots: true, takes: [['base', 'all', 0.61], ['new', 'all', 0.8]] }, { label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: [...desk, ['new', 'noRocks', N], ['new', 'noFloor', N]] }] },
  all: { builds: ['base', 'new'], cases: [
    { label: 'field', rounds: 60, count: 4, takes: desk },
    { label: 'turns', frame: { scene: 'fly-turns' }, rounds: 60, count: 4, takes: desk },
    { label: 'phone', ...P, rounds: 60, count: 4, takes: phone },
    { label: 'phoneturns', ...P, frame: { scene: 'fly-turns' }, rounds: 60, count: 4, takes: phone },
    { label: 'retina', dpr: 2, samples: 0, rounds: 40, count: 2, takes: desk },
    { label: 'burst', frame: { burst: 16, seconds: 1.5 }, rounds: 40, count: 4, takes: desk },
    { label: 'field2', rounds: 60, count: 4, takes: desk },
  ] },
  parts: { builds: ['base', 'new'], cases: [
    { label: 'field', rounds: 50, count: 4, takes: [...desk, ...cuts.map((m) => ['base', m, Z]), ...cuts.map((m) => ['new', m, N])] },
    { label: 'phone', ...P, rounds: 50, count: 4, takes: [...phone, ...cuts.map((m) => ['base', m, 1]), ...cuts.map((m) => ['new', m, 1])] },
  ] },
  cut: { builds: ['base', 'new'], cases: [
    { label: 'phone', ...P, rounds: 60, count: 4, takes: both(1, 1) },
    { label: 'retina', dpr: 2, samples: 0, rounds: 30, count: 2, takes: both(Z, Z) },
  ] },
  lookf: { builds: ['floor'], cases: [{ label: 'town', w: 900, h: 640, dpr: 1, shots: true, frame: { at: { x: 90, y: 60 } }, takes: [['floor', 'all', 1.2]] }] },
  look: { builds: ['base', 'new'], cases: [
    { label: 'town', w: 900, h: 640, dpr: 1, shots: true, frame: { at: { x: 90, y: 60 } }, takes: [['base', 'all', 1], ['new', 'all', 1.2]] },
    { label: 'field', w: 900, h: 640, dpr: 1, shots: true, takes: [['base', 'all', 1], ['new', 'all', 1.2], ['new', 'noRock', 1.2], ['new', 'noShip', 1.2]] },
  ] },
  final: { builds: ['base', 'new'], cases: [
    { label: 'phone', ...P, rounds: 60, count: 4, takes: both(1, 1) },
    { label: 'field', rounds: 60, count: 4, takes: desk },
    { label: 'town', frame: { at: { x: 90, y: 60 } }, rounds: 60, count: 4, takes: desk },
    { label: 'phonetown', ...P, frame: { at: { x: 40, y: 60 } }, rounds: 60, count: 4, takes: phone },
    { label: 'phoneturns', ...P, frame: { scene: 'fly-turns' }, rounds: 60, count: 4, takes: phone },
    { label: 'turns', frame: { scene: 'fly-turns' }, rounds: 60, count: 4, takes: desk },
    { label: 'retina', dpr: 2, samples: 0, rounds: 40, count: 2, takes: desk },
  ] },
};
