"""The Scout: its hull, legs and three wings, in the hull's own frame.

The planform is the delta play flies (`hullOutlines.ts`), and every mount sits where
`SCOUT_MOUNT` in src/rendering/hangar/hero/scoutHero.ts says.
"""

from __future__ import annotations

import math

import bpy
from kit import (
    AFT,
    DOWN,
    FORE,
    PORT,
    UP,
    P2,
    P3,
    Part,
    circle,
    contour,
    fair,
    lifted,
    rect,
    rounded,
    slot,
    spline,
)
from mathutils import Vector
from recess import Recess, furnish, opening

#: Half width and crown height from tail to nose; `FUSELAGE` in scoutHero.ts places the lettering by it.
FUSELAGE = (
    (-0.66, 0.132, 0.196),
    (-0.46, 0.166, 0.236),
    (-0.12, 0.176, 0.248),
    (0.12, 0.162, 0.236),
    (0.34, 0.132, 0.186),
    (0.54, 0.094, 0.136),
    (0.68, 0.062, 0.1),
)
#: Where round the port side the waist and the crown plane begin, from the lower lip (0) to the ridge (1).
WAIST, CROWN = 0.36, 0.8


def flank(x: float, v: float) -> P3:
    """The hull's port skin: planes that meet in soft shoulders."""
    half, top = fair(FUSELAGE, x)
    h = top - 0.05
    ring = [
        (0.0, half * 0.93, 0.05),
        (0.1, half, 0.05 + h * 0.15),
        (WAIST, half, 0.05 + h * 0.594),
        (CROWN, half * 0.42, top),
        (1.0, 0.0, top + h * 0.03),
        (1.2, -half * 0.42, top),
    ]

    def corner(at: float) -> tuple[float, float]:
        at = max(-0.08, min(1.2, at))
        for a, b in zip(ring, ring[1:], strict=False):
            if at <= b[0] or b is ring[-1]:
                t = (at - a[0]) / (b[0] - a[0])
                return a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t
        raise ValueError(at)

    soft = 0.055
    spots = [corner(v + soft * k / 4) for k in range(-4, 5)]
    y = sum(a for a, _ in spots) / 9
    return (x, 0.0 if v >= 1 else y, sum(b for _, b in spots) / 9)


def plate(p: Part, corners: list[P2], material: str, lift: float = 0.0, **options: object) -> None:
    """One skin panel on the port flank, its corners in (x, v)."""
    settings = {"grid": (7, 7), "gap": 0.0009, "thickness": 0.008, "bevel": 0.0015} | options
    p.panel(lifted(flank, lift) if lift else flank, corners, material, **settings)


#: Where the shells are left open: on the shoulder behind the cockpit, and in the collar round the engine mount.
BEHIND_COCKPIT = Recess(flank, (-0.112, 0.655), (0.05, 0.885), 0.034, fill=0)
ENGINE_BAY = Recess(flank, (-0.63, 0.4), (-0.532, 0.72), 0.03, fill=1, light="light")
OPEN_BAYS = (BEHIND_COCKPIT, ENGINE_BAY)

#: A line cut in one plate: finer than the joint between two.
SCRIBED = {"gap": 0.00035, "bevel": 0.0009}


def skins(p: Part) -> None:
    """Three scales: big quiet painted plates, a few doors let into them, bolts only at the joints."""
    open_bays = [opening(p, OPEN_BAYS)]
    cockpit_well = [well(p)]
    # Aft collar.
    plate(p, [(-0.655, 0.0), (-0.508, 0.0), (-0.508, 1.0), (-0.655, 1.0)], "slate", grid=(5, 14), cuts=open_bays, worn=0.6)
    # Crew colour over the whole top, on a pale lower flank that runs on into the belly.
    plate(p, [(-0.505, 0.0), (-0.1985, 0.0), (-0.1985, 0.304), (-0.505, 0.304)], "ceramic", grid=(8, 4))
    plate(p, [(-0.505, 0.306), (-0.422, 0.306), (-0.434, 1.0), (-0.505, 1.0)], "paint", grid=(3, 12), **SCRIBED)
    plate(p, [(-0.4212, 0.306), (-0.2112, 0.306), (-0.299, 1.0), (-0.4332, 1.0)], "paint", grid=(5, 12), **SCRIBED)
    plate(p, [(-0.1962, 0.0), (0.0942, 0.0), (0.0942, 0.304), (-0.1962, 0.304)], "ceramic", grid=(8, 4))
    plate(p, [(-0.209, 0.306), (0.0942, 0.306), (0.0942, 0.7), (-0.2589, 0.7)], "paint", grid=(8, 8), cuts=open_bays, **SCRIBED)
    plate(p, [(-0.259, 0.7012), (0.0942, 0.7012), (0.0942, 1.0), (-0.2968, 1.0)], "paint", grid=(8, 5), cuts=open_bays, **SCRIBED)
    plate(p, [(0.0964, 0.0), (0.3698, 0.0), (0.3698, 0.304), (0.0964, 0.304)], "ceramic", grid=(8, 4))
    plate(p, [(0.0964, 0.306), (0.236, 0.306), (0.236, 1.0), (0.0964, 1.0)], "paint", grid=(4, 12), cuts=cockpit_well, **SCRIBED)
    plate(p, [(0.2368, 0.306), (0.3698, 0.306), (0.3698, 1.0), (0.2368, 1.0)], "paint", grid=(4, 12), cuts=cockpit_well, **SCRIBED)
    # Nose, with a dark cap at the scanner's collar.
    plate(p, [(0.372, 0.0), (0.6146, 0.0), (0.5978, 0.304), (0.372, 0.304)], "ceramic", grid=(7, 4), worn=0.6)
    plate(p, [(0.372, 0.306), (0.488, 0.306), (0.478, 1.0), (0.372, 1.0)], "paint", grid=(4, 12), cuts=cockpit_well, **SCRIBED)
    plate(p, [(0.4888, 0.306), (0.5977, 0.306), (0.5593, 1.0), (0.4788, 1.0)], "paint", grid=(4, 12), worn=0.7, cuts=cockpit_well, **SCRIBED)
    plate(p, [(0.617, 0.0), (0.66, 0.0), (0.66, 1.0), (0.5617, 1.0)], "slate", grid=(4, 14), worn=1.0)
    # Doors and access plates, set a hair proud, each with its own fasteners.
    doors: list[tuple[list[P2], str]] = [
        ([(-0.492, 0.42), (-0.444, 0.42), (-0.446, 0.6), (-0.492, 0.6)], "slate"),
        ([(0.396, 0.42), (0.47, 0.42), (0.464, 0.62), (0.396, 0.62)], "paint"),
        ([(0.285, 0.1), (0.345, 0.1), (0.345, 0.24), (0.285, 0.24)], "amber"),
    ]
    for corners, material in doors:
        plate(p, corners, material, 0.0022, gap=0, thickness=0.006, grid=(3, 3), bevel=0.0014, worn=0.7)
        middle = (sum(c[0] for c in corners) / 4, sum(c[1] for c in corners) / 4)
        for x, v in corners:
            spot = (x + (middle[0] - x) * 0.16, v + (middle[1] - v) * 0.22)
            at, high = Vector(lifted(flank, 0.0018)(*spot)), Vector(lifted(flank, 0.01)(*spot))
            p.bolt(tuple(at), tuple(high - at), 0.0019)
        # A flush pull handle in a dark cup.
        a = lifted(flank, 0.0024)(middle[0] - 0.012, middle[1])
        b = lifted(flank, 0.0024)(middle[0] + 0.012, middle[1])
        p.tube([a, b], 0.0036, "rubber", split=1)
        p.tube([lifted(flank, 0.0048)(middle[0] - 0.011, middle[1]), lifted(flank, 0.0048)(middle[0] + 0.011, middle[1])], 0.0016, "steel", split=1)


