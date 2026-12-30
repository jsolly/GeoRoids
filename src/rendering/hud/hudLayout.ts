import { VISUAL } from '../../constants';
import { queryViewport, shouldUseTouchControls } from '../../ui/viewportChrome';
import type { PlayfieldSize } from '../playfieldCamera';
import type { HudCover, HudRect } from './hudStyle';
import { radarBezelWidth } from './radarBezel';

export type SafeAreaInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type HudLayout = {
  compact: boolean;
  /**
   * Screen pixels per HUD unit. Every other field is in HUD units: the HUD paints under
   * `ctx.scale(scale, scale)`, so large desktop screens get a proportionally larger HUD while
   * its panels keep one set of metrics. Phones paint at 1.
   */
  scale: number;
  padRight: number;
  /** The HUD's top-left anchor: the pilot panel's corner. */
  balance: { x: number; y: number };
  /** Hull, shield, cargo, credits and the tow. */
  pilot: HudRect;
  /** The pair's shared build order, under the pilot panel. */
  objective: HudRect;
  /** The crew roster, top right. */
  roster: {
    x: number;
    y: number;
    width: number;
    rowHeight: number;
    maxRows: number;
  };
  /** The world event's chip hangs from the right end of this row on a desktop (`eventChipRect`). */
  event: { x: number; y: number; width: number };
  /** Where the page's connection notice hangs, under a notice of the HUD's own. */
  notice: { centerX: number; y: number };
  /** The page's tip about the radar: over it, and clear of the context prompt. */
  tipY: number;
  /** Notices such as deliveries and pickups, centred at the top while no blow is coming. */
  notificationY: number;
  miniMap: { x: number; y: number; size: number };
  /** The key to the radar's mineral colors, shown while a Mineral Scan reads it. */
  mineralKey: HudRect;
  /** Where the DOM action controls sit at the bottom, so edge markers keep clear of them. */
  controls: HudRect;
  /** The page's own keys, one by one: a ship really disappears behind each, and shows between them. */
  keys: readonly HudRect[];
  /** The radar with its bezel. */
  radarGlass: HudCover;
  /** Where the page shows what the ship can do here ("Enter"), just over the controls. */
  prompt: HudRect;
  /** The page's rescue panel while your own hull is down (`CrewControls.svelte`). */
  rescue: HudRect;
  /** The lowest edge of every top panel, for DOM chrome placed under the HUD. */
  topClusterBottom: number;
};

/**
 * The parts of the layout that place no panel: scales, margins, edges, what covers a hull and where
 * the page hangs its own passing lines.
 */
type NotAPanel =
  | 'compact'
  | 'scale'
  | 'padRight'
  | 'balance'
  | 'keys'
  | 'radarGlass'
  | 'notice'
  | 'tipY'
  | 'topClusterBottom';

/**
 * Where each panel of the layout stands this frame, or null while it is not drawn. Every word on
 * the playfield keeps clear of all of them, so a panel added to the layout does not compile until
 * the HUD says here where it is.
 */
export type HudPanels = Record<Exclude<keyof HudLayout, NotAPanel> | 'tip', HudRect | null>;

const ZERO_SAFE: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/** The desktop HUD is drawn at 1:1 up to this screen and grows with larger ones. */
const DESKTOP_REFERENCE = { width: 1200, height: 760 } as const;
const DESKTOP_MAX_SCALE = 1.6;

/** Screen pixels per HUD unit on a desktop screen of this size. */
function desktopHudScale(viewport: PlayfieldSize): number {
  const fit = Math.min(
    viewport.width / DESKTOP_REFERENCE.width,
    viewport.height / DESKTOP_REFERENCE.height
  );
  return Math.round(Math.max(1, Math.min(DESKTOP_MAX_SCALE, fit)) * 100) / 100;
}
const DESKTOP_EDGE = VISUAL.HUD_INSET;

