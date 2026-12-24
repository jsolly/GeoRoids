"""The Hauler's three tow rigs, at their mount: the shoe's face on x = 0, paying out along -x."""

from __future__ import annotations

import math

from kit import AFT, DOWN, PORT, UP, Part, circle, rect, slot


def shoe(p: Part, half: float) -> None:
    """The bolted foot every rig stands on: a cast plate with lightening holes and a shear key."""
    p.slab(
        rect(-half, -0.05, half, 0.05), -0.027, 0.0, "steel", 0.0045, plane="yz", corner=0.014,
        holes=[slot((y - 0.018, 0), (y + 0.018, 0), 0.012) for y in (-half * 0.52, 0, half * 0.52)],
        inner="mech",
    )
    p.box((-0.006, 0, 0), (0.012, half * 1.86, 0.088), "mech", 0.003)
    for z in (0.034, -0.034):
        p.bolts((-0.027, -half * 0.88, z), (-0.027, half * 0.88, z), AFT, 7, 0.0062)


def drum(p: Part, at: tuple[float, float, float], half: float, core: float, flange: float, turns: int, line: str) -> None:
    """A cable drum: dished flanges with round lightening holes, a grooved core, laid cable."""
    x, y, z = at
    p.lathe((x, y - half, z), PORT, [(0, core), (half * 2, core)], "mech", fillet=0)
    pitch = half * 2 / turns
    # The cable lies in its grooves as a true helix, two layers deep over part of the width.
    for layer, (first, last) in enumerate(((0, turns), (1, turns * 0.62))):
        r = core + pitch * (0.5 + 0.86 * layer)
        points = []
        steps = int((last - first) * 24)
        for k in range(steps + 1):
            t = first + (last - first) * k / steps
            a = t * 2 * math.pi
            points.append((x + r * math.cos(a), y - half + pitch * (t if layer == 0 else t + 0.5), z + r * math.sin(a)))
        points = [q for q in points if abs(q[1] - y) < half - pitch * 0.42]
        p.tube(points, pitch * 0.49, line, bend=0, sides=8, split=1)
    for side in (1, -1):
        with p.at(at=(x, y + side * half, z), scale=(1, side, 1)):
            holes = [
                circle((flange * 0.68 * math.cos(t), flange * 0.68 * math.sin(t)), flange * 0.14, 20)
                for t in (math.pi * k / 4 + math.pi / 8 for k in range(8))
            ]
            p.slab(
                circle((0, 0), flange * 0.95, 72), 0.0, 0.007, "steel", 0.0015, plane="xz", holes=holes, inner="mech",
            )
            # The rolled rim cable never climbs over, and the hub cap on its bearing.
            p.lathe(
                (0, -0.004, 0), PORT,
                [(0, flange * 0.93), (0, flange * 1.04), (0.014, flange * 1.04), (0.014, flange * 0.93)],
                "steel", fillet=0.0032, closed=True,
            )
            p.lathe(
                (0, 0.004, 0), PORT,
                [(0, flange * 0.46), (0.009, flange * 0.46), (0.014, flange * 0.38), (0.014, flange * 0.24), (0.024, flange * 0.22)],
                ["mech", "mech", "mech", "steel", "steel"], fillet=0.0016,
            )
            p.bolt_ring((0, 0.0175, 0), PORT, flange * 0.33, 6, 0.0034)


def sheave(p: Part, at: tuple[float, float, float], radius: float, width: float) -> None:
    """A pulley: a deep vee groove between rounded cheeks, on a greased pin."""
    x, y, z = at
    w, r = width / 2, radius
    p.lathe(
        (x, y, z), PORT,
        [(-w, r * 0.3), (-w, r), (-w * 0.62, r), (-w * 0.2, r * 0.66), (w * 0.2, r * 0.66), (w * 0.62, r), (w, r), (w, r * 0.3)],
        "steel", fillet=[0.0008, 0.002, 0.0022, 0.003, 0.003, 0.0022, 0.002, 0.0008], closed=True,
    )
    p.lathe((x, y - w * 1.25, z), PORT, [(0, r * 0.32), (w * 2.5, r * 0.32)], "mech", fillet=0.0014)


