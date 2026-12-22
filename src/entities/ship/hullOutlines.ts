import { parseShipKitId } from '../../../shared/shipKits';
import type { HaulerUtilityId, ShipKitId } from '../../../shared-types';

const SHIP_HULL_TOPOLOGY = {
  scout: 'delta-wing',
  hauler: 'cargo-yoke',
} as const;

const SHIP_HULL_STYLE = { stroke: '#5EEAD4', background: '#000011' } as const;

/** Local hull space: +f is forward, +p matches the classic triangle's rearLeft axis. */
interface HullLocalPoint {
  f: number;
  p: number;
}

interface HullPolyline {
  points: readonly HullLocalPoint[];
  closed: boolean;
}

type HullTopology = (typeof SHIP_HULL_TOPOLOGY)[ShipKitId];

interface HullOutline {
  kitId: ShipKitId;
  topology: HullTopology;
  hull: HullPolyline;
  extras: readonly HullPolyline[];
  thruster: HullLocalPoint;
  nozzles: readonly HullLocalPoint[];
}

const HULL_SVG_VIEWBOX = 64;
const HULL_SVG_PADDING = 5;

function path(closed: boolean, coords: readonly number[]): HullPolyline {
  const points: HullLocalPoint[] = [];
  for (let i = 0; i < coords.length; i += 2) {
    const f = coords[i];
    const p = coords[i + 1];
    if (f === undefined || p === undefined) {
      throw new Error('hull path requires f,p pairs');
    }
    points.push({ f, p });
  }
  if (points.length < 2) {
    throw new Error('hull path needs at least two points');
  }
  return { closed, points };
}

function oval(cf: number, cp: number, rf: number, rp: number, steps = 10): HullPolyline {
  const coords: number[] = [];
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2 - Math.PI / 2;
    coords.push(cf + Math.cos(angle) * rf, cp + Math.sin(angle) * rp);
  }
  return path(true, coords);
}

function flipP(line: HullPolyline): HullPolyline {
  return {
    closed: line.closed,
    points: line.points.map((point) => ({ f: point.f, p: -point.p })),
  };
}

function kitOutline(
  kitId: ShipKitId,
  topology: HullTopology,
  hull: HullPolyline,
  extras: readonly HullPolyline[],
  nozzles: readonly HullLocalPoint[]
): HullOutline {
  const thruster = nozzles[0];
  if (!thruster) {
    throw new Error(`${kitId} needs a thruster nozzle`);
  }
  return { kitId, topology, hull, extras, thruster, nozzles };
}

/** Twin forward towers, cargo yoke, and two engine bells. Traced from the hangar sheet. */
const HAULER_LEFT_TOWER_SLOT = path(true, [0.74, -0.6, 0.74, -0.5, 0.28, -0.5, 0.28, -0.6]);
const HAULER_LEFT_ENGINE_INNER = oval(-0.78, -0.83, 0.1, 0.13, 8);
const HAULER_LEFT_SHOULDER = path(true, [-0.24, -0.92, -0.14, -0.92, -0.14, -0.8, -0.24, -0.8]);

