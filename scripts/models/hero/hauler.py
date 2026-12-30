"""The Hauler: its hull, legs, three sponsons and three bay tools, in outline units.

Every mount sits where `HAULER_MOUNT` in src/rendering/hangar/hero/haulerHero.ts says.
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
    polar,
    rect,
    rounded,
    section,
    slot,
    spline,
)
from mathutils import Vector
from recess import Recess, furnish, opening
from scout import FLOOR, drawn, leg

HAULER_SCALE = 0.84


def grille(p: Part, x0: float, x1: float, z0: float, z1: float, y: float, count: int, material: str = "slate") -> None:
    """A slotted plate on a port-facing wall at `y`."""
    pitch = (x1 - x0 - 0.016) / count
    p.slab(
        rect(x0, z0, x1, z1), y - 0.004, y + 0.0055, material, 0.0018, plane="xz", corner=0.006,
        holes=[slot((x0 + 0.008 + pitch * (k + 0.5), z0 + 0.013), (x0 + 0.008 + pitch * (k + 0.5), z1 - 0.013), pitch * 0.26) for k in range(count)],
        inner="rubber",
    )


# --- the hull -----------------------------------------------------------------------------


def prong_skin(x: float, v: float) -> P3:
    """One cargo prong's skin, from its outer keel (0) over the crown to its inner keel (1)."""
    t = max(0.0, (x - 0.5) / 0.4)
    half, y, z1 = 0.155 - 0.05 * t * t, 0.69 - 0.045 * t, 0.275 - 0.075 * t
    h = z1 - 0.03
    ring = [
        (-0.1, half * 0.5, 0.03), (0.0, half * 0.8, 0.03), (0.1, half, 0.03 + h * 0.2), (0.3, half, 0.03 + h * 0.66), (0.4, half * 0.62, z1),
        (0.6, -half * 0.62, z1), (0.7, -half, 0.03 + h * 0.66), (0.9, -half, 0.03 + h * 0.2), (1.0, -half * 0.8, 0.03), (1.1, -half * 0.5, 0.03),
    ]

    def raw(at: float) -> tuple[float, float]:
        at = max(-0.1, min(1.1, at))
        for a, b in zip(ring, ring[1:], strict=False):
            if at <= b[0]:
                s = (at - a[0]) / (b[0] - a[0])
                return a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s
        raise ValueError(at)

    spots = [raw(v + 0.032 * k / 3) for k in range(-3, 4)]
    return (x, y + sum(a for a, _ in spots) / 7, sum(b for _, b in spots) / 7)


#: Where the shells are left open: over the engine's feed lines, on the shoulder behind the bridge, and in the pale nose.
FEED_BAY = Recess(prong_skin, (-0.385, 0.41), (-0.2, 0.59), 0.055, fill=1)
SHOULDER_BAY = Recess(prong_skin, (0.315, 0.15), (0.49, 0.275), 0.045, fill=2, light="light")
NOSE_BAY = Recess(prong_skin, (0.58, 0.43), (0.7, 0.57), 0.045, fill=0)
OPEN_BAYS = (FEED_BAY, SHOULDER_BAY, NOSE_BAY)