def hook(p: Part, scale: float = 1, load: str = "amber") -> None:
    """A forged crane hook under its swivel block, hanging from the origin down -z."""
    with p.at(scale=scale):
        # Wedge socket the cable ends in, the swivel's bearing, and the weight round it.
        p.lathe((0, 0, 0.012), DOWN, [(0, 0.0066), (0.004, 0.0092), (0.018, 0.0104), (0.022, 0.0104)], "steel", fillet=0.002)
        p.lathe(
            (0, 0, -0.006), DOWN,
            [(0, 0.012), (0.005, 0.021), (0.031, 0.0225), (0.037, 0.0165), (0.039, 0.011)],
            load, fillet=0.0042,
        )
        p.ring((0, 0, -0.0235), DOWN, 0.0219, 0.0022, "steel")
        p.lathe((0, 0, -0.043), DOWN, [(0, 0.0135), (0.008, 0.0135), (0.011, 0.0085)], "steel", fillet=0.002)
        # The hook: a tapering bar bent round its throat, deepest at the bowl, drawn to a blunt tip.
        path = [(0, 0, -0.05), (0, 0, -0.066)]
        centre, reach = (-0.0255, -0.088), 0.0265
        for k in range(19):
            t = math.radians(18 - 236 * k / 18)
            path.append((centre[0] + reach * math.cos(t), 0, centre[1] + reach * math.sin(t)))
        path.append((-0.055, 0, -0.0655))

        def girth(t: float) -> float:
            bowl = max(0.0, 1 - abs(t - 0.55) / 0.45)
            return 0.0072 + 0.0044 * bowl**0.7 - 0.0026 * max(0.0, (t - 0.82) / 0.18)

        p.tube(path, girth, "steel", bend=0.008, sides=24, dome=0.95, flat=1.0)
        # The safety latch across the throat, sprung on its pin.
        p.tube([(-0.0035, 0, -0.061), (-0.026, 0, -0.0635), (-0.047, 0, -0.0735)], 0.0026, load, bend=0.014, flat=1.0)
        for y in (0.0085, -0.0085):
            p.lathe((-0.0025, y, -0.061), (0, 1 if y > 0 else -1, 0), [(-0.004, 0.0052), (0.002, 0.0052)], "mech", fillet=0.001)


def side_frame(p: Part, outline: list, holes: list, y0: float, y1: float, material: str, corner: float) -> None:
    p.slab(outline, y0, y1, material, 0.0038, plane="xz", corner=corner, holes=holes, inner=material, steps=7)


