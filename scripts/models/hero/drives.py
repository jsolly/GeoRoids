"""The three engines and the Scout's three nacelles.

Each stands in its mount frame: the mounting face on x = 0, thrust along -x.
"""

from __future__ import annotations

import math

from kit import AFT, FORE, PORT, UP, Part, circle, contour, polar, rect, rounded, slot
from mathutils import Vector


def bell(
    p: Part,
    x: float,
    throat: float,
    mouth: float,
    length: float,
    *,
    wall: float = 0.0055,
    hoops: tuple[float, ...] = (0.36, 0.6, 0.82),
    tubes: int = 40,
    pintle: bool = True,
) -> None:
    """A thrust bell from a waisted throat to a rolled lip, tube-walled down to its first hoop."""

    def flare(t: float) -> float:
        return throat + (mouth - throat) * (1 - (1 - t) ** 1.9) ** 0.86

    steps = 16
    outer = [(t * length, flare(t)) for t in (k / steps for k in range(steps + 1))]
    lip = mouth - wall / 2
    roll = wall * 0.95
    bead = [
        (length + roll * math.sin(a), lip + roll * math.cos(a))
        for a in (math.pi * k / 6 for k in range(1, 6))
    ]
    inner = [(a, max(0.004, r - wall)) for a, r in reversed(outer)]
    # Down the bore the wall closes on the injector face.
    profile = [*outer, *bead, *inner]
    bands = ["heat"] * steps + ["steel"] * 6 + ["bore"] * steps + ["bore"]

    def tone(q: Vector, material: str) -> float:
        t = max(0.0, min(1.0, (start - (inverse @ q).x) / length))
        return t if material == "heat" else (1 - t) if material == "bore" else 0.5

    start, inverse = x, p.matrix.inverted()
    p.lathe((x, 0, 0), AFT, profile, bands, fillet=0, closed=True, smooth=50, tone=tone, split=0.09)
    # The throat's collar and the chamber it grows out of.
    p.lathe(
        (x, 0, 0), AFT,
        [(-0.03, throat * 0.8), (-0.026, throat * 1.16), (-0.008, throat * 1.16), (-0.002, throat * 1.04), (0.008, throat * 1.1), (0.016, throat * 1.1), (0.02, throat)],
        "steel", fillet=0.0022,
    )
    for k in range(tubes):
        angle = 360 * (k + 0.5) / tubes
        line = [polar(flare(t) + 0.0007, angle, x - t * length) for t in (0.04, 0.1, 0.18, 0.27, hoops[0])]
        p.tube(line, 0.0021 * min(1, throat / 0.045), "heat", bend=0, sides=5, split=1, dome=0.2, tone=tone)
    for t in hoops:
        r = flare(t)
        slope = (flare(t + 0.02) - flare(t - 0.02)) / (0.04 * length)
        w = 0.0042
        p.lathe(
            (x - t * length, 0, 0), AFT,
            [(-w, r - w * slope), (-w, r + 0.0036 - w * slope), (w, r + 0.0036 + w * slope), (w, r + w * slope)],
            "steel", fillet=0.0012, closed=True, arc_steps=2, split=1,
        )
    plate = throat - wall
    face = x - length * 0.05
    p.lathe((face + 0.004, 0, 0), AFT, [(0, plate * 1.05), (0.005, plate * 1.05)], "mech", fillet=0)
    if pintle:
        p.lathe(
            (face, 0, 0), AFT,
            [(0, plate * 0.36), (plate * 0.4, plate * 0.32), (plate * 0.7, plate * 0.16), (plate * 0.76, 0)],
            "steel", fillet=plate * 0.08, sides=20,
        )
    for k in range(10):
        spot = polar(plate * 0.68, 36 * k, face - 0.0008)
        p.lathe(spot, AFT, [(0, plate * 0.135), (plate * 0.05, plate * 0.12), (plate * 0.07, 0)], "hot", fillet=0, sides=10, split=1)