def prong(p: Part) -> None:
    open_bays = [opening(p, OPEN_BAYS)]
    # The dark spar inside, and a pale keel tray under it.
    p.loft([[(x, y, z) for x, y, z in _shrunk(x)] for x in (-0.47, -0.1, 0.3, 0.6, 0.85)], "mech", cuts=open_bays)
    for a, b, material in ((-0.44, 0.0, "slate"), (0.01, 0.62, "ceramic")):
        rows = [section(x, w, lo, 0.05, y=0.69 - (0.02 if x > 0.55 else 0), crown=1, keel=0.72, waist=0.6, corner=0.012) for x, w, lo in ((a, 0.1, -0.012), (a + 0.03, 0.115, -0.026), (b - 0.05, 0.115, -0.026), (b, 0.1, -0.008))]
        p.loft(rows, material, bevel=0.003, angle=50, plated=True)

    def plates(x0: float, x1: float, shells: tuple[tuple[float, float, str], ...], worn: float = 0.4) -> None:
        for v0, v1, material in shells:
            steps = max(3, round((v1 - v0) * 30))
            p.panel(prong_skin, [(x0, v0), (x1, v0), (x1, v1), (x0, v1)], material, thickness=0.011, grid=(max(2, round((x1 - x0) / 0.09)), steps), gap=0.0012, bevel=0.0022, cuts=open_bays, worn=worn)

    # Crew colour from the engine to the pale nose, the amber bumper ahead of it.
    plates(-0.46, -0.1415, ((0.0, 1.0, "paint"),))
    plates(-0.1385, 0.2785, ((0.0, 0.3165, "paint"), (0.3185, 0.6815, "paint"), (0.6835, 1.0, "paint")))
    plates(0.2815, 0.5335, ((0.0, 0.3165, "paint"), (0.3185, 0.6815, "paint"), (0.6835, 1.0, "slate")))
    plates(0.5365, 0.7535, ((0.0, 1.0, "ceramic"),), 0.6)
    plates(0.7565, 0.862, ((0.0, 1.0, "amber"),), 1.0)
    # Bumper: a cast nose with three lamps let into it.
    p.slab(rounded(rect(0.545, 0.05, 0.74, 0.17), 0.026), 0.856, 0.91, "steel", 0.011, plane="yz", segments=3)
    p.slab(rounded(rect(0.56, 0.082, 0.725, 0.146), 0.02), 0.9, 0.917, "slate", 0.004, plane="yz")
    for y in (0.592, 0.6425, 0.693):
        p.lamp((0.9145, y, 0.114), FORE, 0.0155, light="lamp", housing="steel")
    # Inner rail that grips cargo, its guide light sunk between two lips.
    for z in (0.145, 0.098):
        p.slab(rounded([(0.38, z - 0.014), (0.4, z + 0.014), (0.71, z + 0.014), (0.73, z - 0.014)], 0.006), 0.508, 0.54, "steel", 0.004, plane="xz")
    p.box((0.555, 0.532, 0.1215), (0.33, 0.012, 0.03), "mech", 0.002)
    p.strip([(0.41, 0.521, 0.1215), (0.69, 0.521, 0.1215)], 0.0065)
    for x in (0.43, 0.55, 0.67):
        p.box((x, 0.52, 0.1215), (0.022, 0.034, 0.088), "slate", 0.004)
        p.bolt((x, 0.503, 0.1215), (0, -1, 0), 0.0055)
    # Outer flank: two lines on clamps, one grille, and one door.
    p.tube(spline([(-0.12, 0.838, 0.05), (0.12, 0.848, 0.047), (0.4, 0.846, 0.05), (0.62, 0.818, 0.056)], 4), 0.011, "copper", bend=0)
    p.tube(spline([(-0.12, 0.83, 0.026), (0.2, 0.838, 0.022), (0.56, 0.818, 0.028)], 4), 0.0085, "rubber", bend=0)
    for x in (0.0, 0.2, 0.4, 0.58):
        p.box((x, 0.838 if x < 0.5 else 0.818, 0.037), (0.022, 0.034, 0.056), "steel", 0.005)
    grille(p, -0.03, 0.075, 0.108, 0.166, 0.8455, 6)
    for bay in OPEN_BAYS:
        furnish(p, bay, 1.35)
    top = lifted(prong_skin, 0.0025)
    for (x0, x1, v0, v1), material in (((0.36, 0.46, 0.44, 0.56), "paint"),):
        p.panel(top, [(x0, v0), (x1, v0), (x1, v1), (x0, v1)], material, thickness=0.007, grid=(3, 4), bevel=0.0022, worn=0.7)
        for x, v in ((x0 + 0.012, v0 + 0.016), (x1 - 0.012, v0 + 0.016), (x1 - 0.012, v1 - 0.016), (x0 + 0.012, v1 - 0.016)):
            p.bolt(lifted(prong_skin, 0.0018)(x, v), UP, 0.0036)
    # The middle scale: a walkway down the crown, trim at the cab end, a filler and two vents.
    def patch(x0: float, x1: float, v0: float, v1: float, material: str, lift: float = 0.0014) -> None:
        p.panel(lifted(prong_skin, lift), [(x0, v0), (x1, v0), (x1, v1), (x0, v1)], material, thickness=0.005, grid=(max(2, round((x1 - x0) / 0.06)), 3), bevel=0.0012)

    patch(-0.12, 0.05, 0.455, 0.545, "slate")
    patch(-0.12, 0.262, 0.332, 0.344, "slate")
    patch(0.3, 0.52, 0.3, 0.309, "amber")
    patch(0.72, 0.742, 0.33, 0.67, "slate")
    for x, v, r in ((0.225, 0.4, 0.02), (0.56, 0.36, 0.011), (0.56, 0.64, 0.011)):
        at = Vector(prong_skin(x, v))
        out = Vector(lifted(prong_skin, 0.01)(x, v)) - at
        p.lathe(tuple(at), tuple(out), [(-0.003, r * 1.3), (0.0036, r * 1.3), (0.0036, r), (0.001, r * 0.92), (0.0044, r * 0.86), (0.0056, r * 0.3)], ["steel", "steel", "rubber", "rubber", "amber" if r > 0.015 else "mech", "mech"], fillet=[0, 0.001, 0, 0, 0.001, 0], split=1)
    # Shoulder lamp in its channel, two tie-downs, and the gun's cradle.
    run = [lifted(prong_skin, 0.0)(x, 0.4) for x in (0.31, 0.5)]
    p.tube(run, 0.0112, "mech", sides=12)
    p.strip([(x, y + 0.0035, z + 0.0085) for x, y, z in run], 0.0058)
    for x in (-0.02, 0.32):
        p.ring((x, 0.6, 0.272), FORE, 0.019, 0.0052, "steel")
        p.box((x, 0.6, 0.27), (0.026, 0.05, 0.012), "mech", 0.003)
    p.slab(rounded(rect(0.08, 0.625, 0.24, 0.755), 0.014), 0.268, 0.29, "steel", 0.005)
    for y in (0.64, 0.74):
        p.bolts((0.1, y, 0.289), (0.22, y, 0.289), UP, 4, 0.0058)


def _shrunk(x: float) -> list[P3]:
    ring = [Vector(prong_skin(x, v / 24)) for v in range(25)]
    middle = sum(ring, Vector()) / len(ring)
    return [tuple(middle + (q - middle) * 0.945) for q in ring]


