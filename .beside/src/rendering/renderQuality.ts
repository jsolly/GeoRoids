import type { DeviceCategory } from './deviceCategory';

type DprLimit = 'native' | 0.75 | 1 | 1.5 | 2;
type QualityAudience = 'desktop' | 'touch' | 'low-end';

type RenderQuality = Readonly<{
  maxDpr: DprLimit;
  source: `${QualityAudience}-default` | 'diagnostic';
}>;

// Every audience's backbuffers stop at two device pixels per CSS pixel: a DPR-3
// phone would otherwise clear and paint 2.25 times the HUD pixels every frame for
// no legible gain. The world renderer's quality governor then steps its scene
// target down under load. Low-end Scan has its own bounded presentation policy.
// See docs/performance/mobile-quality-decisions.md for measured scope and tradeoffs.
const PRESETS = Object.freeze({
  desktop: { maxDpr: 2 },
  touch: { maxDpr: 2 },
  'low-end': { maxDpr: 2 },
} as const satisfies Record<QualityAudience, { maxDpr: DprLimit }>);
let activeQuality: RenderQuality = { ...PRESETS.desktop, source: 'desktop-default' };

/** Shared by the client and manual benchmark so a requested cap cannot silently differ. */
export function parseRenderDprLimit(value: string): DprLimit {
  switch (value) {
    case 'native':
      return 'native';
    case '0.75':
      return 0.75;
    case '1':
      return 1;
    case '1.5':
      return 1.5;
    case '2':
      return 2;
    default:
      throw new Error('renderDpr must be native, 2, 1.5, 1, or 0.75');
  }
}

/** Low-end wins over touch: the measured low-end constraint applies whatever the controls. */
export function qualityAudience(
  deviceCategory: DeviceCategory,
  touchControls: boolean
): QualityAudience {
  if (deviceCategory === 'low-end') {
    return 'low-end';
  }
  return touchControls ? 'touch' : 'desktop';
}

/** Resolve once at the canvas resize/session boundary, never inside a drawing loop. */
export function configureRenderQuality(search: string, audience: QualityAudience): RenderQuality {
  const params = new URLSearchParams(search);
  const diagnostic = ['1', 'collect'].includes(params.get('performance') ?? '');
  const defaults = PRESETS[audience];
  let maxDpr: DprLimit = defaults.maxDpr;
  const dprOverride = diagnostic ? params.get('renderDpr') : null;
  if (dprOverride !== null) {
    maxDpr = parseRenderDprLimit(dprOverride);
  }
  activeQuality = Object.freeze({
    maxDpr,
    source: dprOverride !== null ? 'diagnostic' : `${audience}-default`,
  });
  return activeQuality;
}