def marks(p: Part) -> None:
    """The middle scale: trim, a walkway, grab rails, fillers and one row of vents, each where it is used."""
    def patch(x0: float, x1: float, v0: float, v1: float, material: str, lift: float = 0.0011) -> None:
        plate(p, [(x0, v0), (x1, v0), (x1, v1), (x0, v1)], material, lift, gap=0, thickness=0.004, grid=(max(2, round((x1 - x0) / 0.04)), 2), bevel=0.0007)

    # A dark trim line over the painted flank, broken at each joint, and a tab at the canopy latch.
    for x0, x1 in ((-0.415, -0.216), (0.102, 0.232), (0.241, 0.365), (0.378, 0.484)):
        patch(x0, x1, 0.314, 0.326, "slate")
    patch(0.066, 0.09, 0.71, 0.735, "amber")
    # Two grab rails up to the walkway behind the canopy.
    for x in (-0.18, -0.05):
        run = [lifted(flank, h)(x + d, 0.6) for d, h in ((0, 0.0), (0, 0.0085), (0.052, 0.0085), (0.052, 0.0))]
        p.tube(run, 0.0021, "steel", bend=0.005, split=1)
        for d in (0.0, 0.052):
            at = Vector(flank(x + d, 0.6))
            p.lathe(tuple(at), tuple(Vector(lifted(flank, 0.01)(x + d, 0.6)) - at), [(0, 0.0052), (0.002, 0.0046)], "mech", fillet=0.0006, sides=12, split=1)
    patch(-0.25, -0.13, 0.775, 0.83, "slate", 0.0016)
    # A fuel filler with its cap, a static port cluster and three slot vents on the shoulder.
    for x, v, r in ((-0.375, 0.68, 0.0135), (0.185, 0.42, 0.0062), (0.205, 0.42, 0.0062)):
        at = Vector(flank(x, v))
        out = Vector(lifted(flank, 0.01)(x, v)) - at
        p.lathe(tuple(at), tuple(out), [(-0.002, r * 1.3), (0.0026, r * 1.3), (0.0026, r), (0.0008, r * 0.92), (0.0032, r * 0.86), (0.004, r * 0.3)], ["steel", "steel", "rubber", "rubber", "amber" if r > 0.01 else "mech", "mech"], fillet=[0, 0.0008, 0, 0, 0.0008, 0], split=1)
    for k in range(3):
        x = 0.118 + 0.017 * k
        p.tube([lifted(flank, 0.0005)(x, 0.56), lifted(flank, 0.0005)(x + 0.012, 0.66)], 0.0036, "rubber", split=1)


