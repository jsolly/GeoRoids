const names = ['base', 'floor', 'ships', 'rocks', 'head'];
const all = names.map((n) => [n, 'all']);
const shots = [['base', 'all'], ['head', 'all'], ['head', 'twin']];
const cuts = [['base', 'all'], ['head', 'all'], ['new', 'all'], ['base', 'noRocks'], ['new', 'noRocks']];
const near = (t) => [{ label: 'near', w: 720, h: 450, frame: { zoom: 1.6 }, shots: true, takes: t }, { label: 'worn', w: 640, h: 400, frame: { zoom: 1, extra: 60, angle: 1.3 }, shots: true, takes: t }];
const hunt = [...['base', 'floor', 'ships', 'rocks', 'head', 'new'].map((n) => [n, 'all']), ...['noLines', 'noMesh', 'noRocks', 'noParticles', 'noFloor', 'lineNoLights', 'lineNoFloor', 'lNoTint', 'lWeight', 'lNoWeight', 'allWeight', 'lNoSwell', 'lNoFocus', 'lFlat', 'lSolid', 'lNoCore', 'lClamp', 'noBow'].map((m) => ['new', m])];
const diag = [['base', 'all'], ['new', 'all'], ...['yTab','yHoist','yBody','yWalk','yOwn','yOnlyEdges','yOnlyWalk','xNoEdges','xShape'].map((x) => ['new', x])];
const stops = [['base', 'all'], ['new', 'all'], ...['yOnlyEdges','z1','z2','z3','z4','z5','z6','z7','z8','z9','zA'].map((x) => ['new', x])];
const wv = [['base', 'all'], ['head', 'all'], ['new', 'all'], ['base', 'noRocks'], ['new', 'noRocks']];
const ks = [['base', 'all'], ['prev', 'all'], ['new', 'all'], ...['kEdges', 'e10', 'e8', 'eNoOwn'].map((m) => ['new', m])];
export const jobs = {
  ksS: { builds: ['base', 'prev', 'new'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: ks }] },
  ks: { builds: ['base', 'prev', 'new'], cases: [{ label: 'desk', rounds: 80, count: 4, takes: ks }, { label: 'dense', frame: { extra: 60 }, rounds: 30, count: 3, takes: ks }] },
  wvS: { builds: ['base', 'head', 'span', 'new'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: wv }] },
  wv: { builds: ['base', 'head', 'new'], cases: [
    { label: 'desk', rounds: 60, count: 4, takes: wv },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, rounds: 40, count: 4, takes: wv },
    { label: 'dense', frame: { extra: 60 }, rounds: 20, count: 3, takes: wv },
    { label: 'desk2', rounds: 60, count: 4, takes: wv },
  ] },
  stopS: { builds: ['base', 'new'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: stops }] },
  stop: { builds: ['base', 'new'], cases: [
    { label: 'desk', rounds: 30, count: 4, takes: stops },
    { label: 'dense', frame: { extra: 60 }, rounds: 14, count: 3, takes: stops },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, rounds: 24, count: 4, takes: stops },
  ] },
  diagS: { builds: ['base', 'new'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: diag }] },
  diag: { builds: ['base', 'new'], cases: [
    { label: 'desk', rounds: 30, count: 4, takes: diag },
    { label: 'dense', frame: { extra: 60 }, rounds: 14, count: 3, takes: diag },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, rounds: 24, count: 4, takes: diag },
  ] },
  huntS: { builds: [...names, 'new'], cases: [{ label: 'x', w: 320, h: 200, shots: true, takes: hunt }] },
  hunt: { builds: [...names, 'new'], cases: [{ label: 'desk', shots: true, takes: hunt }, { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, shots: true, takes: hunt }] },
  cutS: { builds: ['base', 'head', 'new'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: cuts }] },
  cut: { builds: ['base', 'head', 'new'], cases: [
    { label: 'desk', rounds: 60, count: 4, takes: cuts },
    { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, rounds: 50, count: 4, takes: cuts },
    { label: 'dense', frame: { extra: 60 }, rounds: 20, count: 3, takes: cuts },
    { label: 'desk2', rounds: 60, count: 4, takes: cuts },
  ] },
  look: { builds: ['head', 'new'], cases: near([['head', 'all'], ['new', 'all']]) },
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

