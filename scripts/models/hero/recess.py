"""Open recesses: a plate left off, its framed edge, and the frame, pipes and plant that show inside."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass

import bpy
from kit import P2, P3, Part, lifted, rounded, spline
from mathutils import Vector

Surface = Callable[[float, float], P3]


@dataclass(frozen=True)
class Recess:
    """An opening in `surface`: two corners in its own (u, v), how deep it goes, and what lies in it."""

    surface: Surface
    low: P2
    high: P2
    depth: float
    #: Which of the three layouts of plant fills it, so no two on a ship match.
    fill: int = 0
    #: The light that shows what is inside: the crew's or a warm work lamp.
    light: str = "lamp"

    def spot(self, s: float, t: float, height: float) -> Vector:
        """The point `s` along and `t` across the opening, `height` out of the skin."""
        u = self.low[0] + (self.high[0] - self.low[0]) * s
        v = self.low[1] + (self.high[1] - self.low[1]) * t
        return Vector(lifted(self.surface, height)(u, v))

    def size(self) -> tuple[float, float]:
        return (
            (self.spot(1, 0.5, 0) - self.spot(0, 0.5, 0)).length,
            (self.spot(0.5, 1, 0) - self.spot(0.5, 0, 0)).length,
        )

    def outline(self, corner: float, grow: float = 0) -> list[P2]:
        """The opening's rounded rim in (s, t), `corner` and `grow` in model units."""
        long, wide = self.size()
        ring = rounded(
            [(-grow, -grow), (long + grow, -grow), (long + grow, wide + grow), (-grow, wide + grow)], corner, 4
        )
        return [(x / long, y / wide) for x, y in ring]


def opening(p: Part, recesses: Sequence[Recess], both: bool = False) -> bpy.types.Object:
    """The tool that cuts `recesses` out of a skin, on both sides of the hull with `both`."""

    def carve(tool: Part) -> None:
        for _ in tool.pair() if both else (1,):
            for r in recesses:
                ring = r.outline(min(r.size()) * 0.16)
                rows = [[tuple(r.spot(s, t, h)) for s, t in ring] for h in (r.depth, -r.depth)]
                tool.loft(rows, "mech")

    return p.cutter(carve)


