import re
def ed(p,prs):
    s=open(p).read()
    for a,b in prs:
        assert s.count(a)==1,(p,s.count(a),a[:70]); s=s.replace(a,b)
    open(p,'w').write(s)
ed('src/audio/musicIntensity.ts',[
(""" *   - states that last (`setTowing`, `setNearbyPilots`, a travel route, a
 *     hunting spider, the launch's flight) that keep a floor while they are true.
""",""" *   - states that last (`setTowLoad`, `setRailRide`, `setNearbyPilots`, a
 *     travel route, a hunting spider, the launch's flight) that keep a floor
 *     while they are true. A haul's floor follows how hard the line pulls.
"""),
("""  boost: [0.5, 2],
""","""  boost: [0.5, 2],
  // Flying itself moves the band: a hard bank, a near pass or the engine catching brings the pulse in.
  'bank-whoosh': [0.32, 1.6],
  'pass-by': [0.28, 1.4],
  'thrust-burst': [0.26, 1.2],
  'contour-lock': [0.4, 2],
  'contour-flick': [0.5, 2],
"""),
("""let towing = false;
let nearbyPilots""","""/** How hard the rock on the tow line is pulling, 0..1, or null with nothing on it. */
let towLoad: number | null = null;
let towLoadSeenAt = 0;
let railRiding = false;
let nearbyPilots"""),
("""/** Whether the local pilot has a rock on the line: hauling keeps the pulse and the drums in. */
export function setTowing(active: boolean): void {
  towing = active;
}
""","""/** Score level of a haul whose line is slack, and what a full load adds to it. */
const TOW_FLOOR = 0.32;
const TOW_RANGE = 0.42;
/** Time constant of a remembered load easing off, ms: the band thins over a bar or two, never on a wobble. */
const TOW_LOAD_FALL_MS = 1800;
/** The load moves the score in steps this big, so a trembling line never re-schedules the stems every look. */
const TOW_LOAD_STEP = 0.25;

/**
 * How hard the line is working, 0..1 (its pull or the cargo's swing), or null
 * with nothing on it: a slack haul is the pulse alone, a loaded one brings
 * the drums and a hard swing the lead, so the band heaves with the cargo.
 */
export function setTowLoad(load: number | null, now = performance.now()): void {
  if (load === null) {
    towLoad = null;
    return;
  }
  const eased = (towLoad ?? 0) * Math.exp(-Math.max(0, now - towLoadSeenAt) / TOW_LOAD_FALL_MS);
  towLoad = Math.max(Math.min(1, Math.max(0, load)), eased);
  towLoadSeenAt = now;
}

/** Whether a contour rail is carrying the hull: the pulse runs for as long as the ride does. */
export function setRailRide(active: boolean): void {
  railRiding = active;
}
"""),
("""  if (towing) {
    levels.push(0.5);
  }
  if (isRouteMusicActive() || launchFlying) {""","""  if (towLoad !== null) {
    const step = Math.round(towLoad / TOW_LOAD_STEP) * TOW_LOAD_STEP;
    levels.push(TOW_FLOOR + TOW_RANGE * step);
  }
  if (isRouteMusicActive() || launchFlying || railRiding) {"""),
("""  towing = false;
  approach = 0;""","""  towLoad = null;
  railRiding = false;
  approach = 0;"""),
])
ed('src/audio/shipLoops.ts',[
("import { NEARBY_VOLUME, setApproach, setNearbyPilots, setTowing } from './musicIntensity';","""import {
  NEARBY_VOLUME,
  setApproach,
  setNearbyPilots,
  setRailRide,
  setTowLoad,
} from './musicIntensity';"""),
("  setTowing(towing);\n","  setTowLoad(towing ? Math.max(pullShare(tension), swing) : null);\n  setRailRide(alive && ship.contourLocked);\n"),
("  setTowing(false);\n","  setTowLoad(null);\n  setRailRide(false);\n"),
("  const pull = Math.min(1, Math.max(0, (line.tension - SLACK_TENSION) / FULL_LOAD));\n","  const pull = pullShare(line.tension);\n"),
("""/** Sideways speed of the cargo against the hull,""","""
/** 0..1 how hard the line pulls: nothing when slack, 1 at a full load. */
function pullShare(tension: number): number {
  return Math.min(1, Math.max(0, (tension - SLACK_TENSION) / FULL_LOAD));
}

/** Sideways speed of the cargo against the hull,"""),
(" * whether a rock is on the line, how near the next contact is and how many\n * pilots fly close by."," * how hard a towed rock pulls, whether a contour rail carries the hull, how\n * near the next contact is and how many pilots fly close by."),
])
ed('src/audio/cues.ts',[("  shot: { gainDb: -21, reach: 1, priority: 2 },","  shot: { gainDb: -22, reach: 1, priority: 2 },"),("    asset: kitLaser,\n    gainDb: -25,","    asset: kitLaser,\n    gainDb: -26,")])
ed('scripts/sounds/music.ts',[("  surround(bus, width, seed + 1000);\n","  surround(bus, width, seed + 1000);\n  // Hats, shakers, plucks and air open right out to the sides; the kick, bass and snare body stay put.\n  surround(bus, AIR_WIDTH, seed + 2000, AIR_FROM_HZ);\n"),
("/** Finish a looping stem:","/** Above this the score belongs to the sides, and how far it is pushed there. */\nconst AIR_FROM_HZ = 4000;\nconst AIR_WIDTH = 1.1;\n\n/** Finish a looping stem:"),
("  surround(bus, 0.85, 86);\n","  surround(bus, 0.85, 86);\n  surround(bus, AIR_WIDTH, 2086, AIR_FROM_HZ);\n")])