def shoulder(p: Part) -> None:
    """
    The deck that makes one machine of cab and prongs: a wing box as deep as the prongs, two broad
    painted plates over it, and a brow with a sloped face ahead of them. The bay tool sits in the
    notch between the two brows.
    """
    p.slab([(-0.51, 0.31), (-0.09, 0.31), (0.05, 0.225), (0.3, 0.225), (0.3, 0.56), (-0.51, 0.56)], 0.02, 0.205, "mech", 0.006)
    after = [(-0.5, 0.318), (-0.135, 0.318), (-0.135, 0.556), (-0.5, 0.556)]
    before = [(-0.123, 0.318), (-0.09, 0.318), (0.045, 0.238), (0.178, 0.238), (0.178, 0.556), (-0.123, 0.556)]
    louvre = rounded(rect(-0.452, 0.376, -0.372, 0.5), 0.012)
    p.slab(after, 0.198, 0.236, "paint", 0.009, corner=0.014, segments=3, plated=True, worn=0.6, holes=[louvre], inner="mech")
    p.slab(before, 0.198, 0.236, "paint", 0.009, corner=0.014, segments=3, plated=True, worn=0.6)
    p.slab(louvre, 0.18, 0.216, "rubber", 0.001)
    for k in range(4):
        with p.at(at=(-0.439 + 0.018 * k, 0.438, 0.219), turn=(0, -28, 0)):
            p.box((0, 0, 0), (0.0055, 0.112, 0.02), "steel", 0.0012)
    # The brow: one cast block, its face sloped down to a steel lip with a lamp let into it.
    brow = [(0.19, 0.035), (0.19, 0.236), (0.262, 0.236), (0.362, 0.165), (0.378, 0.075), (0.34, 0.035)]
    p.slab(brow, 0.238, 0.552, "paint", 0.012, plane="xz", corner=0.012, segments=3, plated=True, worn=0.9)
    p.slab(rounded(rect(0.262, 0.05, 0.528, 0.092), 0.012), 0.366, 0.394, "steel", 0.006, plane="yz")
    p.lamp((0.37, 0.395, 0.122), FORE, 0.02, light="lamp", housing="steel")
    # The brow's side over the notch: a framed service hatch, the hoses that feed the bay, and a work lamp that lights them.
    inboard = (0, -1, 0)
    p.slab(rounded(rect(0.206, 0.112, 0.312, 0.2), 0.01), 0.2325, 0.24, "ceramic", 0.002, plane="xz", holes=[rounded(rect(0.216, 0.122, 0.302, 0.19), 0.006)], inner="mech")
    for k in range(3):
        with p.at(at=(0.259, 0.2355, 0.138 + 0.018 * k), turn=(28, 0, 0)):
            p.box((0, 0, 0), (0.08, 0.013, 0.003), "steel", 0)
    for z, material in ((0.09, "copper"), (0.074, "rubber")):
        p.tube([(0.2, 0.232, z), (0.325, 0.232, z), (0.35, 0.246, z - 0.012)], 0.0052, material)
    for x in (0.232, 0.292):
        p.box((x, 0.2325, 0.082), (0.01, 0.014, 0.036), "steel", 0.0012)
    p.lamp((0.262, 0.234, 0.218), (0, -0.8, -0.6), 0.013, light="lamp", housing="steel")
    # And the wing box's own cheek behind it, down to the cab.
    p.slab(rounded(rect(0.078, 0.05, 0.18, 0.16), 0.01), 0.219, 0.2265, "ceramic", 0.002, plane="xz", holes=[slot((x, 0.075), (x, 0.135), 0.008) for x in (0.1, 0.129, 0.158)], inner="rubber")
    # Two clamps over each joint with a prong.
    for x in (-0.31, 0.03):
        p.slab(rounded(rect(x - 0.028, 0.528, x + 0.028, 0.602), 0.01), 0.232, 0.252, "steel", 0.005)
        for y in (0.542, 0.588):
            p.bolt((x, y, 0.252), UP, 0.0065)
    for x, y in ((-0.482, 0.338), (-0.482, 0.538), (-0.155, 0.338), (-0.155, 0.538), (-0.103, 0.338), (-0.103, 0.538), (0.158, 0.258), (0.158, 0.538)):
        p.bolt((x, y, 0.236), UP, 0.0056)


def outrigger(p: Part) -> None:
    """The sponson's shoe on a prong's flank, and the engine's bulkhead."""
    p.slab(rounded(rect(-0.52, 0.055, -0.08, 0.185), 0.018), 0.82, 0.87, "steel", 0.007, plane="xz", holes=[circle((x, 0.12), 0.024, 20) for x in (-0.42, -0.18)] + [slot((-0.335, 0.12), (-0.265, 0.12), 0.022)], inner="rubber")
    for x in (-0.42, -0.18):
        p.lathe((x, 0.866, 0.12), PORT, [(0, 0.024), (0, 0.035), (0.0105, 0.035), (0.0105, 0.024)], "mech", fillet=0.0024, closed=True)
    for z in (0.168, 0.072):
        p.bolts((-0.495, 0.87, z), (-0.105, 0.87, z), PORT, 7, 0.0055)
    p.box((-0.53, 0.8, 0.13), (0.15, 0.2, 0.2), "slate", 0.026, segments=3)
    p.lathe((-0.6, 0.85, 0.13), AFT, [(0, 0.124), (0.02, 0.126), (0.027, 0.117), (0.027, 0.086), (0.008, 0.08)], ["slate", "steel", "steel", "mech", "rubber"], fillet=0.0032)
    p.bolt_ring((-0.626, 0.85, 0.13), AFT, 0.1, 12, 0.0058, "mech")
    p.box((-0.52, 0.76, 0.236), (0.08, 0.06, 0.03), "slate", 0.006)
    p.box((-0.55, 0.83, 0.236), (0.05, 0.05, 0.022), "steel", 0.005)


#: The cab's glass from its brow to its sill: half width, foot, crown and how far in the crown starts.
CAB = ((-0.11, 0.2, 0.18, 0.336, 0.7), (-0.03, 0.182, 0.175, 0.308, 0.69), (0.04, 0.152, 0.165, 0.252, 0.67), (0.09, 0.112, 0.155, 0.19, 0.68))


def pane(x: float, grow: float) -> list[P3]:
    half, z0, z1, crown = fair(CAB, x)
    return section(x, half + grow, z0 - grow, z1 + grow, crown=crown, keel=1, waist=0.4, corner=0.016)


def canopy(p: Part) -> None:
    """The wrap of glass on its own: the cabin shows through it."""
    rows = []
    for k in range(17):
        ring = pane(-0.11 + 0.0125 * k, 0.0)
        # From the port foot over the crown to the starboard one: nothing under it, and no back.
        rows.append(ring[3:-3])
    # The front pane drops straight to the sill.
    rows.append([(0.0915, y, min(z, 0.158)) for _, y, z in rows[-1]])
    p.loft(rows, "glass", closed=False, smooth=60, split=0.05)


def well(p: Part) -> bpy.types.Object:
    """The tool that opens the hull under the cab's glass and back into the shell behind it."""

    def carve(tool: Part) -> None:
        # Back to the bulkhead inside the shell, whose walls stand on; then forward under the glass.
        rows = []
        for x, half, top in ((-0.24, 0.184, 0.326), (-0.112, 0.188, 0.33), (-0.1, 0.188, 0.4), (-0.03, 0.173, 0.4), (0.04, 0.143, 0.4), (0.09, 0.106, 0.4)):
            rows.append([(x, half, min(top, 0.255)), (x, half, 0.046), (x, -half, 0.046), (x, -half, min(top, 0.255)), (x, -half * 0.68, top), (x, half * 0.68, top)])
        tool.loft(rows, "mech")

    return p.cutter(carve)