def chassis(p: Part) -> None:
    """The dark body the skins stand off, the open trench along the flank, and the belly."""

    def core(x: float, inset: float) -> list[P3]:
        side = [flank(x, v / 10) for v in range(11)]
        half = [(x, y * (1 - inset / 0.13), 0.05 + (z - 0.05) * (1 - inset / 0.17)) for _, y, z in side]
        return [*half, *[(x, -y, z) for _, y, z in reversed(half[:-1])]]

    p.loft([core(-0.65 + k * 0.1308, 0.0068) for k in range(11)], "mech", split=0.06, cuts=[opening(p, OPEN_BAYS, both=True), well(p)])
    p.loft(
        [
            [(x, a, b) for a, b in rounded([(-w, lo), (w, lo), (w, 0.07), (-w, 0.07)], 0.014, 3)]
            for x, w, lo in ((-0.655, 0.112, -0.02), (-0.3, 0.132, -0.03), (0.2, 0.12, -0.03), (0.56, 0.07, 0.0), (0.655, 0.05, 0.02))
        ],
        "mech",
        cuts=[well(p)],
    )

    def keel(x: float, w: float, lo: float, hi: float) -> list[P3]:
        return [(x, a, b) for a, b in rounded([(-w * 0.55, lo), (w * 0.55, lo), (w, hi - (hi - lo) * 0.42), (w, hi), (-w, hi), (-w, hi - (hi - lo) * 0.42)], [0.02, 0.02, 0.016, 0.003, 0.003, 0.016], 4)]

    # Belly pans: pale, so the underside reads against the deck, in four trays with dark joints.
    trays = (
        ("slate", ((-0.63, 0.07, -0.062, 0.002), (-0.52, 0.112, -0.088, 0.006))),
        ("ceramic", ((-0.512, 0.114, -0.09, 0.006), (-0.3, 0.12, -0.098, 0.006), (-0.13, 0.121, -0.097, 0.006))),
        ("ceramic", ((-0.122, 0.121, -0.097, 0.006), (0.06, 0.117, -0.092, 0.006), (0.236, 0.106, -0.08, 0.008))),
        ("ceramic", ((0.244, 0.105, -0.08, 0.008), (0.4, 0.084, -0.058, 0.012), (0.52, 0.062, -0.034, 0.018), (0.632, 0.032, -0.006, 0.026))),
    )
    for material, rows in trays:
        p.loft([keel(*row) for row in rows], material, bevel=0.003, angle=60, split=0.045, plated=True)
    # A keel skid and two belly doors between the trays.
    p.slab([(-0.44, -0.012), (-0.44, 0.012), (0.1, 0.012), (0.13, 0.0), (0.1, -0.012)], -0.108, -0.092, "steel", 0.003, corner=0.004)
    for x in (-0.3, 0.02):
        for _ in p.pair():
            p.slab(rect(x - 0.05, 0.024, x + 0.05, 0.056), -0.1015, -0.09, "slate", 0.0018, corner=0.006, holes=[slot((x + dx, 0.032), (x + dx, 0.048), 0.0028) for dx in (-0.032, -0.02, -0.008)], inner="rubber")
    for _ in p.pair():
        # Plumbing along the trench, held off by clamps; the boxes gather at the wing root and the gun.
        p.tube(spline([(-0.6, 0.128, 0.034), (-0.42, 0.158, 0.03), (-0.12, 0.166, 0.032), (0.12, 0.154, 0.03), (0.36, 0.12, 0.036), (0.56, 0.08, 0.042)], 3), 0.0078, "copper", bend=0)
        p.tube(spline([(-0.56, 0.12, 0.014), (-0.2, 0.147, 0.012), (0.2, 0.134, 0.013), (0.46, 0.092, 0.022)], 3), 0.0054, "rubber", bend=0)
        for x in (-0.5, 0.05, 0.2, 0.35):
            y = fair(FUSELAGE, x)[0] * 0.93
            p.box((x, y - 0.004, 0.027), (0.014, 0.026, 0.034), "steel", 0.003)
        for x, w, mat in ((0.105, 0.05, "slate"), (0.158, 0.034, "ceramic")):
            p.box((x, 0.132, 0.024), (w, 0.03, 0.03), mat, 0.0036)
        for x in (0.09, 0.12, 0.158):
            p.bolt((x, 0.147, 0.03), PORT, 0.0024)
        # The wing's root runs on along the hull as a broad painted strake, a fuller body from above,
        # and thins to a dark chine at the nose.
        strake = [
            [(x, y0 + (y1 - y0) * a, 0.05 + b * h) for a, b in ((0, -1), (0.55, -0.9), (0.93, -0.34), (1, 0), (0.93, 0.34), (0.55, 0.9), (0, 1))]
            for x, y0, y1, h in ((-0.034, 0.15, 0.2095, 0.0165), (0.06, 0.146, 0.208, 0.016), (0.17, 0.134, 0.194, 0.0145), (0.28, 0.12, 0.172, 0.0125), (0.38, 0.1, 0.146, 0.01), (0.47, 0.084, 0.115, 0.006))
        ]
        p.loft(strake, "paint", bevel=0.0018, angle=20, split=0.04, plated=True, worn=0.9)
        chine = [
            [(x, y + a * w, 0.05 + b * 0.024) for a, b in ((-1, -0.3), (0.55, -0.32), (1.0, 0.0), (0.55, 0.34), (-1, 0.4))]
            for x, y, w in ((0.42, 0.11, 0.012), (0.48, 0.102, 0.014), (0.62, 0.074, 0.006))
        ]
        p.loft(chine, "slate", bevel=0.0022, angle=20, worn=1.0)


#: The canopy from its hinge to the nose: half width, sill and crown.
CANOPY = ((0.085, 0.066, 0.214, 0.25), (0.16, 0.092, 0.2, 0.294), (0.26, 0.095, 0.18, 0.287), (0.38, 0.081, 0.154, 0.24), (0.49, 0.057, 0.13, 0.179), (0.548, 0.03, 0.12, 0.14))


def blown(x: float, v: float, lift: float = 0) -> P3:
    half, z0, z1 = fair(CANOPY, x)
    a = math.pi * v
    return (x, math.cos(a) * (half + lift), z0 + math.sin(a) ** 0.92 * (z1 - z0 + lift) if 0 < v < 1 else z0)


def canopy(p: Part) -> None:
    """The blown glass, a shell of its own: the cabin shows through it."""
    first, last = CANOPY[0][0], CANOPY[-1][0]
    p.loft([[blown(first + (last - first) * k / 24, v / 28) for v in range(29)] for k in range(25)], "glass", closed=False, smooth=80, split=1)


def well(p: Part) -> bpy.types.Object:
    """The tool that opens the hull under the canopy, down to the belly pans."""

    def carve(tool: Part) -> None:
        rows = []
        for x in (0.0985, 0.16, 0.22, 0.28, 0.34, 0.4, 0.46, 0.5, 0.532):
            half = fair(CANOPY, x)[0] - 0.0072
            rows.append([(x, half, 0.4), (x, half, 0.034), (x, -half, 0.034), (x, -half, 0.4)])
        tool.loft(rows, "mech")

    return p.cutter(carve)


def cockpit(p: Part) -> None:
    """The canopy's painted frame, hinged at a dark sill."""
    line = CANOPY
    first, last = line[0][0], line[-1][0]
    def frame_at(u: float, v: float) -> P3:
        return blown(u, v, 0.0052)

    def band(a: float, b: float, v0: float, v1: float, material: str, grid: tuple[int, int]) -> None:
        p.panel(frame_at, [(a, v0), (b, v0), (b, v1), (a, v1)], material, thickness=0.0068, grid=grid, bevel=0.0016, worn=0.6, plated=False)

    band(0.082, 0.112, 0.0, 1.0, "paint", (2, 20))
    band(0.236, 0.25, 0.0, 1.0, "slate", (1, 20))
    band(0.396, 0.408, 0.0, 1.0, "slate", (1, 18))
    band(0.112, 0.236, 0.485, 0.515, "slate", (6, 2))
    band(0.25, 0.396, 0.483, 0.517, "slate", (7, 2))
    band(0.504, 0.55, 0.0, 1.0, "paint", (3, 14))
    for _ in p.pair():
        # Sill: a rubber seal, then the frame's lower rail with its latches.
        rail = [blown(first + (last - first) * k / 12, 0.0, 0.003) for k in range(13)]
        p.tube([(x, y + 0.001, z + 0.001) for x, y, z in rail], 0.0056, "slate", bend=0, sides=10)
        p.tube([(x, y + 0.0075, z - 0.005) for x, y, z in rail], 0.0045, "rubber", bend=0, sides=8)
        for x in (0.17, 0.32):
            at = blown(x, 0.0, 0.008)
            p.box((at[0], at[1] + 0.001, at[2] + 0.002), (0.022, 0.008, 0.01), "steel", 0.002)


