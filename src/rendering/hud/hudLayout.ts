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
  /** Hull, shield, cargo, points and tool or tow state. */
  pilot: HudRect;
  /** The pair's shared build order, under the pilot panel. */
  objective: HudRect;
  /** The crew roster, top right. */
  roster: {
    x: number;
    y: number;
    width: number;
    headerHeight: number;
    rowHeight: number;
    maxRows: number;
  };
  /** The timed-event line, centred near the top. */
  event: { centerX: number; y: number; maxWidth: number };
  /** The one plate that calls out an incoming crash or a critical hull. */
  callout: { centerX: number; y: number; maxWidth: number };
  /** Where the page's connection notice hangs, under the tallest call-out. */
  notice: { centerX: number; y: number };
  /** The page's tip about the radar: over it, and clear of the context prompt. */
  tipY: number;
  /** Notices such as deliveries and pickups, centred below the event line. */
  notificationY: number;
  miniMap: { x: number; y: number; size: number };
  /** The key to the radar's mineral colors, shown while a Mineral Scan reads it. */
  mineralKey: HudRect;
  /** Where the DOM action controls sit at the bottom, so edge markers keep clear of them. */
  controls: HudRect;
  /** The lower chrome a ship really disappears behind: the pads or dock themselves and the radar. */
  lowerCover: readonly HudCover[];
  /** Where the page shows what the ship can do here ("Enter"), just over the controls. */
  prompt: HudRect;
  /** The page's rescue panel while your own hull is down (`CrewControls.svelte`). */
  rescue: HudRect;
  /** The lowest edge of the top-left column, for DOM chrome placed under it. */
  economyBottomY: number;
  /** The lowest edge of every top panel, for DOM chrome placed under the HUD. */
  topClusterBottom: number;
};

/**
 * The parts of the layout that place no panel: scales, margins, edges, the hull's cover and where
 * the page hangs its own passing lines.
 */
type NotAPanel =
  | 'compact'
  | 'scale'
  | 'padRight'
  | 'balance'
  | 'lowerCover'
  | 'notice'
  | 'tipY'
  | 'economyBottomY'
  | 'topClusterBottom';

/**
 * Where each panel of the layout stands this frame, or null while it is not drawn. Every word on
 * the playfield keeps clear of all of them, so a panel added to the layout does not compile until
 * the HUD says here where it is.
 */
export type HudPanels = Record<Exclude<keyof HudLayout, NotAPanel>, HudRect | null>;

const ZERO_SAFE: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/** The desktop HUD is drawn at 1:1 up to this screen and grows with larger ones. */
const DESKTOP_REFERENCE = { width: 1200, height: 760 } as const;
const DESKTOP_MAX_SCALE = 1.4;

/** Screen pixels per HUD unit on a desktop screen of this size. */
function desktopHudScale(viewport: PlayfieldSize): number {
  const fit = Math.min(
    viewport.width / DESKTOP_REFERENCE.width,
    viewport.height / DESKTOP_REFERENCE.height
  );
  return Math.round(Math.max(1, Math.min(DESKTOP_MAX_SCALE, fit)) * 100) / 100;
}
const DESKTOP_EDGE = VISUAL.HUD_INSET;

/** Desktop panel sizes. The roster grows a row per pilot up to its cap. */
const DESKTOP = {
  pilotWidth: 304,
  pilotHeight: 122,
  objectiveHeight: 50,
  rosterWidth: 244,
  rosterHeader: 24,
  rosterRow: 36,
  rosterRows: 6,
  radar: 184,
  gap: 10,
  eventMinWidth: 300,
  /** The bottom action dock (Equipment and Brake), with room for longer tool names. */
  dockHalfWidth: 246,
  dockHeight: 60,
  promptHalfWidth: 150,
} as const;

/**
 * Phone panel sizes, sized for a 390-point-wide portrait screen: one slim top band, the pilot
 * panel on the left and the partner rows over the build-order strip on the right, with labels of
 * at least 11 px.
 */
