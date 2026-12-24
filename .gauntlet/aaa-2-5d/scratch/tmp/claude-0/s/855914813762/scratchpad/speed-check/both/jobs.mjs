const abl = [['head','all'],['join','all'],['base','all'],['rock4','all'],['head','noMask'],['head','noInvalidate'],['head','noHeadlight']];
export const jobs = { smoke: { builds: ['base','join','head','rock4'], cases: [{ label: 'x', w: 320, h: 200, rounds: 1, count: 1, takes: abl }] },
 abl: { builds: ['base','join','head','rock4'], cases: [
  { label: 'desk', rounds: 24, count: 4, takes: abl }, { label: 'dense', frame: { extra: 60 }, rounds: 16, count: 3, takes: abl },
  { label: 'hot', frame: { hot: true }, rounds: 16, count: 4, takes: abl },
  { label: 'retina', dpr: 2, samples: 0, rounds: 14, count: 2, takes: abl }, { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, rounds: 14, count: 4, takes: abl },
  { label: 'desk', shots: true, takes: [['join','all'],['head','all'],['base','all']] }, { label: 'retina', dpr: 2, samples: 0, shots: true, takes: [['join','all'],['head','all']] },
  { label: 'phone', profile: 'phone', w: 390, h: 844, dpr: 2, samples: 0, shots: true, takes: [['join','all'],['head','all']] }, { label: 'wreck', shots: true, frame: { wrecks: true }, takes: [['join','all'],['head','all']] } ] } };