def bridge(p: Part) -> None:
    """A raised cab: a painted shell, a wrap of framed glass and a brow of lamps."""
    shell = [section(x, w, 0.18, z, crown=0.72, keel=1, waist=0.5, corner=0.028) for x, w, z in ((-0.275, 0.2, 0.3), (-0.25, 0.218, 0.335), (-0.105, 0.214, 0.346))]
    p.loft(shell, "paint", bevel=0.007, angle=50, segments=3, split=0.06, plated=True, worn=0.6, cuts=[well(p)])

    for x, w, m in ((-0.098, 0.02, "paint"), (0.052, 0.011, "slate"), (0.08, 0.014, "paint")):
        around = [pane(x - w / 2, 0.0), pane(x - w / 2, 0.0068), pane(x + w / 2, 0.0068), pane(x + w / 2, 0.0)]
        # Run over the cab from sill to sill, or its ends would close the cab off.
        p.loft([list(corners) for corners in zip(*around, strict=True)], m, bevel=0.0018, angle=40)
    for y in (-0.94, 0.0, 0.94):
        line = []
        for k in range(8):
            half, _, z1, crown = fair(CAB, -0.1 + k * 0.0265)
            line.append((-0.1 + k * 0.0265, y * half * crown, z1 + 0.0015))
        p.tube(line, 0.0056, "slate", bend=0)
    # The brow, its lamps sunk in one housing.
    p.slab(rounded(rect(-0.135, 0.342, 0.135, 0.368), 0.01), -0.115, -0.084, "slate", 0.0045, plane="yz")
    for y in (-0.1, -0.0335, 0.0335, 0.1):
        p.lamp((-0.0815, y, 0.355), FORE, 0.0085, light="lamp", housing="steel")
    p.slab(rounded(rect(-0.225, -0.062, -0.145, 0.062), 0.012), 0.338, 0.3525, "amber", 0.0035)
    for x, y in ((-0.213, -0.05), (-0.213, 0.05), (-0.157, 0.05), (-0.157, -0.05)):
        p.bolt((x, y, 0.3525), UP, 0.0036)
    p.tube([(-0.198, 0, 0.3565), (-0.172, 0, 0.3565)], 0.0045, "steel")
    p.lathe((-0.24, 0.12, 0.325), UP, [(0, 0.014), (0.014, 0.011)], "mech", fillet=0.002)
    p.tube([(-0.24, 0.12, 0.33), (-0.29, 0.13, 0.525)], lambda t: 0.0056 - 0.002 * t, "steel")
    p.lamp((-0.2905, 0.13, 0.526), UP, 0.0068, light="lamp", housing="mech")
    p.lathe((-0.2, -0.12, 0.33), UP, contour([(0, 0.044), (0.014, 0.046), (0.03, 0.036), (0.041, 0.018), (0.044, 0.0)], 4), "ceramic", fillet=0, smooth=60)
    p.lathe((-0.2, -0.12, 0.325), UP, [(0, 0.05), (0.01, 0.05)], "slate", fillet=0.002)
    for _ in p.pair():
        grille(p, -0.23, -0.125, 0.225, 0.285, 0.2145, 6)
        p.box((-0.01, 0.17, 0.165), (0.19, 0.05, 0.04), "slate", 0.012, cuts=[well(p)])


def cargo(p: Part) -> None:
    """The open deck: tie rails and three latched containers under straps."""
    p.box((-0.5, 0, 0.185), (0.42, 0.56, 0.03), "mech", 0.006)
    for _ in p.pair():
        p.slab(rounded([(-0.72, 0.17), (-0.72, 0.245), (-0.7, 0.268), (-0.3, 0.268), (-0.28, 0.245), (-0.28, 0.17)], 0.01), 0.272, 0.308, "paint", 0.006, plane="xz", holes=[slot((x - 0.022, 0.222), (x + 0.022, 0.222), 0.013) for x in (-0.62, -0.5, -0.38)], inner="mech")
    for k, y in enumerate((-0.182, 0.0, 0.182)):
        body = "slate"
        p.slab(rounded(rect(y - 0.079, 0.2, y + 0.079, 0.325), 0.014), -0.68, -0.32, body, 0.007, plane="yz")
        # Lid: a raised pressing with a colour tab, and corner castings.
        p.slab(rounded(rect(-0.665, y - 0.06, -0.335, y + 0.06), 0.014), 0.322, 0.3325, body, 0.004, plated=True, worn=0.9, holes=[rounded(rect(-0.485, y - 0.038, -0.405, y + 0.038), 0.01)], inner="mech")
        p.slab(rounded(rect(-0.479, y - 0.032, -0.411, y + 0.032), 0.008), 0.322, 0.3285, "amber" if k == 1 else "paint", 0.0022)
        for x in (-0.673, -0.327):
            for dy in (-0.068, 0.068):
                p.box((x, y + dy, 0.315), (0.03, 0.026, 0.028), "steel", 0.005)
        for x in (-0.59, -0.38):
            p.slab(
                [(y - 0.085, 0.2), (y - 0.085, 0.318), (y - 0.07, 0.337), (y + 0.07, 0.337), (y + 0.085, 0.318), (y + 0.085, 0.2), (y + 0.079, 0.2), (y + 0.079, 0.314), (y + 0.066, 0.331), (y - 0.066, 0.331), (y - 0.079, 0.314), (y - 0.079, 0.2)],
                x - 0.0085, x + 0.0085, "rubber", 0.001, plane="yz",
            )
            p.box((x, y + 0.045, 0.3385), (0.026, 0.032, 0.008), "steel", 0.0022)