/**
 * Panels are always solid, so the layout leaves the eight ways to the ship open instead: each panel
 * keeps to a corner, outside the lanes a body flies in along. The roster grows a row per pilot up to its cap.
 */
const DESKTOP = {
  pilotWidth: 202,
  pilotHeight: 141,
  objectiveHeight: 46,
  rosterWidth: 202,
  rosterRow: 41,
  rosterRows: 6,
  radar: 184,
  /** The radar's scale tab hangs this far under its rim. */
  radarPlate: 10,
  gap: 8,
  eventHeight: 32,
  /** The action keys, two by two in the bottom left corner (`ActionControls.svelte`), and their margin. */
  dock: { width: 196, height: 124, edge: 16, gap: 8 },
  promptHalfWidth: 150,
} as const;

/**
 * Phone panel sizes, sized for a 390-point-wide portrait screen: a band across the top at most an
 * eighth of the screen tall, the pilot on the left and the partners over the goal on the right, with
 * a lane left open between them, and the pads and the radar in the bottom corners beside the same
 * lane.
 */
const PHONE = {
  /** Half the lane kept open under the ship, between the pads and the radar: a meteor's width. */
  halfLane: 35,
  /**
   * The same over the ship, between the two top columns, with room for a meteor that will strike
   * off centre. The columns give up width for it, but never below `columnSnug`.
   */
  halfTopLane: 47,
  columnSnug: 132,
  columnMax: 172,
  pilotHeight: 104,
  objectiveHeight: 31,
  rosterRow: 30,
  rosterRows: 2,
  radar: 120,
  radarShort: 104,
  gap: 5,
  /** The radar's range plate hangs this far under its rim. */
  radarPlate: 8,
  /** The pads, two by two (the sizes in `ActionControls.svelte`). */
  pads: { left: 16, bottom: 20, row: 60, gap: 8, minWidth: 48, maxWidth: 76 },
  shortPads: { bottom: 12, row: 52, promptLeft: 200 },
} as const;

/** The mineral key: one row a mineral, standing left of the radar, or over an upright phone's. */
const MINERAL_KEY = { width: 92, height: 74, gap: 18 } as const;
/** What the radar's north tab and its bezel take above its rim. */
export const RADAR_CROWN = 20;

/** The page's context prompt ("Enter"): one touch target tall, over the bottom controls. */
const PROMPT_HEIGHT = 44;
const PROMPT_GAP = 10;
/** The tip's top edge stands this far over the radar, or over the prompt between them. */
const TIP_LIFT = 56;
/** The phone's prompt clears the radar's bezel and its north tab. */
const PHONE_PROMPT_GAP = 24;

/**
 * The rescue panel (`.rescue-panel` in `CrewControls.svelte`), in CSS pixels: centred with its foot
 * over the bottom controls, or on a short screen between the pads and the radar.
 */
const RESCUE_PANEL = { width: 340, height: 118, desktopFoot: 16, phoneFoot: 142 } as const;
const SHORT_RESCUE_PANEL = { width: 320, height: 108, drop: 40, shift: 70, sides: 404 } as const;

function rescueRect(viewport: PlayfieldSize, safeBottom: number, scale: number): HudRect {
  if (viewport.height <= 500) {
    const { drop, height, shift, sides } = SHORT_RESCUE_PANEL;
    const width = Math.min(SHORT_RESCUE_PANEL.width, viewport.width - sides);
    return {
      x: (viewport.width / 2 + shift - width / 2) / scale,
      y: (viewport.height / 2 + drop) / scale,
      width: width / scale,
      height: height / scale,
    };
  }
  const width = Math.min(RESCUE_PANEL.width, viewport.width - 24);
  const foot =
    viewport.width <= 600
      ? Math.max(20, safeBottom) + RESCUE_PANEL.phoneFoot
      : Math.max(16, safeBottom) + RESCUE_PANEL.desktopFoot;
  return {
    x: (viewport.width - width) / 2 / scale,
    y: (viewport.height - foot - RESCUE_PANEL.height) / scale,
    width: width / scale,
    height: RESCUE_PANEL.height / scale,
  };
}