def furnish(p: Part, r: Recess, scale: float = 1) -> None:
    """The rim, two ribs, and the plant between and under them."""
    long, wide = r.size()
    k = scale

    def at(s: float, t: float, sunk: float) -> P3:
        """`sunk` runs from the skin (0) to the floor (1)."""
        return tuple(r.spot(s, t, -r.depth * sunk))

    # The rim: a worn frame standing a hair proud of the skin, bolted down.
    corner = min(long, wide) * 0.16
    band = 0.0055 * k
    rings = []
    for grow, height in ((0.0, -0.007 * k), (0.0, 0.0026 * k), (band, 0.0026 * k), (band, -0.002 * k)):
        rings.append([tuple(r.spot(s, t, height)) for s, t in r.outline(corner + grow, grow)])
    p.loft([*rings, rings[0]], "slate", caps=False, bevel=0.0009 * k, worn=1.0, split=0.04)
    for s, t in ((0.1, 0), (0.5, 0), (0.9, 0), (0.1, 1), (0.5, 1), (0.9, 1)):
        side = -band * 0.55 / wide if t == 0 else band * 0.55 / wide
        foot = r.spot(s, t + side, 0.0022 * k)
        p.bolt(tuple(foot), tuple(r.spot(s, t + side, 0.02) - foot), 0.0016 * k)
    # Two ribs of the frame, each a flanged beam with its foot in the dark.
    for s in (0.3, 0.72):
        w = 0.0036 * k / long
        for lo, hi, half in ((0.95, 0.5, w * 0.55), (0.5, 0.4, w * 1.35)):
            p.loft(
                [[at(s + a, t, d) for a, d in ((-half, lo), (half, lo), (half, hi), (-half, hi))] for t in (0, 0.33, 0.67, 1)],
                "slate", bevel=0.0006 * k, split=0.05, worn=0.5,
            )
    # A lamp under the lip on the far side, which lights all of it.
    p.strip([at(0.14, 0.93, 0.3), at(0.86, 0.93, 0.3)], 0.0022 * k, light=r.light)

    def pipe(line: Sequence[P3], radius: float, material: str) -> None:
        p.tube([at(*q) for q in spline(line, 5)], radius * k, material, bend=0, sides=8, split=0.05)

    def bottle(s0: float, s1: float, t: float, sunk: float, radius: float, material: str) -> None:
        a, b = Vector(at(s0, t, sunk)), Vector(at(s1, t, sunk))
        whole, r0 = (b - a).length, radius * k
        p.lathe(
            tuple(a), tuple(b - a),
            [(0, r0 * 0.5), (r0 * 0.6, r0), (whole - r0 * 0.6, r0), (whole, r0 * 0.5), (whole + r0 * 0.3, r0 * 0.3)],
            [material, material, material, "steel", "steel"], fillet=r0 * 0.3, sides=18, split=0.03,
        )
        for share in (0.3, 0.7):
            p.lathe(tuple(a.lerp(b, share)), tuple(b - a), [(-0.0014 * k, r0), (-0.0014 * k, r0 * 1.12), (0.0014 * k, r0 * 1.12), (0.0014 * k, r0)], "steel", fillet=0.0004 * k, closed=True, sides=18)

    def relay(s: float, t: float, sunk: float, across: float, material: str) -> None:
        half, deep = across * k / long / 2, across * k / wide / 2
        outline = [(s - half, t - deep), (s + half, t - deep), (s + half, t + deep), (s - half, t + deep)]
        p.loft([[at(a, b, d) for a, b in outline] for d in (0.98, sunk)], material, bevel=0.0012 * k, worn=0.8)
        out = r.spot(s, t, 0.02) - r.spot(s, t, 0)
        p.lamp(at(s, t, sunk), tuple(out), 0.0019 * k, light="light", housing="mech")

    if r.fill == 0:
        # Fuel: a gold bottle, two copper lines that dive under the ribs, a cable loom.
        bottle(0.36, 0.66, 0.68, 0.62, 0.0095, "foil")
        pipe([(0.0, 0.2, 0.42), (0.3, 0.2, 0.36), (0.6, 0.24, 0.36), (0.8, 0.4, 0.5), (1.0, 0.44, 0.6)], 0.0036, "copper")
        pipe([(0.0, 0.34, 0.5), (0.35, 0.36, 0.44), (0.55, 0.44, 0.6), (0.72, 0.62, 0.7), (1.0, 0.7, 0.7)], 0.0028, "copper")
        pipe([(0.04, 0.8, 0.8), (0.2, 0.62, 0.5), (0.36, 0.5, 0.5), (0.52, 0.12, 0.62), (0.96, 0.1, 0.6)], 0.0022, "rubber")
        relay(0.15, 0.62, 0.55, 0.018, "ceramic")
        relay(0.87, 0.24, 0.6, 0.014, "amber")
    elif r.fill == 1:
        # Hydraulics: a bank of straight lines on the ribs, a cross-over, one jack.
        for n, m in enumerate(("copper", "steel", "copper", "rubber")):
            t = 0.16 + 0.13 * n
            pipe([(0.0, t, 0.42), (0.5, t, 0.34), (1.0, t, 0.42)], 0.0027, m)
        pipe([(0.46, 0.14, 0.34), (0.48, 0.4, 0.1), (0.5, 0.66, 0.34), (0.5, 0.8, 0.9)], 0.0026, "copper")
        bottle(0.08, 0.44, 0.76, 0.56, 0.0075, "amber")
        relay(0.6, 0.76, 0.5, 0.016, "ceramic")
        relay(0.86, 0.76, 0.6, 0.014, "slate")
    else:
        # Instruments: a rack of boxes, a ribbed duct, looms between them.
        for n, (s, m) in enumerate(((0.12, "ceramic"), (0.42, "slate"), (0.6, "ceramic"), (0.87, "paint"))):
            relay(s, 0.7, 0.42 + 0.1 * (n % 2), 0.018, m)
        pipe([(0.0, 0.28, 0.5), (0.4, 0.28, 0.42), (0.7, 0.28, 0.46), (1.0, 0.3, 0.6)], 0.0062, "rubber")
        for n in range(12):
            a, b = r.spot(0.06 + n * 0.08, 0.28, -r.depth * 0.46), r.spot(0.08 + n * 0.08, 0.28, -r.depth * 0.46)
            p.lathe(tuple(a), tuple(b - a), [(0, 0.006 * k), (0, 0.0072 * k), (0.0016 * k, 0.0072 * k), (0.0016 * k, 0.006 * k)], "mech", fillet=0, closed=True, sides=14, split=1)
        pipe([(0.0, 0.5, 0.6), (0.24, 0.52, 0.4), (0.5, 0.48, 0.34), (0.8, 0.52, 0.42), (1.0, 0.5, 0.6)], 0.0024, "copper")
        pipe([(0.12, 0.62, 0.42), (0.2, 0.4, 0.2), (0.36, 0.46, 0.24), (0.42, 0.62, 0.5)], 0.0016, "amber")
