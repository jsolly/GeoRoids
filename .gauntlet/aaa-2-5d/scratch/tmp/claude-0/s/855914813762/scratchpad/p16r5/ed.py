def edit(p,rs):
    s=open(p).read()
    for a,b,*n in rs:
        n=n[0] if n else 1
        assert s.count(a)==n,(p,s.count(a),a[:80]); s=s.replace(a,b)
    open(p,'w').write(s)
H='src/rendering/hangar/'
S=H+'hangarStage.ts'
edit(S,[
("import { type HangarModel, STAGE_FLOOR_Z, type StagePart } from './hangarModel';\nimport type { KeyView } from './hero/heroRaster';\nimport { BAY_LAMPS } from './hero/stageSet';",
"""import {
  buildDrone,
  type HangarModel,
  mountOf,
  STAGE_FLOOR_Z,
  type StagePart,
} from './hangarModel';
import { DRONE_LAMP, DRONE_LIGHTS } from './hero/drone';
import { HERO_LIGHT, type HeroMood, OPEN_MOOD } from './hero/heroLight';
import type { KeyView } from './hero/heroRaster';
import { BAY_LAMPS, PEDESTAL, STEAM_VENTS, WELD } from './hero/stageSet';"""),
("""  /** Drift resumes this long""","""  /** With the modules out the turntable only sways about its view, this share of the drift. */
  sway: 0.4,
  swayMs: 2600,
  /** Loose modules ride their fields: how far they bob, and how fast. */
  bob: 0.006,
  bobMs: 900,
  /** A module held up for comparison takes the fitted one's place in this long. */
  ghostMs: 130,
  /** The work lamp swings this far either side of its mount, radians, on this period. */
  lampSwing: 1.1,
  lampMs: 2100,
  /** How hard the swinging lamp catches the hull's edges. */
  lampRim: 0.4,
  /** Drift resumes this long"""),
("""  homeYaw: -0.6,""","""  homeYaw: -0.6,
  /** The view the refit opens to: every mount clear of its neighbours. */
  openHullYaw: -0.82,"""),
("""  readonly heat: number;
  /** Whether the deck""","""  readonly heat: number;
  /** The bay's light on the model: a work lamp swings across it. */
  readonly mood: HeroMood;
  /** Whether the deck"""),
("""  swap: 0 | 1 | -1;
  swapAt: number;
}""","""  swap: 0 | 1 | -1;
  swapAt: number;
  /** Held up for comparison: the fitted part whose mount this one borrows. */
  over: PartState | null;
  /** 0..1 how far this part has given its mount to the one held up over it. */
  yielded: number;
}"""),
("""function slotOf(part: StagePart): LoadoutSlot | null {
  return part.slot === 'core' || part.slot === 'gear' || part.slot === 'tool' ? null : part.slot;
}

""","""/** Cool vapour, and a welding arc. */
const STEAM_COLOR: Rgb = [0.55, 0.68, 0.8];
const ARC_COLOR: Rgb = [0.62, 0.8, 1];
const STEAM_PUFFS = 7;
const WELD_SPARKS = 10;
/** The welder works in bursts: this often, for this share of the time. */
const WELD_MS = 5200;
const WELD_SHARE = 0.34;

/** Settled on the stage: no run, no swap, no light. */
function resting(out: 0 | 1): PartState {
  return {
    hover: 0,
    run: { from: out, to: out, start: -Infinity, duration: 1 },
    seatAt: -Infinity,
    swap: 0,
    swapAt: -Infinity,
    over: null,
    yielded: 0,
  };
}

"""),
("slotOf(","mountOf(",9),
("  /** The mounted model, then any part still flying off after a swap. A new array whenever it changes. */","""  /**
   * The mounted model, then any part still flying off after a swap, then the
   * parts held up for comparison, then the bay's drone. A new array whenever it
   * changes.
   */"""),
("      if (state.swap !== -1) {\n        before.set","      if (state.swap !== -1 && state.over === null && part.slot !== 'drone') {\n        before.set"),
("""      const run = { from: out, to: out, start: -Infinity, duration: 1 };
      const state: PartState = { hover: 0, run, seatAt: -Infinity, swap: 0, swapAt: -Infinity };
""","""      const state = resting(out);
"""),
("leaving.push({ part: old.part, state: { ...old.state, swap: -1, swapAt: now } });","leaving.push({\n            part: old.part,\n            state: { ...old.state, swap: -1, swapAt: now, yielded: 0 },\n          });"),
("""    this.parts = [...model.parts, ...leaving.map((each) => each.part)];
    this.states = [...states, ...leaving.map((each) => each.state)];
    this.poses = this.parts.map(() => ({
      model: new Float32Array(16),
      highlight: 0,
      flash: 0,
      out: 0,
    }));
    this.hovered = null;
    return swappedAny;
  }
""","""    this.mount([
      ...model.parts.map((part, index) => ({ part, state: states[index] as PartState })),
      ...leaving,
      { part: buildDrone(), state: resting(0) },
    ]);
    return swappedAny;
  }

  /** Put these parts on the stage, each with where it has got to. */
  private mount(cast: readonly { part: StagePart; state: PartState }[]): void {
    this.parts = cast.map((each) => each.part);
    this.states = cast.map((each) => each.state);
    this.poses = cast.map(() => ({
      model: new Float32Array(16),
      highlight: 0,
      flash: 0,
      out: 0,
    }));
    this.hovered = null;
  }

  /**
   * Hold a candidate module up on its mount: `model` is the ship as it would
   * be with it fitted, or null to put the fitted hardware back. The camera
   * keeps its framing.
   */
  compare(model: HangarModel | null): void {
    const cast = this.parts
      .map((part, index) => ({ part, state: this.states[index] as PartState }))
      .filter(({ state }) => state.over === null);
    const ghosts: typeof cast = [];
    for (const part of model?.parts ?? []) {
      if (part.travel === 0 || cast.some((each) => each.part === part)) {
        continue;
      }
      const same = cast.filter(
        (each) => each.part.slot === part.slot && each.state.swap !== -1 && each.part.travel > 0
      );
      const fitted = same.find((each) => each.part.side === part.side) ?? same[0];
      if (fitted) {
        ghosts.push({ part, state: { ...resting(0), over: fitted.state } });
      }
    }
    if (ghosts.length > 0 || cast.length < this.parts.length) {
      this.mount([...cast, ...ghosts]);
    }
  }

  /** The module held up for comparison in `slot`, if any. */
  comparing(slot: LoadoutSlot): StagePart | null {
    return (
      this.parts.find(
        (part, index) => part.slot === slot && (this.states[index] as PartState).over !== null
      ) ?? null
    );
  }
"""),
("""        mountOf(part) === this.selected && (this.states[index] as PartState).swap !== -1
""","""        mountOf(part) === this.selected && this.stands(this.states[index] as PartState)
"""),
("""  /** Start or reverse the explode;""","""  /** Whether a part is fitted: neither leaving after a swap nor only held up for comparison. */
  private stands(state: PartState): boolean {
    return state.swap !== -1 && state.over === null;
  }

  /** Turn to `yaw` the short way round. */
  private turnTo(yaw: number): void {
    const delta = yaw - this.yaw;
    this.yawGoal = this.yaw + Math.atan2(Math.sin(delta), Math.cos(delta));
  }

  /** Start or reverse the explode;"""),
("""    const delta = target - this.yaw;
    this.yawGoal = this.yaw + Math.atan2(Math.sin(delta), Math.cos(delta));
  }

  /** The part""","""    this.turnTo(target);
  }

  /** The part"""),
("""    if (exploded) {
      this.pending.push({ at: now, event: { kind: 'open' } });
    }""","""    if (exploded) {
      this.pending.push({ at: now, event: { kind: 'open' } });
      if (this.selected === null) {
        this.turnTo(HANGAR_MOTION.openHullYaw);
      }
    }"""),
("      if (part.travel === 0 || state.swap === -1) {\n        continue;","      if (part.travel === 0 || !this.stands(state)) {\n        continue;"),
("""   * inside the clear rect where the parts are going, or, for a selected
   * module, close enough for that module to fill most of it.
   */""","""   * inside the clear rect where the parts are going, or, for a selected
   * module, with that module filling most of it.
   */"""),
("""    if (lead !== null) {
      const x = lead.anchor[0] + lead.axis[0] * lead.travel;
      const y = lead.anchor[1] + lead.axis[1] * lead.travel;
      return {
        at: [cy * x - sy * y, sy * x + cy * y, lead.anchor[2] + lead.axis[2] * lead.travel],
        distance: Math.max(0.8, lead.radius / (Math.min(tanX, tanY) * HANGAR_MOTION.selectFill)),
      };
    }
    const [ce""","""    const fill = lead === null ? HANGAR_MOTION.fill : HANGAR_MOTION.selectFill;
    const [ce"""),
("[tanX * HANGAR_MOTION.fill, tanY * HANGAR_MOTION.fill]","[tanX * fill, tanY * fill]"),
("""      if ((this.states[index] as PartState).swap === -1) {
        continue;
      }
      const travel""","""      const state = this.states[index] as PartState;
      if (!this.stands(state) || part.slot === 'drone' || (lead !== null && part !== lead)) {
        continue;
      }
      const travel"""),
("      distance: Math.max(1, (need[0]","      distance: Math.max(lead === null ? 1 : 0.8, (need[0]"),
("""      this.yaw += (HANGAR_MOTION.driftPerSecond * dt) / 1000;
""","""      const sway = this.explodedState
        ? HANGAR_MOTION.sway * Math.cos((now - this.lastTurnAt) / HANGAR_MOTION.swayMs)
        : 1;
      this.yaw += (HANGAR_MOTION.driftPerSecond * sway * dt) / 1000;
"""),
("""    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      const slot = mountOf(part);
      const lit =
        part.travel > 0 &&
        state.swap !== -1 &&
""","""    const held = new Set(this.states.map((state) => state.over));
    for (const [index, part] of this.parts.entries()) {
      const state = this.states[index] as PartState;
      if (part.slot === 'drone') {
        this.flyDrone(now, reduced, this.poses[index] as PosedPart, toWorld);
        continue;
      }
      const slot = mountOf(part);
      const fade = reduced ? 1 : dt / HANGAR_MOTION.ghostMs;
      if (state.over === null) {
        state.yielded = clamp01(state.yielded + (held.has(state) ? fade : -fade));
      }
      const lit =
        part.travel > 0 &&
        this.stands(state) &&
"""),
("      const out = part.travel > 0 ? this.progress(state, now) : 0;","      const out = part.travel > 0 ? this.progress(state.over ?? state, now) : 0;"),
("      const lift = HANGAR_MOTION.hoverLiftPx * unitsPerPx * easeOutCubic(state.hover);","""      const bob = reduced
        ? 0
        : HANGAR_MOTION.bob * clamp01(out) * Math.sin(now / HANGAR_MOTION.bobMs + index * 1.9);
      const lift =
        HANGAR_MOTION.hoverLiftPx * unitsPerPx * easeOutCubic((state.over ?? state).hover) + bob;"""),
("      const scale = 1 - 0.75 * clamp01((away / HANGAR_MOTION.swapReach) * 1.6 - 0.6);","""      const shown = state.over === null ? 1 - state.yielded : state.over.yielded;
      const scale =
        (1 - 0.75 * clamp01((away / HANGAR_MOTION.swapReach) * 1.6 - 0.6)) * easeOutCubic(shown);"""),
("""      const pose = this.poses[index] as {
        model: Float32Array;
        highlight: number;
        flash: number;
        out: number;
      };
""","""      const pose = this.poses[index] as PosedPart;
"""),
("      pose.highlight = state.hover;","      pose.highlight = state.over === null ? state.hover : 1 + HANGAR_MOTION.ghostShare;"),
("      const tether = state.swap === 0 ?","      const tether = state.swap === 0 && state.over === null ?"),
("""      this.addGlow(scratch, scratch, each.radius, each.warm ? WARM_LAMP : COOL_LAMP, 0.2);
    }
""","""      this.addGlow(scratch, scratch, each.radius, each.warm ? WARM_LAMP : COOL_LAMP, 0.2);
    }
    if (!reduced) {
      this.workBay(now);
    }
"""),
("      heat: idle +","      mood: this.workLamp(reduced ? 0 : now),\n      heat: idle +"),
("""  /** The key light's box:""","""  /** Steam off the floor vents and a welder at the bench: the bay is at work. */
  private workBay(now: number): void {
    const floor = STAGE_FLOOR_Z - PEDESTAL.height;
    const at: Vec3 = [0, 0, 0];
    const to: Vec3 = [0, 0, 0];
    for (const [vent, [x, y]] of STEAM_VENTS.entries()) {
      // Each vent breathes: strong for a while, then almost still.
      const breath = 0.35 + 0.65 * Math.max(0, Math.sin(now / 2300 + vent * 2.4));
      for (let k = 0; k < STEAM_PUFFS; k++) {
        const u = (now / 3400 + k / STEAM_PUFFS + vent * 0.37) % 1;
        const sway = Math.sin(now / 1700 + k * 2.1 + vent) * 0.12 * u;
        at[0] = x + sway + (hash01(k, vent + 71) - 0.5) * 0.16;
        at[1] = y + 0.1 * u;
        at[2] = floor + 1.15 * u;
        const thick = Math.min(1, u * 5) * (1 - u) ** 1.5;
        this.addGlow(at, at, 0.07 + 0.24 * u, STEAM_COLOR, 0.11 * breath * thick);
      }
    }
    const phase = (now % WELD_MS) / WELD_MS;
    if (phase > WELD_SHARE) {
      return;
    }
    // The arc stutters; its sparks fall and die on the floor.
    const beat = Math.floor(now / 45);
    const arc = 0.45 + 0.55 * hash01(beat, 3);
    this.addGlow(WELD, WELD, 0.05, IGNITION_COLOR, 1.2 * arc);
    this.addGlow(WELD, WELD, 0.42, ARC_COLOR, 0.42 * arc);
    for (let k = 0; k < WELD_SPARKS; k++) {
      const life = 420 + 260 * hash01(k, 5);
      const born = Math.floor(now / life + hash01(k, 9));
      const t = (now / life + hash01(k, 9) - born) * life;
      const angle = hash01(born, k + 13) * Math.PI * 2;
      const speed = 0.0004 + 0.0011 * hash01(born, k + 29);
      const rise = 0.0004 + 0.0012 * hash01(born, k + 41);
      for (const [point, moment] of [
        [at, Math.max(0, t - 45)],
        [to, t],
      ] as const) {
        point[0] = WELD[0] + Math.cos(angle) * speed * moment;
        point[1] = WELD[1] + Math.sin(angle) * speed * moment;
        point[2] = Math.max(floor, WELD[2] + rise * moment - 0.0000028 * moment * moment);
      }
      this.addGlow(at, to, 0.007, SPARK_COLOR, 1.4 * (1 - t / life));
    }
  }

  /** The bay's warm lamp, swinging: its light and its edge travel over the hull. */
  private workLamp(now: number): HeroMood {
    const swing = HANGAR_MOTION.lampSwing * Math.sin(now / HANGAR_MOTION.lampMs);
    const [c, s] = [Math.cos(swing), Math.sin(swing)];
    const [x, y, z] = HERO_LIGHT.warmDirection;
    return {
      ...OPEN_MOOD,
      warmFrom: [c * x - s * y, s * x + c * y, z],
      warmRim: HANGAR_MOTION.lampRim,
    };
  }

  /** The service drone's round behind the ship, its lamp on the deck and its flank lights blinking. */
  private flyDrone(
    now: number,
    reduced: boolean,
    pose: PosedPart,
    toWorld: (model: Float32Array, p: Readonly<Vec3>, out: Vec3) => Vec3
  ): void {
    const t = reduced ? 0 : now / 1000;
    const x = 1.15 * Math.sin(t * 0.31 + 0.7);
    const y = 1.55 + 0.3 * Math.cos(t * 0.23);
    const z = 0.42 + 0.07 * Math.sin(t * 0.9);
    // It faces the ship, banking into its turns.
    const yaw = Math.atan2(-y, -x);
    const size = 1.35;
    const [c, s] = [Math.cos(yaw) * size, Math.sin(yaw) * size];
    pose.model.set([c, s, 0, 0, -s, c, 0, 0, 0, 0, size, 0, x, y, z, 1]);
    pose.out = 1;
    const at = toWorld(pose.model, DRONE_LAMP, [0, 0, 0]);
    const spot: Vec3 = [x * 0.72, y * 0.72, STAGE_FLOOR_Z + 0.02];
    this.addGlow(at, at, 0.05, IGNITION_COLOR, 0.8);
    this.addGlow(at, spot, 0.05, COOL_LAMP, 0.05);
    const blink = Math.max(0, Math.sin(t * 4.2)) ** 6;
    for (const [side, color] of [
      ['port', WARM_LAMP],
      ['starboard', this.identity],
    ] as const) {
      const light = toWorld(pose.model, [...DRONE_LIGHTS[side]], [0, 0, 0]);
      this.addGlow(light, light, 0.035, color, 0.35 + 0.9 * blink);
    }
  }

  /** The key light's box:"""),
("    for (const [index, part] of this.parts.entries()) {\n      const out = part.travel * Math.max(0, (this","    for (const [index, part] of this.parts.entries()) {\n      if (part.slot === 'drone') {\n        continue;\n      }\n      const out = part.travel * Math.max(0, (this"),
("  private poses: { model: Float32Array; highlight: number; flash: number; out: number }[] = [];","  private poses: PosedPart[] = [];"),
("const SPARKS_PER_SEAT","type PosedPart = { -readonly [Key in keyof PartPose]: PartPose[Key] };\n\nconst SPARKS_PER_SEAT"),
("  /** 0..1 hover/selection light. */","  /** 0..1 hover/selection light; past 1 the part is only held up for comparison. */"),
("  ghostMs: 130,","  ghostMs: 130,\n  /** How far a held-up module gives way to its outline. */\n  ghostShare: 0.75,"),
("    if (!pose) {\n      continue;","    if (!pose || part.slot === 'drone') {\n      continue;"),
])
C=H+'hangarController.ts'
edit(C,[
("""/** The module slot a part fills, or null for the fixed hull. */
function moduleSlot(part: StagePart | undefined): LoadoutSlot | null {
  return part && part.slot !== 'core' && part.slot !== 'gear' && part.slot !== 'tool'
    ? part.slot
    : null;
}

""",""),
("moduleSlot(","mountOf(",4),
("  type HangarModel,\n","  type HangarModel,\n  mountOf,\n"),
])
edit(H+'glHangarRenderer.ts',[
("  private show(glow: number, deck: DeckState): HeroShow {\n    return { identity: this.look.identity, glow, mood: OPEN_MOOD, deck, alpha: 1 };","  private show(glow: number, deck: DeckState, mood: HeroMood): HeroShow {\n    return { identity: this.look.identity, glow, mood, deck, alpha: 1 };"),
("""    const show = this.show(frame.heat, {
      spacing,
      ringRadius: frame.ring.radius,
      ringStrength: frame.ring.strength,
    });""","""    const show = this.show(
      frame.heat,
      { spacing, ringRadius: frame.ring.radius, ringStrength: frame.ring.strength },
      frame.mood
    );"""),
("...this.show(0, { spacing: 1, ringRadius: 0, ringStrength: 0 }),","...this.show(0, { spacing: 1, ringRadius: 0, ringStrength: 0 }, OPEN_MOOD),"),
("type DeckState, HERO_LIGHT, OPEN_MOOD","type DeckState, HERO_LIGHT, type HeroMood, OPEN_MOOD"),
])
edit(H+'canvasHangarRenderer.ts',[
("      mood: OPEN_MOOD,\n","      mood: frame.mood,\n"),
("            view,\n            fog: true,","            view,\n            mood: OPEN_MOOD,\n            fog: true,"),
])