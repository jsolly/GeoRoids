def ed(p,prs):
    s=open(p).read()
    for a,b in prs:
        assert s.count(a)==1,(p,s.count(a),a[:70]); s=s.replace(a,b)
    open(p,'w').write(s)
ed('scripts/sounds/sfx.ts',[
("/** Broadband crack: the onset everything heavy starts with. */","""/**
 * The contour of a blow, laid over a layer after its distortion: full for
 * `hold` seconds, then falling with time constant `fall`. Distortion squares
 * off whatever envelope went into it, and a third of a second pinned at the
 * ceiling is heard as a block of noise; a hit is a spike that gets out of the
 * way of its own rubble.
 */
function blow(layer: Mono, hold: number, fall: number): Mono {
  return shape(layer, (t) => Math.exp(-Math.max(0, t - hold) / fall));
}

/** Broadband crack: the onset everything heavy starts with. */"""),
("    saturate(roar, voice.drive * 2.2);\n","    blow(saturate(roar, voice.drive * 2.2), 0.035, 0.075);\n"),
("0.75 * 0.84 ** k, k === 0","0.75 * 0.74 ** k, k === 0"),
("widen(saturate(gulp, 10), 0.8, seed + 3)","widen(blow(saturate(gulp, 10), 0.05, 0.1), 0.8, seed + 3)"),
])