/** Notices start this far under the phone's top band. */
const PHONE_NOTICE_GAP = 10;
/** The page's connection notice hangs this far under where the HUD's own notices stand. */
const NOTICE_DROP = 38;

function safeAreaProbe(): HTMLElement | null {
  return typeof document === 'undefined'
    ? null
    : document.querySelector<HTMLElement>('#safe-area-probe');
}

function readSafeAreaInsets(probe: HTMLElement | null): SafeAreaInsets {
  if (!probe) {
    return { ...ZERO_SAFE };
  }
  const style = getComputedStyle(probe);
  return {
    top: Number.parseFloat(style.paddingTop) || 0,
    right: Number.parseFloat(style.paddingRight) || 0,
    bottom: Number.parseFloat(style.paddingBottom) || 0,
    left: Number.parseFloat(style.paddingLeft) || 0,
  };
}

export function computeHudLayout(
  viewport: PlayfieldSize,
  options?: {
    touchControls?: boolean;
    safeArea?: SafeAreaInsets;
  }
): HudLayout {
  const safe = options?.safeArea ?? ZERO_SAFE;
  const touch =
    options?.touchControls ??
    shouldUseTouchControls({
      ...queryViewport(),
      width: viewport.width,
      height: viewport.height,
    });

  if (!touch) {
    const scale = desktopHudScale(viewport);
    const units = { width: viewport.width / scale, height: viewport.height / scale };
    const edge = DESKTOP_EDGE;
    const pilot = { x: edge, y: edge, width: DESKTOP.pilotWidth, height: DESKTOP.pilotHeight };
    const objective = {
      x: edge,
      y: pilot.y + pilot.height + DESKTOP.gap,
      width: DESKTOP.pilotWidth,
      height: DESKTOP.objectiveHeight,
    };
    const roster = {
      x: units.width - DESKTOP.rosterWidth - edge,
      y: edge,
      width: DESKTOP.rosterWidth,
      rowHeight: DESKTOP.rosterRow,
      maxRows: DESKTOP.rosterRows,
    };
    const leftColumnBottom = objective.y + objective.height;
    const rosterBottom = roster.y + roster.rowHeight * roster.maxRows;
    const size = Math.min(DESKTOP.radar, Math.round(units.height * 0.3));
    const miniMap = {
      x: units.width - edge - size,
      y: units.height - edge - DESKTOP.radarPlate - size,
      size,
    };
    const event = {
      x: miniMap.x,
      y: miniMap.y - RADAR_CROWN - DESKTOP.gap - DESKTOP.eventHeight,
      width: size,
    };
    const { dock } = DESKTOP;
    const controls = {
      x: 0,
      y: units.height - dock.edge - dock.height,
      width: dock.edge + dock.width,
      height: dock.edge + dock.height,
    };
    return {
      compact: false,
      scale,
      padRight: 0,
      balance: { x: pilot.x, y: pilot.y },
      pilot,
      objective,
      roster,
      event,
      notice: { centerX: units.width / 2, y: edge + NOTICE_DROP },
      tipY: event.y - TIP_LIFT,
      notificationY: edge,
      miniMap,
      mineralKey: besideRadar(miniMap),
      controls,
      keys: twoByTwo(
        { x: dock.edge, y: controls.y, width: dock.width, height: dock.height },
        dock.gap
      ),
      radarGlass: radarCover(miniMap),
      prompt: {
        x: units.width / 2 - DESKTOP.promptHalfWidth,
        y: units.height - 16 / scale - PROMPT_HEIGHT,
        width: DESKTOP.promptHalfWidth * 2,
        height: PROMPT_HEIGHT,
      },
      rescue: rescueRect(viewport, safe.bottom, scale),
      topClusterBottom: Math.max(leftColumnBottom, rosterBottom),
    };
  }

  const padLeft = Math.max(12, safe.left + 8);
  const padRight = Math.max(12, safe.right + 8);
  const padTop = Math.max(12, safe.top + 8);
  const padBottom = Math.max(12, safe.bottom + 8);
  const compactHeight = viewport.height < 500;
  const half = Math.round(viewport.width / 2) - Math.max(padLeft, padRight);
  const column = Math.min(
    PHONE.columnMax,
    Math.max(half - PHONE.halfTopLane, Math.min(PHONE.columnSnug, half - PHONE.halfLane))
  );
  const pilot = { x: padLeft, y: padTop, width: column, height: PHONE.pilotHeight };
  const roster = {
    x: viewport.width - padRight - column,
    y: padTop,
    width: column,
    rowHeight: PHONE.rosterRow,
    maxRows: PHONE.rosterRows,
  };
  // The goal rides under the partner rows.
  const objective = {
    x: roster.x,
    y: roster.y + roster.rowHeight * roster.maxRows + 4 + PHONE.gap,
    width: column,
    height: PHONE.objectiveHeight,
  };
  const topClusterBottom = Math.max(pilot.y + pilot.height, objective.y + objective.height);
  const miniMapSize = compactHeight ? PHONE.radarShort : PHONE.radar;
  // The radar stands in the bottom right corner, on one baseline with the pads in the left one, so
  // the whole middle of the screen is sky.
  const miniMap = {
    x: viewport.width - padRight - miniMapSize,
    y: viewport.height - Math.max(padBottom, 20) - PHONE.radarPlate - miniMapSize,
    size: miniMapSize,
  };
  const short = compactHeight ? PHONE.shortPads : PHONE.pads;
  const padsBottom = viewport.height - Math.max(short.bottom, safe.bottom);
  const padsTop = padsBottom - short.row * 2 - PHONE.pads.gap;
  const padWidth = Math.max(
    PHONE.pads.minWidth,
    Math.min(
      PHONE.pads.maxWidth,
      (viewport.width / 2 - PHONE.halfLane - PHONE.pads.left - PHONE.pads.gap) / 2
    )
  );
  const pads = {
    x: 0,
    y: padsTop,
    width: PHONE.pads.left + padWidth * 2 + PHONE.pads.gap,
    height: viewport.height - padsTop,
  };
  const mineralKey = compactHeight
    ? besideRadar(miniMap)
    : {
        x: miniMap.x + miniMapSize - MINERAL_KEY.width,
        y: miniMap.y - RADAR_CROWN - PHONE.gap - MINERAL_KEY.height,
        width: MINERAL_KEY.width,
        height: MINERAL_KEY.height,
      };

  // On its side a phone's prompt joins the control row, between the pads and the radar
  // (`FieldHints.svelte`), so it never lies over the ship.
  const prompt = compactHeight
    ? {
        x: PHONE.shortPads.promptLeft,
        y: padsBottom - short.row,
        width: miniMap.x - PHONE_PROMPT_GAP - PHONE.shortPads.promptLeft,
        height: short.row,
      }
    : {
        x: 12,
        y: miniMap.y - PHONE_PROMPT_GAP - PROMPT_HEIGHT,
        width: viewport.width - 24,
        height: PROMPT_HEIGHT,
      };
  return {
    compact: true,
    scale: 1,
    padRight,
    balance: { x: pilot.x, y: pilot.y },
    pilot,
    objective,
    roster,
    event: { x: roster.x, y: objective.y, width: column },
    notice: { centerX: viewport.width / 2, y: topClusterBottom + PHONE_NOTICE_GAP + NOTICE_DROP },
    // Upright, the prompt lies between the radar and its tip; on its side it is down in the pads.
    tipY: (compactHeight ? miniMap.y : prompt.y + PROMPT_GAP) - TIP_LIFT,
    notificationY: topClusterBottom + PHONE_NOTICE_GAP,
    miniMap,
    mineralKey,
    controls: pads,
    keys: twoByTwo(
      {
        x: PHONE.pads.left,
        y: padsTop,
        width: padWidth * 2 + PHONE.pads.gap,
        height: padsBottom - padsTop,
      },
      PHONE.pads.gap
    ),
    radarGlass: radarCover(miniMap),
    prompt,
    rescue: rescueRect(viewport, safe.bottom, 1),
    topClusterBottom,
  };
}