def core(p: Part) -> None:
    p.loft([section(x, w, lo, hi, crown=0.94, keel=0.8, corner=0.02) for x, w, lo, hi in ((-0.77, 0.26, -0.02, 0.16), (-0.7, 0.32, -0.05, 0.19), (-0.16, 0.33, -0.05, 0.19), (0.0, 0.24, -0.03, 0.17), (0.08, 0.14, 0.0, 0.13))], "mech", cuts=[well(p)])
    for material, rows in (
        ("ceramic", ((-0.69, 0.2, -0.1), (-0.65, 0.255, -0.118), (-0.42, 0.27, -0.12))),
        ("ceramic", ((-0.408, 0.27, -0.12), (-0.18, 0.262, -0.12))),
        ("ceramic", ((-0.168, 0.258, -0.12), (-0.06, 0.2, -0.1), (0.03, 0.14, -0.07))),
    ):
        p.loft([section(x, w, lo, -0.02, crown=1, keel=0.78, corner=0.02) for x, w, lo in rows], material, bevel=0.004, angle=50, plated=True)
    for _ in p.pair():
        # The armoured flank aft of the wing box, which covers the rest.
        p.slab([(-0.735, 0.0), (-0.723, 0.176), (-0.537, 0.176), (-0.525, 0.0)], 0.325, 0.3622, "paint", 0.0075, plane="xz", corner=0.018, segments=3, plated=True, worn=0.7)
        grille(p, -0.69, -0.57, 0.045, 0.128, 0.3625, 7)
        prong(p)
        shoulder(p)
        outrigger(p)
        # Stern plate: rig sockets, a stern lamp and an umbilical.
        for y in (0.1, 0.2):
            p.lathe((-0.786, y, 0.17), AFT, [(0, 0.016), (0, 0.026), (0.0085, 0.026), (0.0085, 0.016)], "steel", fillet=0.002, closed=True)
            p.lathe((-0.786, y, 0.17), AFT, [(0, 0.016), (0.001, 0.016)], "rubber", fillet=0)
        p.lamp((-0.7925, 0.25, 0.12), AFT, 0.0125, light="lamp", housing="steel")
        p.rod((-0.785, 0.25, 0.2), (-0.803, 0.25, 0.2), 0.012, "copper")
    cargo(p)
    bridge(p)
    p.box((0.11, 0, 0.075), (0.06, 0.32, 0.12), "steel", 0.014, segments=3)
    # The sill under the glass runs from brow to brow, over the bay's back wall.
    p.slab([(0.1, 0.12), (0.1, 0.182), (0.13, 0.206), (0.165, 0.206), (0.165, 0.12)], -0.244, 0.244, "paint", 0.008, plane="xz", segments=3, plated=True, worn=0.9)
    for z in (0.112, 0.038):
        p.bolts((0.14, -0.13, z), (0.14, 0.13, z), FORE, 6, 0.0055, "mech")
    p.slab(rounded(rect(-0.28, 0.075, 0.28, 0.245), 0.022), -0.789, -0.757, "slate", 0.006, plane="yz")


def gear(p: Part) -> None:
    for _ in p.pair():
        leg(p, (0.44, 0.69, -0.02), (0.48, 0.72), FLOOR / HAULER_SCALE, 1.35)
        leg(p, (-0.44, 0.6, 0.0), (-0.48, 0.66), FLOOR / HAULER_SCALE, 1.35)


# --- the sponsons -------------------------------------------------------------------------


def pod_shoe(p: Part) -> None:
    p.slab(rounded(rect(-0.2, -0.06, 0.2, 0.06), 0.016), -0.008, 0.016, "steel", 0.005, plane="xz")
    for x in (-0.12, 0.12):
        p.rod((x, -0.055, 0), (x, 0.0, 0), 0.017, "steel")
        p.lathe((x, -0.045, 0), PORT, [(-0.005, 0.0215), (0.005, 0.0215)], "copper", fillet=0.002)


def survey(p: Part) -> None:
    """A smooth pod in three shells over a dark core, with a sunk lamp line and one grille."""
    pod_shoe(p)
    shape = ((-0.31, 0.05, 0.05), (-0.27, 0.078, 0.078), (-0.2, 0.094, 0.095), (-0.05, 0.1, 0.102), (0.1, 0.097, 0.098), (0.19, 0.086, 0.083), (0.265, 0.06, 0.05), (0.322, 0.028, 0.014))

    def ring(x: float, sink: float = 0) -> list[P3]:
        half, high = fair(shape, x)
        return section(x, half - sink, -half + sink, high - sink, y=0.115, crown=0.56, keel=0.56, waist=0.46, corner=0.034)

    p.loft([ring(-0.3 + 0.06 * k, 0.005) for k in range(11)], "mech", smooth=60)

    def shell(x0: float, x1: float, steps: int, crown: str, flank: str) -> None:
        across = len(ring(0))
        pick = lambda _i, k: crown if across * 0.31 <= k < across * 0.56 else flank  # noqa: E731
        p.loft([ring(x0 + (x1 - x0) * k / steps) for k in range(steps + 1)], pick, bevel=0.0032, angle=50, smooth=60, plated=True, worn=0.5)

    shell(-0.305, -0.0895, 4, "ceramic", "ceramic")
    shell(-0.0865, 0.1505, 4, "ceramic", "ceramic")
    shell(0.1535, 0.318, 5, "ceramic", "ceramic")
    p.lathe((0.312, 0.115, -0.006), FORE, [(0, 0.024), (0.014, 0.02), (0.018, 0.0155)], ["slate", "steel", "steel"], fillet=0.002)
    p.lamp((0.33, 0.115, -0.006), FORE, 0.0108, housing="mech")
    p.lathe((-0.3, 0.115, 0), AFT, [(0, 0.044), (0.016, 0.04), (0.022, 0.024)], ["mech", "steel", "steel"], fillet=0.003)
    p.slab(rounded(rect(-0.022, 0.082, 0.1, 0.148), 0.012), 0.092, 0.1055, "slate", 0.0028, holes=[slot((x, 0.098), (x, 0.132), 0.0045) for x in (-0.002, 0.018, 0.038, 0.058, 0.078)], inner="rubber")
    p.slab(rounded(rect(-0.2, 0.085, -0.12, 0.145), 0.012), 0.093, 0.1035, "ceramic", 0.0028)
    for x, y in ((-0.19, 0.095), (-0.19, 0.135), (-0.13, 0.135), (-0.13, 0.095)):
        p.bolt((x, y, 0.1035), UP, 0.0034)
    run = [(-0.2, 0.2075, 0.026), (-0.05, 0.2145, 0.028), (0.11, 0.2105, 0.027)]
    p.tube(run, 0.0112, "mech", sides=12, bend=0.05)
    p.strip([(x, y + 0.0078, z + 0.002) for x, y, z in run], 0.0055, bend=0.05)
    p.tube(spline([(-0.25, 0.186, -0.056), (0, 0.202, -0.07), (0.18, 0.19, -0.056)], 5), 0.0095, "copper", bend=0)
    for x in (-0.15, 0.08):
        p.box((x, 0.195, -0.063), (0.02, 0.03, 0.032), "steel", 0.005)


