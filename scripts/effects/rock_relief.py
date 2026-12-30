"""Sculpt the broken skin of gold and rubble and pack it as src/rendering/scene/relief/relief.webp.

One tile per mineral, repeating both ways, laid flat on every face of a rock (`rockRelief.ts`). Each is
carved as a height field at twice its shipped size, then baked to four grey planes: its slope along x and
along y, how deep a point lies below what surrounds it, and the tone of the chip it belongs to.

    bash scripts/asset-tools/run.sh sound scripts/effects/rock_relief.py

Needs cwebp's twin in ffmpeg (libwebp), which the same tools install.
"""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

SIZE = 512
OVER = 2
N = SIZE * OVER
# The steepest slope a plane holds; twice it is stored gently past half way, so dents keep their steps.
STEEP = 2.4
OUT = Path(__file__).resolve().parents[2] / "src/rendering/scene/relief"

YY, XX = np.mgrid[0:N, 0:N] / N


def noise(rng, cells):
    """Smooth periodic noise, -1..1 mostly, features `1 / cells` of the tile wide."""
    field = gaussian_filter(rng.standard_normal((N, N)), N / cells / 2.6, mode="wrap")
    return field / field.std() * 0.5


def cloud(rng, cells, octaves=4, fall=0.5):
    """Noise on noise, each octave twice as fine and `fall` as strong."""
    return sum(noise(rng, cells * 2**o) * fall**o for o in range(octaves))


def warped(rng, cells, by):
    """The tile's points, pushed about so that no edge drawn through them is straight."""
    return np.stack([(XX + by * cloud(rng, cells)) % 1.0, (YY + by * cloud(rng, cells)) % 1.0], axis=-1)


def scatter(rng, across):
    """One point in every cell of a grid `across` wide, off its middle."""
    grid = np.stack(np.meshgrid(np.arange(across), np.arange(across)), axis=-1).reshape(-1, 2)
    return ((grid + 0.5 + 0.86 * (rng.random((across**2, 2)) - 0.5)) / across) % 1.0


class Cells:
    """A field of cells: which one a point is in, its way from the middle, and how far its edge is."""

    def __init__(self, rng, across, at):
        self.points = scatter(rng, across)
        self.across = across
        far, near = cKDTree(self.points, boxsize=1.0).query(at, k=3)
        self.own = near[..., 0]
        self.away = ((at - self.points[self.own] + 0.5) % 1.0 - 0.5) * across
        self.edge = (far[..., 1] - far[..., 0]) * across
        self.joint = (far[..., 2] - far[..., 0]) * across
        self.count = across**2

    def each(self, rng, low=0.0, high=1.0):
        """One random number for every cell."""
        return rng.uniform(low, high, self.count)[self.own]

    def planes(self, rng, steep):
        """Every cell a flat of its own slope."""
        way = rng.uniform(0, 2 * np.pi, self.count)[self.own]
        lean = self.each(rng, 0.35, 1.0) * steep
        return (self.away[..., 0] * np.cos(way) + self.away[..., 1] * np.sin(way)) * lean


def knapped(rng, across, at, steep, round_):
    """Flakes struck off stone: at every point the lowest of the planes round it, so each meets the next in a crease."""
    points = scatter(rng, across)
    _, near = cKDTree(points, boxsize=1.0).query(at, k=6)
    way = rng.uniform(0, 2 * np.pi, across**2)
    lean = rng.uniform(0.3, 1.0, across**2) * steep
    base = rng.uniform(0.0, 0.5, across**2)
    low = np.full(at.shape[:2], np.inf)
    own = np.zeros(at.shape[:2], int)
    for k in range(6):
        i = near[..., k]
        away = ((at - points[i] + 0.5) % 1.0 - 0.5) * across
        plane = base[i] + (away[..., 0] * np.cos(way[i]) + away[..., 1] * np.sin(way[i])) * lean[i]
        plane += round_ * (away**2).sum(-1)
        own = np.where(plane < low, i, own)
        low = np.minimum(low, plane)
    return low, rng.random(across**2)[own]


