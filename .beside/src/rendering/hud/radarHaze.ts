import { explorationCellAt, isCellExplored } from '../../../shared/exploration';
import { isAsteroidLit } from '../../../shared/glowtoy';
import type { ExplorationTile, LootData, Position } from '../../../shared-types';
import type { Roid } from '../../entities/roid/Roid';
import type { SatellitePickup } from '../../entities/satellitePickup/SatellitePickup';
import { resizeBitmap } from '../bitmapBudget';

/** World size of one haze cell; the bitmap is a handful of pixels that scale up smoothly. */
const CELL = 90;
/** The whole haze never paints stronger than this, however dense the field under it. */
const MAX_ALPHA = 0.19;
/** Rocks drift slowly, so the density is counted a few times a second, not every frame. */
const REFRESH_MS = 240;
/** Rock radius that fills one cell by itself. */
const FULL_CELL_RADIUS = 62;

/** Density inks: plain rock, loose pickups and satellites. */
const ROCK_RGB = [148, 176, 206] as const;
const LOOT_RGB = [240, 214, 150] as const;
const SATELLITE_RGB = [196, 181, 253] as const;

/**
 * The radar's third tier: everything that is neither crew, objective, threat nor a chosen
 * deposit, as one soft density cloud. It says where the field is thick and where the open lanes
 * are without a single countable mark. The cells are fixed to the world, so the cloud slides
 * under the pilot instead of shimmering.
 */
export class RadarHaze {
  private canvas: HTMLCanvasElement | null = null;
  private image: ImageData | null = null;
  private span = 0;
  private originX = 0;
  private originY = 0;
  private countedAt = Number.NEGATIVE_INFINITY;
  private weights = new Float32Array(0);

  reset(): void {
    this.countedAt = Number.NEGATIVE_INFINITY;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    dial: { cx: number; cy: number; radius: number },
    center: Position,
    worldRadius: number,
    exploration: readonly ExplorationTile[],
    roids: readonly Roid[],
    loot: readonly LootData[],
    pickups: readonly SatellitePickup[],
    now: number
  ): void {
    const span = Math.ceil((worldRadius * 2) / CELL) + 3;
    const originX = (Math.floor((center.x - worldRadius) / CELL) - 1) * CELL;
    const originY = (Math.floor((center.y - worldRadius) / CELL) - 1) * CELL;
    if (
      span !== this.span ||
      originX !== this.originX ||
      originY !== this.originY ||
      now - this.countedAt > REFRESH_MS ||
      now < this.countedAt
    ) {
      if (!this.count(span, originX, originY, exploration, roids, loot, pickups)) {
        return;
      }
      this.countedAt = now;
    }
    if (!this.canvas) {
      return;
    }
    const scale = dial.radius / worldRadius;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      this.canvas,
      dial.cx + (this.originX - center.x) * scale,
      dial.cy + (this.originY - center.y) * scale,
      this.span * CELL * scale,
      this.span * CELL * scale
    );
    ctx.restore();
  }

  /** Counts the field into the bitmap; false when the page has no 2D bitmap to count into. */
  private count(
    span: number,
    originX: number,
    originY: number,
    exploration: readonly ExplorationTile[],
    roids: readonly Roid[],
    loot: readonly LootData[],
    pickups: readonly SatellitePickup[]
  ): boolean {
    this.canvas ??= document.createElement('canvas');
    if (this.span !== span || !this.image) {
      resizeBitmap(this.canvas, span, span, 'radar-haze');
      this.weights = new Float32Array(span * span * 4);
    }
    const bitmap = this.canvas.getContext('2d');
    if (!bitmap) {
      return false;
    }
    if (this.span !== span || !this.image) {
      this.image = bitmap.createImageData(span, span);
    }
    this.span = span;
    this.originX = originX;
    this.originY = originY;
    this.weights.fill(0);
    const add = (position: Position, weight: number, rgb: readonly [number, number, number]) => {
      const col = Math.floor((position.x - originX) / CELL);
      const row = Math.floor((position.y - originY) / CELL);
      if (!(col >= 0 && row >= 0 && col < span && row < span)) {
        return;
      }
      const cell = explorationCellAt(position);
      if (cell === null || !isCellExplored(exploration, cell)) {
        return;
      }
      const at = (row * span + col) * 4;
      for (let channel = 0; channel < 3; channel++) {
        this.weights[at + channel] =
          (this.weights[at + channel] ?? 0) + (rgb[channel] ?? 0) * weight;
      }
      this.weights[at + 3] = (this.weights[at + 3] ?? 0) + weight;
    };
    for (const roid of roids) {
      if (roid.health > 0 && isAsteroidLit(roid)) {
        add(roid.position, Math.min(1, (roid.r / FULL_CELL_RADIUS) ** 2 + 0.12), ROCK_RGB);
      }
    }
    for (const drop of loot) {
      add(drop.position, 0.16, LOOT_RGB);
    }
    for (const pickup of pickups) {
      add(pickup.position, 0.3, SATELLITE_RGB);
    }
    const { data } = this.image;
    for (let at = 0; at < this.weights.length; at += 4) {
      const weight = this.weights[at + 3] ?? 0;
      if (weight <= 0) {
        data[at + 3] = 0;
        continue;
      }
      data[at] = (this.weights[at] ?? 0) / weight;
      data[at + 1] = (this.weights[at + 1] ?? 0) / weight;
      data[at + 2] = (this.weights[at + 2] ?? 0) / weight;
      data[at + 3] = Math.round(255 * MAX_ALPHA * Math.min(1, weight));
    }
    bitmap.putImageData(this.image, 0, 0);
    return true;
  }
}
