"""Shapes for the hulls in play: a few large flat planes with a soft edge, and a few marks on them.

Axes are the screen's with the ship heading right: x forward, y to starboard (down), z up, and a hull
reaches about 1 from its middle. In play that is 60 to 140 pixels. There are two tiers. The blocks:
nothing under `FINEST`. The marks on them, two to four pixels wide: a hull has at most eight seams,
four vents or hatches, four dabs and two pipe runs, and none on its canopy. More than that and the
blocks dissolve into speckle; none, and the hull is a toy.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

P2 = tuple[float, float]
P3 = tuple[float, float, float]
Ring = Sequence[P2]
#: Height at a point of the plan.
Plane = Callable[[float, float], float]

FINEST = 0.055
#: Width of a seam between two plates, and of the turned-over lip on either side of it.
SEAM = 0.022
LIP = 0.012


@dataclass
class Mount:
    """Where fire leaves the hull: its middle and half its width."""

    x: float
    y: float
    z: float
    radius: float


@dataclass
class Part:
    """One fitted part: its triangles, each corner with its own normal, and the coat of each."""

    corners: list[tuple[P3, P3, str]] = field(default_factory=list)
    bells: list[Mount] = field(default_factory=list)
    guns: list[Mount] = field(default_factory=list)

    def triangle(self, a: P3, b: P3, c: P3, coat: str, normals: Sequence[P3] | None = None) -> None:
        flat = facing(a, b, c)
        for i, at in enumerate((a, b, c)):
            self.corners.append((at, normals[i] if normals else flat, coat))

    def quad(self, a: P3, b: P3, c: P3, d: P3, coat: str, normals: Sequence[P3] | None = None) -> None:
        if normals:
            n = normals
            self.triangle(a, b, c, coat, (n[0], n[1], n[2]))
            self.triangle(a, c, d, coat, (n[0], n[2], n[3]))
        else:
            self.triangle(a, b, c, coat)
            self.triangle(a, c, d, coat)

    def pair(self, build: Callable[[Part], None]) -> None:
        """What `build` makes to starboard, and its mirror image to port."""
        side = Part()
        build(side)
        self.corners += side.corners
        for i in range(0, len(side.corners), 3):
            for (x, y, z), (nx, ny, nz), coat in reversed(side.corners[i : i + 3]):
                self.corners.append(((x, -y, z), (nx, -ny, nz), coat))
        for mounts, made in ((self.bells, side.bells), (self.guns, side.guns)):
            mounts += [Mount(m.x, -m.y, m.z, m.radius) for m in made] + made


def unit(v: P3) -> P3:
    long = math.hypot(*v) or 1
    return (v[0] / long, v[1] / long, v[2] / long)


def facing(a: P3, b: P3, c: P3) -> P3:
    """The way the triangle stands; what is turned down is seen from its other side."""
    u = [b[k] - a[k] for k in range(3)]
    v = [c[k] - a[k] for k in range(3)]
    n = unit((u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]))
    return n if n[2] >= 0 else (-n[0], -n[1], -n[2])


def level(z: float) -> Plane:
    return lambda _x, _y: z


def sloped(z: float, at: P2, along: float = 0, across: float = 0) -> Plane:
    """The plane through height `z` at `at` that climbs `along` per unit forward and `across` per unit to starboard."""
    return lambda x, y: z + (x - at[0]) * along + (y - at[1]) * across


def area(ring: Ring) -> float:
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, [*ring[1:], ring[0]], strict=True)) / 2


def drawn_in(ring: Ring, by: float) -> list[P2]:
    """`ring` (anticlockwise by its own axes) with every side moved in by `by`."""
    out: list[P2] = []
    n = len(ring)
    for i, (x, y) in enumerate(ring):
        before, after = ring[i - 1], ring[(i + 1) % n]
        a, b = unit((x - before[0], y - before[1], 0)), unit((after[0] - x, after[1] - y, 0))
        inward = ((-a[1] - b[1]), (a[0] + b[0]))
        far = by / max(0.35, (1 + a[0] * b[0] + a[1] * b[1]))
        out.append((x + inward[0] * far, y + inward[1] * far))
    return out


def cut(ring: Ring) -> list[tuple[int, int, int]]:
    """The ring as triangles, one ear at a time."""

    def turn(a: P2, b: P2, c: P2) -> float:
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    left, made = list(range(len(ring))), []
    while len(left) > 3:
        for k, here in enumerate(left):
            before, after = left[k - 1], left[(k + 1) % len(left)]
            a, b, c = ring[before], ring[here], ring[after]
            others = [ring[i] for i in left if i not in (before, here, after)]
            if turn(a, b, c) > 1e-9 and not any(
                turn(a, b, p) >= 0 and turn(b, c, p) >= 0 and turn(c, a, p) >= 0 for p in others
            ):
                made.append((before, here, after))
                left.pop(k)
                break
        else:
            raise ValueError(f"This outline crosses itself: {list(ring)}")
    return [*made, (left[0], left[1], left[2])]


def slab(part: Part, ring: Ring, low: float, top: Plane, coat: str, bevel: float = 0.03, edge: str | None = None) -> None:
    """A plate of outline `ring` from `low` up to `top`, its upper edge bevelled `bevel` wide."""
    ring = list(ring) if area(ring) > 0 else list(reversed(ring))
    inner = drawn_in(ring, bevel) if bevel > 0 else ring
    n = len(ring)
    for i in range(n):
        j = (i + 1) % n
        (ax, ay), (bx, by) = ring[i], ring[j]
        (cx, cy), (dx, dy) = inner[j], inner[i]
        za, zb = (max(low, top(x, y) - bevel) for x, y in (ring[i], ring[j]))
        if bevel > 0:
            part.quad((ax, ay, za), (bx, by, zb), (cx, cy, top(cx, cy)), (dx, dy, top(dx, dy)), edge or coat)
        part.quad((ax, ay, low), (bx, by, low), (bx, by, zb), (ax, ay, za), edge or coat)
    for a, b, c in cut(inner):
        part.triangle(*((x, y, top(x, y)) for x, y in (inner[a], inner[b], inner[c])), coat)
    # Its underside, never seen: the bake reads from it how far down a side goes when the ship rolls.
    for a, b, c in cut(ring):
        part.triangle(*((x, y, low) for x, y in (ring[a], ring[b], ring[c])), coat)


def mark(part: Part, ring: Ring, top: Plane, coat: str) -> None:
    """Paint on a plate: `ring` laid a hair over it."""
    ring = list(ring) if area(ring) > 0 else list(reversed(ring))
    for a, b, c in cut(ring):
        part.triangle(*((x, y, top(x, y) + 0.004) for x, y in (ring[a], ring[b], ring[c])), coat)


def seam(part: Part, path: Ring, top: Plane, coat: str) -> None:
    """A cut between two plates of `coat` along `path`: a dark line, and a lip turned over into it either side."""
    for (ax, ay), (bx, by) in zip(path, path[1:], strict=False):
        u = unit((bx - ax, by - ay, 0))
        nx, ny = -u[1], u[0]
        half = SEAM / 2
        # Run a hair past each corner, so two legs meet.
        ax, ay, bx, by = ax - u[0] * half, ay - u[1] * half, bx + u[0] * half, by + u[1] * half

        def at(x: float, y: float, off: float, over: float) -> P3:
            px, py = x + nx * off, y + ny * off
            return (px, py, top(px, py) + over)

        part.quad(at(ax, ay, -half, 0.006), at(bx, by, -half, 0.006), at(bx, by, half, 0.006), at(ax, ay, half, 0.006), "seam")
        for side in (1, -1):
            lean = unit((-nx * side * 0.9, -ny * side * 0.9, 1))
            inner, outer = half * side, (half + LIP) * side
            part.quad(at(ax, ay, inner, 0.005), at(bx, by, inner, 0.005), at(bx, by, outer, 0.005), at(ax, ay, outer, 0.005), coat, [lean] * 4)


def girdle(part: Part, x: float, station: Station, shape: Ring, coat: str) -> None:
    """A seam right round a long body at `x`; `station` is the body's cut there."""

    def cut_at(at: float, over: float) -> Station:
        return Station(at, station.half + over, station.foot, station.crown + over, station.y)

    half = SEAM / 2
    body(part, [cut_at(x - half, 0.006), cut_at(x + half, 0.006)], shape, "seam")
    for side in (1, -1):
        rim, lip = x + side * half, x + side * (half + LIP)
        rows = [[(s.x, s.y + u * s.half, s.foot + v * (s.crown - s.foot)) for u, v in shape] for s in (cut_at(rim, 0.005), cut_at(lip, 0.005))]
        for k in range(len(shape) - 1):
            a, b, c, d = rows[0][k], rows[1][k], rows[1][k + 1], rows[0][k + 1]
            flat = facing(a, b, c)
            part.quad(a, b, c, d, coat, [unit((flat[0] - side * 0.9, flat[1], flat[2]))] * 4)