def standard(p: Part) -> None:
    """Standard Winch: one drum between cast side frames, and a hook on a braced jib."""
    shoe(p, 0.17)
    drum(p, (-0.112, 0, 0.056), 0.086, 0.044, 0.078, 11, "copper")
    for _ in p.pair():
        # Side frame: one big painted casting, open where metal does no work.
        side_frame(
            p,
            [(-0.02, -0.046), (-0.02, 0.062), (-0.086, 0.128), (-0.14, 0.128), (-0.176, 0.074), (-0.158, 0.012), (-0.108, -0.046)],
            [slot((-0.044, -0.022), (-0.09, -0.022), 0.0098), circle((-0.05, 0.057), 0.0145, 24)],
            0.117, 0.135, "paint", 0.02,
        )
        p.slab([(-0.026, -0.036), (-0.026, 0.05), (-0.1, 0.118), (-0.13, 0.118), (-0.16, 0.07), (-0.144, 0.016), (-0.1, -0.036)],
               0.111, 0.12, "mech", 0.002, plane="xz", corner=0.014)
        # The drum's bearing boss in the casting.
        p.lathe((-0.112, 0.13, 0.056), PORT,
                [(0, 0.034), (0.011, 0.034), (0.011, 0.0265), (0.0075, 0.025), (0.0075, 0.0125), (0.0155, 0.0115)],
                ["paint", "steel", "steel", "mech", "steel", "steel"], fillet=0.0022)
        p.bolt_ring((-0.112, 0.1405, 0.056), PORT, 0.0302, 8, 0.0022)
        p.bolts((-0.034, 0.135, 0.036), (-0.034, 0.135, -0.03), PORT, 2, 0.0056)
        # Jib: a box arm with a pocketed web, pinned at the frame's head.
        with p.at(at=(-0.112, 0.0965, 0.106), turn=(180, -3, 0)):
            p.slab(
                [(-0.018, -0.016), (-0.018, 0.018), (0.02, 0.022), (0.185, 0.03), (0.2, 0.018), (0.2, 0.004), (0.185, -0.004), (0.02, -0.016)],
                -0.0065, 0.0065, "steel", 0.0026, plane="xz", corner=0.012,
                holes=[slot((0.045, 0.004), (0.082, 0.0062), 0.0085), slot((0.112, 0.0085), (0.152, 0.0115), 0.0075)],
                inner="mech",
            )
        p.lathe((-0.112, 0.082, 0.106), PORT, [(0, 0.0125), (0.062, 0.0125)], "mech", fillet=0.002)
        p.bolt((-0.112, 0.143, 0.106), PORT, 0.0088)
        p.tube([(-0.128, 0.126, -0.018), (-0.165, 0.118, -0.03), (-0.2, 0.09, 0.03), (-0.165, 0.103, 0.09)], 0.0042, "rubber", bend=0.03)
    # Cross tie, motor and gearbox on the port side.
    p.rod((-0.143, -0.118, 0.108), (-0.143, 0.118, 0.108), 0.0092, "steel")
    for y in (-0.075, 0, 0.075):
        p.lathe((-0.143, y - 0.008, 0.108), PORT, [(0, 0.0125), (0.016, 0.0125)], "mech", fillet=0.002)
    p.lathe((-0.1, 0.137, 0.004), PORT,
            [(0, 0.03), (0.024, 0.03), (0.03, 0.026), (0.06, 0.026), (0.068, 0.018), (0.072, 0.0)],
            ["slate", "slate", "mech", "mech", "slate"], fillet=0.0035)
    for k in range(5):
        p.ring((-0.1, 0.1705 + k * 0.0055, 0.004), PORT, 0.0262, 0.0014, "steel", split=1)
    p.tube([(-0.1, 0.202, 0.004), (-0.1, 0.213, 0.0), (-0.055, 0.212, -0.012), (-0.02, 0.17, -0.02)], 0.0058, "rubber", bend=0.016)
    # Jib head: two cheeks, the sheave between them, a guard over the cable.
    for _ in p.pair():
        p.slab(
            [(-0.262, 0.108), (-0.262, 0.146), (-0.288, 0.166), (-0.324, 0.16), (-0.35, 0.13), (-0.342, 0.092), (-0.312, 0.078), (-0.28, 0.084)],
            0.0185, 0.0275, "amber", 0.0026, plane="xz", corner=0.014,
            holes=[circle((-0.282, 0.144), 0.0072, 18)], inner="amber",
        )
        p.lathe((-0.31, 0.026, 0.116), PORT, [(0, 0.0165), (0.0055, 0.0165), (0.0055, 0.0095), (0.0085, 0.0085)], "steel", fillet=0.0016)
        p.box((-0.272, 0.024, 0.124), (0.02, 0.014, 0.03), "mech", 0.0024)
    p.box((-0.274, 0, 0.152), (0.024, 0.056, 0.012), "amber", 0.0032)
    p.box((-0.262, 0, 0.116), (0.014, 0.052, 0.024), "steel", 0.003)
    sheave(p, (-0.31, 0, 0.116), 0.0335, 0.03)
    # The cable: over the drum, round the sheave and down to the hook.
    drop = -0.31 - 0.0335 * 0.8
    over = [(-0.108, 0.012, 0.117), (-0.292, 0.0, 0.116 + 0.0275)]
    arc = [(-0.31 + 0.0272 * math.cos(t), 0, 0.116 + 0.0272 * math.sin(t)) for t in (math.radians(75 + 105 * k / 10) for k in range(11))]
    p.tube([*over, *arc, (drop, 0, 0.055), (drop, 0, 0.034)], 0.0044, "copper", bend=0.004, sides=12)
    with p.at(at=(drop, 0, 0.03)):
        hook(p, 1.12)


