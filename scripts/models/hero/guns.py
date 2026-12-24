"""The three lasers, on their saddle: its foot on z = 0, firing along +x."""

from __future__ import annotations

import math

from kit import AFT, DOWN, FORE, PORT, UP, Part, circle, polar, rect, rounded, slot

AXIS = 0.056


def saddle(p: Part) -> None:
    """A dovetailed foot and the turning ring every gun swings on."""
    p.slab(rect(-0.05, -0.027, 0.05, 0.027), 0.0, 0.012, "steel", 0.0024, corner=0.008)
    p.box((0, 0, 0.0135), (0.07, 0.034, 0.008), "mech", 0.002)
    for y in (0.0205, -0.0205):
        p.bolts((-0.037, y, 0.012), (0.037, y, 0.012), UP, 4, 0.003)
    p.lathe((0, 0, 0.014), UP, [(0, 0.0245), (0.004, 0.0245), (0.006, 0.0215), (0.012, 0.0215)], ["steel", "steel", "mech", "mech"], fillet=0.0014)


def housing(p: Part, x0: float, x1: float, half: float, lo: float, hi: float, material: str, chamfer: float, bevel: float = 0.0032) -> None:
    """A gun body: one casting with chamfered shoulders, lofted straight back."""
    outline = rounded(
        [(-half, lo + chamfer * 0.6), (-half, hi - chamfer), (-half + chamfer, hi), (half - chamfer, hi), (half, hi - chamfer), (half, lo + chamfer * 0.6), (half - chamfer * 0.6, lo), (-half + chamfer * 0.6, lo)],
        chamfer * 0.35, 3,
    )
    p.slab(outline, x0, x1, material, bevel, plane="yz")


def muzzle(p: Part, x: float, radius: float, deep: float) -> None:
    """Coated optics at the bottom of the barrel, lit from behind."""
    p.lathe((x - deep, 0, AXIS), FORE, [(0, radius), (0.003, radius)], "bore", fillet=0, tone=0.0)
    p.lathe(
        (x - deep + 0.002, 0, AXIS), FORE, [(0, radius * 0.8), (0.0024, radius * 0.6), (0.0036, radius * 0.3), (0.004, 0)],
        "light", fillet=0, smooth=80, split=1, sides=24, tone=p._core((x - deep + 0.004, 0, AXIS), radius * 0.8),
    )
    p.ring((x - deep + 0.003, 0, AXIS), FORE, radius * 0.88, 0.0016, "steel", split=1)