const PHONE = {
  pilotMaxWidth: 204,
  pilotHeight: 95,
  objectiveHeight: 33,
  rosterHeader: 0,
  rosterRow: 25,
  rosterRows: 2,
  radar: 112,
  radarShort: 104,
  gap: 6,
  /** The radar's range plate hangs this far under its rim. */
  radarPlate: 8,
  /** The pads left of the radar: Hangar over Brake, Lock and Tool (`ActionControls.svelte`). */
  padsWidth: 262,
  padsHeight: 136,
  /** The pads themselves (the sizes in `ActionControls.svelte`): open sky is left beside Hangar. */
  pads: { left: 16, bottom: 20, row: 60, hangar: 52, gutter: 170, minWidth: 48, maxWidth: 76 },
  shortPads: { bottom: 12, row: 52, promptLeft: 276 },
} as const;

/** The mineral key: one row a mineral, standing left of the radar. */
const MINERAL_KEY = { width: 92, height: 74, gap: 18 } as const;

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
const RESCUE_PANEL = { width: 340, height: 124, desktopFoot: 86, phoneFoot: 126 } as const;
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

/** A call-out needs this much sky between a sideways phone's top panels to stand there. */
const PHONE_CALLOUT_MIN = 260;
/** Notices start this far under the phone's top cluster. */
const PHONE_NOTICE_GAP = 14;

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
      headerHeight: DESKTOP.rosterHeader,
      rowHeight: DESKTOP.rosterRow,
      maxRows: DESKTOP.rosterRows,
    };
    const leftColumnBottom = objective.y + objective.height;
    const rosterBottom = roster.y + roster.headerHeight + roster.rowHeight * roster.maxRows;
    // The event line takes the top centre when it fits between the corner panels.
    const between = roster.x - (pilot.x + pilot.width) - 2 * DESKTOP.gap;
    const eventFitsBetween = between >= DESKTOP.eventMinWidth;
    const event = eventFitsBetween
      ? { centerX: units.width / 2, y: edge + 18, maxWidth: Math.min(460, between) }
      : {
          centerX: units.width / 2,
          y: Math.max(leftColumnBottom, rosterBottom) + 24,
          maxWidth: units.width - 2 * edge,
        };
    const size = Math.min(DESKTOP.radar, Math.round(units.height * 0.3));
    const miniMap = {
      x: units.width - edge - size,
      y: units.height - edge - size,
      size,
    };
    const controls = {
      x: units.width / 2 - DESKTOP.dockHalfWidth,
      y: units.height - edge - DESKTOP.dockHeight,
      width: DESKTOP.dockHalfWidth * 2,
      height: DESKTOP.dockHeight + edge,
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
      callout: { centerX: event.centerX, y: event.y - 18, maxWidth: event.maxWidth },
      notice: { centerX: event.centerX, y: event.y + 88 },
      tipY: miniMap.y - TIP_LIFT,
      notificationY: event.y + 34,
      miniMap,
      mineralKey: besideRadar(miniMap),
      controls,
      lowerCover: [controls, radarCover(miniMap)],
      prompt: {
        x: units.width / 2 - DESKTOP.promptHalfWidth,
        y: units.height - edge - DESKTOP.dockHeight - PROMPT_GAP - PROMPT_HEIGHT,
        width: DESKTOP.promptHalfWidth * 2,
        height: PROMPT_HEIGHT,
      },
      rescue: rescueRect(viewport, safe.bottom, scale),
      economyBottomY: leftColumnBottom,
      topClusterBottom: Math.max(leftColumnBottom, rosterBottom),
    };
  }

  const padLeft = Math.max(12, safe.left + 8);
  const padRight = Math.max(12, safe.right + 8);
  const padTop = Math.max(12, safe.top + 8);
  const padBottom = Math.max(12, safe.bottom + 8);
  const compactHeight = viewport.height < 500;
  const pilotWidth = Math.min(PHONE.pilotMaxWidth, Math.round(viewport.width * 0.53) - padLeft);
  const pilot = { x: padLeft, y: padTop, width: pilotWidth, height: PHONE.pilotHeight };
  const rosterX = pilot.x + pilot.width + PHONE.gap;
  const rosterWidth = Math.min(236, viewport.width - padRight - rosterX);
  const roster = {
    x: viewport.width - padRight - rosterWidth,
    y: padTop,
    width: rosterWidth,
    headerHeight: PHONE.rosterHeader,
    rowHeight: PHONE.rosterRow,
    maxRows: PHONE.rosterRows,
  };
  const rosterBottom = roster.y + roster.headerHeight + roster.rowHeight * roster.maxRows + 6;
  // The build order rides under the partner rows, so the whole band is one pilot panel tall.
  const objective = {
    x: roster.x,
    y: rosterBottom + PHONE.gap,
    width: rosterWidth,
    height: PHONE.objectiveHeight,
  };
  const leftColumnBottom = pilot.y + pilot.height;
  const topClusterBottom = Math.max(leftColumnBottom, objective.y + objective.height);
  const miniMapSize = compactHeight ? PHONE.radarShort : PHONE.radar;
  // The radar stands in the bottom right corner, on one baseline with the pads left of it, so the
  // whole middle of the screen is sky.
  const miniMap = {
    x: viewport.width - padRight - miniMapSize,
    y: viewport.height - Math.max(padBottom, 20) - PHONE.radarPlate - miniMapSize,
    size: miniMapSize,
  };
  const short = compactHeight ? PHONE.shortPads : PHONE.pads;
  const flightRowTop = viewport.height - Math.max(short.bottom, safe.bottom) - short.row;
  const padWidth = Math.max(
    PHONE.pads.minWidth,
    Math.min(PHONE.pads.maxWidth, (viewport.width - PHONE.pads.gutter) / 3)
  );
  const padsRight = PHONE.pads.left + padWidth * 3 + 16;
  // Where the pads reach under the mineral key, it stands on top of their row instead.
  const mineralKey = besideRadar(miniMap);
  if (mineralKey.x < padsRight) {
    mineralKey.y = flightRowTop - PHONE.gap - mineralKey.height;
  }
  // The event line takes the left column under the build order; notices sit under the roster.
  const eventY = leftColumnBottom + 18;
  // On its side the ship flies just under the top band, so a call-out goes up between its panels.
  const skyBetween = roster.x - pilot.x - pilotWidth;

  // On its side a phone's prompt joins the control row, between the pads and the radar
  // (`FieldHints.svelte`), so it never lies over the ship.
  const prompt = compactHeight
    ? {
        x: PHONE.shortPads.promptLeft,
        y: flightRowTop,
        width: miniMap.x - PHONE_PROMPT_GAP - PHONE.shortPads.promptLeft,
        height: short.row,
      }
    : {
        x: 12,
        y: miniMap.y - PHONE_PROMPT_GAP - PROMPT_HEIGHT,
        width: viewport.width - 24,
        height: PROMPT_HEIGHT,
      };
  const callout =
    compactHeight && skyBetween >= PHONE_CALLOUT_MIN
      ? { centerX: pilot.x + pilotWidth + skyBetween / 2, y: padTop, maxWidth: skyBetween - 24 }
      : {
          centerX: viewport.width / 2,
          y: topClusterBottom + 8,
          maxWidth: viewport.width - padLeft - padRight,
        };

  return {
    compact: true,
    scale: 1,
    padRight,
    balance: { x: pilot.x, y: pilot.y },
    pilot,
    objective,
    roster,
    event: { centerX: pilot.x + pilot.width / 2, y: eventY, maxWidth: pilot.width },
    callout,
    notice: { centerX: callout.centerX, y: callout.y + 72 },
    // Upright, the prompt lies between the radar and its tip; on its side it is down in the pads.
    tipY: (compactHeight ? miniMap.y : prompt.y + PROMPT_GAP) - TIP_LIFT,
    notificationY: topClusterBottom + PHONE_NOTICE_GAP,
    miniMap,
    mineralKey,
    controls: {
      x: 0,
      y: viewport.height - PHONE.padsHeight - Math.max(0, safe.bottom - 20),
      width: Math.min(PHONE.padsWidth, viewport.width),
      height: PHONE.padsHeight + Math.max(0, safe.bottom - 20),
    },
    lowerCover: [
      {
        x: 0,
        y: flightRowTop,
        width: padsRight,
        height: viewport.height - flightRowTop,
      },
      {
        x: 0,
        y: flightRowTop - PHONE.pads.hangar,
        width: PHONE.pads.left + padWidth,
        height: PHONE.pads.hangar,
      },
      radarCover(miniMap),
    ],
    prompt,
    rescue: rescueRect(viewport, safe.bottom, 1),
    economyBottomY: leftColumnBottom,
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