const r7 = ['base', 'floor', 'rocks', 'head'].map((n) => [n, 'all']);
const more = [...r7, ['base', 'noRocks'], ['head', 'noRocks'], ['head', 'noSmooth']];
const phone = { profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0 };
const B7 = ['base', 'floor', 'rocks', 'head'];
const shot7 = [['base', 'all'], ['head', 'all'], ['head', 'twin']];
Object.assign(jobs, {
  s7: { builds: B7, cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: more }, { label: 'rail', w: 720, h: 450, frame: { fly: 'rail' }, shots: true, takes: shot7 }, { label: 'cruise', w: 720, h: 450, frame: { fly: 'cruise' }, shots: true, takes: shot7 }] },
  c7: { builds: B7, cases: [
    { label: 'desk', rounds: 60, count: 4, takes: more },
    { label: 'phone', ...phone, rounds: 50, count: 4, takes: more },
    { label: 'cruise', frame: { fly: 'cruise' }, rounds: 40, count: 4, takes: r7 },
    { label: 'rail', frame: { fly: 'rail' }, rounds: 40, count: 4, takes: r7 },
    { label: 'phonerail', ...phone, frame: { fly: 'rail' }, rounds: 40, count: 4, takes: r7 },
    { label: 'dense', frame: { extra: 60 }, rounds: 20, count: 3, takes: more },
    { label: 'desk2', rounds: 40, count: 4, takes: more },
  ] },
});
Object.assign(jobs, { look: { builds: ['base', 'head'], cases: [{ label: 'x', w: 1440, h: 900, shots: true, takes: [['head', 'all'], ['head', 'noSmooth'], ['base', 'all']] }] } });
const why = [['base','all'],['base','xShape'],['base','noRockShadow'],['base','noRocks'],['head','noRocks'],['head','noSmooth'],...['sShape','sNoEdges','sNoPits','sNoChips','sNoInside','sNoShadow','sShift','sOwnOnce'].map((m)=>['head',m])];
Object.assign(jobs, { sw: { builds: ['base', 'head'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: why }] },
 why: { builds: ['base','head'], cases: [{ label: 'phone', ...phone, rounds: 50, count: 4, takes: why }, { label: 'desk', rounds: 40, count: 4, takes: why }] } });

const fl = ['base','floor'].flatMap((b)=>['all','noSurge','noLines','lNoFocus','noParticles','noFloor'].map((m)=>[b,m]));
Object.assign(jobs, { srail: { builds: ['base','floor'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, frame: { fly: 'rail' }, takes: fl }] },
 rail: { builds: ['base','floor'], cases: [{ label: 'rail', rounds: 50, count: 4, frame: { fly: 'rail' }, takes: fl },{ label: 'phonerail', ...phone, rounds: 40, count: 4, frame: { fly: 'rail' }, takes: fl }] } });
Object.assign(jobs, { look: { builds: ['head', 'new'], cases: [{ label: 'x', w: 1440, h: 900, shots: true, takes: [['head', 'all'], ['head', 'noSmooth'], ['new','all']] }] } });
const n7 = [['base','all'],['new','all'],['base','noRocks'],['new','noRocks'],['new','noRockShadow'],['new','xNoEdges'],['new','xShape'],['new','xNoChips']];
Object.assign(jobs, { m2: { builds: ['base','floor','new'], cases: [
 { label: 'phone', ...phone, rounds: 50, count: 4, takes: n7 }, { label: 'desk', rounds: 40, count: 4, takes: n7 },
 { label: 'rail', rounds: 40, count: 4, frame: { fly: 'rail' }, takes: [...fl, ['new','all']] },
 { label: 'phonerail', ...phone, rounds: 40, count: 4, frame: { fly: 'rail' }, takes: [...fl, ['new','all']] },
 { label: 'dense', rounds: 15, count: 3, frame: { extra: 60 }, takes: [['base','all'],['new','all']] }] } });

Object.assign(jobs, { look: { builds: ['head','n1', 'new'], cases: [{ label: 'x', shots: true, takes: [['head','all'],['n1', 'all'], ['new','all']] },{ label: 'rail', shots: true, frame: { fly: 'rail' }, takes: [['n1', 'all'], ['new','all']] }] } });