def cutter(p: Part) -> None:
    """Cutter Laser: a stubby shrouded barrel on a finned breech."""
    saddle(p)
    housing(p, -0.096, 0.046, 0.0275, 0.027, 0.082, "paint", 0.013)
    # The breech splits from the body at a dark joint, under a bolted cover.
    p.slab(rounded([(-0.0255, 0.036), (-0.0255, 0.071), (-0.014, 0.0815), (0.014, 0.0815), (0.0255, 0.071), (0.0255, 0.036), (0.016, 0.029), (-0.016, 0.029)], 0.004), -0.106, -0.092, "slate", 0.0034, plane="yz")
    p.lathe((-0.104, 0, AXIS), AFT, [(0, 0.0165), (0.006, 0.0165), (0.008, 0.012), (0.014, 0.012)], ["steel", "steel", "mech", "mech"], fillet=0.0016)
    for _ in p.pair():
        # Side armour: one plate with a pocket and a slotted grille let into it.
        p.slab(
            [(-0.082, 0.038), (-0.082, 0.064), (-0.074, 0.07), (0.02, 0.07), (0.034, 0.058), (0.034, 0.038), (0.028, 0.034), (-0.076, 0.034)],
            0.0265, 0.0322, "ceramic", 0.0016, plane="xz", corner=0.004,
            holes=[slot((x, 0.0425), (x + 0.008, 0.0605), 0.0026) for x in (-0.068, -0.058, -0.048, -0.038)], inner="mech",
        )
        for x, z in ((-0.0775, 0.0385), (0.028, 0.0405), (0.012, 0.065)):
            p.bolt((x, 0.0322, z), PORT, 0.0021)
        p.box((-0.049, 0.0268, 0.0515), (0.05, 0.003, 0.026), "rubber", 0.0005)
    # Cooling fins on the crown, and a recessed status lamp ahead of them.
    p.slab(rect(-0.086, -0.0155, -0.022, 0.0155), 0.079, 0.0845, "mech", 0.0016, corner=0.004)
    for k in range(9):
        p.slab(rounded([(-0.0135, 0.083), (-0.0135, 0.0925), (0.0135, 0.0925), (0.0135, 0.083)], 0.003, 3), -0.0835 + k * 0.0071, -0.0808 + k * 0.0071, "steel", 0.0008, plane="yz", segments=1)
    p.slab(slot((-0.004, 0), (0.024, 0), 0.0072), 0.0805, 0.0856, "mech", 0.0014, holes=[slot((-0.004, 0), (0.024, 0), 0.0044)], inner="steel")
    p.strip([(-0.004, 0, 0.0822), (0.024, 0, 0.0822)], 0.0036)
    # Barrel: a steel liner inside a slotted shroud, a heavy muzzle collar.
    p.lathe((0.044, 0, AXIS), FORE, [(0, 0.0275), (0.007, 0.0275), (0.0095, 0.0245), (0.016, 0.0245), (0.0185, 0.0215)], ["steel", "steel", "mech", "mech", "mech"], fillet=0.0018)
    p.bolt_ring((0.0508, 0, AXIS), FORE, 0.0248, 10, 0.0016)
    p.lathe((0.05, 0, AXIS), FORE, [(0, 0.0142), (0.105, 0.0142)], "copper", fillet=0)

    def slots(tool: Part) -> None:
        for j in range(6):
            for x in (0.074, 0.1):
                with tool.at(at=(x, 0, AXIS), turn=(0, 0, 60 * j + (30 if x > 0.09 else 0))):
                    tool.slab(slot((-0.0065, 0), (0.0065, 0), 0.0044), 0.01, 0.03, "mech", 0)

    p.lathe((0.054, 0, AXIS), FORE, [(0, 0.0165), (0, 0.0205), (0.061, 0.0205), (0.061, 0.0165)], ["mech", "steel", "mech", "mech"], fillet=0, closed=True,
            cuts=[p.cutter(slots)], bevel=0.0009, segments=1, sides=48)
    p.lathe(
        (0.112, 0, AXIS), FORE,
        [(0, 0.0165), (0, 0.0225), (0.006, 0.0255), (0.03, 0.0255), (0.036, 0.0228), (0.038, 0.0165), (0.036, 0.0138), (0.022, 0.0125)],
        ["mech", "slate", "slate", "slate", "steel", "steel", "bore", "bore"], fillet=[0, 0.002, 0.003, 0.003, 0.002, 0.0014, 0.001, 0], closed=True, tone=0.0,
    )
    p.ring((0.1235, 0, AXIS), FORE, 0.0256, 0.0015, "amber", split=1)
    muzzle(p, 0.15, 0.0128, 0.012)
    p.tube([(-0.108, 0.006, 0.05), (-0.128, 0.008, 0.046), (-0.13, 0.012, 0.022), (-0.108, 0.014, 0.012), (-0.05, 0.012, 0.012)], 0.0052, "copper", bend=0.016)
    p.tube([(-0.106, -0.008, 0.066), (-0.12, -0.012, 0.064), (-0.122, -0.022, 0.04), (-0.09, -0.027, 0.03)], 0.0036, "rubber", bend=0.014)