const HAULER_CARGO_YOKE: HullOutline = kitOutline(
  'hauler',
  'cargo-yoke',
  path(
    true,
    [
      0.898, -0.711, 0.898, -0.54, 0.803, -0.452, 0.063, -0.452, -0.06, -0.332, -0.06, -0.227,
      0.077, -0.114, 0.077, 0.114, -0.06, 0.223, -0.06, 0.329, 0.063, 0.452, 0.803, 0.452, 0.898,
      0.54, 0.888, 0.721, 0.643, 0.915, 0.107, 0.885, 0.08, 0.936, -0.009, 0.936, -0.216, 1.12,
      -0.547, 1.12, -0.636, 1.011, -0.847, 1.007, -0.898, 0.881, -0.868, 0.697, -0.813, 0.653,
      -0.632, 0.66, -0.632, 0.588, -0.704, 0.547, -0.704, 0.394, -0.786, 0.319, -0.786, -0.319,
      -0.704, -0.397, -0.704, -0.547, -0.632, -0.588, -0.632, -0.663, -0.81, -0.653, -0.868, -0.697,
      -0.898, -0.881, -0.847, -1.007, -0.803, -1.028, -0.636, -1.014, -0.547, -1.12, -0.216, -1.12,
      -0.009, -0.936, 0.08, -0.936, 0.101, -0.885, 0.643, -0.915,
    ]
  ),
  [
    path(
      true,
      [
        -0.18, -0.34, -0.14, -0.4, -0.14, 0.4, -0.18, 0.34, -0.6, 0.34, -0.66, 0.24, -0.66, -0.24,
        -0.6, -0.34,
      ]
    ),
    path(
      true,
      [
        -0.24, -0.26, -0.22, -0.32, -0.22, 0.32, -0.24, 0.26, -0.54, 0.26, -0.58, 0.18, -0.58,
        -0.18, -0.54, -0.26,
      ]
    ),
    HAULER_LEFT_TOWER_SLOT,
    flipP(HAULER_LEFT_TOWER_SLOT),
    HAULER_LEFT_ENGINE_INNER,
    flipP(HAULER_LEFT_ENGINE_INNER),
    HAULER_LEFT_SHOULDER,
    flipP(HAULER_LEFT_SHOULDER),
  ],
  [
    { f: -0.86, p: -0.83 },
    { f: -0.86, p: 0.83 },
  ]
);

/** Interchangeable hardware in the central bay between the Hauler's towers. */
const HAULER_EQUIPMENT: Record<HaulerUtilityId, readonly HullPolyline[]> = {
  boost_coupling: [
    // Fuel chamber, service rails, and a broad flared thrust nozzle share the central mount.
    path(true, [0.02, -0.3, 0.34, -0.3, 0.34, 0.3, 0.02, 0.3]),
    path(false, [0.11, -0.3, 0.11, 0.3]),
    path(false, [0.25, -0.3, 0.25, 0.3]),
    path(false, [0.06, -0.23, 0.29, -0.23]),
    path(false, [0.06, 0.23, 0.29, 0.23]),
    path(
      true,
      [
        0.34, -0.17, 0.48, -0.17, 0.78, -0.3, 0.86, -0.18, 0.86, 0.18, 0.78, 0.3, 0.48, 0.17, 0.34,
        0.17,
      ]
    ),
    path(false, [0.52, -0.17, 0.52, 0.17]),
    path(false, [0.68, -0.24, 0.68, 0.24]),
  ],
  tow_cable: [
    // A large winch cage and drum make the tow attachment legible at schematic scale.
    path(true, [0.02, -0.33, 0.34, -0.33, 0.34, 0.33, 0.02, 0.33]),
    path(true, [0.08, -0.25, 0.29, -0.25, 0.29, 0.25, 0.08, 0.25]),
    oval(0.2, 0, 0.13, 0.22, 12),
    path(false, [0.07, -0.27, 0.07, 0.27]),
    path(false, [0.3, -0.27, 0.3, 0.27]),
    path(false, [0.1, -0.18, 0.27, -0.18]),
    path(false, [0.1, 0, 0.27, 0]),
    path(false, [0.1, 0.18, 0.27, 0.18]),
    // Short cable arm terminating in a broad open clamp.
    path(false, [0.34, 0, 0.5, 0, 0.6, 0.04]),
    path(false, [0.6, 0.04, 0.7, 0.16, 0.82, 0.18, 0.9, 0.1]),
    path(false, [0.6, 0.04, 0.7, -0.08, 0.82, -0.18, 0.9, -0.1]),
    path(false, [0.9, 0.1, 0.87, 0.02, 0.9, -0.1]),
  ],
  resource_tap: [
    // Reinforced extractor housing and a long, stepped auger for resource taps.
    path(true, [0.02, -0.31, 0.34, -0.31, 0.4, -0.22, 0.4, 0.22, 0.34, 0.31, 0.02, 0.31]),
    path(false, [0.1, -0.31, 0.1, 0.31]),
    path(false, [0.27, -0.31, 0.27, 0.31]),
    path(false, [0.08, -0.22, 0.31, -0.22]),
    path(false, [0.08, 0.22, 0.31, 0.22]),
    path(true, [0.4, -0.2, 0.55, -0.16, 0.86, -0.08, 0.94, 0, 0.86, 0.08, 0.55, 0.16, 0.4, 0.2]),
    // Helical teeth and a reinforced tip keep the auger readable as it scales down in flight.
    path(false, [0.46, -0.2, 0.59, 0.16, 0.7, -0.16, 0.81, 0.12, 0.9, -0.06]),
    path(false, [0.46, 0.2, 0.59, -0.16, 0.7, 0.16, 0.81, -0.12, 0.9, 0.06]),
    path(false, [0.88, -0.07, 0.98, 0, 0.88, 0.07]),
  ],
};