def mount_ring(p: Part, radius: float) -> None:
    """The machined flange every drive bolts up by, with its guide pins."""
    p.slab(
        circle((0, 0), radius, 48), -0.016, 0.0, "steel", 0.0026, plane="yz",
        holes=[circle((radius * 0.6 * math.cos(a), radius * 0.6 * math.sin(a)), radius * 0.13, 12) for a in (math.pi * k / 4 for k in range(8))],
        inner="mech",
    )
    p.lathe((-0.004, 0, 0), AFT, [(0, radius * 0.98), (0.02, radius * 0.98), (0.02, radius * 0.8), (0, radius * 0.8)], "steel", fillet=0.0022, closed=True)
    p.bolt_ring((-0.024, 0, 0), AFT, radius * 0.89, 14, radius * 0.045, "mech")
    for y, z in ((0.7, 0.6), (-0.7, 0.6), (0.72, -0.58), (-0.72, -0.58)):
        at = (0, y * radius * 0.95, z * radius * 0.95)
        p.lathe(at, FORE, [(-0.004, radius * 0.115), (0.006, radius * 0.115), (0.008, radius * 0.075), (0.045, radius * 0.075), (0.053, radius * 0.04)],
                ["mech", "mech", "copper", "copper", "copper"], fillet=0.0012)


def kestrel(p: Part) -> None:
    """Kestrel Drive: one clean bell on a gimbal, its turbopumps wrapped round the neck."""
    mount_ring(p, 0.108)
    # Gimbal: a cross yoke in a ring, and the chamber's ball.
    p.lathe((-0.02, 0, 0), AFT, [(0, 0.062), (0.012, 0.066), (0.03, 0.052), (0.05, 0.05), (0.066, 0.043), (0.085, 0.04)], ["slate", "slate", "mech", "slate", "steel", "steel"], fillet=0.005)
    p.lathe((-0.045, 0, 0), AFT, [(0, 0.066), (0, 0.077), (0.016, 0.077), (0.016, 0.066)], "amber", fillet=0.0032, closed=True)
    for k in range(4):
        with p.at(turn=(0, 0, 90 * k + 45)):
            p.box((-0.053, 0, 0.064), (0.024, 0.022, 0.03), "steel", 0.0032)
            p.lathe((-0.053, 0, 0.076), UP, [(0, 0.0085), (0.007, 0.0085)], "mech", fillet=0.0018)
            # Actuator struts down to the bell's first hoop.
            p.tube([(-0.026, 0, 0.09), (-0.1, 0, 0.087)], 0.0062, "mech")
            p.tube([(-0.09, 0, 0.0875), (-0.172, 0, 0.0835)], 0.0036, "steel")
            p.lathe((-0.095, 0, 0.0874), AFT, [(0, 0.0075), (0.01, 0.0075)], "steel", fillet=0.0015)
            p.lathe((-0.17, 0, 0.0835), PORT, [(-0.006, 0.0068), (0.006, 0.0068)], "steel", fillet=0.0014)
    bell(p, -0.108, 0.044, 0.116, 0.165)
    # Preburner manifold hugging the throat.
    p.lathe((-0.1, 0, 0), AFT, [(0, 0.05), (0, 0.062), (0.017, 0.064), (0.017, 0.05)], "steel", fillet=0.0058, closed=True)
    for side in p.pair():
        p.lathe(
            (-0.026, 0.092, 0.0), AFT,
            [(0, 0.012), (0.004, 0.0215), (0.022, 0.0215), (0.026, 0.0265), (0.034, 0.0265), (0.038, 0.021), (0.058, 0.0185), (0.066, 0.011)],
            ["slate", "slate", "steel", "steel", "steel", "slate", "steel", "steel"], fillet=0.0026,
        )
        p.bolt_ring((-0.0605, 0.092, 0), AFT, 0.0235, 8, 0.0017)
        p.tube([(-0.09, 0.092, 0.0), (-0.112, 0.093, -0.002), (-0.12, 0.078, -0.002), (-0.111, 0.058, 0)], 0.0088, "copper", bend=0.018)
        p.tube([(-0.05, 0.1, 0.022), (-0.05, 0.1, 0.045), (-0.05, 0.074, 0.066), (-0.022, 0.06, 0.07)], 0.0056, "copper", bend=0.018)
        p.tube([(-0.02, 0.05, -0.066), (-0.07, 0.075, -0.072), (-0.13, 0.066, -0.064), (-0.15, 0.05, -0.058)], 0.0048, "rubber", bend=0.03)
        if side == 1:
            p.box((-0.05, 0.03, 0.09), (0.05, 0.03, 0.018), "slate", 0.004)
            p.box((-0.05, 0.03, 0.0995), (0.036, 0.02, 0.004), "ceramic", 0.0014)