def heavy(p: Part) -> None:
    """Heavy Winch: twin drums geared together in a slab housing, over a three-jaw grab."""
    shoe(p, 0.25)
    for at in ((-0.1, 0, -0.005), (-0.215, 0, 0.075)):
        drum(p, at, 0.166, 0.05, 0.072, 12, "steel")
    for _ in p.pair():
        side_frame(
            p,
            [(-0.02, -0.088), (-0.02, 0.092), (-0.12, 0.17), (-0.3, 0.17), (-0.335, 0.06), (-0.2, -0.088)],
            [slot((-0.05, -0.06), (-0.05, 0.03), 0.011), slot((-0.14, 0.142), (-0.215, 0.142), 0.0095)],
            0.206, 0.234, "ceramic", 0.026,
        )
        for x, z in ((-0.1, -0.005), (-0.215, 0.075)):
            p.lathe((x, 0.23, z), PORT, [(0, 0.05), (0.014, 0.05), (0.02, 0.042), (0.02, 0.024), (0.03, 0.022)], ["slate", "steel", "steel", "mech", "steel"], fillet=0.0032)
            p.bolt_ring((x, 0.249, z), PORT, 0.0335, 8, 0.0034)
        # Lifting ram down to the grab.
        p.tube([(-0.27, 0.156, 0.178), (-0.39, 0.081, 0.126)], 0.0185, "slate")
        p.lathe((-0.386, 0.0835, 0.1277), (-0.12, -0.075, -0.052), [(0, 0.0205), (0.012, 0.0205)], "amber", fillet=0.003)
        p.tube([(-0.38, 0.087, 0.13), (-0.45, 0.044, 0.1)], 0.0108, "steel")
    p.slab(rect(-0.262, -0.2, -0.078, 0.2), 0.162, 0.188, "paint", 0.0065, corner=0.02, holes=[slot((-0.21, y), (-0.13, y), 0.008) for y in (-0.12, -0.08, -0.04, 0, 0.04, 0.08, 0.12)], inner="mech")
    # The grab: a painted head and three forged jaws with hardened tips.
    p.lathe((-0.44, 0, 0.122), DOWN, [(0, 0.034), (0.008, 0.054), (0.022, 0.062), (0.05, 0.062), (0.066, 0.042), (0.07, 0.03)], ["steel", "amber", "amber", "amber", "steel", "steel"], fillet=0.0052, sides=48)
    p.bolt_ring((-0.44, 0, 0.114), UP, 0.044, 8, 0.0036)
    for k in range(3):
        with p.at(at=(-0.44, 0, 0.07), turn=(k * 120 + 60, 0, 0)):
            p.lathe((0.047, -0.016, 0.002), PORT, [(0, 0.0165), (0.032, 0.0165)], "mech", fillet=0.003)
            p.slab(
                [(0.034, 0.012), (0.066, 0.014), (0.106, -0.016), (0.118, -0.06), (0.108, -0.106), (0.062, -0.146), (0.026, -0.158), (0.03, -0.146), (0.07, -0.118), (0.086, -0.082), (0.084, -0.046), (0.062, -0.022), (0.034, -0.012)],
                -0.0125, 0.0125, "steel", 0.0055, plane="xz", corner=0.026, steps=6,
            )
            p.box((0.045, 0, -0.144), (0.036, 0.03, 0.016), "slate", 0.004)


