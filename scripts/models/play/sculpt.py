"""The surface of a hull part: what its plain blocks look like once they have been built and flown.

`kit.py` gives a part a few plain planes, which is all the shape a hull needs in play. The light needs
more to find: rounded edges, panel gaps, rivets, a crown on every plate, rubbed corners and grime. This
sculpts them. The part is laid out seen from straight above, the only side a player ever sees, as a
relief of `FINE` steps to the unit; its edges are rounded and its details cut; and what is left is written
down at the size `shipBake.ts` reads: which way each texel faces, and how dark or worn its coat is.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from kit import Part
from numpy.typing import NDArray

Field = NDArray[np.float32]

#: Texels per model unit and the half side of the picture, as `shipPictures.ts` has them.
TEXELS = 200
REACH = 1.28
#: Steps of the relief along a texel's side.
STEPS = 4
FINE = TEXELS * STEPS
#: The ground a part stands on, under its lowest foot.
GROUND = -0.12

#: Radius of a plate's rounded edge, and of a weld where one block stands on another.
ROUND = 0.016
WELD = 0.005
#: How far in from its edges a plate is crowned, and how steeply it falls away there.
CROWN = 0.05
CROWN_LEAN = 0.5
#: How broad the dome of a canopy is, and how steep.
DOME = 0.06
DOME_LEAN = 1.6
#: A seam's tone: a darker shade of its own paint, never ink.
SEAM_TONE = 0.4
#: The levels a lean and a tone are told apart in: as few as show no steps, for the size of the file.
LEAN_LEVELS = 84
TONE_LEVELS = 40


@dataclass
class Picture:
    """
    A part's surface: the texel it starts at, and its rows of lean in x and y and of tone, in levels.
    One that is the same on both sides holds only its starboard half, from the spine out.
    """

    column: int
    row: int
    lean_x: NDArray[np.uint8]
    lean_y: NDArray[np.uint8]
    tone: NDArray[np.uint8]


def _blurred(field: Field, units: float) -> Field:
    """`field` under a round blur of standard deviation `units`."""
    sigma = units * FINE
    reach = int(3 * sigma) + 1
    padded = np.pad(field, reach, mode="edge")
    rows, columns = (np.fft.fftfreq(n)[:, None] if k == 0 else np.fft.rfftfreq(n)[None, :] for k, n in enumerate(padded.shape))
    soft = np.exp(-2 * (np.pi * sigma) ** 2 * (rows**2 + columns**2))
    out = np.fft.irfft2(np.fft.rfft2(padded) * soft, s=padded.shape)
    return out[reach:-reach, reach:-reach].astype(np.float32)


def _rolled(field: Field, radius: float, over: bool) -> Field:
    """The lowest `field` under a ball (a parabola, near enough) of `radius` at each step, or the highest `over` one."""
    far = 6 if radius < 0.01 else 12
    for axis in (0, 1):
        best = field.copy()
        for step in range(1, far + 1):
            drop = (step / FINE) ** 2 / (2 * radius)
            for way in (step, -step):
                moved = np.roll(field, way, axis)
                best = np.maximum(best, moved - drop) if over else np.minimum(best, moved + drop)
        field = best
    return field


def _noise(shape: tuple[int, int], units: float, seed: int) -> Field:
    """Smooth noise about 0, one wave to `units`, its spread 1."""
    rough = np.random.default_rng(seed).standard_normal(shape).astype(np.float32)
    soft = _blurred(rough, units / 4)
    return soft / float(soft.std())


def _near(xs: Field, ys: Field, path: list[tuple[float, float]]) -> Field:
    """Distance of every step from `path`."""
    far = np.full(xs.shape, 9, np.float32)
    for (ax, ay), (bx, by) in zip(path, path[1:], strict=False):
        dx, dy = bx - ax, by - ay
        along = np.clip(((xs - ax) * dx + (ys - ay) * dy) / max(1e-9, dx * dx + dy * dy), 0, 1)
        far = np.minimum(far, np.hypot(xs - ax - along * dx, ys - ay - along * dy))
    return far


def _relief(part: Part, x0: int, y0: int, shape: tuple[int, int]) -> tuple[Field, NDArray[np.int16], list[str]]:
    """The part seen from above: the height of its highest face at every step, and that face's coat."""
    top = np.full(shape, GROUND, np.float32)
    coats: list[str] = []
    worn = np.full(shape, -1, np.int16)
    for i in range(0, len(part.corners), 3):
        (a, _, coat), (b, _, _), (c, _, _) = part.corners[i : i + 3]
        if coat not in coats:
            coats.append(coat)
        px = [(p[0] + REACH) * FINE - x0 - 0.5 for p in (a, b, c)]
        py = [(p[1] + REACH) * FINE - y0 - 0.5 for p in (a, b, c)]
        area = (px[1] - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (py[1] - py[0])
        if abs(area) < 1e-6:
            continue
        u0, u1 = max(0, int(np.ceil(min(px)))), min(shape[1] - 1, int(max(px)))
        v0, v1 = max(0, int(np.ceil(min(py)))), min(shape[0] - 1, int(max(py)))
        if u1 < u0 or v1 < v0:
            continue
        us, vs = np.meshgrid(np.arange(u0, u1 + 1), np.arange(v0, v1 + 1))
        wa = ((px[1] - us) * (py[2] - vs) - (px[2] - us) * (py[1] - vs)) / area
        wb = ((px[2] - us) * (py[0] - vs) - (px[0] - us) * (py[2] - vs)) / area
        wc = 1 - wa - wb
        z = wa * a[2] + wb * b[2] + wc * c[2]
        window = np.s_[v0 : v1 + 1, u0 : u1 + 1]
        wins = (wa >= -1e-6) & (wb >= -1e-6) & (wc >= -1e-6) & (z > top[window])
        top[window][wins] = z[wins]
        worn[window][wins] = coats.index(coat)
    return top, worn, coats


def _per_texel(field: Field, on: Field) -> Field:
    """The mean of `field` over the covered steps of each texel, carried two texels out past the part."""
    rows, columns = field.shape[0] // STEPS, field.shape[1] // STEPS

    def summed(values: Field) -> Field:
        return values.reshape(rows, STEPS, columns, STEPS).sum((1, 3))

    total, share = summed(field * on), summed(on)
    for _ in range(3):
        spread, reach = total.copy(), share.copy()
        for axis in (0, 1):
            for way in (1, -1):
                spread += np.roll(total, way, axis)
                reach += np.roll(share, way, axis)
        bare = share <= 0
        total, share = np.where(bare, spread, total), np.where(bare, reach, share)
    return np.where(share > 0, total / np.maximum(share, 1e-6), 0)


def sculpt(part: Part, seed: int, mirrored: bool) -> Picture:
    """The surface of `part`, or half of it if the other half is its mirror image."""
    margin = 6
    xs = [at[0] for at, _, _ in part.corners]
    ys = [at[1] for at, _, _ in part.corners]
    column, row = (int((min(v) + REACH) * TEXELS) - margin for v in (xs, ys))
    columns, rows = (int((max(v) + REACH) * TEXELS) + margin + 1 - start for v, start in ((xs, column), (ys, row)))
    shape = (rows * STEPS, columns * STEPS)
    top, worn, coats = _relief(part, column * STEPS, row * STEPS, shape)
    on = (worn >= 0).astype(np.float32)
    gx, gy = np.meshgrid(
        ((np.arange(shape[1]) + 0.5) / FINE + column / TEXELS - REACH).astype(np.float32),
        ((np.arange(shape[0]) + 0.5) / FINE + row / TEXELS - REACH).astype(np.float32),
    )

    def coated(*names: str) -> NDArray[np.bool_]:
        return np.isin(worn, [coats.index(name) for name in names if name in coats])

    # Every edge rounded, every foot welded down.
    height = _rolled(_rolled(top, ROUND, over=False), ROUND, over=True)
    height = np.minimum(height, top)
    height = _rolled(_rolled(height, WELD, over=True), WELD, over=False)
    # Panel gaps and rivets.
    gaps = np.zeros(shape, np.float32)
    for cut in part.cuts:
        away = _near(gx, gy, cut.path) / (cut.width / 2)
        gap = np.clip(1.6 - away, 0, 1) * (coated(cut.coat) if cut.coat else 1)
        gaps = np.maximum(gaps, gap)
        height = height - cut.width * 0.55 * np.clip(1.9 - away, 0, 1) * (gap > 0)
    studs = np.zeros(shape, np.float32)
    for x, y, radius in part.rivets:
        away = np.hypot(gx - x, gy - y) / radius
        height = height + radius * 0.6 * np.sqrt(np.clip(1 - away**2, 0, 1))
        studs = np.maximum(studs, np.exp(-(np.maximum(0, away - 0.8) ** 2) * 5) * (away > 0.85))
    glass = coated("glass").astype(np.float32)
    # No plate is flat: hammered a little, over about a hand's breadth.
    height = height + _noise(shape, 0.11, seed) * 0.0006 * (1 - glass)
    height = _blurred(height, 0.0025)
    slope_y, slope_x = np.gradient(height, 1 / FINE)
    # Where a plate ends: at a gap, and wherever the ground steps or turns.
    turn = np.hypot(*np.gradient(_blurred(slope_x, 0.004), 1 / FINE)) + np.hypot(*np.gradient(_blurred(slope_y, 0.004), 1 / FINE))
    ends = np.maximum(np.clip((turn - 14) / 30, 0, 1), gaps)
    near = _blurred(ends, CROWN * 0.55)
    crown_y, crown_x = np.gradient(near, 1 / FINE)
    steep = np.hypot(crown_x, crown_y) * CROWN + 1e-6
    held = np.tanh(steep * 2.2) / steep * CROWN * CROWN_LEAN * (1 - glass)
    lean_x, lean_y = -slope_x + crown_x * held, -slope_y + crown_y * held
    # Glass is one dome over its whole pane.
    dome_y, dome_x = np.gradient(_blurred(glass, DOME), 1 / FINE)
    lean_x, lean_y = (np.where(glass > 0, -bend * DOME * DOME_LEAN, lean) for bend, lean in ((dome_x, lean_x), (dome_y, lean_y)))
    long = np.sqrt(1 + lean_x**2 + lean_y**2)
    # Tone: a seam in its own paint's shade, soot in every corner, clouds of grime, rubbed edges.
    raised = height - _blurred(height, 0.008)
    corner = np.clip(-raised / 0.012, 0, 1)
    proud = np.clip((raised - 0.0007) / 0.0016, 0, 1)
    clouds = 0.6 * _noise(shape, 0.3, seed + 1) + 0.4 * _noise(shape, 0.07, seed + 2)
    chipped = np.clip(0.7 + 0.6 * _noise(shape, 0.06, seed + 3), 0, 1)
    tone = 1 - (1 - SEAM_TONE) * np.clip(gaps, 0, 1)
    tone *= 1 - 0.45 * corner
    tone *= 1 - 0.14 * np.clip(near * 1.6, 0, 1) - 0.05 * np.clip(clouds, -1.5, 1.5)
    tone *= 1 - 0.3 * studs
    tone = np.where(glass > 0, 1, tone + 0.9 * proud * chipped * (1 - gaps))

    spine = round(REACH * TEXELS)
    kept = max(0, spine - row) if mirrored else 0

    def packed(field: Field, levels: int) -> NDArray[np.uint8]:
        """`field`, from -1 to 1, as one of `levels` steps a texel."""
        level = np.round((np.clip(_per_texel(field, on), -1, 1) * 0.5 + 0.5) * levels)
        return np.where(_per_texel(on, on) > 0, level, 0).astype(np.uint8)[kept:]

    return Picture(
        column, row + kept, packed(lean_x / long, LEAN_LEVELS), packed(lean_y / long, LEAN_LEVELS), packed(tone - 1, TONE_LEVELS)
    )