def vent(part: Part, box: tuple[float, float, float, float], top: Plane, slats: int, along: bool = False) -> None:
    """An opening sunk into a plate, its slats across the hull, or `along` it."""
    x0, y0, x1, y1 = box
    mark(part, rect(x0, y0, x1, y1), top, "seam")
    pitch = ((y1 - y0) if along else (x1 - x0)) / slats
    for k in range(slats):
        if along:
            four = [(x0 + 0.01, y0 + (k + 0.25) * pitch), (x1 - 0.01, y0 + (k + 0.25) * pitch), (x1 - 0.01, y0 + (k + 0.85) * pitch), (x0 + 0.01, y0 + (k + 0.85) * pitch)]
            lean = unit((0, 0.8, 1))
        else:
            four = [(x0 + (k + 0.25) * pitch, y0 + 0.01), (x0 + (k + 0.85) * pitch, y0 + 0.01), (x0 + (k + 0.85) * pitch, y1 - 0.01), (x0 + (k + 0.25) * pitch, y1 - 0.01)]
            lean = unit((0.8, 0, 1))
        part.quad(*((x, y, top(x, y) + 0.008) for x, y in four), "works", [lean] * 4)


def pipe(part: Part, path: Sequence[P3], radius: float, coat: str = "steel") -> None:
    """A round pipe along `path`, a dark collar at each joint."""
    sides = 6
    for a, b in zip(path, path[1:], strict=False):
        u = unit((b[0] - a[0], b[1] - a[1], 0))
        for wide, share, worn in ((radius, 1.0, coat), (radius * 1.45, min(0.45, 0.045 / math.dist(a, b)), "gunmetal")):
            # The collar sits at the start of its leg, over the pipe.
            ends = [a, tuple(a[k] + (b[k] - a[k]) * share for k in range(3))]
            around = [(math.cos(math.pi * k / sides), math.sin(math.pi * k / sides)) for k in range(sides + 1)]
            normals = [unit((-u[1] * c, u[0] * c, s + 1e-3)) for c, s in around]
            rows = [[(e[0] - u[1] * c * wide, e[1] + u[0] * c * wide, e[2] + s * wide) for c, s in around] for e in ends]
            for k in range(sides):
                part.quad(rows[0][k], rows[1][k], rows[1][k + 1], rows[0][k + 1], worn, [normals[k], normals[k], normals[k + 1], normals[k + 1]])