def bastion(p: Part) -> None:
    """An armoured pod: rams and louvres showing in a ribbed frame, under slabs, skirt and ram."""
    pod_shoe(p)
    p.box((-0.03, 0.09, -0.012), (0.5, 0.12, 0.14), "rubber", 0.01)
    for z in (-0.105, 0.075):
        p.box((-0.02, 0.1, z), (0.56, 0.2, 0.022), "slate" if z > 0 else "ceramic", 0.006)
        p.rod((-0.3, 0.205, z), (0.25, 0.205, z), 0.009, "steel")
    for x in (-0.27, -0.15, -0.03, 0.09, 0.21):
        p.box((x, 0.1, -0.014), (0.018, 0.208, 0.18), "mech", 0.004)
    grille(p, -0.14, -0.04, -0.064, 0.036, 0.152, 6)
    grille(p, 0.1, 0.2, -0.064, 0.036, 0.152, 6)
    for z in (0.03, -0.05):
        p.lathe((-0.285, 0.05, z), AFT, [(0, 0.018), (0.06, 0.018), (0.066, 0.0125)], "amber", fillet=0.003)
        p.rod((-0.33, 0.05, z), (-0.386, 0.05, z), 0.0095, "steel")
        p.lathe((-0.378, 0.05, z), AFT, [(0, 0.0145), (0.014, 0.0145)], "mech", fillet=0.0025)
    for y, z, m in ((0.12, 0.03, "slate"), (0.165, 0.035, "steel"), (0.14, -0.035, "ceramic")):
        p.box((-0.295, y, z), (0.03, 0.036, 0.05), m, 0.005)
    # Three cast slabs on gaskets, stepped in height, with clamps across the joints and a feed between.
    for x, half, top, material in ((-0.205, 0.084, 0.134, "paint"), (-0.02, 0.086, 0.152, "ceramic"), (0.163, 0.082, 0.138, "ceramic")):
        cut = 0.03
        plate = [(x - half, 0.0 + cut), (x - half + cut, -0.012), (x + half - cut, -0.012), (x + half, 0.0 + cut), (x + half, 0.172), (x + half - cut, 0.202), (x - half + cut, 0.202), (x - half, 0.172)]
        p.slab(plate, 0.084, 0.106, "mech", 0.003, corner=0.006)
        hatch = [rounded(rect(-0.062, 0.048, 0.022, 0.142), 0.012)] if material == "ceramic" and x < 0 else []
        p.slab(drawn(plate, 0.05), 0.104, top, material, 0.0075, corner=0.008, segments=3, shrink=0.07, plated=True, worn=0.9, holes=hatch, inner="mech")
        for q in drawn(plate, 0.24)[::2]:
            p.bolt((q[0], q[1], top), UP, 0.0062, "mech")
    # The middle slab's service hatch: a sunk lid on two hinges with a pull and a lamp beside it.
    p.slab(rounded(rect(-0.056, 0.054, 0.016, 0.136), 0.009), 0.12, 0.143, "paint", 0.003, plated=True, worn=0.9)
    for y in (0.074, 0.116):
        p.rod((-0.063, y - 0.009, 0.147), (-0.063, y + 0.009, 0.147), 0.0052, "steel")
    p.tube([(0.006, 0.076, 0.142), (0.006, 0.076, 0.153), (0.006, 0.114, 0.153), (0.006, 0.114, 0.142)], 0.0034, "amber", bend=0.004)
    # The fore slab breathes: a louvred insert and a lifting eye.
    p.slab(
        rounded(rect(0.118, 0.066, 0.196, 0.132), 0.008), 0.134, 0.1435, "slate", 0.0026,
        holes=[slot((x, 0.08), (x, 0.118), 0.0042) for x in (0.131, 0.1455, 0.16, 0.1745)] , inner="rubber",
    )
    p.slab(rounded(rect(-0.244, 0.07, -0.166, 0.12), 0.007), 0.13, 0.1375, "slate", 0.0024)
    p.box((-0.205, 0.095, 0.1385), (0.052, 0.013, 0.005), "amber", 0.0015)
    for x in (-0.113, 0.074):
        for y in (0.034, 0.158):
            p.box((x, y, 0.128), (0.05, 0.022, 0.012), "steel", 0.0035)
            for dx in (-0.016, 0.016):
                p.bolt((x + dx, y, 0.134), UP, 0.0042, "mech")
        p.tube([(x, 0.052, 0.1), (x, 0.062, 0.117), (x, 0.13, 0.117), (x, 0.14, 0.1)], 0.0068, "copper", bend=0.01)
    leaves: list[tuple[list[P2], str]] = [
        ([(-0.325, -0.01), (-0.285, 0.125), (-0.135, 0.132), (-0.135, -0.12), (-0.27, -0.12)], "ceramic"),
        ([(-0.122, 0.133), (0.058, 0.142), (0.058, -0.12), (-0.122, -0.12)], "paint"),
        ([(0.071, 0.143), (0.2, 0.148), (0.295, 0.05), (0.255, -0.112), (0.071, -0.118)], "ceramic"),
    ]
    for x in (-0.22, -0.03, 0.15):
        for z in (0.06, -0.075):
            p.box((x, 0.22, z), (0.034, 0.04, 0.026), "mech", 0.005)
    for k, (outline, material) in enumerate(leaves):
        holes = [slot((-0.075, 0.05), (0.011, 0.05), 0.0125)] if k == 1 else []
        p.slab(outline, 0.236, 0.272, material, 0.0095, plane="xz", corner=0.016, segments=3, holes=holes, inner="mech", plated=True, worn=0.8)
        for x, z in drawn(outline, 0.24):
            p.bolt((x, 0.272, z), PORT, 0.0055, "mech")
    p.strip([(-0.075, 0.26, 0.05), (0.011, 0.26, 0.05)], 0.0078)
    # Bow: three stepped wedge bricks, each keyed to its neighbour, and a ram bar on struts.
    p.box((0.265, 0.1, -0.008), (0.03, 0.2, 0.19), "steel", 0.008)
    for k, y in enumerate((0.034, 0.1, 0.166)):
        wedge = [(0.28, -0.08), (0.28, 0.079), (0.312, 0.077), (0.354, 0.034), (0.372, -0.012), (0.372, -0.052), (0.346, -0.08)]
        p.slab(wedge, y - 0.0285, y + 0.0285, "paint" if k == 1 else "ceramic", 0.0062, plane="xz", corner=0.007, segments=3, plated=True, worn=1.0)
        with p.at(at=(0.334, y, 0.0555), turn=(0, 45.7, 0)):
            p.slab(rounded(rect(-0.019, -0.016, 0.019, 0.016), 0.005), -0.004, 0.0035, "slate", 0.0015)
            for d in (-0.0105, 0.0105):
                p.bolt((d, 0, 0.0035), UP, 0.0044, "steel")
        p.box((0.392, y, -0.02), (0.07, 0.024, 0.03), "mech", 0.006)
    for y in (0.067, 0.133):
        p.box((0.318, y, 0.0), (0.06, 0.012, 0.11), "rubber", 0.002)
    p.tube([(0.43, -0.012, -0.02), (0.43, 0.212, -0.02)], 0.026, "steel", dome=0.6)
    for y in (0.022, 0.1, 0.178):
        p.lathe((0.43, y, -0.02), PORT, [(-0.011, 0.0255), (-0.011, 0.032), (0.011, 0.032), (0.011, 0.0255)], "amber", fillet=0.0028, closed=True)