def intake(p: Part) -> None:
    """A flank scoop: a painted cowl growing out of the skin, a steel lip, vanes in a dark throat."""
    for _ in p.pair():
        def ring(x: float, out: float, lo: float, hi: float) -> list[P3]:
            return [(x, a, b) for a, b in rounded([(0.15, lo), (0.172 + out * 0.55, lo), (0.172 + out, lo + (hi - lo) * 0.4), (0.168 + out * 0.8, hi - 0.012), (0.14 + out * 0.4, hi)], [0.002, 0.012, 0.016, 0.014, 0.004], 4)]

        rows = [ring(-0.225, 0.001, 0.1, 0.17), ring(-0.17, 0.022, 0.095, 0.182), ring(-0.08, 0.038, 0.092, 0.189), ring(0.022, 0.042, 0.09, 0.189)]
        p.loft(rows, "paint", bevel=0.003, angle=50, split=0.04, plated=True, worn=0.8)
        # The lip is hollow: a cut throat, its vanes, and a dark wall at the back.
        lip = [(a, b) for _, a, b in ring(0, 0.0435, 0.0885, 0.1905)]
        inner = [(a, b) for _, a, b in ring(0, 0.0335, 0.0965, 0.182)]
        p.slab(lip, 0.024, 0.05, "steel", 0.0035, plane="yz", holes=[inner], inner="mech")
        p.slab(inner, 0.02, 0.028, "bore", 0, plane="yz", tone=0.0)
        for z in (0.114, 0.134, 0.154):
            p.box((0.038, 0.18, z), (0.018, 0.05, 0.0032), "steel", 0.001)
        # One slotted exhaust grille on the cowl's flank.
        with p.at(at=(-0.075, 0.2035, 0.14), turn=(0, 0, 0)):
            p.slab(rect(-0.046, -0.018, 0.034, 0.018), 0.0, 0.0075, "slate", 0.0018, plane="xz", corner=0.005, holes=[slot((-0.034 + 0.0125 * k, -0.0095), (-0.026 + 0.0125 * k, 0.0095), 0.0033) for k in range(5)], inner="rubber")


def spine(p: Part) -> None:
    """The dorsal conduit: a dark back, a cut of louvres, a sensor ball and the whip."""
    rows = [
        [(x, a, b) for a, b in rounded([(-w, lo), (w, lo), (w * 0.62, hi), (-w * 0.62, hi)], [0.002, 0.002, 0.009, 0.009], 4)]
        for x, w, lo, hi in ((-0.63, 0.026, 0.185, 0.222), (-0.5, 0.034, 0.212, 0.262), (-0.3, 0.036, 0.226, 0.276), (-0.1, 0.032, 0.232, 0.272), (0.02, 0.02, 0.232, 0.254))
    ]
    p.loft(rows, "slate", bevel=0.0028, angle=50, split=0.045, plated=True, worn=0.5)
    p.slab(rect(-0.44, -0.017, -0.31, 0.017), 0.262, 0.2795, "steel", 0.002, corner=0.006, holes=[slot((x, -0.0095), (x, 0.0095), 0.0042) for x in (-0.426, -0.41, -0.394, -0.378, -0.362, -0.346, -0.33)], inner="rubber")
    # Beacon strip in its channel.
    p.slab(slot((-0.24, 0), (-0.17, 0), 0.0078), 0.266, 0.2795, "mech", 0.0016, holes=[slot((-0.24, 0), (-0.17, 0), 0.0048)], inner="steel")
    p.strip([(-0.24, 0, 0.2752), (-0.17, 0, 0.2752)], 0.0042)
    p.lathe((-0.1, 0, 0.262), UP, [(0, 0.024), (0.014, 0.024), (0.017, 0.0205)], ["slate", "steel", "steel"], fillet=0.002)
    p.lathe((-0.1, 0, 0.276), UP, contour([(0, 0.0185), (0.008, 0.0178), (0.016, 0.0122), (0.0205, 0.0)], 4), "lens", fillet=0, smooth=70)
    p.lathe((-0.53, 0, 0.246), UP, [(0, 0.014), (0.012, 0.012), (0.018, 0.007)], "mech", fillet=0.002)
    p.tube([(-0.53, 0, 0.256), (-0.6, 0, 0.385)], lambda t: 0.0044 - 0.0018 * t, "steel")
    p.lamp((-0.6005, 0, 0.386), (-0.45, 0, 1), 0.0052, light="lamp", housing="mech")


def nose(p: Part) -> None:
    for _ in p.pair():
        # Four reaction jets in a scorched block, let into the paint.
        spots = [(0.527, 0.44), (0.545, 0.44), (0.523, 0.6), (0.541, 0.6)]
        plate(p, [(0.514, 0.36), (0.56, 0.36), (0.55, 0.68), (0.508, 0.68)], "slate", 0.002, gap=0, thickness=0.007, grid=(3, 3), bevel=0.0018)
        for x, v in spots:
            at = Vector(lifted(flank, 0.0012)(x, v))
            out = Vector(lifted(flank, 0.02)(x, v)) - at
            p.lathe(tuple(at), tuple(out), [(0, 0.0056), (0.0044, 0.006), (0.0044, 0.0044), (0.0008, 0.003)], ["steel", "steel", "bore", "bore"], fillet=[0, 0.0006, 0, 0], sides=14, split=1, tone=0.1)
        # Landing lamp in a cowl on the chin.
        p.lathe((0.585, 0.07, 0.03), (1, 0.12, -0.04), [(-0.03, 0.004), (-0.012, 0.0125), (0.022, 0.0135)], "slate", fillet=0.004, sides=24)
        p.lamp((0.606, 0.0725, 0.0292), (1, 0.12, -0.04), 0.0088, light="lamp", housing="steel")
    # Scanner socket.
    p.lathe((0.645, 0, 0.052), FORE, [(0, 0.05), (0.02, 0.0525), (0.024, 0.0465), (0.024, 0.031), (0.012, 0.027)], ["mech", "steel", "steel", "rubber", "rubber"], fillet=0.002, squash=0.84)


