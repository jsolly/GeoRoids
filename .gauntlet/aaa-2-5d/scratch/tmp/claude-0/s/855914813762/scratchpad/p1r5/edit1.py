import re
W='/home/user/wt-p1-floor/src/rendering/'
def sub(path, pairs):
    s=open(W+path).read()
    for a,b in pairs:
        assert s.count(a)==1,(path,s.count(a),a[:80])
        s=s.replace(a,b)
    open(W+path,'w').write(s)
sub('scene/floorLook.ts',[
("""  pulseLight: { reach: 230, intensity: 1.5 },
""","""  pulseLight: { reach: 230, intensity: 1.5 },
  /**
   * Riding: comets of white-hot light run ahead of the ship along the rail. World units between
   * them and a second they gain on the ship, the length of each one's tail and of the soft edge
   * at its head, and the light the brightest carries once the ride has charged.
   */
  flow: { spacing: 330, speed: 780, tail: 74, head: 9, gain: 0.85 },
"""),
("""  /** How far from the ship the engage pulse has run, and its strength (0 when none runs). */
  pulseReach: number;
  pulseStrength: number;
}
""","""  /** How far from the ship the engage pulse has run, and its strength (0 when none runs). */
  pulseReach: number;
  pulseStrength: number;
  /** How far the ride's comets have run past a multiple of their spacing, and their light (0: none run). */
  flowAt: number;
  flowStrength: number;
}
"""),
(""" * plus the engage pulse's two packets, each a sharp front dragging a tail back to the ship.
""",""" * plus the engage pulse's two packets, each a sharp front dragging a tail back to the ship, and
 * the comets a ride sends ahead of itself.
"""),
("""    light += Math.exp(-band * band) * focus.pulseStrength;
  }
  return light;
}
""","""    light += Math.exp(-band * band) * focus.pulseStrength;
  }
  if (focus.flowStrength > 0 && forward <= back) {
    const { spacing, tail, head } = look.flow;
    const past = focus.flowAt - forward;
    const behind = past - Math.floor(past / spacing) * spacing;
    const comet = Math.min(1, behind / head) * Math.exp(-behind / tail);
    light += comet * Math.exp(-((forward / focus.ahead) ** 2)) * focus.flowStrength;
  }
  return light;
}
"""),
(""" * along the rail, then the same `lockedInk` the 2D twin applies. `focus` is (along, loop, way,
 * strength), `reach` (ahead, behind) and `pulse` (reach, strength).
 */
""",""" * along the rail, then the same `lockedInk` the 2D twin applies. `focus` is (along, loop, way,
 * strength), `reach` (ahead, behind) and `pulse` (the engage pulse's reach and strength, then how
 * far the comets have run and their strength).
 */
"""),
("float railLight(float along, vec4 focus, vec2 reach, vec2 pulse) {","float railLight(float along, vec4 focus, vec2 reach, vec4 pulse) {"),
("""    light += exp(-band * band) * pulse.y;
  }
  return light;
""","""    light += exp(-band * band) * pulse.y;
  }
  if (pulse.w > 0.0 && forward <= back) {
    float behind = mod(pulse.z - forward, ${glslFloat(CONTOUR_LOCK_LOOK.flow.spacing)});
    float comet = min(1.0, behind / ${glslFloat(CONTOUR_LOCK_LOOK.flow.head)}) * exp(-behind / ${glslFloat(CONTOUR_LOCK_LOOK.flow.tail)});
    light += comet * exp(-f * f) * pulse.w;
  }
  return light;
"""),
])
sub('scene/sceneFrame.ts',[
("""    pulseReach: 0,
    pulseStrength: 0,
""","""    pulseReach: 0,
    pulseStrength: 0,
    flowAt: 0,
    flowStrength: 0,
"""),
("""    this.contourFocus.pulseStrength = 0;
""","""    this.contourFocus.pulseStrength = 0;
    this.contourFocus.flowStrength = 0;
"""),
])
sub('gl/glShaders.ts',[("uniform vec2 u_pulse;      // engage pulse reach, strength","uniform vec4 u_pulse;      // engage pulse reach, strength; the ride's comets: how far run, strength")])
sub('gl/glSceneRenderer.ts',[
("""        ? focus.strength * (1 + CONTOUR_LOCK_LOOK.leadGain) + focus.pulseStrength
""","""        ? focus.strength * (1 + CONTOUR_LOCK_LOOK.leadGain) +
          focus.pulseStrength +
          focus.flowStrength
"""),
("""    gl.uniform2f(lu.u_pulse as WebGLUniformLocation, focus.pulseReach, focus.pulseStrength);
""","""    gl.uniform4f(
      lu.u_pulse as WebGLUniformLocation,
      focus.pulseReach,
      focus.pulseStrength,
      focus.flowAt,
      focus.flowStrength
    );
"""),
])
sub('scene/sceneBuilder.ts',[
("""    if (pulsing) {""","""    if (ride.locked && !this.still) {
      const { spacing, speed, gain } = look.flow;
      out.flowAt = (time * speed) % spacing;
      out.flowStrength = gain * ride.charge(time) * ridePace(ship);
    }
    if (pulsing) {"""),
("""    const stutter = ride.broke ?""","""    const stutter = ride.broke && !this.still ?"""),
("""      ride.emit(frame, rail, out.way, ridePace(ship), CREW_LOOK.local.identity);
""","""      ride.emit(frame, rail, out.way, ridePace(ship), CREW_LOOK.local.identity, this.still);
"""),
("""        ride.emit(frame, rail, way, ridePace(ship), wakeColor(player, false));
""","""        ride.emit(frame, rail, way, ridePace(ship), wakeColor(player, false), this.still);
"""),
("""    this.streamlines.emit(frame);
""","""    this.streamlines.emit(frame, this.still);
"""),
("""    const local = inputs.localPlayer.ship;
    this.floor(frame""","""    this.still = !cameraMotionAllowed();
    const local = inputs.localPlayer.ship;
    this.floor(frame"""),
("""    this.wakes(frame, inputs);
    this.rock""","""    this.wakes(frame, inputs);
    this.strikes.emit(frame, this.still);
    this.rock"""),
("""  private grindCarry = 0;
""","""  private grindCarry = 0;
  /** Blows running out through the floor: chips, knocks, breaks and lost hulls. */
  private readonly strikes = new FloorStrikes();
  /** Motion is off (the setting or the system's request): the floor glows but never moves. */
  private still = false;
"""),
("import { RAIL_BREAK_COLOR, RideSurge } from './floorSurge';","import { FloorStrikes, RAIL_BREAK_COLOR, RideSurge } from './floorSurge';"),
("""    this.partnerRides.clear();
    this.shipScene""","""    this.partnerRides.clear();
    this.strikes.clear();
    this.shipScene"""),
("""    this.queuedBreaks += 1;
    if (furnace) {
""","""    this.queuedBreaks += 1;
    const color = furnace ? DANGER : mineralLook(roid.material).identity;
    const holdSeconds = furnace ? 0 : rockBreakHoldMs(0) / 1000;
    this.strikes.add('break', roid.position, roid.r, 1, color, holdSeconds);
    if (furnace) {
"""),
("""    this.rockEffects.queueHit(roid, at);
""","""    this.strikes.add('hit', at, 0, 1, mineralLook(roid.material).identity);
    this.rockEffects.queueHit(roid, at);
"""),
("""    this.rockEffects.queueImpacts(impacts);
""","""    for (const { position, speed } of impacts) {
      this.strikes.add('knock', position, 0, Math.min(1, speed / KNOCK_FULL_SPEED), KNOCK_LIGHT);
    }
    this.rockEffects.queueImpacts(impacts);
"""),
("""  private explode(frame: SceneFrame, ship: Ship, crew: CrewRole): void {
    const { x, y } = ship.position;
    const identity = CREW_LOOK[crew].identity;
""","""  private explode(frame: SceneFrame, ship: Ship, crew: CrewRole): void {
    const { x, y } = ship.position;
    const identity = CREW_LOOK[crew].identity;
    this.strikes.add('blast', ship.position, ship.r, 1, FIRE);
"""),
("""const RAIL_DUST: Rgb = [0.34, 0.44, 0.52];
""","""const RAIL_DUST: Rgb = [0.34, 0.44, 0.52];
/** Bodies that knock together ring the ground in pale light, in full from this closing speed (px per tick). */
const KNOCK_LIGHT: Rgb = [0.8, 0.9, 1];
const KNOCK_FULL_SPEED = 3;
"""),
])
s=open(W+'scene/floorSurge.ts').read()
a=s.index("  /** Pulses of light flowing ahead"); b=s.index("  flowLight:")
s=s[:a]+"  /** The swell of light under each comet the rail sends ahead (`CONTOUR_LOCK_LOOK.flow`). */\n"+s[b:]
def r(a,b):
    global s
    assert s.count(a)==1,(s.count(a),a[:70]); s=s.replace(a,b)
