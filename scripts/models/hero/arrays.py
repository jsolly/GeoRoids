"""The Scout's three scanner heads, on the nose collar, looking along +x."""

from __future__ import annotations

import math

from kit import AFT, DOWN, FORE, PORT, UP, Part, circle, contour, polar, rect, rounded, slot


def collar(p: Part) -> None:
    """The quick-release socket ring every head locks into."""
    p.lathe((0, 0, 0), FORE, [(-0.03, 0.024), (-0.001, 0.024), (0, 0.0475), (0.012, 0.0475), (0.016, 0.043), (0.016, 0.034), (0.024, 0.03)],
            ["mech", "steel", "steel", "steel", "steel", "mech", "mech"], fillet=0.0018, squash=0.84)
    p.bolt_ring((0.0155, 0, 0), FORE, 0.0375, 10, 0.0021)
    for side in (1, -1):
        p.box((0.006, side * 0.047, 0), (0.014, 0.01, 0.02), "amber", 0.0026)


def bowl(p: Part, radius: float, depth: float, petals: int, material: str, thickness: float = 0.0032) -> None:
    """A petalled dish opening along +x: real gaps between its panels, a rolled rim, ribs behind."""

    def surface(r: float, a: float) -> tuple[float, float, float]:
        return (depth * r * r, r * radius * math.cos(a), r * radius * math.sin(a))

    step = 2 * math.pi / petals
    for k in range(petals):
        lo, hi = k * step, (k + 1) * step
        p.panel(surface, [(0.2, lo), (0.985, lo), (0.985, hi), (0.2, hi)], material, thickness=-thickness, grid=(7, 6), gap=0.0007, bevel=0.0007, segments=1, smooth=50, tone=0.35 + 0.3 * ((k * 0.618) % 1), split=0.03)
    rows = [[surface(r, 2 * math.pi * k / 48) for k in range(48)] for r in (0.02, 0.2, 0.4, 0.6, 0.8, 0.98)]
    back = [[(x - thickness * 1.02, y, z) for x, y, z in row] for row in rows]
    p.loft([*back, *[[(x - 0.0016, y, z) for x, y, z in row] for row in reversed(back)]], "mech", smooth=60, split=0.04)
    p.lathe((0, 0, 0), FORE, [(depth - 0.0045, radius * 0.985), (depth - 0.0045, radius * 1.018), (depth + 0.003, radius * 1.018), (depth + 0.003, radius * 0.985)], "steel", fillet=0.0021, closed=True, sides=80)
    p.lathe((depth * 0.02 - 0.001, 0, 0), FORE, [(-0.002, radius * 0.2), (0.002, radius * 0.2), (0.0045, radius * 0.15), (0.0045, 0)], ["steel", "steel", "steel"], fillet=0.0014)
    for k in range(petals // 2):
        a = k * step * 2
        line = [(depth * r * r - thickness - 0.0032 - 0.006 * (1 - r), r * radius * math.cos(a), r * radius * math.sin(a)) for r in (0.16, 0.4, 0.65, 0.9, 0.99)]
        p.tube(line, 0.0026, "steel", bend=0.03, sides=8, split=1)


def survey(p: Part) -> None:
    """Survey Array: one white dish on a gimbal yoke, its feed on a tripod."""
    collar(p)
    p.slab([(-0.026, -0.012), (-0.026, 0.02), (-0.016, 0.03), (0.016, 0.03), (0.026, 0.02), (0.026, -0.012), (0.018, -0.02), (-0.018, -0.02)], 0.014, 0.084, "slate", 0.0036, plane="yz", corner=0.005)
    p.lathe((0.066, 0, 0.027), UP, [(0, 0.0265), (0.008, 0.0265), (0.01, 0.0235), (0.014, 0.0235), (0.016, 0.0265), (0.022, 0.0265)], ["steel", "steel", "mech", "mech", "steel", "steel"], fillet=0.0018)
    for _ in p.pair():
        p.slab([(0.044, 0.045), (0.088, 0.045), (0.088, 0.09), (0.078, 0.116), (0.058, 0.116), (0.046, 0.09)], 0.0235, 0.0335, "amber", 0.0024, plane="xz", corner=0.009,
               holes=[slot((0.066, 0.062), (0.066, 0.082), 0.0072)], inner="mech")
        p.lathe((0.069, 0.032, 0.102), PORT, [(0, 0.0115), (0.0055, 0.0115), (0.0055, 0.0072), (0.0085, 0.0066)], "steel", fillet=0.0014)
        p.tube([(0.03, 0.02, 0.03), (0.034, 0.028, 0.06), (0.05, 0.03, 0.074)], 0.0028, "rubber", bend=0.02)
    p.rod((0.069, -0.03, 0.102), (0.069, 0.03, 0.102), 0.0085, "mech")
    with p.at(at=(0.092, 0, 0.102), turn=(0, -26, 0)):
        p.lathe((-0.03, 0, 0), FORE, [(0, 0.014), (0.012, 0.0165), (0.03, 0.0225), (0.034, 0.0225)], ["mech", "slate", "slate", "slate"], fillet=0.002)
        bowl(p, 0.108, 0.045, 12, "bone")
        for k in range(3):
            a = 90 + 120 * k
            p.tube([polar(0.079, a, 0.0255), polar(0.011, a, 0.108)], 0.0029, "steel")
            p.lathe(polar(0.079, a, 0.023), FORE, [(0, 0.0062), (0.004, 0.0052)], "mech", fillet=0.0012, sides=12)
        # Feed: a horn looking back into the dish, its cap, and one small lamp let into the tip.
        p.lathe((0.128, 0, 0), AFT, [(0, 0.009), (0.004, 0.0145), (0.014, 0.0145), (0.017, 0.0105), (0.027, 0.0095), (0.036, 0.0125), (0.0365, 0.0105), (0.03, 0.0065)],
                ["steel", "slate", "steel", "slate", "copper", "copper", "bore", "bore"], fillet=[0.0015, 0.0025, 0.0015, 0.001, 0.003, 0.0005, 0.0005, 0], tone=0.2)
        p.lamp((0.1285, 0, 0), FORE, 0.0052, housing="steel")


def deep(p: Part) -> None:
    """Deep Array: a wide hexagon of gold mirrors at the end of a lattice boom."""
    collar(p)
    p.slab([(-0.028, -0.018), (-0.028, 0.016), (-0.018, 0.026), (0.018, 0.026), (0.028, 0.016), (0.028, -0.018), (0.018, -0.026), (-0.018, -0.026)], 0.014, 0.074, "slate", 0.0036, plane="yz", corner=0.005)
    for _ in p.pair():
        p.slab(rect(0.024, -0.013, 0.064, 0.011), 0.0275, 0.031, "ceramic", 0.0014, plane="xz", corner=0.005)
    a, b = (0.068, 0, 0.004), (0.148, 0, 0.05)
    for y, z in ((0.018, 0.012), (-0.018, 0.012), (0.018, -0.012), (-0.018, -0.012)):
        p.rod((a[0], y, a[2] + z), (b[0], y * 0.8, b[2] + z), 0.0036, "steel")
    for k in range(4):
        t, n = k / 4, (k + 1) / 4
        at = lambda s, y, z: (a[0] + (b[0] - a[0]) * s, y * (1 - 0.2 * s), a[2] + (b[2] - a[2]) * s + z)  # noqa: E731
        for y in (0.018, -0.018):
            p.rod(at(t, y, 0.012), at(n, y, -0.012), 0.0022, "steel")
        for z in (0.012, -0.012):
            p.rod(at(t, 0.018, z), at(n, -0.018, z), 0.0022, "steel")
    with p.at(at=(0.155, 0, 0.055), turn=(0, -24, 0)):
        step = 0.074
        cells = [((q + r / 2) * step, r * step * 0.866) for q in range(-2, 3) for r in range(-2, 3) if abs(q + r) <= 2 and (q or r)]
        hexagon = [(step * 0.555 * math.cos(math.pi * (k + 0.5) / 3), step * 0.555 * math.sin(math.pi * (k + 0.5) / 3)) for k in range(6)]
        for y, z in cells:
            out = math.hypot(y, z) / (step * 2)
            with p.at(at=(out * out * 0.034, y, z), turn=(math.degrees(math.atan2(y, 0.24)) * -0.52, math.degrees(math.atan2(z, 0.24)) * 0.52, 0)):
                p.slab(hexagon, -0.0036, 0.0036, "gold", 0.0011, plane="yz", corner=0.005, split=0.03)
                p.slab([(y_ * 0.8, z_ * 0.8) for y_, z_ in hexagon], -0.0105, -0.003, "mech", 0.0016, plane="yz", corner=0.004)
                p.lathe((-0.0095, 0, 0), AFT, [(0, 0.012), (0.004, 0.012), (0.007, 0.0065)], "steel", fillet=0.0012, sides=16)
        for k in range(6):
            angle = 60 * k
            p.tube([polar(0.012, angle, -0.034), polar(step * 0.9, angle, -0.016), polar(step * 1.95, angle, 0.012)], 0.0046, "steel", bend=0.04)
        ring = [polar(step * 1.72, 30 + 60 * k, 0.0085) for k in range(7)]
        p.tube(ring, 0.0036, "mech", bend=0.02)
        p.lathe((-0.044, 0, 0), FORE, [(0, 0.018), (0.01, 0.027), (0.03, 0.03), (0.046, 0.026), (0.05, 0.02)], ["mech", "slate", "slate", "steel", "steel"], fillet=0.0035)
        for k in range(3):
            angle = 90 + 120 * k
            p.tube([polar(0.133, angle, 0.02), polar(0.012, angle, 0.168)], 0.0031, "steel")
        p.lathe((0.158, 0, 0), FORE, [(0, 0.0235), (0.004, 0.025), (0.009, 0.025), (0.016, 0.017), (0.026, 0.0125)], ["gold", "steel", "steel", "slate", "slate"], fillet=0.0018)
        p.lamp((0.184, 0, 0), FORE, 0.0062, housing="steel")


def quick(p: Part) -> None:
    """Quick Array: a flat drum of emitters under a glass band, bristling with whips."""
    collar(p)
    p.slab([(-0.03, -0.018), (-0.03, 0.012), (0.03, 0.012), (0.03, -0.018)], 0.016, 0.11, "ceramic", 0.0045, plane="yz", corner=0.008)
    p.slab(rect(0.022, -0.0125, 0.1, 0.0065), -0.0325, 0.0325, "slate", 0.0024, plane="xz", corner=0.006, holes=[slot((x, -0.007), (x, 0.001), 0.003) for x in (0.036, 0.048, 0.06)], inner="rubber")
    with p.at(at=(0.085, 0, 0.012)):
        p.lathe((0, 0, 0), UP, [(0, 0.058), (0.004, 0.07), (0.016, 0.0735), (0.02, 0.066)], ["mech", "steel", "steel", "mech"], fillet=0.003)
        p.lathe((0, 0, 0), UP, [(0.018, 0.0), (0.018, 0.0555), (0.05, 0.0555)], "mech", fillet=0.002)
        for k in range(12):
            with p.at(turn=(30 * k, 0, 0)):
                p.box((0.0565, 0, 0.0335), (0.006, 0.017, 0.022), "slate", 0.0016)
                p.lamp((0.0595, 0, 0.0335), FORE, 0.0046, light="lamp" if k % 4 == 0 else "light", housing="mech")
            with p.at(turn=(30 * k + 15, 0, 0)):
                p.box((0.063, 0, 0.0335), (0.0065, 0.0035, 0.03), "steel", 0.001)
        p.lathe((0, 0, 0), UP, [(0.047, 0.0), (0.047, 0.066), (0.051, 0.0735), (0.06, 0.0735), (0.068, 0.062), (0.074, 0.034), (0.076, 0.0)],
                ["mech", "steel", "steel", "paint", "paint", "paint", "paint"], fillet=0.004)
        p.bolt_ring((0, 0, 0.0745), UP, 0.0245, 6, 0.0024)
        p.lathe((0, 0, 0.073), UP, [(0, 0.016), (0.006, 0.014), (0.01, 0.006), (0.0105, 0)], "ceramic", fillet=0.002)
    for _ in p.pair():
        p.lathe((0.112, 0.034, -0.002), (0.8, 0.6, 0.1), [(-0.006, 0.0075), (0.008, 0.0075), (0.012, 0.005)], "steel", fillet=0.0015)
        p.tube([(0.115, 0.036, -0.0015), (0.238, 0.122, 0.018)], lambda t: 0.0038 - 0.0018 * t, "steel")
        p.lamp((0.2395, 0.123, 0.0185), (0.8, 0.6, 0.1), 0.0042, housing="mech")
        p.tube([(0.06, 0.05, 0.022), (0.03, 0.118, 0.155)], lambda t: 0.0036 - 0.0018 * t, "steel")
        p.lathe((0.0305, 0.117, 0.153), (-0.2, 0.4, 0.8), [(0, 0.004), (0.004, 0.0062), (0.01, 0.0052), (0.014, 0.0)], "amber", fillet=0.0012, sides=14)
