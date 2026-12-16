import { EQUIPMENT, isEquipmentId } from '../../../shared/equipment';
import { TAP_SALVAGE_LABELS } from '../../../shared/navigationSalvage';
import type { LootData, Position } from '../../../shared-types';
import { PALETTE, VISUAL } from '../../constants';
import { cameraMotionAllowed } from '../../constants/user-preferences';
import { canvasManager } from '../../rendering/canvasSurface';
import { valueFont } from '../../rendering/hud/hudStyle';
import { PLAYFIELD_CLOSE_SCALE } from '../../rendering/playfieldCamera';

/**
 * Loot bodies, the blast ring and their bob are lit scene rows (the scene
 * builder). This module owns what both sides share: the bob and pulse of rare
 * pickups, and the HUD name plates under them.
 */

/** Positive screen-space pickup radius; malformed snapshots are ignored. */
export function lootScreenRadius(worldRadius: number, scale: number): number | null {
  if (!Number.isFinite(worldRadius) || worldRadius <= 0 || !Number.isFinite(scale) || scale <= 0) {
    return null;
  }
  const scaled = worldRadius * scale;
  if (!Number.isFinite(scaled) || scaled <= 0) {
    return null;
  }
  return Math.max(VISUAL.LOOT_MIN_SCREEN_PX, scaled);
}

/** Equipment and tap canisters float and carry a name plate; ordinary drops never animate. */
export function isProminentLoot(drop: LootData): boolean {
  return isEquipmentId(drop.kind) || drop.kind === 'tap';
}

/** World-space float of a rare pickup at `now`; zero when motion is off. */
export function lootBob(drop: LootData, now: number, still: boolean): number {
  return still ? 0 : Math.sin(now / 450 + drop.position.x * 0.01) * 6;
}

/** Breath of a rare pickup's glow at `now`; 1 when motion is off. */
export function lootPulse(now: number, still: boolean): number {
  return still ? 1 : 1 + 0.08 * Math.sin((now / VISUAL.TAP_LOOT_PULSE_MS) * Math.PI * 2);
}

function lootLabel(drop: LootData): string {
  if (isEquipmentId(drop.kind)) {
    return EQUIPMENT[drop.kind].name.toUpperCase();
  }
  return drop.salvage ? TAP_SALVAGE_LABELS[drop.salvage] : 'TAP CANISTER';
}

/**
 * Name plates under rare pickups, on the HUD canvas over the lit scene. Motion
 * preferences are read once, and only when a rare pickup is on screen.
 */
export function drawLootLabels(viewer: Position, loot: readonly LootData[]): void {
  const ctx = canvasManager.getContext();
  if (!ctx) {
    return;
  }
  const scale = PLAYFIELD_CLOSE_SCALE;
  const screen = { x: 0, y: 0 };
  let still: boolean | undefined;
  let now = 0;
  let painting = false;
  try {
    for (const drop of loot) {
      if (!isProminentLoot(drop)) {
        continue;
      }
      canvasManager.worldToScreenInto(screen, drop.position, viewer);
      const r = lootScreenRadius(Math.max(22, drop.radius), scale);
      if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y) || r === null) {
        continue;
      }
      if (still === undefined) {
        still = !cameraMotionAllowed();
        now = performance.now();
      }
      if (!painting) {
        painting = true;
        ctx.save();
        ctx.font = valueFont(10.5, 700);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = PALETTE.LOOT;
      }
      const y = screen.y + lootBob(drop, now, still) * scale + r * lootPulse(now, still) + 7;
      ctx.fillText(lootLabel(drop), screen.x, y);
    }
  } finally {
    if (painting) {
      ctx.restore();
    }
  }
}