def lance(p: Part) -> None:
    """Long Lance: a lensed rail longer than the cockpit, with its capacitor bank behind."""
    saddle(p)
    p.lathe((-0.018, 0, AXIS), AFT, [(0, 0.024), (0.004, 0.036), (0.012, 0.0375), (0.13, 0.0375), (0.138, 0.036), (0.146, 0.024), (0.15, 0.012)], ["mech", "steel", "slate", "steel", "steel", "mech", "mech"], fillet=0.0036)
    for k, x in enumerate((-0.044, -0.075, -0.106, -0.137)):
        for d in (-0.0052, 0, 0.0052):
            p.ring((x + d, 0, AXIS), AFT, 0.0382, 0.0026, "copper", split=1)
    housing(p, -0.02, 0.082, 0.026, 0.028, 0.084, "ceramic", 0.014)
    for _ in p.pair():
        p.slab([(-0.008, 0.04), (-0.008, 0.07), (0.05, 0.07), (0.07, 0.055), (0.07, 0.04)], 0.0245, 0.0295, "paint", 0.0016, plane="xz", corner=0.005)
        for x, z in ((-0.002, 0.045), (0.064, 0.045), (0.047, 0.065)):
            p.bolt((x, 0.0295, z), PORT, 0.0019)
        # Side stays along the rail.
        p.tube([(0.07, 0.022, 0.042), (0.2, 0.0165, 0.05), (0.42, 0.0125, 0.053)], 0.0026, "steel", bend=0.05)
    for z in (0.0735, 0.0385):
        up = 1 if z > AXIS else -1
        p.slab(
            [(0.07, z - 0.0055), (0.07, z + 0.0055), (0.456, z + 0.0035), (0.456, z - 0.0035)], -0.0085, 0.0085, "steel", 0.0018, plane="xz",
            holes=[slot((x, z), (x + 0.032, z - 0.0004 * up), 0.0026) for x in (0.146, 0.196, 0.246, 0.296, 0.346, 0.39)], inner="mech",
        )
    p.strip([(0.084, 0, AXIS), (0.446, 0, AXIS)], 0.0042)
    for k, x in enumerate((0.13, 0.225, 0.32, 0.415)):
        r = 0.0335 - k * 0.0022
        p.lathe((x, 0, AXIS), FORE, [(-0.0125, r * 0.62), (-0.0125, r * 0.9), (-0.008, r), (0.008, r), (0.0125, r * 0.9), (0.0125, r * 0.62)], ["mech", "slate", "slate", "slate", "mech", "lens"], fillet=0.0022, closed=True)
        p.lathe((x, 0, AXIS), FORE, [(-0.0025, r * 1.02), (-0.0025, r * 1.07), (0.0025, r * 1.07), (0.0025, r * 1.02)], "amber" if k == 0 else "steel", fillet=0.0008, closed=True, arc_steps=1)
        for _ in range(1):
            p.bolt((x, 0, AXIS + r), UP, 0.0026)
    p.lathe((0.452, 0, AXIS), FORE, [(0, 0.011), (0, 0.0195), (0.008, 0.024), (0.026, 0.0245), (0.032, 0.0215), (0.034, 0.0145), (0.031, 0.0125), (0.016, 0.0115)],
            ["mech", "steel", "steel", "steel", "steel", "steel", "bore", "bore"], fillet=[0, 0.002, 0.003, 0.003, 0.002, 0.0012, 0.001, 0], closed=True, tone=0.0)
    muzzle(p, 0.486, 0.0116, 0.014)
    p.tube([(0.016, 0, 0.022), (0.09, 0, 0.022), (0.2, 0, 0.033)], 0.0048, "mech", bend=0.04)
    p.tube([(-0.15, 0.012, 0.036), (-0.128, 0.022, 0.014), (-0.06, 0.016, 0.012)], 0.0048, "copper", bend=0.024)