#: Block figures on a grid three wide and five tall, as boxes (column, row, columns, rows) from the top left.
FIGURES: dict[str, tuple[tuple[float, float, float, float], ...]] = {
    "2": ((0, 0, 3, 1), (2, 1, 1, 1), (0, 2, 3, 1), (0, 3, 1, 1), (0, 4, 3, 1)),
    "4": ((0, 0, 1, 3), (2, 0, 1, 5), (1, 2, 1, 1)),
    "7": ((0, 0, 3, 1), (2, 1, 1, 4)),
}


def number(part: Part, text: str, at: P2, tall: float, top: Plane, coat: str) -> None:
    """A hull number centred on `at`, `tall` high, read with the ship heading up."""
    cell = tall / 5
    wide = (4 * len(text) - 1) * cell
    for k, figure in enumerate(text):
        x0, y0 = at[0] + tall / 2, at[1] - wide / 2 + 4 * cell * k
        for column, row, columns, rows in FIGURES[figure]:
            mark(part, rect(x0 - (row + rows) * cell, y0 + column * cell, x0 - row * cell, y0 + (column + columns) * cell), top, coat)


@dataclass
class Station:
    """A cut through a long body: where along x, its half width, and the heights of its foot and its crown."""

    x: float
    half: float
    foot: float
    crown: float
    #: Its middle across, for a body off the spine.
    y: float = 0