def step(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def terraced(field, steps, sharp):
    """Ledges: a slope cut into flats with a cliff between each and the next."""
    scaled = field * steps
    floor = np.floor(scaled)
    return (floor + step(1 - sharp, 1.0, scaled - floor)) / steps


def cracks(rng, across, warp, width, share):
    """Fractures along some of the edges of a field of cells, each a groove that thins out to nothing."""
    cells = Cells(rng, across, warped(rng, across * 0.8, warp))
    run = step(share, share + 0.5, cloud(rng, across * 0.7, 2))
    return np.exp(-((cells.edge / width) ** 2)) * run


def dished(rng, across, widest, deep, share):
    """Pits: a round dish in a `share` of the cells."""
    cells = Cells(rng, across, warped(rng, 30, 0.004))
    wide = cells.each(rng, widest * 0.3, widest)
    far = np.hypot(cells.away[..., 0], cells.away[..., 1])
    return deep * (1 - step(0.5, 1.0, far / wide)) * (cells.each(rng) < share)


def rubble(rng):
    """Charcoal stone: big broken plates in ledges, flakes struck off them, pits and hairline fractures."""
    big = Cells(rng, 4, warped(rng, 4, 0.022))
    slabs = big.planes(rng, 0.7) + big.each(rng, 0, 0.9)
    height = 0.085 * terraced(slabs + 0.12 * cloud(rng, 5, 3), 2.2, 0.1)
    flakes, tone = knapped(rng, 7, warped(rng, 5, 0.01), 2.1, 0.12)
    height += 0.085 * flakes
    small, small_tone = knapped(rng, 16, warped(rng, 17, 0.003), 2.2, 0.15)
    worn = step(-0.35, 0.5, cloud(rng, 4, 3))
    height += 0.026 * small * (0.3 + 0.7 * worn)
    fine, _ = knapped(rng, 42, warped(rng, 40, 0.0015), 2.0, 0.2)
    height += 0.0052 * fine * worn
    height -= 0.02 * cracks(rng, 4, 0.03, 0.03, 0.05)
    height -= 0.006 * cracks(rng, 11, 0.012, 0.045, 0.1)
    height -= dished(rng, 15, 0.3, 0.012, 0.35)
    height += 0.0011 * cloud(rng, 60, 3, 0.7)
    return height, 0.6 * tone + 0.25 * small_tone + 0.15 * big.each(rng)


def gold(rng):
    """A nugget: lumps beaten flat, dents of every size, plates torn back to a lip, scratches and pores."""
    big = Cells(rng, 3, warped(rng, 4, 0.03))
    slabs = big.planes(rng, 0.8) + big.each(rng, 0, 0.8)
    height = 0.11 * terraced(slabs + 0.1 * cloud(rng, 4, 2), 1.7, 0.16)
    height = gaussian_filter(height, N / 300, mode="wrap")
    dents, tone = knapped(rng, 6, warped(rng, 5, 0.012), 1.7, 0.35)
    height += 0.095 * gaussian_filter(dents, N / 300, mode="wrap")
    small, small_tone = knapped(rng, 13, warped(rng, 12, 0.006), 1.7, 0.45)
    worn = step(-0.4, 0.4, cloud(rng, 4, 2))
    height += 0.03 * gaussian_filter(small, N / 480, mode="wrap") * (0.25 + 0.75 * worn)
    # Torn plates: a raised lip along part of an edge, and the shadow of the gap under it.
    plates = Cells(rng, 4, warped(rng, 7, 0.022))
    side = step(0.3, 0.6, plates.each(rng)) * step(-0.3, 0.4, cloud(rng, 5, 2))
    height += side * (0.02 * np.exp(-(((plates.edge - 0.11) / 0.06) ** 2)) - 0.03 * np.exp(-((plates.edge / 0.05) ** 2)))
    height -= 0.008 * cracks(rng, 9, 0.02, 0.05, 0.1)
    for way, across in ((0.5, 90), (2.1, 70)):
        turned = (np.round(across * np.cos(way)) * XX + np.round(across * np.sin(way)) * YY + 0.4 * noise(rng, 6)) % 1.0
        height -= 0.0007 * np.exp(-(((turned - 0.5) / 0.1) ** 2)) * step(0.45, 0.8, cloud(rng, 5, 2))
    height -= dished(rng, 24, 0.26, 0.007, 0.35) * step(-0.1, 0.4, cloud(rng, 5, 2))
    height += 0.0004 * cloud(rng, 80, 2, 0.7)
    return height, 0.65 * tone + 0.35 * small_tone


def baked(height, tone):
    """The four planes of a tile, 0..1 each, at its shipped size."""
    slope = [(np.roll(height, -1, axis) - np.roll(height, 1, axis)) * N / 2 for axis in (1, 0)]
    deep = sum(share * (gaussian_filter(height, N / wide, mode="wrap") - height) * wide / 9
               for share, wide in ((0.45, 14), (0.35, 34), (0.2, 90)))
    planes = [np.tanh(s / STEEP) * 0.5 + 0.5 for s in slope]
    planes += [np.clip(0.5 + deep * 1.6, 0, 1), tone]
    return [p.reshape(SIZE, OVER, SIZE, OVER).mean(axis=(1, 3)) for p in planes]


def main():
    tiles = [baked(*make(np.random.default_rng(seed))) for make, seed in ((gold, 11), (rubble, 5))]
    sheet = np.hstack([np.block([[a, b], [c, d]]) for a, b, c, d in tiles])
    grey = np.round(sheet * 255).astype(np.uint8)
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else OUT
    quality = sys.argv[2] if len(sys.argv) > 2 else "76"
    out.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{grey.shape[1]}x{grey.shape[0]}",
         "-i", "-", "-c:v", "libwebp", "-quality", quality, "-compression_level", "6", str(out / "relief.webp")],
        input=grey.tobytes(), check=True,
    )
    (out / "relief.json").write_text(json.dumps({"size": SIZE, "steep": STEEP}) + "\n")
    print(grey.shape, (out / "relief.webp").stat().st_size)


if __name__ == "__main__":
    main()