def torch(p: Part) -> None:
    """Torch Drive: a magnetic column of fat coils between two tanks, and a wide flared skirt."""
    mount_ring(p, 0.108)
    p.lathe((-0.02, 0, 0), AFT, [(0, 0.082), (0.016, 0.062), (0.03, 0.053), (0.225, 0.053), (0.25, 0.046)], "mech", fillet=0.006)
    for k, x in enumerate((-0.052, -0.112, -0.172)):
        r = 0.09 + k * 0.01
        # Coil: copper windings in a steel cradle, a lit gap on its inner side.
        for j in range(4):
            p.ring((x - 0.0105 * (j - 1.5), 0, 0), AFT, r, 0.0062, "copper", split=1)
        p.lathe((x, 0, 0), AFT, [(-0.026, r - 0.012), (-0.026, r + 0.0015), (-0.0205, r + 0.0015), (-0.0205, r - 0.007), (0.0205, r - 0.007), (0.0205, r + 0.0015), (0.026, r + 0.0015), (0.026, r - 0.012)],
                "steel", fillet=0.0018, closed=True, arc_steps=2)
        p.lathe((x, 0, 0), AFT, [(-0.006, 0.052), (-0.006, 0.0585), (0.006, 0.0585), (0.006, 0.052)], "lamp", fillet=0.002, closed=True,
                tone=lambda q, _m, x=x, inv=p.matrix.inverted(): max(0.0, 1 - (((inv @ q).x - x) / 0.007) ** 2))
        for j in range(4):
            with p.at(at=(x, 0, 0), turn=(0, 0, 45 + 90 * j)):
                p.box((0, 0, (r + 0.045) / 2), (0.026, 0.014, r - 0.052), "steel", 0.003, taper=(1.3, 1.4))
                p.box((0, 0, r + 0.0045), (0.05, 0.02, 0.012), "slate", 0.003)
                p.bolts((-0.015, 0, r + 0.0105), (0.015, 0, r + 0.0105), UP, 2, 0.0034)
    # Tie rods hold the stack against its own thrust.
    for k in range(4):
        a = 90 * k
        p.tube([polar(0.088, a, -0.012), polar(0.128, a, -0.252)], 0.0062, "steel")
        for x, r in ((-0.03, 0.0905), (-0.236, 0.1253)):
            p.lathe(polar(r, a, x), (-1, 0.166 * math.cos(math.radians(a)), 0.166 * math.sin(math.radians(a))), [(-0.005, 0.0105), (0.005, 0.0105)], "mech", fillet=0.0016, sides=6)
    bell(p, -0.25, 0.052, 0.17, 0.165, wall=0.009, hoops=(0.3, 0.52, 0.74), tubes=44)
    p.lathe((-0.236, 0, 0), AFT, [(0, 0.05), (0, 0.1), (0.008, 0.134), (0.016, 0.134), (0.016, 0.07)], ["steel", "slate", "steel", "steel", "steel"], fillet=0.0028, closed=True)
    for _ in p.pair():
        p.lathe((-0.024, 0.148, -0.012), AFT, contour([(0, 0.0), (0.004, 0.018), (0.02, 0.036), (0.045, 0.041), (0.1, 0.041), (0.155, 0.041), (0.18, 0.036), (0.196, 0.018), (0.2, 0.0)], 4), "foil", fillet=0, smooth=70)
        for x in (-0.07, -0.124, -0.178):
            p.lathe((x, 0.148, -0.012), AFT, [(-0.006, 0.04), (-0.006, 0.0435), (0.006, 0.0435), (0.006, 0.04)], "steel", fillet=0.0012, closed=True, arc_steps=2)
            p.box((x, 0.106, -0.008), (0.014, 0.03, 0.016), "mech", 0.003)
        p.lathe((-0.02, 0.148, -0.012), FORE, [(-0.008, 0.012), (0.006, 0.012), (0.012, 0.0075)], "steel", fillet=0.002)
        p.tube([(-0.218, 0.148, -0.012), (-0.244, 0.146, -0.01), (-0.254, 0.118, 0.002), (-0.244, 0.07, 0.008)], 0.0078, "copper", bend=0.024)