r("""  /** Add this ride's front, glow or break along `rail`, ridden `way` at `pace` (0..1). */
  emit(frame: SceneFrame, rail: LockedRail, way: number, pace: number, color: Readonly<Rgb>): void {
    const { time } = frame;
    const front = (time - this.engagedAt) / RIDE.frontSeconds;
    if (front >= 0 && front < 1) {""","""  /**
   * Add this ride's front, glow or break along `rail`, ridden `way` at `pace` (0..1). `still`
   * (reduced motion) keeps the glow and drops everything that runs through the ground.
   */
  emit(
    frame: SceneFrame,
    rail: LockedRail,
    way: number,
    pace: number,
    color: Readonly<Rgb>,
    still: boolean
  ): void {
    const { time } = frame;
    const front = (time - this.engagedAt) / RIDE.frontSeconds;
    if (!still && front >= 0 && front < 1) {""")
r("this.glow(frame, rail, way, pace, color);\n    } else if (this.broke) {","this.glow(frame, rail, way, pace, color, still);\n    } else if (this.broke && !still) {")
r("""    pace: number,
    color: Readonly<Rgb>
  ): void {
    const { point } = this;
    const charge""","""    pace: number,
    color: Readonly<Rgb>,
    still: boolean
  ): void {
    const { point } = this;
    const { speed, spacing } = CONTOUR_LOCK_LOOK.flow;
    const charge""")