def joints(p: Part) -> None:
    for _ in p.pair():
        # Running light in a channel along the shoulder.
        run = [flank(x, 0.8) for x in (-0.47, -0.415, -0.36)]
        p.tube(run, 0.0082, "mech", bend=0, sides=12)
        p.strip([(x, y + 0.0036, z + 0.0068) for x, y, z in run], 0.0042, bend=0)
        # Wing root shoe with three spar sockets.
        p.slab(rounded(rect(-0.442, 0.016, -0.038, 0.076), 0.01), 0.15, 0.2, "steel", 0.004, plane="xz", holes=[circle((x, 0.045), 0.0195, 20) for x in (-0.38, -0.24, -0.1)], inner="rubber")
        for x in (-0.38, -0.24, -0.1):
            p.lathe((x, 0.196, 0.045), PORT, [(0, 0.0195), (0, 0.027), (0.0085, 0.027), (0.0085, 0.0195)], "mech", fillet=0.0018, closed=True)
        for z in (0.0645, 0.0255):
            for x in (-0.427, -0.33, -0.29, -0.19, -0.15, -0.053):
                p.bolt((x, 0.2, z), PORT, 0.0042)
        # Nacelle pylon: a cast arm with a lightening hole, bolted to its plate.
        p.slab([(0.15, 0.11), (0.15, 0.156), (0.2, 0.15), (0.27, 0.156), (0.27, 0.1), (0.2, 0.106)], -0.385, -0.335, "steel", 0.004, plane="yz", corner=0.008, holes=[slot((0.188, 0.128), (0.228, 0.128), 0.0105)], inner="mech")
        p.box((-0.36, 0.272, 0.128), (0.13, 0.016, 0.076), "mech", 0.005)
        for z in (0.152, 0.104):
            p.bolts((-0.412, 0.28, z), (-0.308, 0.28, z), PORT, 4, 0.0042)
        # Gun cradle.
        p.slab(rounded([(0.075, 0.13), (0.075, 0.18), (0.09, 0.186), (0.165, 0.186), (0.185, 0.17), (0.185, 0.13)], 0.006), 0.13, 0.172, "mech", 0.004, plane="xz")
        for x in (0.09, 0.168):
            p.bolt((x, 0.171, 0.172), PORT, 0.0036)
    # Engine bulkhead: thrust ring, studs and four umbilical ports.
    p.lathe((-0.648, 0, 0.09), AFT, [(0, 0.118), (0.018, 0.119), (0.024, 0.112), (0.024, 0.08), (0.008, 0.074)], ["slate", "steel", "steel", "mech", "rubber"], fillet=0.0026, squash=0.88)
    p.bolt_ring((-0.672, 0, 0.09), AFT, 0.092, 12, 0.0044, "mech")


def core(p: Part) -> None:
    chassis(p)
    for _ in p.pair():
        skins(p)
        marks(p)
        for bay in OPEN_BAYS:
            furnish(p, bay)
    cockpit(p)
    intake(p)
    spine(p)
    nose(p)
    joints(p)


def leg(p: Part, root: P3, foot: P2, floor: float, scale: float = 1) -> None:
    """One landing leg: a cast trunnion, an oleo with a bright ram, a drag brace and a broad pad."""
    k = scale
    top, pad = Vector(root), Vector((foot[0], foot[1], floor + 0.026 * k))
    way = (pad - top).normalized()
    knee = top.lerp(pad, 0.52)
    p.box(root, (0.07 * k, 0.05 * k, 0.042 * k), "steel", 0.007 * k)
    p.tube([tuple(top), tuple(knee)], 0.0165 * k, "slate")
    p.lathe(tuple(knee - way * 0.012 * k), tuple(way), [(0, 0.0175 * k), (0.004 * k, 0.0205 * k), (0.016 * k, 0.0205 * k), (0.02 * k, 0.015 * k)], "amber", fillet=0.0022 * k)
    p.tube([tuple(knee), tuple(pad)], 0.0098 * k, "steel")
    p.lathe(tuple(pad - way * 0.018 * k), tuple(way), [(0, 0.0125 * k), (0.02 * k, 0.0165 * k)], "mech", fillet=0.003 * k)
    brace = (root[0] + 0.075 * k, root[1], root[2] + 0.004)
    p.tube([brace, tuple(knee - way * 0.02 * k)], 0.0062 * k, "steel")
    p.lathe(brace, PORT, [(-0.014 * k, 0.011 * k), (0.014 * k, 0.011 * k)], "mech", fillet=0.002 * k)
    # Torque links behind the ram.
    mid = knee.lerp(pad, 0.45) + Vector((-0.03 * k, 0, 0))
    p.tube([tuple(knee + way * 0.01 * k), tuple(mid), tuple(pad - way * 0.022 * k)], 0.0042 * k, "mech", bend=0.004)
    p.lathe(
        (foot[0], foot[1], floor + 0.0005), UP,
        [(0, 0.036 * k), (0.004 * k, 0.0415 * k), (0.011 * k, 0.0415 * k), (0.017 * k, 0.03 * k), (0.026 * k, 0.017 * k)],
        ["rubber", "rubber", "slate", "slate", "mech"], fillet=0.003 * k,
    )
    p.bolt_ring((foot[0], foot[1], floor + 0.0135 * k), UP, 0.0325 * k, 6, 0.0024 * k)


FLOOR = -0.3


def gear(p: Part) -> None:
    leg(p, (0.42, 0, -0.045), (0.46, 0), FLOOR, 0.9)
    for _ in p.pair():
        leg(p, (-0.34, 0.09, -0.08), (-0.38, 0.2), FLOOR)


# --- the wings ----------------------------------------------------------------------------


def shoe(p: Part) -> None:
    """What every wing shares: the root rib and the three guide spars it slides home on."""
    p.slab(rounded(rect(-0.432, 0.01, -0.048, 0.08), 0.012), 0.21, 0.236, "steel", 0.004, plane="xz")
    p.bolts((-0.41, 0.223, 0.08), (-0.07, 0.223, 0.08), UP, 8, 0.0044, "mech")
    for x in (-0.38, -0.24, -0.1):
        p.rod((x, 0.122, 0.045), (x, 0.215, 0.045), 0.0125, "steel")
        p.lathe((x, 0.135, 0.045), PORT, [(-0.004, 0.0165), (0.004, 0.0165)], "copper", fillet=0.0018)
        p.lathe((x, 0.2, 0.045), PORT, [(0, 0.02), (0.012, 0.02)], "mech", fillet=0.002)


ROOT, TIP = 0.232, 0.7