def longline(p: Part) -> None:
    """Longline Reel: one tall spoked wheel on edge, a long lattice boom and a dart."""
    shoe(p, 0.12)
    hub = (-0.118, 0.0, 0.17)
    for _ in p.pair():
        side_frame(p, [(-0.02, -0.034), (-0.02, 0.044), (-0.094, 0.196), (-0.14, 0.196), (-0.114, -0.034)], [slot((-0.066, 0.0), (-0.088, 0.09), 0.013)], 0.046, 0.058, "paint", 0.016)
        p.lathe((hub[0], 0.056, hub[2]), PORT, [(0, 0.026), (0.009, 0.026), (0.013, 0.02), (0.022, 0.012)], ["steel", "steel", "mech", "steel"], fillet=0.002)
        # The wheel: a rolled rim each side of the line, on nine spokes.
        p.lathe((hub[0], 0.0175, hub[2]), PORT, [(-0.004, 0.126), (-0.004, 0.17), (0.004, 0.17), (0.004, 0.126)], "steel", fillet=0.0028, closed=True, sides=64)
        for k in range(9):
            a = 2 * math.pi * k / 9
            c, s = math.cos(a), math.sin(a)
            p.rod((hub[0] + 0.016 * c, 0.022, hub[2] + 0.016 * s), (hub[0] + 0.13 * c, 0.016, hub[2] + 0.13 * s), 0.0054, "amber")
    p.lathe((hub[0], -0.05, hub[2]), PORT, [(0, 0.022), (0.1, 0.022)], "mech", fillet=0.002)
    p.lathe((hub[0], -0.014, hub[2]), PORT, [(0, 0.126), (0, 0.15), (0.028, 0.15), (0.028, 0.126)], "mech", fillet=0.001, closed=True, sides=56)
    for k in range(5):
        p.ring((hub[0], -0.0104 + 0.0052 * k, hub[2]), PORT, 0.1545, 0.0029, "copper", split=1, sides=64)
    # The boom: three chords, webs, and a head sheave.
    a, b = (-0.1, 0.0, 0.02), (-0.56, 0.0, 0.21)
    chords = ((0.021, -0.012), (-0.021, -0.012), (0.0, 0.026))
    spot = lambda t, k: (a[0] + (b[0] - a[0]) * t, chords[k][0] * (1 - 0.5 * t), a[2] + (b[2] - a[2]) * t + chords[k][1] * (1 - 0.4 * t))  # noqa: E731
    for k in range(3):
        p.rod(spot(0, k), spot(1, k), 0.0054, "ceramic")
        for j in range(8):
            p.rod(spot(j / 8, k), spot((j + 1) / 8, (k + 1) % 3), 0.0032, "steel")
    p.box((-0.56, 0, 0.212), (0.034, 0.034, 0.03), "slate", 0.005)
    sheave(p, (-0.585, 0, 0.216), 0.026, 0.02)
    for _ in p.pair():
        p.slab(circle((-0.585, 0.216), 0.02, 24), 0.0115, 0.0155, "amber", 0.0012, plane="xz")
        p.box((-0.572, 0.0135, 0.214), (0.03, 0.004, 0.02), "amber", 0.0012)
    p.tube([(hub[0] - 0.05, 0, hub[2] + 0.147), (-0.58, 0, 0.2355), (-0.603, 0, 0.226), (-0.605, 0, 0.205), (-0.605, 0, 0.118)], 0.0032, "copper", bend=0.012)
    # The dart, nose down: a slim body with three fins and a lit waist.
    with p.at(at=(-0.605, 0, 0.12)):
        p.lathe((0, 0, 0), DOWN, [(0, 0.0055), (0.008, 0.0125), (0.022, 0.015), (0.07, 0.015), (0.076, 0.0125), (0.082, 0.0125), (0.086, 0.0195), (0.096, 0.0205), (0.134, 0.0018)], ["steel", "paint", "paint", "paint", "mech", "mech", "steel", "steel", "steel"], fillet=0.0024)
        p.ring((0, 0, -0.079), DOWN, 0.0128, 0.0024, "light", split=1, tone=0.8)
        for k in range(3):
            with p.at(turn=(k * 120, 0, 0)):
                p.slab([(0.012, -0.008), (0.037, 0.008), (0.037, -0.018), (0.013, -0.05)], -0.0019, 0.0019, "ceramic", 0.0009, plane="xz", corner=0.003)