def stitcher(p: Part) -> None:
    """Stitcher: six barrels turning in a cage, fed from a fat side drum."""
    saddle(p)
    housing(p, -0.088, 0.022, 0.028, 0.026, 0.086, "ceramic", 0.014)
    p.slab(rounded(rect(-0.02, 0.034, 0.02, 0.078), 0.006), -0.1, -0.084, "slate", 0.003, plane="yz")
    p.lathe((-0.098, 0, AXIS), AFT, [(0, 0.017), (0.018, 0.017), (0.024, 0.0125), (0.03, 0.0125)], ["mech", "steel", "steel", "steel"], fillet=0.003)
    p.lathe((0.02, 0, AXIS), FORE, [(0, 0.033), (0.004, 0.036), (0.024, 0.036), (0.03, 0.032), (0.034, 0.03)], ["steel", "slate", "steel", "mech", "mech"], fillet=0.0026)
    p.bolt_ring((0.05, 0, AXIS), FORE, 0.0135, 6, 0.0022, phase=0)
    for k in range(6):
        y, z = 0.0228 * math.cos(math.pi * k / 3), AXIS + 0.0228 * math.sin(math.pi * k / 3)
        p.lathe((0.046, y, z), FORE, [(0, 0.0072), (0.112, 0.0072), (0.118, 0.0086), (0.15, 0.0086), (0.154, 0.0072), (0.154, 0.0046), (0.146, 0.0042)],
                ["steel", "steel", "mech", "steel", "steel", "bore", "bore"], fillet=[0, 0.001, 0.0015, 0.0015, 0.0008, 0, 0], sides=20, tone=0.0)
        p.lathe((0.1925, y, z), FORE, [(0, 0.0042), (0.0012, 0.0026), (0.0016, 0)], "light", fillet=0, sides=12, split=1, tone=p._core((0.194, y, z), 0.0042))
    for x, r in ((0.09, 0.0332), (0.146, 0.0332)):
        p.slab(circle((0, AXIS), r, 48), x, x + 0.0095, "slate", 0.0018, plane="yz", holes=[circle((0, AXIS), 0.0118, 20)], inner="mech")
        p.lathe((x, 0, AXIS), FORE, [(0.0022, r - 0.001), (0.0022, r + 0.0018), (0.0073, r + 0.0018), (0.0073, r - 0.001)], "amber", fillet=0.0009, closed=True, arc_steps=1)
    # The drum: a pressed can with a ribbed face, its latch, and the belt chute over to the breech.
    with p.at(at=(-0.032, 0.026, 0.074)):
        p.lathe((0, 0, 0), PORT, [(0, 0.04), (0.004, 0.047), (0.02, 0.0478), (0.022, 0.0462), (0.03, 0.0462), (0.032, 0.0478), (0.05, 0.047), (0.056, 0.041), (0.056, 0.03), (0.0525, 0.028), (0.0525, 0.018)],
                ["mech", "paint", "paint", "mech", "mech", "paint", "paint", "paint", "paint", "slate", "slate"], fillet=0.0022)
        for k in range(8):
            a = math.radians(45 * k)
            p.slab(slot((0.021 * math.cos(a), 0.021 * math.sin(a)), (0.0255 * math.cos(a), 0.0255 * math.sin(a)), 0.0022), 0.052, 0.0548, "steel", 0.0006, plane="xz", segments=1)
        p.lathe((0, 0.05, 0), PORT, [(0, 0.0145), (0.007, 0.0145), (0.01, 0.0105), (0.014, 0.0105)], "steel", fillet=0.0018)
        p.bolt_ring((0, 0.0575, 0), PORT, 0.0125, 6, 0.0015)
        p.box((0, 0.026, 0.049), (0.022, 0.03, 0.008), "steel", 0.0024)
    p.tube([(-0.03, 0.046, 0.12), (-0.012, 0.03, 0.124), (0.004, 0.012, 0.106), (0.004, 0.006, 0.084)], 0.0088, "rubber", bend=0.022, flat=0.62)
    for k in range(4):
        t = k / 3
        p.box((-0.012 + 0.014 * t, 0.031 - 0.019 * t, 0.1215 - 0.012 * t), (0.006, 0.02, 0.0165), "steel", 0.0014)
