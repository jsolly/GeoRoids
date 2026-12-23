def ed(p,prs):
    s=open(p).read()
    for a,b in prs:
        assert s.count(a)==1,(p,s.count(a),a[:70]); s=s.replace(a,b)
    open(p,'w').write(s)
ed('src/audio/shipLoops.ts',[
("/** A slack cable still sways and ticks a little. */\nconst SLACK_TENSION = 0.1;\n\n",""),
("  const tension = towing ? cableTension(ship, cargo, cable) : 0;\n","  const pull = towing ? cablePull(ship, cargo, cable) : 0;\n"),
("    load: tension,\n","    load: pull,\n"),
("          tension,\n          swing,\n","          pull,\n          swing,\n"),
("Math.max(pullShare(tension), swing)","Math.max(pull, swing)"),
("""/** The tension the shared spring gives the cable, as a share of its cap, over a slack floor. */
function cableTension(ship: LocalShip, cargo: Cargo, cable: TowCable): number {
  const pull = loadoutTowPull(ship);
""","""/** Tension share of its cap at which a line sounds fully loaded: a Hauler straining against a moored bumper. */
const FULL_LOAD = 0.62;
/**
 * The ear hears load by its ratios. A steady haul carries only about 4% of
 * the line's cap and a start from rest twice that, so on a straight scale every
 * ordinary haul was silent; on this curve they sound a third and a half loaded.
 */
const LOAD_CURVE = 0.4;

/** 0..1 how loaded the cable sounds, from the tension the shared spring gives it: 0 slack, 1 straining at a mooring. */
function cablePull(ship: LocalShip, cargo: Cargo, cable: TowCable): number {
  const pull = loadoutTowPull(ship);
"""),
("  return SLACK_TENSION + (1 - SLACK_TENSION) * (tension / (TOW_SPRING.TENSION_CAP * pull));\n","  return Math.min(1, tension / (TOW_SPRING.TENSION_CAP * pull * FULL_LOAD)) ** LOAD_CURVE;\n"),
("""/** Tension share of its cap at which a line sounds fully loaded: a Hauler's hardest steady pull. */
const FULL_LOAD = 0.62;

/** 0..1 how hard the line pulls: nothing when slack, 1 at a full load. */
function pullShare(tension: number): number {
  return Math.min(1, Math.max(0, (tension - SLACK_TENSION) / FULL_LOAD));
}

""",""),
("(`cableTension`)","(`cablePull`)"),
("""interface TowLine {
  tension: number;
""","""interface TowLine {
  /** 0..1 how loaded the cable sounds (`cablePull`). */
  pull: number;
"""),
("  const { at, swing, speed, heft } = line;\n","  const { at, pull, swing, speed, heft } = line;\n"),
("  const pull = pullShare(line.tension);\n",""),
("  const level = 0.012 + 0.055 * pull ** 1.5 + 0.075 * swing + 0.01 * speed;\n","  const level = 0.012 + 0.09 * pull + 0.085 * swing;\n"),
("  const rumble = (0.01 + 0.12 * heft) * Math.min(1, 0.15 + 0.65 * speed + 0.6 * swing);\n","  const rumble = (0.05 + 0.12 * heft) * Math.min(1, 0.1 + 0.9 * speed + 0.5 * swing);\n"),
])