def survey(p: Part) -> None:
    """The standard delta: an aerofoil in four calm panels, its lamp sunk in the leading edge."""
    shoe(p)

    def edge(v: float) -> tuple[float, float, float]:
        """Leading edge x, trailing edge x and half thickness at span `v`."""
        return 0.036 - 0.37 * v, -0.55 - 0.055 * v, 0.031 - 0.012 * v

    def profile(u: float) -> float:
        if u < 0.16:
            return math.sqrt(max(0.0, 1 - ((0.16 - u) / 0.16) ** 2)) ** 1.15
        return 1.0 if u < 0.55 else 1 - 0.72 * (u - 0.55) / 0.45

    def skin(side: int, sink: float = 0):
        def at(u: float, v: float) -> P3:
            lead, tail, half = edge(v)
            return (lead + (tail - lead) * u, ROOT + (TIP - ROOT) * v, 0.045 + side * max(0.0, half * profile(u) - sink))

        return at

    stations = [0, 0.02, 0.05, 0.1, 0.16, 0.35, 0.55, 0.725]
    rows = []
    for v in (0.0, 0.25, 0.5, 0.75, 1.0):
        lead, tail, half = edge(v)
        y = ROOT + (TIP - ROOT) * v
        def spot(u: float, side: int, lead: float = lead, tail: float = tail, half: float = half, y: float = y) -> P3:
            u_ = 0.02 + u * 0.98
            return (lead + (tail - lead) * u_, y, 0.045 + side * max(0.001, half * profile(u_) - 0.0045))
        rows.append([spot(u, 1) for u in stations] + [spot(u, -1) for u in reversed(stations)])
    core_rows = rows
    settings = {"gap": 0.0009, "thickness": 0.006, "bevel": 0.0015}

    def panel(side: int, corners: list[P2], material: str, grid: tuple[int, int] = (8, 6), lift: float = 0, **finish: object) -> None:
        """Corners in (chord, span), in the order that faces the panel away from the core."""
        if side < 0:
            corners, grid = [corners[0], *corners[:0:-1]], (grid[1], grid[0])
        p.panel(lifted(skin(side), lift) if lift else skin(side), corners, material, grid=grid, **settings, **finish)

    # The wing root is open on top, ahead of the nacelle: the plate over the lamp's supply is off.
    root = Recess(skin(1), (0.175, 0.07), (0.33, 0.29), 0.021, fill=2)
    p.loft(core_rows, "mech", smooth=50, cuts=[opening(p, [root])])
    for side in (1, -1):
        # Dark lips above and below the lamp channel.
        panel(side, [(0.016, 0.0), (0.1375, 0.0), (0.1375, 1.0), (0.016, 1.0)], "slate", (7, 9), worn=1.0)
        panel(side, [(0.1405, 0.0), (0.742, 0.0), (0.742, 0.4045), (0.1405, 0.5245)], "paint", (8, 5), worn=0.6, cuts=[opening(p, [root])] if side > 0 else ())
        panel(side, [(0.1405, 0.5285), (0.742, 0.4085), (0.742, 1.0), (0.1405, 1.0)], "ceramic", (8, 6))
    # The lamp: a glass rod deep between the lips.
    ends = [edge(v) for v in (0.012, 0.988)]
    p.strip([(ends[0][0] - 0.0085, ROOT + 0.006, 0.045), (ends[1][0] - 0.007, TIP - 0.006, 0.045)], 0.0044, split=0.05)
    # Flap on its hinge line, with three fairings over the jacks.
    lead0, tail0, _ = edge(0)
    lead1, tail1, _ = edge(1)
    hinge = lambda v: (lead0 + (tail0 - lead0) * 0.752) * (1 - v) + (lead1 + (tail1 - lead1) * 0.752) * v  # noqa: E731
    p.rod((hinge(0.01), ROOT + 0.008, 0.045), (hinge(0.99), TIP - 0.01, 0.045), 0.0115, "mech")
    y0, y1 = ROOT + 0.012, TIP - 0.014

    def flap(a: float, b: float, material: str) -> None:
        spots = []
        for v in (a, b):
            y = y0 + (y1 - y0) * v
            front, back = hinge(v) - 0.012, tail0 + (tail1 - tail0) * v
            spots.append([(front, y, 0.045 + 0.0165 - 0.004 * v), (back + 0.006, y, 0.052), (back, y, 0.045), (back + 0.006, y, 0.038), (front, y, 0.045 - 0.0165 + 0.004 * v)])
        p.loft(spots, material, bevel=0.0028, angle=25, worn=0.7)

    flap(0.0, 0.405, "paint")
    flap(0.41, 0.83, "ceramic")
    flap(0.835, 1.0, "amber")
    for v in (0.16, 0.5, 0.8):
        y = ROOT + (TIP - ROOT) * v
        for z, up in ((0.066 - 0.006 * v, 1), (0.024 + 0.006 * v, -1)):
            p.tube([(hinge(v) + 0.05, y, z), (hinge(v) - 0.045, y, z - up * 0.006)], lambda t: 0.0075 - 0.0025 * abs(t - 0.4), "steel", flat=0.8)
    furnish(p, root)
    # The only fasteners: along the root.
    top = lifted(skin(1), 0.0016)
    for u in (0.16, 0.37, 0.48, 0.6, 0.7):
        p.bolt(top(u, 0.022), UP, 0.0022)
    # A walkway from the root to the tip, a painted edge line and one filler.
    panel(1, [(0.655, 0.06), (0.72, 0.06), (0.72, 0.36), (0.655, 0.38)], "slate", (3, 6), 0.0012)
    panel(1, [(0.158, 0.56), (0.176, 0.56), (0.176, 0.985), (0.158, 0.985)], "slate", (2, 7), 0.001)
    panel(1, [(0.36, 0.62), (0.52, 0.62), (0.52, 0.72), (0.36, 0.72)], "ceramic", (3, 3), 0.0018)
    for u, v in ((0.375, 0.632), (0.505, 0.632), (0.505, 0.708), (0.375, 0.708)):
        p.bolt(top(u, v), UP, 0.002)
    p.lathe(top(0.3, 0.8), UP, [(-0.002, 0.0125), (0.0022, 0.0125), (0.0022, 0.0098), (0.0006, 0.009), (0.0028, 0.0084), (0.0034, 0.003)], ["steel", "steel", "rubber", "rubber", "amber", "amber"], fillet=[0, 0.0008, 0, 0, 0.0008, 0], split=1)
    # Tip pod: a long white capsule, a steel waist, its lamp behind a cowl.
    body = contour([(0, 0.012), (0.01, 0.022), (0.06, 0.031), (0.16, 0.0345), (0.27, 0.034), (0.33, 0.029), (0.372, 0.0195)], 4)
    p.lathe((-0.68, 0.716, 0.045), FORE, body, "ceramic", fillet=0, smooth=60, plated=True)
    for x, r in ((-0.575, 0.0335), (-0.425, 0.0352)):
        p.lathe((x, 0.716, 0.045), FORE, [(-0.006, r - 0.003), (-0.006, r + 0.0012), (0.006, r + 0.0012), (0.006, r - 0.003)], "steel", fillet=0.0012, closed=True)
    p.lathe((-0.312, 0.716, 0.045), FORE, [(0, 0.021), (0.012, 0.0195), (0.016, 0.0155), (0.004, 0.0125)], ["slate", "steel", "steel", "mech"], fillet=0.0016)
    p.lamp((-0.306, 0.716, 0.045), FORE, 0.0102, housing="mech")
    p.lathe((-0.678, 0.716, 0.045), AFT, [(0, 0.013), (0.012, 0.0095), (0.014, 0.0065), (0.006, 0.005)], ["mech", "steel", "bore", "bore"], fillet=0.001, tone=0.0)
    # Winglet: a painted blade with an amber cap.
    for lo, hi, material in ((0.0, 0.62, "paint"), (0.632, 1.0, "amber")):
        a = [(-0.43 - 0.2 * t, 0.075 + 0.165 * t) for t in (lo, hi)]
        b = [(-0.61 - 0.075 * t, 0.075 + 0.165 * t) for t in (lo, hi)]
        p.slab([a[0], a[1], b[1], b[0]], 0.709, 0.7225, material, 0.0032, plane="xz", corner=0.004, plated=True, worn=0.6)