def vane(p: Part) -> None:
    """Vane Drive: a squat drum in a cross of long steering paddles, each on its own actuator."""
    mount_ring(p, 0.108)
    p.lathe(
        (-0.018, 0, 0), AFT,
        [(0, 0.08), (0.008, 0.101), (0.034, 0.105), (0.036, 0.1015), (0.042, 0.1015), (0.044, 0.105), (0.074, 0.103), (0.088, 0.088), (0.092, 0.06)],
        ["mech", "paint", "paint", "mech", "mech", "paint", "paint", "steel", "steel"], fillet=0.0042,
    )
    for k in range(4):
        with p.at(turn=(0, 0, 90 * k)):
            # Louvred cheeks between the paddles.
            p.slab(rect(-0.078, -0.026, -0.034, 0.026), 0.092, 0.107, "ceramic", 0.0028, corner=0.006, holes=[slot((x, -0.014), (x, 0.014), 0.0032) for x in (-0.068, -0.056, -0.044)], inner="mech")
            p.box((-0.056, 0, 0.0955), (0.036, 0.042, 0.008), "rubber", 0.001)
    bell(p, -0.118, 0.05, 0.083, 0.07, hoops=(0.45, 0.8), tubes=36)
    for k in range(4):
        with p.at(turn=(0, 0, 45 + k * 90)):
            p.slab([(-0.036, -0.018), (-0.036, 0.018), (-0.1, 0.022), (-0.118, 0.012), (-0.118, -0.012), (-0.1, -0.022)], 0.098, 0.121, "mech", 0.004, corner=0.007)
            for _ in p.pair():
                p.slab(rounded([(-0.128, 0.112), (-0.128, 0.132), (-0.1, 0.15), (-0.078, 0.15), (-0.066, 0.112)], 0.01), 0.012, 0.0185, "steel", 0.0018, plane="xz", holes=[circle((-0.082, 0.126), 0.0055, 14)], inner="mech")
            p.lathe((-0.098, -0.024, 0.138), PORT, [(0, 0.0105), (0.048, 0.0105)], "steel", fillet=0.0022)
            # The paddle: an aerofoil with a painted flap let into it and a bright leading edge.
            p.slab(
                [(-0.088, 0.128), (-0.118, 0.2), (-0.162, 0.226), (-0.25, 0.238), (-0.336, 0.204), (-0.316, 0.124), (-0.17, 0.112)],
                -0.0085, 0.0085, "ceramic", 0.0038, plane="xz", corner=0.02, segments=3,
                holes=[rounded([(-0.17, 0.142), (-0.18, 0.2), (-0.262, 0.216), (-0.272, 0.142)], 0.012)], inner="steel",
            )
            p.slab([(-0.1735, 0.1455), (-0.183, 0.197), (-0.2595, 0.212), (-0.2685, 0.1455)], -0.0062, 0.0062, "paint", 0.0024, plane="xz", corner=0.01)
            p.tube([(-0.092, 0, 0.128), (-0.1195, 0, 0.196), (-0.162, 0, 0.2225)], 0.0092, "steel", bend=0.02, flat=0.8)
            # Tip lamp let into the trailing edge.
            p.strip([(-0.3235, 0, 0.141), (-0.3345, 0, 0.19)], 0.0062)
            p.tube([(-0.034, 0.028, 0.104), (-0.1, 0.028, 0.121)], 0.0078, "mech")
            p.tube([(-0.09, 0.028, 0.1185), (-0.165, 0.0125, 0.1385)], 0.0042, "steel")
            p.lathe((-0.165, 0.008, 0.139), PORT, [(0, 0.0082), (0.011, 0.0082)], "mech", fillet=0.0014)