const t4 = [['base','all'],['new','all'],['base','noRocks'],['new','noRocks'],['new','noRockShadow']];
const r4 = [['base','all'],['new','all'],['base','noLines'],['new','noLines']];
Object.assign(jobs, { l4: { builds: ['base','n4','new'], cases: [{ label: 'l', shots: true, takes: [['base','all'],['n4','all'],['new','all']] },{ label: 'lp', ...phone, shots: true, takes: [['base','all'],['n4','all'],['new','all']] },{ label: 'lr', ...phone, shots: true, frame: { fly: 'rail' }, takes: [['base','all'],['new','all']] }] },
 m4: { builds: ['base','new'], cases: [
 { label: 'phone', ...phone, rounds: 60, count: 4, takes: t4 }, { label: 'desk', rounds: 50, count: 4, takes: t4 },
 { label: 'cruise', rounds: 30, count: 4, frame: { fly: 'cruise' }, takes: r4 },
 { label: 'rail', rounds: 40, count: 4, frame: { fly: 'rail' }, takes: r4 }, { label: 'phonerail', ...phone, rounds: 50, count: 4, frame: { fly: 'rail' }, takes: r4 }] } });

Object.assign(jobs, { l5: { builds: ['base','new'], cases: [{ label: 'lr', ...phone, shots: true, frame: { fly: 'clear' }, takes: [['base','all'],['new','all']] },{ label: 'dr', shots: true, frame: { fly: 'clear' }, takes: [['base','all'],['new','all']] }] },
 m5: { builds: ['base','new'], cases: [ { label: 'clearrail', rounds: 50, count: 4, frame: { fly: 'clear' }, takes: r4 }, { label: 'phoneclear', ...phone, rounds: 60, count: 4, frame: { fly: 'clear' }, takes: r4 }, { label: 'dense', frame: { extra: 60 }, rounds: 20, count: 3, takes: [['base','all'],['new','all']] }] } });
const t7 = [['base','all'],['new','all'],['ra','all'],['rb','all'],['new','zFilter'],['new','zFine'],['new','zEdges'],['new','xNoPits'],['new','xNoInside'],['base','noLines'],['new','noLines']];
Object.assign(jobs, { l7: { builds: ['base','new','ra','rb'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: t7 }, { label: 'lp', ...phone, shots: true, takes: [['new','all'],['ra','all'],['new','zEdges']] }] },
 m7: { builds: ['base','new','ra','rb'], cases: [{ label: 'phone', ...phone, rounds: 70, count: 4, takes: t7 }] } });
Object.assign(jobs, { l8: { builds: ['base','n5','new'], cases: [{ label: 'x', w: 640, h: 400, rounds: 4, count: 1, takes: [['n5','noRocks'],['new','noRocks']] }, { label: 'l', shots: true, takes: [['n5','all'],['new','all']] },{ label: 'lp', ...phone, shots: true, takes: [['n5','all'],['new','all']] }] },
 m8: { builds: ['base','n5','new'], cases: [{ label: 'phone', ...phone, rounds: 70, count: 4, takes: [['base','all'],['n5','all'],['new','all'],['new','noRocks'],['base','noRocks']] },{ label: 'desk', rounds: 60, count: 4, takes: [['base','all'],['n5','all'],['new','all']] }, { label: 'phonerail', ...phone, rounds: 40, count: 4, frame: { fly: 'rail' }, takes: [['base','all'],['new','all']] },{ label: 'cruise', rounds: 40, count: 4, frame: { fly: 'cruise' }, takes: [['base','all'],['new','all']] }] } });
Object.assign(jobs, { m9: { builds: ['base','new'], cases: [{ label: 'phone', ...phone, rounds: 90, count: 4, takes: [['base','all'],['new','all'],['base','noRocks'],['new','noRocks']] },{ label: 'desk', rounds: 60, count: 4, takes: [['base','all'],['new','all']] }, { label: 'phonerail', ...phone, rounds: 40, count: 4, frame: { fly: 'clear' }, takes: [['base','all'],['new','all']] }, { label: 'rail', rounds: 40, count: 4, frame: { fly: 'clear' }, takes: [['base','all'],['new','all']] },{ label: 'cruise', rounds: 60, count: 4, frame: { fly: 'cruise' }, takes: [['base','all'],['new','all'],['base','noRocks'],['new','noRocks']] },{ label: 'dense', frame: { extra: 60 }, rounds: 20, count: 3, takes: [['base','all'],['new','all']] }] } });
