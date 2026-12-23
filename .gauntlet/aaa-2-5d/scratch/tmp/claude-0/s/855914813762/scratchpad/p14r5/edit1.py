import re,sys
def sub(path, pairs):
    s=open(path).read()
    for a,b in pairs:
        assert s.count(a)==1,(path,s.count(a),a[:80])
        s=s.replace(a,b)
    open(path,'w').write(s)
sub('shared/meteors.ts',[("""  /** Hull a hit costs. */
  damage: 50,
""","""  /** Hull a hit costs: a third of a Scout, so one missed warning hurts and a second is a lesson. */
  damage: 35,
  /**
   * Each pilot is aimed at once in this long, however small the crew: time to be warned, leave the
   * line and get back to work before the next one is called.
   */
  perPilotMs: 3_000,
  /** A full crew's meteors still come no closer together than this. */
  minGapMs: 1_000,
""")])
sub('server/core/WorldHazards.ts',[("""      this.nextSpawnAt = now + 1000;
""","""      this.nextSpawnAt =
        now +
        (phase.kind === 'meteors'
          ? Math.max(METEOR.minGapMs, METEOR.perPilotMs / crew.length)
          : SWARM_GAP_MS);
"""),("""/** Event ownership is explicit""","""const SWARM_GAP_MS = 1_000;

/** Event ownership is explicit""")])
sub('src/rendering/hud/hudLayout.ts',[("""  /** The lowest edge of the top-left column, for DOM""","""  /** The page's rescue panel under your own wreck while you are down (`CrewControls.svelte`). */
  rescue: HudRect;
  /** The lowest edge of the top-left column, for DOM"""),
("""/** Notices start this far under the phone's""","""/** The rescue panel (`.rescue-panel`), in CSS pixels: its size and its drop below the middle. */
const RESCUE_PANEL = { width: 340, height: 118, drop: 62, shortDrop: 40 } as const;

function rescueRect(viewport: PlayfieldSize, scale: number): HudRect {
  const width = Math.min(RESCUE_PANEL.width, viewport.width - 24);
  const drop = viewport.height <= 500 ? RESCUE_PANEL.shortDrop : RESCUE_PANEL.drop;
  return {
    x: (viewport.width - width) / 2 / scale,
    y: (viewport.height / 2 + drop) / scale,
    width: width / scale,
    height: RESCUE_PANEL.height / scale,
  };
}

/** Notices start this far under the phone's"""),
("""      economyBottomY: leftColumnBottom,
      topClusterBottom: Math.max(leftColumnBottom, rosterBottom),
""","""      rescue: rescueRect(viewport, scale),
      economyBottomY: leftColumnBottom,
      topClusterBottom: Math.max(leftColumnBottom, rosterBottom),
"""),
("""    economyBottomY: leftColumnBottom,
    topClusterBottom,
""","""    rescue: rescueRect(viewport, 1),
    economyBottomY: leftColumnBottom,
    topClusterBottom,
""")])
sub('src/rendering/hud/eventLine.ts',[("""/**
 * The event line: the most urgent""","""const line: HudRect = { x: 0, y: 0, width: 0, height: 0 };

/** The event line's plate this frame, `drop` lower while the call-out holds the top centre. */
export function placeEventLine(
  ctx: CanvasRenderingContext2D,
  layout: HudLayout,
  event: HudEvent,
  drop: number
): HudRect {
  const { centerX, y, maxWidth } = layout.event;
  const height = layout.compact ? 24 : 30;
  ctx.font = valueFont(layout.compact ? 11 : 13, 600);
  const width = Math.min(maxWidth, ctx.measureText(event.text).width + height + 18);
  line.x = Math.round(centerX - width / 2);
  line.y = y + drop - height / 2;
  line.width = width;
  line.height = height;
  return line;
}

/**
 * The event line: the most urgent"""),
("""  event: HudEvent | undefined,
  slideIn: number,
  /** Pushed down by this much while the hull call-out holds the top centre. */
  drop: number,
  now: number
): void {
  if (!event) {
    return;
  }
  const { centerX, y, maxWidth } = layout.event;
  const px = layout.compact ? 11 : 13;
  const height = layout.compact ? 24 : 30;
  const ink = TONE_INK[event.tone];
  ctx.save();
  ctx.font = valueFont(px, 600);
  const textWidth = Math.min(ctx.measureText(event.text).width, maxWidth - height - 16);
  const width = Math.min(maxWidth, textWidth + height + 18);
  const eased = 1 - (1 - slideIn) ** 3;
  const top = y + drop - height / 2 - (1 - eased) * 10;
  const x = Math.round(centerX - width / 2);
  ctx.globalAlpha = eased;
""","""  event: HudEvent,
  slideIn: number,
  /** Where `placeEventLine` put it. */
  { x, y, width, height }: HudRect,
  /** 0..1 how much of it shows. */
  shown: number,
  now: number
): void {
  const px = layout.compact ? 11 : 13;
  const ink = TONE_INK[event.tone];
  const textWidth = width - height - 16;
  ctx.save();
  const eased = 1 - (1 - slideIn) ** 3;
  const top = y - (1 - eased) * 10;
  ctx.globalAlpha = eased * shown;
"""),
("import { drawValue, HUD_INK, paintPanel, valueFont } from './hudStyle';","import { drawValue, HUD_INK, type HudRect, paintPanel, valueFont } from './hudStyle';")])
sub('src/rendering/hud/hudModel.ts',[("text: `${name} ${warning ? 'in' : 'ends in'} ${seconds}s`,","text: `${name} ${warning ? 'in' : 'ends in'} ${seconds < 100 ? `${seconds}s` : formatClock(seconds)}`,")])
sub('src/rendering/hud/objectiveCard.ts',[("""    clear = 0
  ): void {
    const rect = this.place(slot, compact);
    ctx.save();
    paintPanel(ctx, rect, {
      rim: ACCENT,
      now,
      cut: compact ? 7 : 10,
      opacity: compact ? 0.78 : 0.84,
      clear,
    });
""","""    /** 0..1 how far the whole card has stood aside for a ship or a danger under it. */
    aside = 0
  ): void {
    const rect = this.place(slot, compact);
    const presence = 1 - ASIDE_FADE * aside;
    ctx.save();
    ctx.globalAlpha = presence;
    paintPanel(ctx, rect, {
      rim: ACCENT,
      now,
      cut: compact ? 7 : 10,
      opacity: compact ? 0.78 : 0.84,
    });
"""),("ctx.globalAlpha = 1 - this.open * 2;","ctx.globalAlpha = presence * (1 - this.open * 2);"),
("ctx.globalAlpha = this.open * 2 - 1;","ctx.globalAlpha = presence * (this.open * 2 - 1);"),
("""const CLOSED_HEIGHT = 36;
""","""const CLOSED_HEIGHT = 36;
/**
 * The order can wait, a ship under it cannot: the card all but leaves while anything that matters
 * passes beneath, so a crewmate there keeps their own hull, ring and name.
 */
const ASIDE_FADE = 0.88;
""")])
s=open('src/rendering/hud/objectiveCard.ts').read()
print(re.findall(r'.*globalAlpha.*',s))
sub('src/rendering/hud/shipTags.ts',[("""      this.rescueBeacon(ctx, screen.x, screen.y, rescue, compact, now);
""","""      const across = (compact ? RESCUE_R.phone : RESCUE_R.desktop) * 2 + 6;
      labels.reserve(screen.x, screen.y, across, across);
      this.rescueBeacon(ctx, screen.x, screen.y, rescue, compact, now);
"""),("    const r = compact ? 21 : 25;\n    const reviving","    const r = compact ? RESCUE_R.phone : RESCUE_R.desktop;\n    const reviving"),
("""const SPAWN_SHIELD_FRAMES =""","""/** A downed pilot's medallion, in HUD units. */
const RESCUE_R = { desktop: 25, phone: 21 } as const;
const SPAWN_SHIELD_FRAMES =""")])
sub('src/rendering/hud/worldLabels.ts',[("""import { aroundSpots, type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
""","""import { partnerHidden } from './edgeMarkers';
import { crateIcon } from './hudIcons';
import { aroundSpots, type HudLabels, LABEL_RANK, plateLabel } from './hudLabels';
"""),("import { HUD_INK } from './hudStyle';","import { HUD_INK, type HudCover } from './hudStyle';"),
("""  viewport: { width: number; height: number };
  compact: boolean;
}""","""  viewport: { width: number; height: number };
  /** The chrome a ship, and whatever it wears, disappears behind. */
  covers: readonly HudCover[];
  compact: boolean;
}"""),
("""      !onScreen(scene, ship.position, 80)
    ) {""","""      !onScreen(scene, ship.position, 80) ||
      partnerHidden(at.x, at.y, ship.r * scene.worldScale, scene.viewport, scene.covers) !== null
    ) {"""),
("""    ctx.save();
    ctx.fillStyle = 'rgba(3, 8, 20, 0.82)';
    ctx.strokeStyle = PALETTE.LOOT;
    ctx.lineWidth = 1.5 + beat;
    ctx.beginPath();
    ctx.roundRect(x - half, y - half, half * 2, half * 2, 2.5);
    ctx.fill();
    ctx.stroke();
    // The ore left, settling down the crate, with a bright top while it pours.
    const room = half * 2 - 4;
    const top = y + half - 2 - room * level;
    ctx.fillStyle = PALETTE.LOOT;
    ctx.fillRect(x - half + 2, top, room, room * level);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.fillRect(x - half + 2, top, room, 1.5);
    ctx.restore();
""","""    const tall = half * 0.8;
    ctx.save();
    ctx.fillStyle = 'rgba(3, 8, 20, 0.86)';
    ctx.fillRect(x - half - 2, y - tall - 2, half * 2 + 4, tall * 2 + 4);
    // The ore left, settling down the crate, with a bright top while it pours.
    const top = y + tall - tall * 2 * level;
    ctx.fillStyle = PALETTE.LOOT;
    ctx.globalAlpha = 0.8;
    ctx.fillRect(x - half, top, half * 2, tall * 2 * level);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(x - half, top, half * 2, 1.5);
    // The same crossed crate that marks ORE on the pilot panel.
    crateIcon(ctx, x, y, half * (1 + 0.12 * beat), level > 0.55 ? '#FFF3D6' : PALETTE.LOOT);
    ctx.restore();
""")])
# threat glow
sub('src/rendering/hud/threatWarning.ts',[("(0.1 + 0.42 * threat.urgency + 0.28 * this.beat(now))","(0.1 + 0.34 * threat.urgency + 0.22 * this.beat(now))"),("(0.05 + 0.07 * threat.urgency)","(0.05 + 0.055 * threat.urgency)")])
sub('src/rendering/hud/hudFx.ts',[("""    // It shrinks toward the counter's own size and stays solid until it lands: the counter's
    // punch on the next frame takes over from it.
    const size = big + (counterPx * 1.4 - big) * eased;
    this.figure(ctx, `+${formatPoints(flyer.amount)}`, along.x, along.y, size, 1);
""","""    // It shrinks toward the counter's own size and pours into the counter's star over its last
    // stretch, so the two figures never overprint; the counter's punch takes over from it.
    const size = big + (counterPx * 1.1 - big) * eased;
    const solid = 1 - Math.max(0, (eased - POUR_FROM) / (1 - POUR_FROM));
    this.figure(ctx, `+${formatPoints(flyer.amount)}`, along.x, along.y, size * (0.4 + 0.6 * solid), solid);
""")])