BASTION_LEAD = lambda t: (0.02 - 0.32 * t, 0.225 + 0.435 * t)  # noqa: E731
BASTION_TAIL = lambda t: (-0.56 - 0.04 * t, 0.225 + 0.435 * t)  # noqa: E731


def drawn(outline: list[P2], share: float) -> list[P2]:
    cx, cy = sum(q[0] for q in outline) / len(outline), sum(q[1] for q in outline) / len(outline)
    return [(x + (cx - x) * share, y + (cy - y) * share) for x, y in outline]


def bastion(p: Part) -> None:
    """The armoured wing: a ribbed box under six cast slabs, a ram bar ahead and a split skirt outboard."""
    shoe(p)
    lead, tail = BASTION_LEAD, BASTION_TAIL
    for lo, hi, inset in ((-0.02, -0.004, 0.012), (0.055, 0.07, -0.012)):
        shape = [(lead(0)[0] - 0.03, lead(0)[1]), (lead(1)[0] - 0.03, lead(1)[1]), (tail(1)[0] + inset, tail(1)[1]), (tail(0)[0] + inset, tail(0)[1])]
        p.slab(shape, lo, hi, "slate" if lo > 0 else "ceramic", 0.004, corner=0.01)
    for t in (0.03, 0.265, 0.5, 0.735, 0.97):
        (front, y), (back, _) = lead(t), tail(t)
        p.box(((front + back) / 2, y, 0.026), (front - back - 0.05, 0.012, 0.066), "mech", 0.002)
        p.box((back + 0.008, y, 0.026), (0.014, 0.034, 0.058), "steel", 0.004)
        p.bolts((back, y, 0.044), (back, y, 0.008), AFT, 2, 0.0044, "mech")
        p.box(((front + back) / 2 - 0.04, y, -0.027), (0.36 - t * 0.1, 0.02, 0.016), "steel", 0.004)
    for z in (0.0625, -0.012):
        p.rod((tail(0)[0] - 0.006, tail(0)[1], z), (tail(1)[0] - 0.006, tail(1)[1], z), 0.0075, "steel")
    # Between the ribs, seen from behind: jacks, louvres, relays, pipework.
    bays = [tail(t) for t in (0.1475, 0.3825, 0.6175, 0.8525)]
    for x, y in bays:
        p.box((x + 0.075, y, 0.026), (0.02, 0.1, 0.06), "rubber", 0.002)
    (jx, jy), (lx, ly), (rx, ry), (hx, hy) = bays
    for z in (0.042, 0.012):
        p.lathe((jx + 0.062, jy - 0.016, z), AFT, [(0, 0.0125), (0.04, 0.0125), (0.044, 0.009)], "amber", fillet=0.002)
        p.rod((jx + 0.03, jy - 0.016, z), (jx - 0.004, jy - 0.016, z), 0.0055, "steel")
        p.lathe((jx + 0.062, jy + 0.022, z), AFT, [(0, 0.0115), (0.05, 0.0115)], "mech", fillet=0.002)
    for z in (0.044, 0.032, 0.02, 0.008):
        p.box((lx + 0.034, ly, z), (0.03, 0.078, 0.003), "steel", 0.0008)
    for k, (dy, dz, m) in enumerate(((-0.026, 0.012, "slate"), (0.006, 0.014, "ceramic"), (0.03, 0.01, "slate"), (-0.02, -0.012, "steel"), (0.014, -0.012, "slate"))):
        p.box((rx + 0.05 + 0.004 * (k % 2), ry + dy, 0.026 + dz), (0.03, 0.022, 0.02), m, 0.003)
    for k, z in enumerate((0.044, 0.027, 0.01)):
        p.tube([(hx + 0.064, hy - 0.03, z), (hx + 0.018, hy - 0.024, z), (hx + 0.018, hy + 0.022, z), (hx + 0.064, hy + 0.03, z)], 0.0062, "rubber" if k == 1 else "copper", bend=0.016)
    # Front: five wedge bricks behind a ram bar on collars.
    angle = math.degrees(math.atan2(0.435, -0.32))
    for k in range(5):
        x, y = lead(0.1 + k * 0.2)
        with p.at(at=(x - 0.012, y, 0.026), turn=(angle, 0, 0)):
            p.box((0, -0.012, 0), (0.099, 0.05, 0.094), "paint" if k < 2 else "ceramic", 0.009, taper=(0.96, 0.6), shift=(0, 0.012), segments=3)
            for dx in (-0.034, 0.034):
                p.bolt((dx, -0.0345, 0.0), (0, -1, 0.302), 0.0052, "mech")
    a, b = (0.085, 0.225, 0.026), (-0.265, 0.7, 0.026)
    p.tube([a, b], 0.026, "steel", dome=0.6)
    for t in (0.1, 0.36, 0.62, 0.88):
        x, y = 0.085 - 0.35 * t, 0.225 + 0.475 * t
        p.lathe((x, y, 0.026), (-0.35, 0.475, 0), [(-0.012, 0.0255), (-0.012, 0.032), (0.012, 0.032), (0.012, 0.0255)], "amber", fillet=0.0028, closed=True)
        p.box((x - 0.032, y - 0.022, 0.026), (0.05, 0.03, 0.03), "mech", 0.006)
    slabs: list[tuple[list[P2], str, float]] = [
        ([(-0.045, 0.24), (-0.15, 0.395), (-0.29, 0.395), (-0.265, 0.24)], "paint", 0.132),
        ([(-0.165, 0.41), (-0.265, 0.55), (-0.4, 0.55), (-0.32, 0.41)], "ceramic", 0.124),
        ([(-0.278, 0.565), (-0.33, 0.645), (-0.47, 0.645), (-0.42, 0.565)], "ceramic", 0.116),
        ([(-0.285, 0.24), (-0.31, 0.395), (-0.42, 0.395), (-0.42, 0.24)], "paint", 0.12),
        ([(-0.335, 0.41), (-0.415, 0.55), (-0.55, 0.55), (-0.51, 0.41)], "ceramic", 0.112),
        ([(-0.44, 0.24), (-0.44, 0.395), (-0.56, 0.395), (-0.55, 0.24)], "paint", 0.108),
    ]
    for outline, material, top in slabs:
        p.slab(outline, 0.066, 0.086, "mech", 0.003, corner=0.008)
        p.slab(drawn(outline, 0.05), 0.084, top, material, 0.0085, corner=0.012, segments=3, shrink=0.05, plated=True, worn=0.8)
        for x, y in drawn(outline, 0.302):
            p.bolt((x, y, top), UP, 0.0052, "mech")
    # Skirt: three hung leaves on two rails.
    for z in (-0.03, 0.11):
        p.box((-0.47, 0.686, z), (0.34, 0.016, 0.022), "steel", 0.004)
    for x in (-0.34, -0.46, -0.58):
        p.box((x, 0.668, 0.03), (0.026, 0.04, 0.05), "mech", 0.005)
        p.rod((x, 0.64, 0.066), (x, 0.688, 0.112), 0.007, "steel")
        p.rod((x, 0.64, -0.012), (x, 0.688, -0.03), 0.007, "steel")
    leaves: list[tuple[list[P2], str]] = [
        ([(-0.262, 0.0), (-0.322, 0.142), (-0.386, 0.147), (-0.386, -0.062), (-0.336, -0.062)], "ceramic"),
        ([(-0.397, 0.148), (-0.527, 0.158), (-0.527, -0.07), (-0.397, -0.07)], "ceramic"),
        ([(-0.538, 0.159), (-0.606, 0.164), (-0.668, 0.0), (-0.606, -0.062), (-0.538, -0.062)], "ceramic"),
    ]
    for k, (outline, material) in enumerate(leaves):
        p.slab(outline, 0.692, 0.73, material, 0.0085, plane="xz", corner=0.012, segments=3, holes=[slot((-0.49, 0.105), (-0.434, 0.105), 0.0085)] if k == 1 else [], inner="mech")
        for x, z in drawn(outline, 0.24):
            p.bolt((x, 0.73, z), PORT, 0.0046, "mech")
    p.strip([(-0.49, 0.722, 0.105), (-0.434, 0.722, 0.105)], 0.0055)


