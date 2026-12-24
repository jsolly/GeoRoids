"""Who and what works in the bay behind the ship: two of the ground crew and their tug.

Feet and wheels stand on z = 0, all face +x, and a person is 0.118 units tall beside a 1.35 unit Scout.
"""

from __future__ import annotations

from kit import FORE, PORT, UP, P3, Part, contour, rounded, slot
from mathutils import Vector


def person(p: Part, feet: tuple[P3, P3], hips: P3, chest: P3, head: P3, hands: tuple[P3, P3], suit: str) -> None:
    """A suited figure from its joints: starboard first in each pair."""
    low, high = Vector(hips), Vector(chest)
    for side, foot in zip((-1, 1), feet, strict=True):
        hip = low + Vector((0, 0.0085 * side, 0))
        sole = Vector(foot)
        knee = hip.lerp(sole + Vector((0, 0, 0.012)), 0.5) + Vector((0.006, 0, 0))
        p.tube([tuple(hip), tuple(knee), tuple(sole + Vector((-0.002, 0, 0.01)))], lambda t: 0.0082 - 0.002 * t, suit, bend=0.008, sides=12)
        p.box(tuple(sole + Vector((0.004, 0, 0.005))), (0.025, 0.012, 0.01), "rubber", 0.003)
    p.tube([tuple(low), tuple(high)], lambda t: 0.0125 + 0.003 * t, suit, sides=14, flat=0.86)
    p.lathe(tuple(low.lerp(high, 0.24)), tuple(high - low), [(0, 0.0142), (0.0052, 0.0146)], "mech", fillet=0.001, sides=14)
    p.lathe(tuple(low.lerp(high, 0.62)), tuple(high - low), [(0, 0.0152), (0.004, 0.0156)], "lamp", fillet=0.0006, sides=14, tone=0.12)
    pack = low.lerp(high, 0.72) + Vector((-0.0165, 0, 0))
    p.box(tuple(pack), (0.013, 0.022, 0.03), "slate", 0.003)
    for side, hand in zip((-1, 1), hands, strict=True):
        shoulder = high + Vector((0, 0.016 * side, -0.002))
        end = Vector(hand)
        elbow = shoulder.lerp(end, 0.5) + Vector((-0.004, 0.004 * side, -0.006))
        p.tube([tuple(shoulder), tuple(elbow), tuple(end)], lambda t: 0.0056 - 0.0014 * t, suit, bend=0.006, sides=10)
        p.lathe(hand, FORE, contour([(-0.0045, 0.002), (0, 0.0048), (0.005, 0.0028)], 2), "rubber", fillet=0, sides=10)
    p.lathe(tuple(Vector(head) - Vector((0, 0, 0.0125))), UP, contour([(0, 0.0075), (0.004, 0.0118), (0.0125, 0.0135), (0.021, 0.0095), (0.0245, 0.0)], 3), "bone", fillet=0, smooth=70, sides=18)
    p.lathe(tuple(Vector(head) + Vector((0.0052, 0, -0.0005))), FORE, contour([(0, 0.0112), (0.0055, 0.0088), (0.0085, 0.0)], 3), "lens", fillet=0, smooth=70, sides=16)


def crew(p: Part) -> None:
    """One of the crew reading the ship's figures off a slate."""
    person(p, ((0.006, -0.012, 0), (-0.006, 0.012, 0)), (0, 0, 0.055), (0.002, 0, 0.088), (0.006, 0, 0.1055), ((0.024, -0.009, 0.073), (0.024, 0.01, 0.073)), "amber")
    p.box((0.029, 0, 0.077), (0.004, 0.026, 0.017), "slate", 0.001)


def welder(p: Part) -> None:
    """One down on a knee at the bench, torch in both hands."""
    person(p, ((0.018, -0.014, 0), (-0.026, 0.012, 0)), (-0.008, 0, 0.028), (0.008, 0, 0.056), (0.018, 0, 0.0715), ((0.036, -0.004, 0.044), (0.03, 0.008, 0.042)), "bone")
    p.tube([(0.03, 0.002, 0.043), (0.052, 0, 0.036)], 0.0024, "steel")
    p.tube([(0.03, 0.002, 0.043), (0.004, 0.026, 0.02), (-0.04, 0.05, 0.004)], 0.002, "rubber", bend=0.02)


def tug(p: Part) -> None:
    """The bay's tug: a low cab, its driver, and a crate strapped to the flatbed."""
    p.slab(rounded([(-0.17, 0.02), (-0.17, 0.05), (0.06, 0.05), (0.12, 0.064), (0.165, 0.058), (0.175, 0.022)], 0.006), -0.068, 0.068, "amber", 0.004, plane="xz")
    p.box((0.0, 0, 0.022), (0.33, 0.1, 0.016), "mech", 0.004)
    for x in (-0.11, 0.115):
        for side in (-1, 1):
            p.lathe((x, side * 0.052, 0.024), (0, side, 0), [(0, 0.024), (0.024, 0.024), (0.026, 0.014), (0.022, 0.011)], ["rubber", "rubber", "steel", "steel"], fillet=0.003, sides=20)
    # Roll cage over the seat.
    for side in (-1, 1):
        y = side * 0.056
        p.tube([(0.0, y, 0.05), (0.002, y, 0.142), (0.075, y, 0.142), (0.108, y, 0.064)], 0.0042, "slate", bend=0.014)
    for x in (0.004, 0.073):
        p.rod((x, -0.056, 0.142), (x, 0.056, 0.142), 0.0036, "slate")
    p.box((0.02, 0, 0.06), (0.035, 0.05, 0.02), "rubber", 0.005)
    p.box((0.002, 0, 0.082), (0.01, 0.05, 0.04), "rubber", 0.004)
    p.tube([(0.1, 0, 0.066), (0.082, 0, 0.088)], 0.003, "steel")
    p.ring((0.081, 0, 0.09), (-0.6, 0, 0.8), 0.013, 0.0022, "rubber")
    person(p, ((0.092, -0.014, 0.05), (0.092, 0.014, 0.05)), (0.026, 0, 0.074), (0.022, 0, 0.105), (0.028, 0, 0.122), ((0.079, -0.011, 0.094), (0.079, 0.011, 0.094)), "bone")
    # Its load, two straps and the lamps.
    p.box((-0.1, 0, 0.088), (0.1, 0.1, 0.072), "paint", 0.005)
    for x in (-0.128, -0.072):
        p.box((x, 0, 0.088), (0.012, 0.104, 0.076), "slate", 0.002)
    for side in (-1, 1):
        p.lamp((0.1715, side * 0.045, 0.042), FORE, 0.0085, light="lamp", housing="steel")
        p.lamp((-0.171, side * 0.045, 0.036), (-1, 0, 0), 0.0055, light="lamp", housing="mech")
    p.lathe((0.038, 0, 0.145), UP, [(0, 0.009), (0.004, 0.009), (0.005, 0.0066), (0.014, 0.0056)], ["mech", "mech", "lamp", "lamp"], fillet=0.0014, sides=16, tone=0.7)
    p.slab([*slot((-0.03, 0), (0.03, 0), 0.006)], 0.0675, 0.07, "slate", 0.0008, plane="xz")
    p.lathe((-0.176, 0, 0.034), PORT, [(-0.008, 0.009), (0.008, 0.009)], "steel", fillet=0.002, sides=14)