ENGINES = {"standard": kestrel, "torch": torch, "vane": vane}


def saddle(p: Part) -> None:
    """The nacelle's cast foot on the pylon, at y = -0.077."""
    p.box((0, -0.066, 0.012), (0.124, 0.022, 0.07), "steel", 0.004)
    p.slab([(-0.05, -0.03), (-0.05, 0.03), (-0.03, 0.036), (0.03, 0.036), (0.05, 0.03), (0.05, -0.03)], -0.066, -0.04, "mech", 0.004, plane="xz", corner=0.008)
    for z in (0.036, -0.012):
        p.bolts((-0.048, -0.055, z), (0.048, -0.055, z), PORT, 4, 0.0042)


def pod(p: Part) -> None:
    """A round fan pod: painted cowl over a ceramic waist, an open intake with its fan turning in it."""
    outer = contour([(0.004, 0.0415), (0.02, 0.0505), (0.055, 0.0575), (0.11, 0.0595)], 5)
    p.lathe(
        (0.19, 0, 0), AFT, [(0.05, 0.034), (0.012, 0.0365), (0.0, 0.0405), *outer],
        ["bore", "steel", "steel"] + ["paint"] * len(outer), fillet=[0, 0.003, 0.003] + [0] * (len(outer) - 1) + [0.002], closed=True, smooth=60,
        tone=0.0, plated=True, worn=0.5,
    )
    p.lathe((0.19, 0, 0), AFT, [(0.105, 0.05), (0.105, 0.0572), (0.116, 0.0572), (0.116, 0.05)], "mech", fillet=0.0012, closed=True)
    aft = contour([(0.1145, 0.0595), (0.17, 0.0595), (0.22, 0.0565), (0.262, 0.0505), (0.285, 0.0455)], 5)
    p.lathe((0.19, 0, 0), AFT, [(0.1145, 0.045), *aft, (0.285, 0.036)], ["mech", *(["ceramic"] * len(aft)), "mech"], fillet=[0, 0.002, *([0] * (len(aft) - 2)), 0.002, 0], closed=True, smooth=60, plated=True)
    # Two amber hold-down bands with their latches.
    for x in (0.15, 0.245):
        r = 0.0598 if x < 0.2 else 0.0532
        p.lathe((0.19 - x, 0, 0), AFT, [(-0.0042, r - 0.002), (-0.0042, r + 0.0022), (0.0042, r + 0.0018), (0.0042, r - 0.002)], "amber" if x < 0.2 else "steel", fillet=0.001, closed=True, arc_steps=2)
    p.box((0.04, 0, 0.062), (0.026, 0.012, 0.008), "steel", 0.0022)
    p.lathe((0.15, 0, 0), AFT, [(0, 0.035), (0.01, 0.035)], "bore", fillet=0, tone=0.0)
    p.lathe((0.142, 0, 0), FORE, contour([(0, 0.0135), (0.012, 0.0118), (0.024, 0.0068), (0.03, 0.0)], 4), "steel", fillet=0, smooth=70, sides=24)
    for k in range(14):
        with p.at(at=(0.148, 0, 0), turn=(0, 0, 360 * k / 14)):
            p.loft([[(0.008, -0.004, 0.011), (0.0095, -0.0036, 0.011), (-0.002, 0.004, 0.011), (-0.0035, 0.0036, 0.011)], [(0.003, -0.0082, 0.0352), (0.0042, -0.0078, 0.0352), (-0.0002, 0.0078, 0.0352), (-0.0014, 0.0074, 0.0352)]], "steel", split=1)
    # Access door on the crown, and a dorsal blade aerial.
    p.slab(rect(-0.05, -0.017, 0.02, 0.017), 0.0545, 0.0615, "slate", 0.0018, corner=0.006)
    for x in (-0.043, 0.013):
        p.bolt((x, 0.0, 0.0612), UP, 0.0026)