/** The mineral key's place left of the radar, level with its middle. */
function besideRadar(miniMap: HudLayout['miniMap']): HudRect {
  const { width, height, gap } = MINERAL_KEY;
  return {
    x: miniMap.x - gap - width,
    y: miniMap.y + (miniMap.size - height) / 2,
    width,
    height,
  };
}

/** The four equal keys that fill `block`, `gap` apart. */
function twoByTwo({ x, y, width, height }: HudRect, gap: number): HudRect[] {
  const key = { width: (width - gap) / 2, height: (height - gap) / 2 };
  return [0, 1].flatMap((row) =>
    [0, 1].map((column) => ({
      ...key,
      x: x + column * (key.width + gap),
      y: y + row * (key.height + gap),
    }))
  );
}

/** The radar's disc and the bezel around it. */
function radarCover(miniMap: { x: number; y: number; size: number }): HudCover {
  const bezel = radarBezelWidth(miniMap.size);
  return {
    x: miniMap.x - bezel,
    y: miniMap.y - bezel,
    width: miniMap.size + bezel * 2,
    height: miniMap.size + bezel * 2,
    round: true,
  };
}

/** The gap the in-play performance collector keeps before the radar. */
const COLLECTOR_RADAR_GAP = 12;

/**
 * Places the in-play performance collector on the HUD's left edge and gives it the room up to
 * the radar, so a phone pilot recording diagnostics can still press and hold the radar for the
 * map. The panel's own 24rem cap stays in CSS; a screen too narrow for any room gets none.
 */