def gossamer(p: Part) -> None:
    """A bare space frame round three foil spheres."""
    pod_shoe(p)
    nodes = (-0.28, -0.14, 0.0, 0.14, 0.28)

    def chord(x: float, k: int) -> P3:
        pinch = 1 - 0.75 * (abs(x) / 0.28) ** 3
        near, far = 0.02 + 0.02 * (1 - pinch), 0.21 * pinch + 0.05 * (1 - pinch)
        return ((x, near, 0.085 * pinch), (x, far, 0.055 * pinch), (x, far, -0.06 * pinch), (x, near, -0.085 * pinch))[k % 4]

    for i, x in enumerate(nodes):
        for k in range(4):
            p.rod(chord(x, k), chord(x, k + 1), 0.0074, "steel")
            p.lathe(chord(x, k), FORE, [(-0.012, 0.0125), (0.012, 0.0125)], "mech", fillet=0.003, sides=12)
            if i + 1 < len(nodes):
                p.rod(chord(x, k), chord(nodes[i + 1], k), 0.0092, "ceramic")
                p.rod(chord(x, k), chord(nodes[i + 1], k + 1), 0.0044, "steel")
    for x, r in ((-0.15, 0.058), (0.0, 0.066), (0.15, 0.058)):
        ball = [(r - r * math.cos(math.pi * k / 14), r * math.sin(math.pi * k / 14)) for k in range(15)]
        p.lathe((x - r, 0.115, 0), FORE, ball, "foil", fillet=0, smooth=80)
        p.lathe((x, 0.115, 0), FORE, [(-0.005, r - 0.002), (-0.005, r + 0.0045), (0.005, r + 0.0045), (0.005, r - 0.002)], "amber", fillet=0.0016, closed=True)
        for a in (55, 125, 235, 305):
            y, z = 0.115 + (r + 0.002) * math.cos(math.radians(a)), (r + 0.002) * math.sin(math.radians(a))
            p.rod((x, y, z), chord(x, {55: 1, 125: 0, 235: 3, 305: 2}[a]), 0.0036, "steel")
    p.tube([(-0.3, 0.05, 0), (0.28, 0.05, 0)], 0.008, "copper")

    p.tube([(0.28, 0.05, 0), (0.42, 0.07, 0.03)], lambda t: 0.0062 - 0.002 * t, "steel")
    p.lamp((0.421, 0.0702, 0.0302), (0.95, 0.14, 0.2), 0.0085, housing="mech")


# --- the bay tools ------------------------------------------------------------------------


def tool_plate(p: Part) -> None:
    p.slab(rounded(rect(-0.17, 0.0, 0.17, 0.15), 0.018), 0.14, 0.178, "steel", 0.006, plane="yz")
    p.bolts((0.178, -0.145, 0.13), (0.178, 0.145, 0.13), FORE, 5, 0.0055, "mech")


def coupling(p: Part) -> None:
    """Boost Coupling: two foil tanks yoked to a flared docking collar with six latches."""
    tool_plate(p)
    for _ in p.pair():
        p.lathe((0.18, 0.115, 0.085), FORE, contour([(0, 0.03), (0.012, 0.062), (0.05, 0.083), (0.17, 0.086), (0.29, 0.083), (0.33, 0.062), (0.345, 0.03)], 4), "foil", fillet=0, smooth=70)
        for x in (0.24, 0.35, 0.46):
            p.lathe((x, 0.115, 0.085), FORE, [(-0.009, 0.083), (-0.009, 0.092), (0.009, 0.092), (0.009, 0.083)], "steel", fillet=0.0024, closed=True)
        p.tube([(0.515, 0.115, 0.085), (0.555, 0.112, 0.092), (0.62, 0.065, 0.092)], 0.0165, "copper", bend=0.03)
        p.tube([(0.2, 0.2, 0.05), (0.66, 0.115, 0.05)], 0.0115, "steel")
    p.slab(rounded(rect(0.21, -0.036, 0.51, 0.036), 0.012), 0.145, 0.194, "paint", 0.008, segments=3)
    p.slab(rounded(rect(0.26, -0.025, 0.46, 0.025), 0.008), 0.19, 0.2, "slate", 0.0022, holes=[slot((0.278 + 0.018 * k, -0.012), (0.278 + 0.018 * k, 0.012), 0.004) for k in range(10)], inner="rubber")
    collar = contour([(0, 0.066), (0.03, 0.092), (0.09, 0.145), (0.15, 0.174)], 5)
    inner = contour([(0.17, 0.158), (0.11, 0.122), (0.06, 0.07)], 4)
    p.lathe((0.6, 0, 0.085), FORE, [*collar, (0.166, 0.182), (0.178, 0.182), (0.178, 0.164), *inner], ["paint"] * len(collar) + ["steel"] * 3 + ["mech"] * len(inner), fillet=[0] * len(collar) + [0.004, 0.004, 0.003] + [0] * len(inner), smooth=60)
    p.lathe((0.66, 0, 0.085), FORE, [(0, 0.05), (0.004, 0.038), (0.006, 0)], "hot", fillet=0, split=1)
    for k in range(6):
        with p.at(at=(0.755, 0, 0.085), turn=(0, 0, 60 * k + 30)):
            p.box((0, 0, 0.188), (0.07, 0.036, 0.022), "amber", 0.005)
            p.box((0.045, 0, 0.178), (0.03, 0.026, 0.026), "steel", 0.005)
            p.lathe((-0.012, 0, 0.198), UP, [(0, 0.011), (0.006, 0.011)], "mech", fillet=0.002)