def gossamer(p: Part) -> None:
    """The light wing: a pin-jointed lattice with taut gold film between its spars."""
    shoe(p)
    lead = lambda t, z=0.045: (0.03 - 0.39 * t, 0.236 + 0.464 * t, z)  # noqa: E731
    mid = lambda t: (-0.24 - 0.21 * t, 0.236 + 0.464 * t, 0.05)  # noqa: E731
    tail = lambda t: (-0.42 - 0.17 * t, 0.236 + 0.464 * t, 0.045)  # noqa: E731
    # Leading truss: three chords and their webs, a lamp between the forward pair.
    p.rod(lead(0, 0.061), lead(1, 0.055), 0.0052, "ceramic")
    p.rod(lead(0, 0.029), lead(1, 0.035), 0.0052, "ceramic")
    for k in range(9):
        a, b = k / 9, (k + 1) / 9
        p.rod(lead(a, 0.061 if k % 2 else 0.029), lead(b, 0.03 if k % 2 else 0.06), 0.0032, "steel", sides=8)
    p.strip([(0.036, 0.243, 0.045), (-0.35, 0.702, 0.045)], 0.0042)
    p.rod(mid(0), mid(1), 0.0098, "ceramic")
    p.rod(tail(0), tail(1), 0.0084, "ceramic")
    stations = (0.04, 0.29, 0.54, 0.79, 1.0)
    for i, t in enumerate(stations):
        p.rod(lead(t), tail(t), 0.0064, "steel")
        for joint in (mid(t), tail(t)):
            p.lathe(joint, PORT, [(-0.011, 0.0125), (0.011, 0.0125)], "amber" if joint == mid(t) else "mech", fillet=0.0022, sides=20)
        if i + 1 == len(stations):
            break
        n = stations[i + 1]
        for k, (front, back) in enumerate(((lead, mid), (mid, tail))):
            a, b, c, d = (Vector(q) for q in (front(t), front(n), back(n), back(t)))
            middle = (a + b + c + d) / 4
            a, b, c, d = (middle + (q - middle) * 0.86 for q in (a, b, c, d))

            def film(u: float, v: float, a: Vector = a, b: Vector = b, c: Vector = c, d: Vector = d) -> P3:
                q = a.lerp(b, u).lerp(d.lerp(c, u), v)
                return (q.x, q.y, q.z + 0.001 - 0.0065 * math.sin(math.pi * u) * math.sin(math.pi * v))

            p.panel(film, [(0, 0), (0, 1), (1, 1), (1, 0)], "foil" if i > 0 else "paint", thickness=0.0022, grid=(6, 6), bevel=0.0007, segments=1)
            # Tension cords from the frame to the film's corners.
            for q, r in ((a, front(t)), (b, front(n)), (c, back(n)), (d, back(t))):
                p.rod(tuple(q), r, 0.0018, "steel", sides=6)
    # Whisker fin and needle tip.
    p.rod((-0.36, 0.71, 0.045), (-0.66, 0.725, 0.33), 0.0056, "ceramic")
    p.rod((-0.58, 0.71, 0.045), (-0.66, 0.725, 0.33), 0.0046, "steel")
    for t in (0.35, 0.68):
        p.rod((-0.36 - 0.3 * t, 0.71 + 0.015 * t, 0.045 + 0.285 * t), (-0.58 - 0.08 * t, 0.71 + 0.015 * t, 0.045 + 0.285 * t), 0.0032, "steel", sides=8)
    p.slab([(-0.44, 0.098), (-0.625, 0.274), (-0.64, 0.274), (-0.59, 0.098)], 0.7125, 0.717, "foil", 0.0012, plane="xz", corner=0.008)
    p.lathe((-0.67, 0.714, 0.045), FORE, contour([(0, 0.006), (0.05, 0.014), (0.2, 0.0155), (0.3, 0.012), (0.345, 0.0085)], 4), "ceramic", fillet=0, smooth=60)
    p.lamp((-0.324, 0.714, 0.045), FORE, 0.0062, housing="steel")