export function performanceCollectorSpan(hud: Pick<HudLayout, 'balance' | 'miniMap' | 'scale'>): {
  left: number;
  room: number;
} {
  const left = hud.balance.x * hud.scale;
  return { left, room: Math.max(0, hud.miniMap.x * hud.scale - COLLECTOR_RADAR_GAP - left) };
}

let cachedLayout:
  | {
      width: number;
      height: number;
      probe: HTMLElement | null;
      probeStyle: string | null;
      probeClass: string | null;
      layout: HudLayout;
    }
  | undefined;

/** Read browser layout at resize boundaries, rather than forcing style/media reads each frame. */
export function refreshHudLayoutForCanvas(viewport: PlayfieldSize): HudLayout {
  const probe = safeAreaProbe();
  const layout = computeHudLayout(viewport, { safeArea: readSafeAreaInsets(probe) });
  cachedLayout = {
    width: viewport.width,
    height: viewport.height,
    probe,
    probeStyle: probe?.getAttribute('style') ?? null,
    probeClass: probe?.getAttribute('class') ?? null,
    layout,
  };
  return layout;
}

export function clearHudLayoutCache(): void {
  cachedLayout = undefined;
}

export function hudLayoutForCanvas(viewport: PlayfieldSize): HudLayout {
  const probe = safeAreaProbe();
  // Inline/class changes can precede a synchronous render without a resize.
  // Attribute reads do not force style resolution on unchanged flight frames.
  if (
    cachedLayout?.width === viewport.width &&
    cachedLayout.height === viewport.height &&
    cachedLayout.probe === probe &&
    cachedLayout.probeStyle === (probe?.getAttribute('style') ?? null) &&
    cachedLayout.probeClass === (probe?.getAttribute('class') ?? null)
  ) {
    return cachedLayout.layout;
  }
  return refreshHudLayoutForCanvas(viewport);
}