def cable(p: Part) -> None:
    """Tow Cable: a drum between painted cheeks, a lattice arm and a two-finger clamp."""
    from tow import drum

    tool_plate(p)
    drum(p, (0.31, 0, 0.1), 0.15, 0.048, 0.083, 12, "copper")
    for _ in p.pair():
        p.slab([(0.17, 0.0), (0.17, 0.15), (0.25, 0.202), (0.38, 0.202), (0.44, 0.1), (0.4, 0.0)], 0.175, 0.196, "paint", 0.0052, plane="xz", corner=0.024, holes=[slot((0.225, 0.045), (0.225, 0.1), 0.015)], inner="mech")
        p.lathe((0.31, 0.192, 0.1), PORT, [(0, 0.05), (0.012, 0.05), (0.018, 0.036), (0.026, 0.034)], ["steel", "steel", "mech", "steel"], fillet=0.003)
        p.bolt_ring((0.31, 0.204, 0.1), PORT, 0.0425, 8, 0.0036)
    p.slab(rounded(rect(0.27, -0.18, 0.37, 0.18), 0.012), 0.196, 0.214, "ceramic", 0.005, holes=[slot((0.32, y - 0.03), (0.32, y + 0.03), 0.022) for y in (-0.11, 0, 0.11)], inner="mech")
    ends = ((0.4, 0.034), (0.655, 0.03))
    for y, z in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
        p.rod((ends[0][0], y * ends[0][1], 0.08 + z * ends[0][1]), (ends[1][0], y * ends[1][1], 0.08 + z * ends[1][1]), 0.0082, "steel")
    for k in range(4):
        a, b = 0.4 + k * 0.064, 0.464 + k * 0.064
        for s in (1, -1):
            p.rod((a, 0.033 * s, 0.113), (b, 0.033 * s, 0.047), 0.0052, "steel")
            p.rod((a, -0.033, 0.08 + 0.033 * s), (b, 0.033, 0.08 + 0.033 * s), 0.0052, "steel")
    p.lathe((0.645, 0, 0.08), FORE, [(0, 0.05), (0.012, 0.062), (0.046, 0.062), (0.06, 0.044)], "amber", fillet=0.006)
    for _ in p.pair():
        p.slab([(0.67, 0.02), (0.72, 0.142), (0.83, 0.184), (0.945, 0.122), (0.932, 0.088), (0.84, 0.132), (0.762, 0.1), (0.72, 0.008)], 0.056, 0.104, "steel", 0.0062, corner=0.03, steps=6, holes=[slot((0.745, 0.115), (0.79, 0.142), 0.009)], inner="mech")
        p.lathe((0.7, 0.065, 0.05), UP, [(0, 0.016), (0.06, 0.016)], "mech", fillet=0.003)
        p.tube([(0.66, 0.085, 0.08), (0.79, 0.148, 0.08)], 0.0125, "slate")
        p.box((0.922, 0.098, 0.08), (0.05, 0.03, 0.058), "rubber", 0.006)
        p.lamp((0.948, 0.106, 0.08), (0.86, 0.5, 0), 0.0092, housing="mech")


def tap(p: Part) -> None:
    """Resource Tap: a geared motor, a stepped shank and a true helical auger."""
    tool_plate(p)
    p.box((0.27, 0, 0.09), (0.19, 0.3, 0.17), "ceramic", 0.022, segments=3)
    p.slab(rounded(rect(0.215, -0.1, 0.325, 0.1), 0.014), 0.17, 0.183, "slate", 0.0035, holes=[slot((0.24, y), (0.3, y), 0.0062) for y in (-0.08, -0.06, -0.04, -0.02, 0, 0.02, 0.04, 0.06, 0.08)], inner="rubber")
    for _ in p.pair():
        p.lathe((0.18, 0.185, 0.08), FORE, contour([(0, 0.02), (0.012, 0.04), (0.04, 0.046), (0.18, 0.046), (0.21, 0.038), (0.22, 0.02)], 3), "paint", fillet=0, smooth=60)
        for x in (0.235, 0.335):
            p.lathe((x, 0.185, 0.08), FORE, [(-0.007, 0.0445), (-0.007, 0.0505), (0.007, 0.0505), (0.007, 0.0445)], "steel", fillet=0.0018, closed=True)
        p.tube([(0.39, 0.185, 0.08), (0.45, 0.18, 0.09), (0.455, 0.11, 0.1)], 0.0115, "rubber", bend=0.035)
    p.lathe((0.355, 0, 0.09), FORE, [(0, 0.115), (0.015, 0.126), (0.062, 0.126), (0.085, 0.104), (0.1, 0.1)], ["amber", "amber", "amber", "steel", "steel"], fillet=0.0055, sides=56)
    p.bolt_ring((0.446, 0, 0.09), FORE, 0.088, 8, 0.007, "mech")
    p.lathe((0.44, 0, 0.09), FORE, [(0, 0.07), (0.12, 0.062), (0.3, 0.042), (0.44, 0.022), (0.52, 0.0)], "steel", fillet=0.01)
    # The flight: one blade wound round the shank, thinning to a carbide edge.
    turns, steps = 4.6, 150
    rows = []
    for k in range(steps + 1):
        t = k / steps
        a, x = 2 * math.pi * turns * t, 0.475 + 0.445 * t
        root = 0.064 * (1 - t) ** 0.8 + 0.004
        rim = root + 0.066 * (1 - t) ** 0.75 + 0.004
        c, s = math.cos(a), math.sin(a)
        rows.append([(x - 0.0065, root * c, 0.09 + root * s), (x - 0.0012, rim * c, 0.09 + rim * s), (x + 0.0012, rim * c, 0.09 + rim * s), (x + 0.0065, root * c, 0.09 + root * s)])
    p.loft(rows, lambda _i, k: "copper" if k == 1 else "steel", smooth=40, split=0.2)