def accumulator(p: Part) -> None:
    """Bare plant for the Torch: a foil bottle in an open cage."""
    p.lathe((0.196, 0, 0), AFT, contour([(0, 0.0), (0.004, 0.018), (0.02, 0.037), (0.05, 0.044), (0.13, 0.045), (0.21, 0.044), (0.25, 0.036), (0.29, 0.03)], 4), "foil", fillet=0, smooth=70)
    p.lathe((0.196, 0, 0), FORE, [(-0.006, 0.013), (0.006, 0.013), (0.012, 0.008), (0.02, 0.008)], "steel", fillet=0.002)
    for x in (0.15, 0.06, -0.03):
        p.lathe((x, 0, 0), AFT, [(-0.006, 0.05), (-0.006, 0.059), (0.006, 0.059), (0.006, 0.05)], "steel", fillet=0.002, closed=True)
        for k in range(4):
            with p.at(at=(x, 0, 0), turn=(0, 0, 45 + 90 * k)):
                p.box((0, 0, 0.048), (0.012, 0.012, 0.012), "rubber", 0.0022)
    for k in range(4):
        a = 45 + 90 * k
        p.tube([polar(0.05, a, 0.172), polar(0.0585, a, 0.14), polar(0.0585, a, -0.05), polar(0.048, a, -0.098)], 0.0044, "steel", bend=0.03)
    p.tube([(0.1, 0.03, -0.05), (0.02, 0.036, -0.056), (-0.07, 0.03, -0.05)], 0.0048, "copper", bend=0.03)


def wedge(p: Part) -> None:
    """The Vane's flat cowl: a chined wedge over a slot intake."""
    def ring(x: float, half: float, lo: float, hi: float) -> list:
        return [(x, a, b) for a, b in rounded([(-half, lo * 0.4), (-half * 0.62, hi), (half * 0.62, hi), (half, lo * 0.4), (half * 0.66, lo), (-half * 0.66, lo)], [0.008, 0.016, 0.016, 0.008, 0.012, 0.012], 4)]
    p.loft([ring(-0.1, 0.05, -0.044, 0.044), ring(-0.02, 0.058, -0.05, 0.051), ring(0.06, 0.058, -0.048, 0.046)], "paint", bevel=0.003, split=0.04, plated=True, worn=0.6)
    p.loft([ring(0.066, 0.058, -0.047, 0.045), ring(0.13, 0.055, -0.038, 0.034), ring(0.186, 0.05, -0.024, 0.021)], "ceramic", bevel=0.003, split=0.04, plated=True, worn=0.6)
    p.loft([ring(0.04, 0.054, -0.044, 0.042), ring(0.09, 0.054, -0.043, 0.041)], "mech")
    # The slot: a steel lip round a dark throat with three splitters.
    p.slab(rounded(rect(-0.043, -0.016, 0.043, 0.014), 0.012), 0.178, 0.196, "steel", 0.0028, plane="yz", holes=[rounded(rect(-0.037, -0.0105, 0.037, 0.0085), 0.008)], inner="mech")
    p.box((0.182, 0, -0.001), (0.004, 0.076, 0.02), "bore", 0.0005, tone=0.0)
    for y in (-0.018, 0, 0.018):
        p.box((0.188, y, -0.001), (0.012, 0.0022, 0.02), "steel", 0.0006)
    p.slab(rect(-0.05, -0.022, 0.03, 0.022), 0.043, 0.0535, "slate", 0.0022, corner=0.006, holes=[slot((x, -0.012), (x, 0.012), 0.0036) for x in (-0.036, -0.022, -0.008, 0.006)], inner="rubber")


def nacelle(drive: str):
    def build(p: Part) -> None:
        saddle(p)
        {"standard": pod, "torch": accumulator, "vane": wedge}[drive](p)
        with p.at(at=(-0.1, 0, 0), scale=0.52):
            ENGINES[drive](p)

    return build


nacelle_standard, nacelle_torch, nacelle_vane = (nacelle(d) for d in ("standard", "torch", "vane"))