r("""      const phase = (s - frame.time * RIDE.flowSpeed) / RIDE.flowLength;
      const flow = (0.5 + 0.5 * Math.cos(phase * Math.PI * 2)) ** 3;
""","""      const phase = (s - frame.time * speed) / spacing;
      const flow = still ? 0 : (0.5 + 0.5 * Math.cos(phase * Math.PI * 2)) ** 3;
""")
r("import type { LockedRail","import type { Position } from '../../../shared-types';\nimport { CONTOUR_LOCK_LOOK } from './floorLook';\nimport type { LockedRail")
r(""" *   release only fades.
 */
""",""" *   release only fades.
 * - `FloorStrikes`: every blow rings the ground. A chip, a knock, a break and a lost hull each
 *   send one ring of swell and light out through the contours near it, sized by the blow.
 *
 * Reduced motion keeps the light that stays put and drops every swell that runs.
 */
""")
r("""/**
 * GLSL shared by""","""/**
 * What each kind of blow sends out: seconds, how far past the struck body's edge (world units),
 * the ring's width, height and light. Short, so the ground is calm again before the next one.
 */
const STRIKE = {
  hit: { seconds: 0.36, reach: 105, width: 13, height: 8, light: 0.5 },
  knock: { seconds: 0.42, reach: 150, width: 17, height: 13, light: 0.5 },
  break: { seconds: 0.62, reach: 300, width: 27, height: 26, light: 1 },
  blast: { seconds: 0.8, reach: 460, width: 34, height: 34, light: 1.2 },
} as const;
/** The most blows ringing at once; past it the oldest gives way. */
const STRIKE_LIMIT = 24;

interface Strike {
  kind: keyof typeof STRIKE;
  x: number;
  y: number;
  size: number;
  strength: number;
  color: Readonly<Rgb>;
  wait: number;
  /** Null until a frame draws it, so a slow frame never swallows its start. */
  from: number | null;
}

/** The blows ringing out through the floor. */
export class FloorStrikes {
  private readonly live: Strike[] = [];

  /** A blow of 0..1 `strength` on a body of radius `size`, felt `wait` seconds from the next frame. */
  add(
    kind: keyof typeof STRIKE,
    { x, y }: Position,
    size: number,
    strength: number,
    color: Readonly<Rgb>,
    wait = 0
  ): void {
    if (this.live.length >= STRIKE_LIMIT) {
      this.live.shift();
    }
    this.live.push({ kind, x, y, size, strength, color, wait, from: null });
  }

  emit(frame: SceneFrame, still: boolean): void {
    if (still) {
      this.clear();
      return;
    }
    let kept = 0;
    for (const strike of this.live) {
      strike.from ??= frame.time + strike.wait;
      const look = STRIKE[strike.kind];
      const age = (frame.time - strike.from) / look.seconds;
      if (age >= 1) {
        continue;
      }
      this.live[kept++] = strike;
      if (age >= 0) {
        this.ring(frame, strike, age);
      }
    }
    this.live.length = kept;
  }

  private ring(frame: SceneFrame, strike: Strike, age: number): void {
    const look = STRIKE[strike.kind];
    const out = strike.size + look.reach * (0.06 + 0.94 * (1 - (1 - age) ** 2));
    const wide = look.width * (1 + age);
    if (!frame.isVisible(strike.x, strike.y, out + wide * 2)) {
      return;
    }
    const left = (1 - age) ** 1.4 * strike.strength;
    const count = Math.max(6, Math.ceil((Math.PI * 2 * out) / (wide * 0.7)));
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      pushSurge(
        frame,
        strike.x + Math.cos(angle) * out,
        strike.y + Math.sin(angle) * out,
        wide,
        look.height * left,
        strike.color,
        look.light * left
      );
    }
  }

  clear(): void {
    this.live.length = 0;
  }
}

/**
 * GLSL shared by""")
open(W+'scene/floorSurge.ts','w').write(s)
sub('scene/streamlines.ts',[
("""   * Push every live wake as ribbons and floor light, then forget pilots gone for a
   * whole life. The Wiki""","""   * Push every live wake as ribbons and floor light, then forget pilots gone for a
   * whole life. `still` (reduced motion) leaves the ground flat under them. The Wiki"""),
("emit(frame: SceneFrame, shiftX = 0, shiftY = 0): void {","emit(frame: SceneFrame, still = false, shiftX = 0, shiftY = 0): void {\n    this.still = still;"),
("""      this.pressure(frame, trail, k, age, x, y);
""","""      if (!this.still) {
        this.pressure(frame, trail, k, age, x, y);
      }
"""),
("""  /** Distance flown at the newest point of the wake being followed. */
""","""  private still = false;
  /** Distance flown at the newest point of the wake being followed. */
"""),
])
p='/home/user/wt-p1-floor/scripts/wiki-media.ts'
t=open(p).read(); t=t.replace("terrainWakes.emit(world, screen.x","terrainWakes.emit(world, false, screen.x"); open(p,'w').write(t)