#: A cut's shape from starboard's foot over the crown to port's, as shares of half width and height.
CHINED: Ring = ((1, 0), (1, 0.36), (0.42, 1), (-0.42, 1), (-1, 0.36), (-1, 0))
CRESTED: Ring = ((1, 0), (1, 0.3), (0, 1), (-1, 0.3), (-1, 0))
ROUND: Ring = tuple((math.cos(math.pi * k / 12), math.sin(math.pi * k / 12)) for k in range(13))


def body(
    part: Part,
    stations: Sequence[Station],
    shape: Ring,
    coat: str | Sequence[str],
    smooth: bool = False,
    ends: str | None = None,
) -> None:
    """
    A long body through its cuts, tail first. `coat` is one for all, or one for each side of `shape`.
    A rounded one is `smooth`; the flat ones keep every plane apart.
    """
    rows = [[(s.x, s.y + u * s.half, s.foot + v * (s.crown - s.foot)) for u, v in shape] for s in stations]
    sides = len(shape) - 1
    coats = [coat] * sides if isinstance(coat, str) else list(coat)
    normals = _rounded(rows) if smooth else None
    for i in range(len(rows) - 1):
        for k in range(sides):
            four = ((i, k), (i + 1, k), (i + 1, k + 1), (i, k + 1))
            a, b, c, d = (rows[r][q] for r, q in four)
            part.quad(a, b, c, d, coats[k], [normals[r][q] for r, q in four] if normals else None)
        # Its underside, as a slab has one.
        part.quad(rows[i][0], rows[i + 1][0], rows[i + 1][-1], rows[i][-1], coats[0])
    for row in (rows[0], rows[-1]):
        for k in range(1, len(row) - 1):
            part.triangle(row[0], row[k], row[k + 1], ends or coats[0])


def _rounded(rows: Sequence[Sequence[P3]]) -> list[list[P3]]:
    """A normal at every point of a grid, from the way its neighbours lie."""
    out = []
    for i, row in enumerate(rows):
        line = []
        for k, _ in enumerate(row):
            a, b = rows[max(0, i - 1)][k], rows[min(len(rows) - 1, i + 1)][k]
            c, d = row[max(0, k - 1)], row[min(len(row) - 1, k + 1)]
            u, v = [b[q] - a[q] for q in range(3)], [d[q] - c[q] for q in range(3)]
            n = unit((u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]))
            line.append(n if n[2] >= 0 else (-n[0], -n[1], -n[2]))
        out.append(line)
    return out


def tube(part: Part, along: Sequence[P2], at: P2, coat: str) -> None:
    """A round body along x through (x, radius) pairs, its axis at (y, z)."""
    y, z = at
    stations = [Station(x, radius, z, z + radius, y) for x, radius in along]
    body(part, stations, ROUND, coat, smooth=True)


def bell(part: Part, x: float, at: P2, radius: float, long: float, coat: str = "bell") -> None:
    """An engine bell from its throat at `x` back to a lip `radius` wide, with a dark mouth."""
    y, z = at
    back = x - long
    tube(part, ((back, radius), (back + 0.045, radius)), at, "steel")
    tube(part, ((back + 0.045, radius * 0.9), (x - long * 0.45, radius * 0.74), (x, radius * 0.6)), at, coat)
    # One dark hoop round its waist and a bright one at the throat: the ribs of a real engine.
    tube(part, ((x - long * 0.62, radius * 0.86), (x - long * 0.62 + 0.03, radius * 0.84)), at, "gunmetal")
    tube(part, ((x - 0.045, radius * 0.72), (x, radius * 0.72)), at, "steel")
    part.bells.append(Mount(x - long, y, z, radius))


def disc(at: P2, radius: float, sides: int = 12, turn: float = 0) -> list[P2]:
    return [
        (at[0] + radius * math.cos(turn + 2 * math.pi * k / sides), at[1] + radius * math.sin(turn + 2 * math.pi * k / sides))
        for k in range(sides)
    ]


def rect(x0: float, y0: float, x1: float, y1: float) -> list[P2]:
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def clipped(x0: float, y0: float, x1: float, y1: float, by: float) -> list[P2]:
    """A box with its corners cut off `by` each way."""
    return [(x0 + by, y0), (x1 - by, y0), (x1, y0 + by), (x1, y1 - by), (x1 - by, y1), (x0 + by, y1), (x0, y1 - by), (x0, y0 + by)]