function getHaulerEquipment(utility: HaulerUtilityId): readonly HullPolyline[] {
  return HAULER_EQUIPMENT[utility];
}

/**
 * Half of a symmetric plan outline, nose to tail along the +p side; `mirrored` closes it
 * through the -p side, so the two halves can never disagree.
 */
function mirrored(half: readonly number[]): HullPolyline {
  const coords = [...half];
  for (let i = half.length - 2; i >= 0; i -= 2) {
    const f = half[i] as number;
    const p = half[i + 1] as number;
    if (p !== 0) {
      coords.push(f, -p);
    }
  }
  return path(true, coords);
}

const SCOUT_LEFT_WING_PANEL = path(false, [0.08, 0.2, -0.3, 0.6, -0.56, 0.6]);
const SCOUT_LEFT_NACELLE = path(
  true,
  [0.11, 0.38, -0.1, 0.49, -0.88, 0.49, -0.88, 0.27, -0.1, 0.27]
);

/**
 * The Scout: a solid swept delta with a forward sensor dish across the nose, twin
 * wing nacelles beside the main bell and wingtip pods. The plan shape fills its hit
 * circle nose to tail, so the hull reads as one dense, lit body at play scale.
 */
const SCOUT_DELTA_WING: HullOutline = kitOutline(
  'scout',
  'delta-wing',
  mirrored([
    1, 0, 0.86, 0.045, 0.8, 0.065, 0.76, 0.15, 0.71, 0.18, 0.66, 0.16, 0.62, 0.11, 0.35, 0.155,
    0.18, 0.175, -0.09, 0.43, -0.3, 0.675, -0.36, 0.765, -0.62, 0.765, -0.66, 0.72, -0.6, 0.68,
    -0.6, 0.49, -0.88, 0.49, -0.88, 0.27, -0.72, 0.24, -0.88, 0.15, -0.88, 0,
  ]),
  [
    // Canopy, the dish's rim, wing panel seams, the nacelles and the three bells.
    oval(0.3, 0, 0.22, 0.075, 10),
    path(false, [0.66, -0.16, 0.76, -0.08, 0.78, 0, 0.76, 0.08, 0.66, 0.16]),
    SCOUT_LEFT_WING_PANEL,
    flipP(SCOUT_LEFT_WING_PANEL),
    SCOUT_LEFT_NACELLE,
    flipP(SCOUT_LEFT_NACELLE),
    oval(-0.8, 0, 0.05, 0.09, 8),
  ],
  [
    { f: -0.86, p: 0 },
    { f: -0.86, p: 0.38 },
    { f: -0.86, p: -0.38 },
  ]
);

const V2_HULL_OUTLINES: Record<ShipKitId, HullOutline> = {
  scout: SCOUT_DELTA_WING,
  hauler: HAULER_CARGO_YOKE,
};

export function getKitHullOutline(kitId: unknown): HullOutline {
  return V2_HULL_OUTLINES[parseShipKitId(kitId)];
}

export function projectHullPoint(
  centerX: number,
  centerY: number,
  radius: number,
  angle: number,
  point: HullLocalPoint
): { x: number; y: number } {
  return {
    x: centerX + radius * (point.f * Math.cos(angle) + point.p * Math.sin(angle)),
    y: centerY + radius * (-point.f * Math.sin(angle) + point.p * Math.cos(angle)),
  };
}

export function projectHullPolyline(
  centerX: number,
  centerY: number,
  radius: number,
  angle: number,
  line: HullPolyline
): { x: number; y: number }[] {
  return line.points.map((point) => projectHullPoint(centerX, centerY, radius, angle, point));
}

function roundSvgCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function outlineBounds(outline: HullOutline): {
  minF: number;
  maxF: number;
  minP: number;
  maxP: number;
} {
  let minF = Number.POSITIVE_INFINITY;
  let maxF = Number.NEGATIVE_INFINITY;
  let minP = Number.POSITIVE_INFINITY;
  let maxP = Number.NEGATIVE_INFINITY;
  for (const line of [outline.hull, ...outline.extras]) {
    for (const point of line.points) {
      minF = Math.min(minF, point.f);
      maxF = Math.max(maxF, point.f);
      minP = Math.min(minP, point.p);
      maxP = Math.max(maxP, point.p);
    }
  }
  return { minF, maxF, minP, maxP };
}

function hullLocalToSvg(
  point: HullLocalPoint,
  fit: { midF: number; midP: number; scale: number }
): { x: number; y: number } {
  return {
    x: roundSvgCoord(HULL_SVG_VIEWBOX / 2 + (point.p - fit.midP) * fit.scale),
    y: roundSvgCoord(HULL_SVG_VIEWBOX / 2 - (point.f - fit.midF) * fit.scale),
  };
}

function hullPolylineToSvgPath(
  line: HullPolyline,
  fit: { midF: number; midP: number; scale: number }
): string {
  const projected = line.points.map((point) => hullLocalToSvg(point, fit));
  const first = projected[0];
  if (!first) {
    return '';
  }
  let d = `M${first.x} ${first.y}`;
  for (let i = 1; i < projected.length; i++) {
    const point = projected[i];
    if (point) {
      d += ` L${point.x} ${point.y}`;
    }
  }
  if (line.closed) {
    d += ' Z';
  }
  return d;
}

interface HullSvgOptions {
  background?: boolean;
  title?: boolean;
  width?: number;
  height?: number;
  className?: string;
}

export function serializeKitHullSvg(kitId: unknown, options: HullSvgOptions = {}): string {
  const outline = getKitHullOutline(kitId);
  const includeBackground = options.background !== false;
  const includeTitle = options.title !== false;
  const width = options.width ?? HULL_SVG_VIEWBOX;
  const height = options.height ?? HULL_SVG_VIEWBOX;
  const classAttr =
    options.className != null && options.className !== '' ? ` class="${options.className}"` : '';
  const bounds = outlineBounds(outline);
  const spanF = Math.max(bounds.maxF - bounds.minF, 0.01);
  const spanP = Math.max(bounds.maxP - bounds.minP, 0.01);
  const usable = HULL_SVG_VIEWBOX - HULL_SVG_PADDING * 2;
  const fit = {
    midF: (bounds.minF + bounds.maxF) / 2,
    midP: (bounds.minP + bounds.maxP) / 2,
    scale: Math.min(usable / spanF, usable / spanP),
  };
  const paths = [
    outline.hull,
    ...outline.extras,
    ...(outline.kitId === 'hauler' ? getHaulerEquipment('tow_cable') : []),
  ]
    .map((line) => `    <path d="${hullPolylineToSvgPath(line, fit)}"/>`)
    .join('\n');
  const title = includeTitle ? `\n  <title>${outline.kitId} — ${outline.topology}</title>` : '';
  const background = includeBackground
    ? `\n  <rect width="${HULL_SVG_VIEWBOX}" height="${HULL_SVG_VIEWBOX}" fill="${SHIP_HULL_STYLE.background}"/>`
    : '';
  const header = includeBackground
    ? `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Hangar bake. Topology: ${outline.topology}. Source: src/entities/ship/hullOutlines.ts -->\n`
    : '';
  return `${header}<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${HULL_SVG_VIEWBOX} ${HULL_SVG_VIEWBOX}" width="${width}" height="${height}" role="img" aria-label="${outline.kitId} ${outline.topology}"${classAttr}>${title}${background}
  <g fill="none" stroke="${SHIP_HULL_STYLE.stroke}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">
${paths}
  </g>
</svg>
`;
}

export function kitHullPickerSvg(kitId: unknown): string {
  return serializeKitHullSvg(kitId, {
    background: false,
    title: false,
    width: 48,
    height: 36,
    className: 'ship-kit-silhouette',
  }).trim();
}
