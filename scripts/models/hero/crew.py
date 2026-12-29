"""The crew and the tubs they sit in: what shows through a hero ship's glass.

A pilot is built round the seat it is strapped into (x fore, y to port, z up, the seat pan at the
origin) with the throttle under its left hand. The head, that arm and the lever are parts of their
own, which `src/rendering/hangar/hero/heroCrew.ts` turns about the joints below; the rest of the
pilot belongs to the tub. The Hauler's two sit mirrored, their throttles side by side between them.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from kit import FORE, UP, P2, P3, Part, contour, fair, lifted, rect, rounded, slot, spline
from mathutils import Vector

# Joints of the pilot's throttle arm, its neck and the lever; `JOINTS` in heroCrew.ts has them too.
NECK: P3 = (0.03, 0.0, 0.121)
SHOULDER: P3 = (0.02, 0.051, 0.1)
ELBOW: P3 = (0.024, 0.072, 0.052)
HAND: P3 = (0.092, 0.058, 0.082)
LEVER: P3 = (0.092, 0.058, 0.034)

#: The helmet: its middle and half axes.
HELMET, SKULL = (0.046, 0.0, 0.158), (0.0375, 0.0325, 0.036)


@dataclass(frozen=True)
class Seat:
    """Where a pilot sits in a ship, and whether it is the mirrored one."""

    at: P3
    side: int = 1


SCOUT_SEAT = Seat((0.236, 0.0, 0.074))
HAULER_SEAT = Seat((-0.112, 0.088, 0.088), -1)


def _sleeve(base: float, folds: Sequence[tuple[float, float]], taper: float = 0.0) -> Callable[[float], float]:
    """A sleeve's radius along it: `taper` to its end, with a ring of cloth bunched up at each fold."""

    def radius(t: float) -> float:
        bunched = sum(size * math.exp(-(((t - at) / 0.035) ** 2)) for at, size in folds)
        return base * (1 - taper * t) + bunched

    return radius


def _limb(p: Part, a: P3, b: P3, radius: Callable[[float], float], material: str = "cloth", steps: int = 15, sides: int = 14) -> None:
    line = [tuple(Vector(a).lerp(Vector(b), k / steps)) for k in range(steps + 1)]
    p.tube(line, radius, material, bend=0, sides=sides, dome=0.8, split=0.05)


def _hose(p: Part, line: Sequence[P3], radius: float, material: str = "rubber", rings: int = 0, sides: int = 7, steps: int = 4) -> None:
    """A hose on a smooth line; `rings` ribs round it."""
    path = spline(line, steps)
    p.tube(path, radius, material, bend=0, sides=sides, split=0.05)
    for k in range(rings):
        at = path[1 + round(k * (len(path) - 3) / max(1, rings - 1))]
        ahead = path[min(len(path) - 1, path.index(at) + 1)]
        p.lathe(at, tuple(Vector(ahead) - Vector(at)), [(-0.0011, radius), (-0.0011, radius * 1.24), (0.0011, radius * 1.24), (0.0011, radius)], "mech", fillet=0, closed=True, sides=8, split=1)


def _strap(p: Part, line: Sequence[P3], out: Sequence[P3], width: float, material: str = "rubber", thick: float = 0.0022) -> None:
    """Webbing laid along `line`, its flat turned to `out`."""
    rings = []
    points = [Vector(q) for q in line]
    for i, q in enumerate(points):
        along = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
        up = Vector(out[i]).normalized()
        side = along.cross(up).normalized() * width / 2
        lift = up * thick
        rings.append([tuple(q - side), tuple(q + side), tuple(q + side + lift), tuple(q - side + lift)])
    p.loft(rings, material, bevel=0.0005, angle=50, split=0.05, worn=0.8)


# --- the pilot ----------------------------------------------------------------------------


def _chest(z: float) -> tuple[float, float, float]:
    """The torso's middle fore and aft, and its half depth and half width, at height `z`."""
    table = ((-0.012, -0.004, 0.026, 0.034), (0.004, -0.002, 0.03, 0.038), (0.03, 0.0, 0.027, 0.0335), (0.06, 0.006, 0.031, 0.04), (0.086, 0.012, 0.032, 0.047), (0.104, 0.02, 0.026, 0.044), (0.116, 0.027, 0.0195, 0.025))
    mid, deep, wide = fair(table, z)
    return mid, deep, wide


def _front(z: float, across: float, lift: float = 0.0) -> P3:
    """A point on the chest `across` its half width, `lift` out of it."""
    mid, deep, wide = _chest(z)
    a = max(-0.98, min(0.98, across))
    return (mid + (deep + lift) * (1 - abs(a) ** 2.6) ** (1 / 2.6), a * (wide + lift), z)


def torso(p: Part) -> None:
    """Strapped in: a folded pressure suit, a five-point harness on a buckle, a chest box and its hoses."""
    rings = []
    for k in range(21):
        z = -0.012 + 0.128 * k / 20
        mid, deep, wide = _chest(z)
        # Cloth gathers at the waist and under the arms.
        gather = 0.0014 * math.sin(k * 2.47) * (1 if z < 0.05 else 0.45)
        ring = []
        for n in range(24):
            t = 2 * math.pi * n / 24
            c, s = math.cos(t), math.sin(t)
            crease = 0.0011 * math.sin(3 * t + k * 1.04) * (0.5 + 0.5 * math.sin(k * 0.91))
            ring.append((mid + math.copysign(abs(c) ** 0.77, c) * (deep + gather + crease), math.copysign(abs(s) ** 0.77, s) * (wide + gather + crease), z))
        rings.append(ring)
    p.loft(rings, "cloth", smooth=80, split=0.05, tone=0.42)
    # The neck ring the helmet locks into.
    p.lathe((0.028, 0, 0.113), (0.1, 0, 1), [(0, 0.0235), (0.0036, 0.0245), (0.0052, 0.0225), (0.0085, 0.0225), (0.0095, 0.019)], ["mech", "steel", "slate", "steel", "steel"], fillet=0.0007, sides=28, split=0.05)
    for k in range(3):
        t = math.radians((-70, 0, 70)[k])
        p.box((0.0285 + 0.0245 * math.cos(t), 0.0245 * math.sin(t), 0.1165), (0.005, 0.005, 0.005), "amber", 0.0009, segments=1, split=1)
    # Shoulder caps over the arms' roots, each with a strap clip.
    for y in (0.051, -0.051):
        p.lathe((0.02, y * 0.93, 0.098), (0.12, math.copysign(0.62, y), 0.78), contour([(-0.006, 0.0185), (0.002, 0.019), (0.0066, 0.0158), (0.0088, 0.0098), (0.0092, 0.0)], 3), "slate", fillet=0, smooth=70, sides=20, split=0.05, worn=0.9)
        p.lathe((0.0213, y * 1.05, 0.107), (0.12, math.copysign(0.62, y), 0.78), [(-0.002, 0.0128), (0.0012, 0.0128), (0.0018, 0.0118), (0.0018, 0.0)], ["enamel", "enamel", "slate"], fillet=0.0005, sides=20, split=0.05, worn=0.9)
    # Harness: two shoulder straps down to the buckle, a lap belt and the crotch strap.
    heights = [0.112, 0.104, 0.095, 0.082, 0.068, 0.054, 0.042, 0.034]
    for side in (1, -1):
        spots = [(z, side * (0.62 - 0.52 * k / 7)) for k, z in enumerate(heights)]
        line = [_front(z, a, 0.0004) for z, a in spots]
        out = [tuple(Vector(_front(z, a, 0.004)) - Vector(_front(z, a, 0))) for z, a in spots]
        _strap(p, line, out, 0.0088, "amber")
        z, a = 0.078, side * 0.38
        at, up = Vector(_front(z, a, 0.0026)), Vector(_front(z, a, 0.006)) - Vector(_front(z, a, 0))
        with p.at(at=tuple(at), axes=_facing(up)):
            p.slab(rounded(rect(-0.0058, -0.0036, 0.0058, 0.0036), 0.001), 0, 0.0022, "steel", 0.0005, holes=[rect(-0.0044, -0.0021, 0.0044, -0.0005), rect(-0.0044, 0.0007, 0.0044, 0.0021)], inner="mech", split=1)
        lap = [(0.03 - 0.018 * (k / 5) ** 1.4, side * (0.1 + 0.88 * k / 5)) for k in range(6)]
        _strap(p, [_front(z_, a_, 0.0004) for z_, a_ in lap], [tuple(Vector(_front(z_, a_, 0.004)) - Vector(_front(z_, a_, 0))) for z_, a_ in lap], 0.0088, "amber")
    _strap(p, [_front(z, 0, 0.0004) for z in (0.028, 0.014, 0.0)], [(1, 0, 0)] * 3, 0.0076, "amber")
    hub = Vector(_front(0.032, 0, 0.002))
    p.lathe(tuple(hub), (1, 0, 0.12), [(0, 0.0074), (0.0032, 0.0074), (0.0042, 0.0058), (0.0042, 0.0034), (0.0058, 0.003)], ["mech", "steel", "steel", "amber", "amber"], fillet=0.0005, sides=20, split=1)
    # The chest box: a small display, two dials and the hoses that feed the suit.
    box = Vector(_front(0.064, 0, 0.0))
    with p.at(at=(box.x + 0.004, 0, 0.066), turn=(0, -8, 0)):
        p.slab(rounded(rect(-0.0165, -0.0105, 0.0165, 0.0105), 0.0025), -0.005, 0.0085, "slate", 0.0014, plane="yz", split=0.05, worn=0.9)
        p.slab(rounded(rect(-0.0135, -0.0015, 0.0045, 0.0082), 0.001), 0.0075, 0.0092, "screen", 0, plane="yz", plated=True, tone=0.1, split=1)
        for y, z in ((0.0098, 0.0052), (0.0098, -0.0052)):
            p.lathe((0.0085, y, z), FORE, [(0, 0.0033), (0.002, 0.0033), (0.0026, 0.0024)], ["steel", "steel", "mech"], fillet=0.0003, sides=12, split=1)
        for y in (-0.0105, -0.0045, 0.0015):
            p.lathe((0.0082, y, -0.0058), FORE, [(0, 0.0016), (0.0014, 0.0013)], "light" if y < 0 else "lamp", fillet=0, sides=8, split=1, tone=0.8)
    for side in (1, -1):
        _hose(p, [(box.x + 0.008, side * 0.011, 0.056), (box.x + 0.017, side * 0.022, 0.046), (box.x + 0.004, side * 0.041, 0.043), (-0.01, side * 0.05, 0.036), (-0.036, side * 0.046, 0.03)], 0.0034, "rubber", rings=10)
        p.lathe((box.x + 0.0065, side * 0.0108, 0.0572), (0.7, side * 0.5, -0.6), [(0, 0.0048), (0.0045, 0.0046)], "steel", fillet=0.0005, sides=12, split=1)
    # A checklist strapped to one thigh, and the legs down to the pedals.
    for side in (1, -1):
        hip, knee, foot = (0.004, side * 0.021, 0.0), (0.104, side * 0.03, 0.03), (0.168, side * 0.03, -0.034)
        _limb(p, hip, knee, _sleeve(0.0205, ((0.16, 0.0016), (0.3, 0.0012), (0.84, 0.0016), (0.93, 0.0012)), 0.24))
        _limb(p, knee, foot, _sleeve(0.0158, ((0.08, 0.0014), (0.2, 0.001), (0.74, 0.0012)), 0.22))
        _guard(p, knee, (0.42, 0, 1), 0.0128, 0.0115, 0.0142)
        p.box((0.176, side * 0.03, -0.042), (0.036, 0.021, 0.016), "rubber", 0.0045, split=1)
        for t in (0.42, 0.62):
            q = Vector(hip).lerp(Vector(knee), t)
            r = 0.0205 * (1 - 0.24 * t) + 0.0006
            p.lathe(tuple(q), tuple(Vector(knee) - Vector(hip)), [(-0.0028, r - 0.0005), (-0.0028, r + 0.0012), (0.0028, r + 0.0012), (0.0028, r - 0.0005)], "rubber", fillet=0.0004, closed=True, sides=18, split=1)
    with p.at(at=(0.056, -0.0255, 0.0345), turn=(0, -17, 0)):
        p.slab(rounded(rect(-0.0175, -0.0115, 0.0175, 0.0115), 0.0015), 0, 0.0024, "slate", 0.0006, split=1)
        p.slab(rect(-0.015, -0.0092, 0.015, 0.0092), 0.002, 0.0031, "screen", 0, plated=True, tone=0.5, split=1)


def _facing(out: Sequence[float]):  # noqa: ANN202
    """A frame whose z looks along `out`."""
    from kit import frame

    return frame(out)


def _guard(p: Part, joint: P3, out: P3, off: float, half: float, long: float) -> None:
    """A joint's hard guard: a scuffed plate `off` it along `out`, with a padded shell, three grip ribs."""
    way = Vector(out).normalized()
    with p.at(at=tuple(Vector(joint) + way * off), axes=_facing(out)):
        p.slab(rounded(rect(-long, -half, long, half), half * 0.45), -0.006, 0.0012, "rubber", 0.0022, segments=1, split=1, tone=0.4)
        p.slab(rounded(rect(-long * 0.8, -half * 0.78, long * 0.8, half * 0.78), half * 0.34), 0.0008, 0.0036, "mech", 0.0012, split=1, worn=1.0)
        for k in (-1, 0, 1):
            p.slab(slot((long * 0.36 * k, -half * 0.42), (long * 0.36 * k, half * 0.42), 0.0011, 2), 0.0032, 0.0048, "rubber", 0, split=1, tone=0.4)


def sleeve_and_hand(p: Part, elbow: P3, hand: P3, grip: P3) -> None:
    """A forearm with its cuff and a gloved hand closed round a grip that points along `grip`."""
    e, h = Vector(elbow), Vector(hand)
    along = (h - e).normalized()
    wrist = h - along * 0.021
    _limb(p, elbow, tuple(wrist), _sleeve(0.0152, ((0.1, 0.0013), (0.22, 0.0012), (0.36, 0.0008), (0.72, 0.0009), (0.84, 0.0011)), 0.26))
    # The locking cuff, and a strapped readout on the sleeve.
    p.lathe(tuple(wrist - along * 0.003), tuple(along), [(0, 0.0112), (0, 0.0134), (0.0028, 0.0138), (0.0038, 0.0126), (0.007, 0.0126), (0.007, 0.0105)], ["steel", "steel", "slate", "steel", "steel", "steel"], fillet=0.0005, closed=True, sides=22, split=1)
    up = Vector(grip).normalized()
    side = along.cross(up).normalized()
    at = e.lerp(wrist, 0.56) + (up * 0.8 + side * 0.12).normalized() * 0.0118
    with p.at(at=tuple(at), axes=_facing(up - along * up.dot(along))):
        p.slab(rounded(rect(-0.0075, -0.0095, 0.0075, 0.0095), 0.0014), 0, 0.0036, "slate", 0.0008, split=1)
        p.slab(rect(-0.0055, -0.0075, 0.0055, 0.0075), 0.0032, 0.0042, "screen", 0, plated=True, tone=0.3, split=1)
    # The palm lies beside the grip; the fingers go round in front of it, the thumb behind.
    palm = [
        [tuple(h + along * a + side * s * w + up * u * t) for s, u in ((-1, -0.75), (1, -0.75), (1.12, 0), (1, 0.75), (-1, 0.75), (-1.12, 0))]
        for a, w, t in ((-0.019, 0.0086, 0.0098), (-0.01, 0.0088, 0.0125), (0.0, 0.0072, 0.013), (0.006, 0.0056, 0.0122))
    ]
    p.loft(palm, "rubber", bevel=0.0028, angle=20, segments=2, split=0.05, smooth=80, tone=0.4)
    p.loft([[tuple(h + along * a + side * (-0.0088 - 0.0014 * b) + up * u * 0.0098) for u, b in ((-1, 0), (-0.8, 1), (0.8, 1), (1, 0))] for a in (-0.012, 0.0)], "slate", bevel=0.0008, angle=20, split=1, worn=1.0)
    for k in range(4):
        rise = (0.0098 - 0.0064 * k) * 1.02
        r = (0.0038, 0.0041, 0.004, 0.0035)[k]
        root = h + along * 0.004 - side * 0.0062 + up * rise
        line = [root, root + along * 0.0098 - side * 0.0012, root + along * 0.0142 + side * 0.0078, root + along * 0.0088 + side * 0.0142, root + along * 0.0022 + side * 0.0128]
        p.tube([tuple(q) for q in line], r, "rubber", bend=0.0042, sides=9, dome=0.9, split=0.05, tone=0.4)
        knuckle = root + along * 0.0082 - side * 0.0036
        p.lathe(tuple(knuckle), tuple(-side + along * 0.35), [(0, r * 0.86), (0.0014, r * 0.7), (0.002, 0)], "mech", fillet=0, sides=9, split=1, smooth=70)
    thumb = [h - along * 0.012 + up * 0.0092 + side * 0.004, h - along * 0.004 + up * 0.0152 + side * 0.0084, h + along * 0.0055 + up * 0.0142 + side * 0.0078]
    p.tube([tuple(q) for q in thumb], 0.0043, "rubber", bend=0.005, sides=9, dome=0.9, split=0.05, tone=0.4)


def stick_arm(p: Part) -> None:
    """The right arm, at rest on the side stick."""
    shoulder, elbow, hand = (0.02, -0.051, 0.1), (0.026, -0.073, 0.052), (0.09, -0.06, 0.08)
    _limb(p, shoulder, elbow, _sleeve(0.0185, ((0.3, 0.0013), (0.5, 0.0012), (0.82, 0.0016), (0.92, 0.0012)), 0.14))
    _guard(p, elbow, (-0.35, -0.5, -0.6), 0.0112, 0.0095, 0.0112)
    sleeve_and_hand(p, elbow, hand, (0.08, 0.12, 1))
    p.tube([(0.091, -0.0597, 0.036), (0.0915, -0.0596, 0.066), (0.0945, -0.058, 0.0985)], 0.0052, "mech", bend=0.01, sides=12, split=1)
    p.lathe((0.0945, -0.0578, 0.0978), UP, [(0, 0.0062), (0.0062, 0.0066), (0.0085, 0.0052)], ["slate", "slate", "steel"], fillet=0.001, sides=16, split=1)
    p.lamp((0.0945, -0.0578, 0.1064), UP, 0.0022, light="lamp", housing="mech")


def reach(p: Part) -> None:
    """The throttle arm above the elbow."""
    with p.surroundings():
        torso(p)
    _limb(p, SHOULDER, ELBOW, _sleeve(0.0185, ((0.3, 0.0013), (0.5, 0.0012), (0.82, 0.0016), (0.92, 0.0012)), 0.14))


def grip(p: Part) -> None:
    """The throttle arm below the elbow, its hand closed on the lever."""
    with p.surroundings():
        quadrant(p)
    _guard(p, ELBOW, (-0.35, 0.5, -0.6), 0.0112, 0.0095, 0.0112)
    # Its own mirror of the stick hand: the back of the glove faces outboard.
    with p.at(scale=(1, -1, 1)):
        sleeve_and_hand(p, (ELBOW[0], -ELBOW[1], ELBOW[2]), (HAND[0], -HAND[1], HAND[2]), (-0.05, 0.1, 1))


def lever(p: Part) -> None:
    """The throttle: a flat arm out of its slot and a ridged grip with a guarded button."""
    x, y, z = LEVER
    p.slab(rounded([(x - 0.0042, z - 0.012), (x + 0.0042, z - 0.012), (x + 0.0032, z + 0.034), (x - 0.0032, z + 0.034)], 0.001), y - 0.0019, y + 0.0019, "steel", 0.0007, plane="xz", split=1)
    p.tube([(x, y, z + 0.03), (x, y, z + 0.064)], 0.0062, "slate", sides=14, dome=0.7, split=1)
    for k in range(3):
        p.lathe((x, y, z + 0.0365 + 0.0095 * k), UP, [(-0.001, 0.0062), (-0.001, 0.007), (0.001, 0.007), (0.001, 0.0062)], "rubber", fillet=0, closed=True, sides=14, split=1)
    p.lathe((x, y, z + 0.0635), UP, [(0, 0.0052), (0.0024, 0.0048), (0.0036, 0.003)], "amber", fillet=0.0006, sides=14, split=1)


def quadrant(p: Part) -> None:
    """The box the lever runs in: a slotted top with a lit scale."""
    x, y, z = LEVER
    with p.at(at=(x, y, z)):
        p.slab(rounded(rect(-0.034, -0.0145, 0.036, 0.0145), 0.003), -0.03, 0.0, "slate", 0.0016, holes=[slot((-0.024, 0), (0.026, 0), 0.0028)], inner="rubber", split=0.05, worn=0.8)
        p.strip([(-0.024, 0.0085, 0.0006), (0.026, 0.0085, 0.0006)], 0.0011)
        for k in range(6):
            p.box((-0.024 + 0.01 * k, 0.0052, 0.0003), (0.001, 0.0028, 0.0008), "stencil", 0, split=1)
        for dx in (-0.029, 0.031):
            for dy in (-0.0105, 0.0105):
                p.bolt((dx, dy, 0), UP, 0.0011)


def head(p: Part) -> None:
    """A sealed helmet: a moulded shell with a crest and ear cups, and a deep mirrored visor in a metal rim."""
    with p.surroundings():
        torso(p)
        p.slab(rounded(rect(-0.05, 0.05, 0.05, 0.1), 0.005), 0.15, 0.16, "screen", 0, plane="yz")
    (cx, cy, cz), (ax, ay, az) = HELMET, SKULL

    def skin(turn: float, up: float, lift: float = 0.0) -> P3:
        """`turn` round from dead ahead and `up` from the level, both in radians."""
        c = math.cos(up)
        jaw = 1 - 0.13 * max(0.0, -math.sin(up)) ** 1.5
        return (cx + (ax * jaw + lift) * c * math.cos(turn), cy + (ay * jaw + lift) * c * math.sin(turn), cz + (az + lift) * math.sin(up))

    rows = [[skin(2 * math.pi * n / 36, math.radians(-64 + 154 * k / 18)) if k < 18 else (cx, cy, cz + az) for n in range(36)] for k in range(19)]
    p.loft([[(x + 1e-5 * math.cos(math.pi * n / 18), y + 1e-5 * math.sin(math.pi * n / 18), z) for n, (x, y, z) in enumerate(r)] for r in rows], "ceramic", smooth=80, split=0.05, worn=0.6)
    # The visor stands proud of the shell, down over the whole face.
    top, low, wide = math.radians(33), math.radians(-37), math.radians(82)

    def pane(s: float, t: float, lift: float = 0.0028) -> P3:
        """`s` across the visor, -1 to 1, and `t` up it, 0 to 1."""
        dip = 1 - 0.2 * abs(s) ** 3
        middle = (top + low) / 2
        return skin(s * wide, middle + (low + (top - low) * t - middle) * dip, lift * (1 + 0.5 * (1 - s * s)))

    p.loft([[pane(1 - 2 * k / 20, n / 10) for n in range(11)] for k in range(21)], "visor", closed=False, thickness=0.002, smooth=85, split=0.05, tone=0.5)
    rim = [pane(s, 1) for s in (k / 12 - 1 for k in range(25))]
    rim += [pane(1, 1 - k / 6) for k in range(1, 7)] + [pane(1 - k / 12, 0) for k in range(1, 25)] + [pane(-1, k / 6) for k in range(1, 6)]
    path = [Vector(q) for q in rim]
    ring = []
    for i, q in enumerate(path):
        ahead = (path[(i + 1) % len(path)] - path[i - 1]).normalized()
        out = (q - Vector((cx, cy, cz))).normalized()
        side = ahead.cross(out).normalized()
        ring.append([tuple(q + side * a + out * b) for a, b in ((-0.0014, -0.004), (0.0026, -0.004), (0.0028, 0.0008), (0.0012, 0.0017), (-0.0012, 0.0012))])
    p.loft([*ring, ring[0]], "slate", caps=False, bevel=0.0004, angle=50, split=0.05, worn=1.0)
    # A painted band over the crown and a low crest down the middle of it.
    def band(half: float, a: float, b: float, material: str, lift: float) -> None:
        turns = [math.radians(a + (b - a) * k / 16) for k in range(17)]
        rows_ = []
        for t in turns:
            q = Vector((cx + (ax + lift) * math.cos(t), 0, cz + (az + lift) * math.sin(t)))
            rows_.append([(q.x, cy + half * s, q.z - (half * s) ** 2 * 12) for s in (-1, -0.5, 0, 0.5, 1)])
        p.loft(rows_, material, closed=False, thickness=0.002, bevel=0.0005, angle=50, split=0.05, worn=0.9, plated=False)

    band(0.0118, 42, 168, "enamel", 0.0008)
    band(0.0032, 48, 160, "slate", 0.0026)
    # Ear cups: the visor's hinge, a lamp, and the lines that go down to the suit.
    for side in (1, -1):
        out = (0, side, 0.04)
        p.lathe((cx - 0.004, side * (ay - 0.0022), cz - 0.002), out, [(0, 0.0142), (0.0042, 0.0142), (0.0058, 0.012), (0.0058, 0.0086), (0.0036, 0.0078), (0.0036, 0.004), (0.0074, 0.0036)], ["slate", "slate", "steel", "steel", "mech", "mech", "steel"], fillet=0.0007, sides=24, split=1, worn=1.0)
        for k in range(4):
            t = math.radians(45 + 90 * k)
            p.bolt((cx - 0.004 + 0.0104 * math.cos(t), side * (ay + 0.0035), cz - 0.002 + 0.0104 * math.sin(t)), out, 0.0011)
        p.lamp((cx + 0.008, side * (ay * 0.9), cz + 0.02), (0.35, side, 0.7), 0.0022, light="light", housing="mech")
        _hose(p, [skin(side * 1.95, -0.42, -0.001), skin(side * 2.0, -0.72, 0.007), (cx - 0.02, side * 0.021, cz - 0.04)], 0.0034, "rubber", rings=4, steps=4)
    # The breathing block under the chin.
    chin = Vector(skin(0, math.radians(-50), 0.001))
    with p.at(at=tuple(chin), turn=(0, 42, 0)):
        p.slab(rounded(rect(-0.0115, -0.0062, 0.0115, 0.0062), 0.002), -0.006, 0.0052, "slate", 0.0012, plane="yz", split=1)
        for y in (-0.0062, 0.0, 0.0062):
            p.slab(slot((y, -0.003), (y, 0.003), 0.0012), 0.005, 0.0056, "rubber", 0, plane="yz", split=1)


def pilot(p: Part) -> None:
    """All of a pilot but the parts that move."""
    seat(p)
    torso(p)
    stick_arm(p)
    quadrant(p)


def seat(p: Part) -> None:
    """A carbon shell with bolsters, side guns to fire it by, and two yellow handles over the headrest."""
    back = [(-0.032, -0.022), (0.034, -0.03), (0.034, -0.0165), (-0.022, -0.012), (-0.02, 0.03), (-0.008, 0.095), (0.0, 0.142), (-0.01, 0.172), (-0.026, 0.172), (-0.022, 0.13), (-0.036, 0.05)]
    p.slab(back, -0.033, 0.033, "carbon", 0.0035, plane="xz", corner=0.004, split=0.05)
    for y in (0.0385, -0.0385):
        p.slab([(-0.036, -0.03), (0.036, -0.034), (0.04, -0.012), (0.0, 0.0), (-0.012, 0.05), (-0.004, 0.096), (-0.026, 0.104), (-0.04, 0.05)], y - 0.0065, y + 0.0065, "slate", 0.0025, plane="xz", corner=0.004, split=0.05, worn=0.8)
        p.tube([(-0.0325, y, -0.03), (-0.0345, y, 0.06), (-0.021, y * 0.82, 0.164)], 0.0052, "steel", bend=0.03, sides=12, split=0.05)
    # Headrest, padded, and the handles.
    for y in (0.0165, -0.0165):
        p.slab(rounded(rect(y - 0.0125, 0.146, y + 0.0125, 0.182), 0.005), -0.0135, 0.0015, "cloth", 0.004, plane="yz", split=0.05, tone=0.2)
        p.tube([(-0.012, y - 0.0085, 0.176), (-0.007, y - 0.008, 0.196), (-0.007, y + 0.008, 0.196), (-0.012, y + 0.0085, 0.176)], 0.0024, "amber", bend=0.005, sides=9, split=1)


# --- the tubs -----------------------------------------------------------------------------


def _toggles(p: Part, a: P3, b: P3, count: int, flip: Callable[[int], float] = lambda k: (18, -16, 18, 18, -16)[k % 5]) -> None:
    """A row of toggle switches, each thrown its own way."""
    for k in range(count):
        t = k / max(1, count - 1)
        at = tuple(u + (v - u) * t for u, v in zip(a, b, strict=True))
        p.lathe(at, UP, [(0, 0.0021), (0.0008, 0.0021), (0.0008, 0.0012)], "steel", fillet=0, sides=5, split=1)
        lean = math.radians(flip(k))
        p.tube([(at[0], at[1], at[2] + 0.0006), (at[0] + 0.006 * math.sin(lean), at[1], at[2] + 0.006 * math.cos(lean))], 0.0008, "bone", sides=6, split=1)


def _console(p: Part, x0: float, x1: float, y: float, half: float, z: float, seed: int) -> None:
    """A side console's top: two readouts, switch rows, a guarded switch, knobs and a lit legend."""
    long = x1 - x0
    p.slab(rounded(rect(x0, y - half, x1, y + half), 0.003), z - 0.05, z, "slate", 0.0016, split=0.05, worn=0.7)
    # Raised trays, one per system, so nothing on it is flat.
    cuts = (0.0, 0.3, 0.52, 0.78, 1.0) if seed % 2 else (0.0, 0.24, 0.5, 0.72, 1.0)
    for i in range(4):
        a, b = x0 + long * cuts[i] + 0.0022, x0 + long * cuts[i + 1] - 0.0012
        mid = (a + b) / 2
        p.slab(rounded(rect(a, y - half + 0.0022, b, y + half - 0.0022), 0.0016), z - 0.001, z + 0.0018, ("mech", "slate", "mech", "slate")[i], 0.0006, split=1, worn=0.9)
        kind = (i + seed) % 4
        if kind == 0:
            p.slab(rounded(rect(a + 0.003, y - half + 0.005, b - 0.003, y + half - 0.005), 0.001), z + 0.0014, z + 0.0026, "screen", 0, plated=True, tone=0.2 * (1 + seed % 4), split=1)
        elif kind == 1:
            for dy in (-0.45, 0.45):
                _toggles(p, (a + 0.005, y + half * dy, z + 0.0018), (b - 0.005, y + half * dy, z + 0.0018), max(2, round((b - a) / 0.0075)))
            p.strip([(a + 0.004, y, z + 0.0021), (b - 0.004, y, z + 0.0021)], 0.0008)
        elif kind == 2:
            for dx in (-0.25, 0.25):
                p.lathe((mid + (b - a) * dx, y + half * 0.35, z + 0.0018), UP, [(0, 0.0046), (0.001, 0.0046), (0.001, 0.0034), (0.0055, 0.003)], ["steel", "steel", "slate", "slate"], fillet=0.0003, sides=14, split=1)
                p.box((mid + (b - a) * dx, y - half * 0.45, z + 0.0032), (0.0075, 0.0065, 0.0032), "amber" if dx > 0 else "stencil", 0.0008, segments=1, split=1)
        else:
            for n in range(6):
                q = (a + (b - a) * (0.2 + 0.3 * (n % 3)), y + half * (0.35 if n < 3 else -0.35), z + 0.0022)
                p.box(q, ((b - a) * 0.22, half * 0.5, 0.0026), "light" if n in (1, 3) else "lamp" if n == 5 else "bone", 0.0006, segments=1, split=1, tone=0.35)


def _panel(p: Part, x: float, half: float, z0: float, z1: float) -> None:
    """The main panel, its face to the crew, under a padded hood with what stands on it."""
    lean = 0.014
    p.slab([(x, z0), (x - lean, z0), (x, z1), (x + 0.02, z1)], -half, half, "mech", 0.002, plane="xz", split=0.05)
    tilt = math.degrees(math.atan2(lean, z1 - z0))
    wide = half * 2 / 3
    for k in range(3):
        y = (k - 1) * wide
        with p.at(at=(x - lean / 2 - 0.0005, y, (z0 + z1) / 2), turn=(180, tilt, 0)):
            p.slab(rounded(rect(-wide * 0.44, -(z1 - z0) * 0.42, wide * 0.44, (z1 - z0) * 0.42), 0.002), -0.002, 0.003, "slate", 0.0008, plane="yz", split=1)
            p.slab(rounded(rect(-wide * 0.37, -(z1 - z0) * 0.33, wide * 0.37, (z1 - z0) * 0.36), 0.001), 0.002, 0.004, "screen", 0, plane="yz", plated=True, tone=(0.2, 0.0, 0.4)[k], split=1)
    hood = [(x - 0.022, z1 - 0.001), (x - 0.024, z1 + 0.004), (x + 0.002, z1 + 0.0095), (x + 0.0155, z1 + 0.004), (x + 0.0145, z1 - 0.005), (x + 0.004, z1)]
    p.slab(hood, -half * 1.02, half * 1.02, "rubber", 0.0022, plane="xz", split=0.05, tone=0.6)
    # A row of warning lamps along the hood's lip, a compass, and a stitched seam of bolts.
    for k in range(7):
        y = half * (-0.72 + 0.24 * k)
        p.box((x - 0.0225, y, z1 + 0.0022), (0.0034, half * 0.17, 0.0052), ("lamp", "light", "light", "amber", "light", "lamp", "light")[k], 0.0006, segments=1, split=1, tone=0.3)
    p.lathe((x + 0.006, half * 0.62, z1 + 0.006), UP, [(0, 0.0075), (0.004, 0.0075), (0.006, 0.0062)], ["mech", "steel", "steel"], fillet=0.0006, sides=18, split=1)
    p.lathe((x + 0.006, half * 0.62, z1 + 0.0115), UP, contour([(0, 0.0062), (0.0035, 0.0055), (0.0065, 0.0)], 3), "lens", fillet=0, sides=16, split=1, smooth=70)
    p.slab(rounded(rect(-half * 0.26, z1 + 0.004, half * 0.26, z1 + 0.0135), 0.002), x + 0.004, x + 0.013, "slate", 0.0012, plane="yz", split=1)
    p.slab(rounded(rect(-half * 0.22, z1 + 0.008, half * 0.22, z1 + 0.0125), 0.001), x + 0.0025, x + 0.0045, "lens", 0, plane="yz", split=1)
    for side in (1, -1):
        p.bolt((x - 0.004, side * half * 0.92, z1 + 0.0062), UP, 0.0012)


def _nose(p: Part) -> None:
    """What runs the Scout's dish, open under the glass ahead of the panel: its gyro, rams, cooler and looms on a cast deck."""
    deck = 0.116
    p.slab(rounded([(0.423, -0.05), (0.496, -0.036), (0.496, 0.036), (0.423, 0.05)], 0.004), deck - 0.014, deck, "mech", 0.0016, split=0.08, worn=0.9)
    # The back of the panel: racked cards behind a perforated plate, each with its lamp.
    for k in range(7):
        y = -0.039 + 0.013 * k
        p.slab(rounded(rect(y - 0.0048, deck, y + 0.0048, 0.158 - 0.0035 * abs(k - 3)), 0.0012), 0.4215, 0.432 + 0.003 * (k % 2), ("slate", "mech", "slate", "carbon")[k % 4], 0.0009, plane="yz", split=1, worn=0.9)
        p.box((0.4275, y, 0.159 - 0.0035 * abs(k - 3)), (0.005, 0.0055, 0.002), ("light", "bone", "amber")[k % 3], 0.0005, segments=1, split=1, tone=0.3)
    # The gyro: a drum in a bolted cradle, with a copper winding round its waist.
    at = (0.458, 0.0, deck)
    p.lathe(at, UP, [(0, 0.0205), (0.005, 0.0205), (0.006, 0.0165), (0.012, 0.0165)], ["slate", "steel", "mech", "mech"], fillet=0, sides=24, split=1, worn=1.0)
    p.bolt_ring((0.458, 0.0, deck + 0.005), UP, 0.0186, 6, 0.0012)
    p.lathe(at, UP, [(0.012, 0.0148), (0.021, 0.0148)], "copper", fillet=0, sides=20, split=1)
    for k in range(2):
        p.lathe(at, UP, [(0.0142 + 0.0022 * k, 0.0148), (0.0142 + 0.0022 * k, 0.0156), (0.0156 + 0.0022 * k, 0.0156), (0.0156 + 0.0022 * k, 0.0148)], "copper", fillet=0, closed=True, sides=20, split=1)
    p.lathe(at, UP, [(0.021, 0.0165), (0.025, 0.0165), (0.0275, 0.0135), (0.0275, 0.0085), (0.0255, 0.0078), (0.0255, 0.0045), (0.029, 0.004)], ["steel", "steel", "slate", "steel", "mech", "mech", "amber"], fillet=0.0006, sides=24, split=1, worn=1.0)
    p.bolt_ring((0.458, 0.0, deck + 0.0275), UP, 0.011, 5, 0.0011)
    for side in (1, -1):
        # A ram to each side of it, sleeve and bright rod, on trunnions.
        y = side * 0.0285
        p.lathe((0.434, y, deck + 0.0125), (1, -side * 0.1, 0), [(0, 0.0058), (0.002, 0.0074), (0.028, 0.0074), (0.0295, 0.0084), (0.0335, 0.0084), (0.0335, 0.0036), (0.056, 0.0036)], ["steel", "slate", "steel", "steel", "steel", "steel", "steel"], fillet=0, sides=16, split=1, worn=1.0)
        for x in (0.441, 0.456):
            p.slab(rounded(rect(y - 0.0098, deck - 0.001, y + 0.0098, deck + 0.0125), 0.002), x - 0.0022, x + 0.0022, "slate", 0.0007, plane="yz", split=1, worn=1.0)
            p.lathe((x, y, deck + 0.0125), FORE, [(-0.0022, 0.0076), (-0.0022, 0.0092), (0.0022, 0.0092), (0.0022, 0.0076)], "amber" if x < 0.45 else "mech", fillet=0, closed=True, sides=16, split=1)
        _hose(p, [(0.433, side * 0.012, deck + 0.026), (0.442, side * 0.019, deck + 0.034), (0.462, side * 0.024, deck + 0.0285), (0.484, side * 0.02, deck + 0.004)], 0.0024, "rubber", rings=5)
        _hose(p, [(0.434, side * 0.041, deck + 0.022), (0.45, side * 0.0415, deck + 0.012), (0.468, side * 0.0385, deck + 0.004)], 0.0016, "copper" if side > 0 else "amber")
        p.strip([(0.43, side * 0.0465, deck + 0.0015), (0.462, side * 0.0415, deck + 0.0015), (0.49, side * 0.0345, deck + 0.0015)], 0.0011)
        for x in (0.429, 0.49):
            p.bolt((x, side * (0.0445 - 0.18 * (x - 0.429)), deck), UP, 0.0012)
    # The yoke the rods push, and a finned cooler across the front of it.
    p.slab(rounded(rect(-0.031, deck, 0.031, deck + 0.014), 0.003), 0.487, 0.4935, "slate", 0.0012, plane="yz", split=0.05, worn=1.0)
    for k in range(7):
        y = -0.0144 + 0.0048 * k
        p.slab(rounded(rect(0.478, deck, 0.4865, deck + 0.0115), 0.0008), y - 0.0007, y + 0.0007, "steel", 0, plane="xz", split=1)


def scout_cabin(p: Part) -> None:
    """The Scout's tub, one seat between two consoles, with its pilot strapped in."""
    line = ((0.1, 0.066, 0.206), (0.16, 0.084, 0.198), (0.26, 0.087, 0.178), (0.38, 0.073, 0.152), (0.49, 0.049, 0.128), (0.53, 0.034, 0.121))
    floor = 0.036
    _tub(p, line, floor)
    with p.at(at=SCOUT_SEAT.at):
        pilot(p)
    for side in (1, -1):
        y = side * 0.0615
        x0, x1 = (0.206, 0.29) if side > 0 else (0.206, 0.3)
        _console(p, x0, x1, y, 0.0125, 0.108, 1 if side > 0 else 2)
    p.slab(rounded(rect(0.302, -0.074, 0.352, -0.048), 0.003), 0.06, 0.1105, "slate", 0.0016, split=0.05)
    p.lathe((0.327, -0.0597, 0.1105), UP, [(0, 0.0125), (0.003, 0.0125), (0.0055, 0.0085), (0.01, 0.006)], ["steel", "rubber", "rubber", "rubber"], fillet=0.0006, sides=18, split=1)
    _panel(p, 0.404, 0.06, 0.112, 0.168)
    # A lit line under each sill: what the cabin is seen by with the stage dark.
    for side in (1, -1):
        p.tube([(x, side * (fair(line, x)[0] - 0.0045), fair(line, x)[1] + 0.0005) for x in (0.13 + 0.044 * k for k in range(9))], 0.0014, "light", sides=6, tone=0.0)
    _walls(p, line, floor, (0.135, 0.185, 0.235, 0.29, 0.345))
    # Behind the seat: racked black boxes, a bottle, and looms that come down the bulkhead.
    for x, y, w, d, h, m in ((0.135, 0.03, 0.04, 0.034, 0.17, "slate"), (0.135, -0.03, 0.04, 0.034, 0.18, "mech"), (0.172, 0.0, 0.022, 0.046, 0.15, "slate")):
        p.slab(rounded(rect(x - w / 2, y - d / 2, x + w / 2, y + d / 2), 0.003), floor + 0.03, h, m, 0.0018, split=0.05, worn=0.9)
        for n in range(3):
            p.box((x - w / 2 + 0.008 + 0.009 * n, y - d * 0.28, h + 0.0012), (0.0055, 0.006, 0.003), ("light", "amber", "bone")[n], 0.0006, segments=1, split=1, tone=0.4)
        p.tube([(x - w * 0.3, y + d * 0.2, h), (x - w * 0.3, y + d * 0.2, h + 0.008), (x + w * 0.3, y + d * 0.2, h + 0.008), (x + w * 0.3, y + d * 0.2, h)], 0.0016, "steel", bend=0.003, sides=7, split=1)
    for k, (y, m, r) in enumerate(((0.052, "rubber", 0.005), (0.04, "copper", 0.0024), (-0.05, "rubber", 0.004), (-0.04, "amber", 0.0018), (0.012, "copper", 0.0024))):
        _hose(p, [(0.106, y * 0.8, 0.17), (0.13, y, 0.188 - 0.003 * k), (0.175, y * 1.08, 0.176), (0.205, y * 1.1, 0.13), (0.215, y * 1.1, 0.085)], r, m, rings=9 if r > 0.0035 else 0)
    _nose(p)
    p.slab(rounded(rect(-0.022, 0.1, 0.022, 0.126), 0.004), 0.496, 0.508, "slate", 0.0015, plane="yz", split=1)

    def frame_at(u: float, v: float) -> P3:
        half, z0, z1 = fair(((0.085, 0.066, 0.214, 0.25), (0.16, 0.092, 0.2, 0.294), (0.26, 0.095, 0.18, 0.287), (0.38, 0.081, 0.154, 0.24), (0.49, 0.057, 0.13, 0.179), (0.548, 0.03, 0.12, 0.14)), u)
        a = math.pi * v
        return (u, math.cos(a) * (half - 0.0014), z0 + max(0.0, math.sin(a)) ** 0.92 * (z1 - z0 - 0.0014))

    _hoops(p, frame_at, ((0.234, 0.252), (0.394, 0.41)), ((0.252, 0.394),))


def _hoops(p: Part, surface: Callable[[float, float], P3], hoops: Sequence[P2], spines: Sequence[P2]) -> None:
    """The canopy frame's inner half: deep dark bows with their bolts, a hand hold and a mirror."""
    inward = lifted(surface, -0.0085)
    for a, b in hoops:
        rows = []
        for k in range(19):
            v = 0.004 + 0.992 * k / 18
            rows.append([surface(a, v), surface(b, v), inward(b - 0.003, v), inward(a + 0.003, v)])
        p.loft(rows, "mech", bevel=0.0012, angle=40, split=0.06, worn=1.0)
        for v in (0.12, 0.26, 0.74, 0.88):
            at = Vector(inward((a + b) / 2, v))
            p.bolt(tuple(at), tuple(at - Vector(surface((a + b) / 2, v))), 0.0016)
    for a, b in spines:
        rows = [[surface(a + (b - a) * k / 8, v) for v in (0.482, 0.518)] + [inward(a + (b - a) * k / 8, v) for v in (0.512, 0.488)] for k in range(9)]
        p.loft(rows, "mech", bevel=0.001, angle=40, split=0.06)


def _tub(p: Part, line: Sequence[tuple[float, float, float]], floor: float) -> None:
    """The liner that closes the opening off from the hull: walls, a floor and both bulkheads."""
    first, last = line[0][0], line[-1][0]

    def ring(x: float) -> list[P3]:
        half, sill = fair(line, x)
        deep = max(floor, 0.0)
        return [(x, half, sill), (x, half, deep + (sill - deep) * 0.45), (x, half * 0.82, deep + 0.012), (x, half * 0.62, deep), (x, -half * 0.62, deep), (x, -half * 0.82, deep + 0.012), (x, -half, deep + (sill - deep) * 0.45), (x, -half, sill)]

    steps = max(4, round((last - first) / 0.04))
    p.loft([ring(first + (last - first) * k / steps) for k in range(steps + 1)], "mech", closed=False, thickness=0.002, split=0.05, smooth=30, tone=0.2)
    for x, lean in ((first, 0.004), (last, -0.004)):
        ring_ = [(y, z) for _, y, z in ring(x)]
        p.slab(ring_, min(x, x + lean), max(x, x + lean), "mech", 0, plane="yz", split=0.05)


def _walls(p: Part, line: Sequence[tuple[float, float, float]], floor: float, ribs: Sequence[float]) -> None:
    """What hangs on the tub's walls: flanged ribs, quilted pads between them, and three runs of line on clips."""

    def wall(x: float, high: float, off: float) -> P3:
        half, sill = fair(line, x)
        return (x, half - off, floor + (sill - floor) * high)

    for side in (1, -1):
        with p.at(scale=(1, side, 1)):
            for n, x in enumerate(ribs):
                half, sill = fair(line, x)
                for w, deep in ((0.0055, 0.006), (0.0105, 0.0022)):
                    rows = [[(x - w / 2, half, z), (x + w / 2, half, z), (x + w / 2, half - deep, z), (x - w / 2, half - deep, z)] for z in (floor + 0.03, sill - 0.003)]
                    p.loft(rows, "slate", bevel=0.0007, angle=40, split=0.04, worn=0.8)
                p.bolt((x, half - 0.006, sill - 0.012), (0, -1, 0), 0.0013)
                if n + 1 < len(ribs):
                    gap = ribs[n + 1] - x
                    for low, high in ((0.62, 0.9), (0.3, 0.58)):
                        a, b = x + 0.0075, x + gap - 0.0075
                        skin = lambda u, v: wall(u, v, 0.0035)  # noqa: E731
                        rows = [[skin(a + (b - a) * i / 4, low + (high - low) * k / 4) for k in range(5)] for i in range(5)]
                        puffed = [[(q[0], q[1] - 0.003 * math.sin(math.pi * i / 4) ** 0.5 * math.sin(math.pi * k / 4) ** 0.5, q[2]) for k, q in enumerate(row)] for i, row in enumerate(rows)]
                        if (n + (low > 0.5)) % 3:
                            p.loft(puffed, "cloth", closed=False, thickness=0.002, smooth=80, split=1, tone=0.15)
                        else:
                            mid = wall((a + b) / 2, (low + high) / 2, 0.006)
                            p.box(mid, ((b - a) * 0.86, 0.007, (fair(line, mid[0])[1] - floor) * (high - low) * 0.8), "slate", 0.0014, split=1, worn=1.0)
                            p.lathe((mid[0], mid[1] - 0.0035, mid[2]), (0, -1, 0), [(0, 0.004), (0.0016, 0.004), (0.0016, 0.0026)], ["steel", "steel", "light"], fillet=0, sides=12, split=1, tone=0.4)
            a, b = ribs[0], ribs[-1]
            for high, off, r, m in ((0.95, 0.0065, 0.0026, "rubber"), (0.6, 0.0085, 0.0021, "copper"), (0.55, 0.0082, 0.0016, "amber"), (0.25, 0.009, 0.0034, "rubber")):
                p.tube(spline([wall(a + (b - a) * k / 6, high + 0.012 * math.sin(k * 2.1), off) for k in range(7)], 2), r, m, bend=0, sides=6, split=0.06)


def hauler_cabin(p: Part) -> None:
    """The port half of the Hauler's cab, with its pilot; the other half is its mirror."""
    x, y, z = HAULER_SEAT.at
    floor = 0.05
    line = ((-0.232, 0.178, 0.196), (-0.11, 0.186, 0.19), (-0.03, 0.171, 0.184), (0.04, 0.141, 0.174), (0.084, 0.106, 0.166))

    def ring(at: float) -> list[P3]:
        half, sill = fair(line, at)
        return [(at, half, sill), (at, half, floor + 0.06), (at, half * 0.93, floor + 0.01), (at, half * 0.86, floor), (at, -0.0005, floor)]

    p.loft([ring(-0.232 + 0.0395 * k) for k in range(9)], "mech", closed=False, thickness=0.002, split=0.05, smooth=30, tone=0.2)
    p.slab([(-0.0005, floor), (0.178, floor), (0.178, 0.3), (0.13, 0.322), (-0.0005, 0.324)], -0.236, -0.231, "mech", 0, plane="yz", split=0.05)
    p.slab([(-0.0005, floor), (0.1, floor), (0.106, 0.166), (-0.0005, 0.166)], 0.083, 0.088, "mech", 0, plane="yz", split=0.05)
    # The dark lining of the shell behind the glass, over the crew's heads.
    p.loft([[(at, half, 0.186), (at, half, 0.25), (at, half * 0.7, 0.3205), (at, -0.0005, 0.3225)] for at, half in ((-0.234, 0.1775), (-0.17, 0.1815), (-0.106, 0.1835))], "mech", closed=False, thickness=0.002, split=0.05, smooth=20, tone=0.2)
    p.tube([(at, fair(line, at)[0] - 0.0045, fair(line, at)[1] + 0.0005) for at in (-0.2 + 0.045 * k for k in range(7))], 0.0016, "light", sides=6, tone=0.0)
    with p.at(at=(x, y, z), scale=(1, HAULER_SEAT.side, 1)):
        pilot(p)
    # The centre pedestal under the two throttles, and the outboard console.
    _console(p, -0.18, -0.062, 0.0108, 0.0098, 0.122, 2)
    _console(p, -0.14, -0.045, 0.155, 0.014, 0.124, 1)
    p.slab(rounded(rect(-0.042, 0.137, 0.002, 0.163), 0.003), 0.07, 0.124, "slate", 0.0016, split=0.05)
    with p.at(at=(0.064, 0.0, 0.0)):
        _half_panel(p, 0.128, 0.138, 0.196)
    # The aft bulkhead: racks, a red-lit locker, looms and an extinguisher.
    for y0, y1, z0, z1, m in ((0.004, 0.044, 0.12, 0.2, "slate"), (0.004, 0.044, 0.21, 0.27, "mech"), (0.136, 0.17, 0.12, 0.24, "slate")):
        p.slab(rounded(rect(y0, z0, y1, z1), 0.004), -0.234, -0.196, m, 0.002, plane="yz", split=0.05, worn=0.9)
        for n in range(3):
            p.box((-0.195, y0 + (y1 - y0) * (0.25 + 0.25 * n), z1 - 0.012), (0.003, 0.0065, 0.006), ("light", "bone", "amber")[n], 0.0006, segments=1, split=1, tone=0.4)
        p.slab(rounded(rect(y0 + 0.006, z0 + 0.008, y1 - 0.006, z0 + (z1 - z0) * 0.55), 0.001), -0.197, -0.1945, "screen", 0, plane="yz", plated=True, tone=0.2 if m == "slate" else 0.6, split=1)
    for k, (y0, m, r) in enumerate(((0.052, "rubber", 0.0045), (0.062, "copper", 0.0024), (0.124, "rubber", 0.004), (0.13, "amber", 0.002))):
        _hose(p, [(-0.226, y0, 0.29), (-0.212, y0, 0.24 - 0.01 * k), (-0.196, y0 * 1.02, 0.18), (-0.17, y0 * 1.02, 0.12), (-0.165, y0, 0.07)], r, m, rings=8 if r > 0.0035 else 0)
    ribs = (-0.2, -0.15, -0.1, -0.05, 0.0, 0.05)
    for n, at in enumerate(ribs):
        half, sill = fair(line, at)
        for w, deep in ((0.006, 0.007), (0.0115, 0.0025)):
            p.loft([[(at - w / 2, half, h), (at + w / 2, half, h), (at + w / 2, half - deep, h), (at - w / 2, half - deep, h)] for h in (floor + 0.03, sill - 0.003)], "slate", bevel=0.0007, angle=40, split=0.04, worn=0.8)
        if n + 1 < len(ribs):
            a, b = at + 0.008, ribs[n + 1] - 0.008
            half = (fair(line, a)[0] + fair(line, b)[0]) / 2
            p.box(((a + b) / 2, half - 0.005, sill - 0.026), (b - a, 0.007, 0.034), "cloth" if n % 2 else "slate", 0.003, split=1, tone=0.15)
    for high, off, r, m in ((-0.006, 0.0085, 0.003, "rubber"), (-0.05, 0.01, 0.0022, "copper"), (-0.057, 0.0095, 0.0018, "amber")):
        run = []
        for k in range(7):
            at = -0.205 + 0.27 * k / 6
            half, sill = fair(line, at)
            run.append((at, half - off, sill + high))
        p.tube(spline(run, 2), r, m, bend=0, sides=6, split=0.06)
    table = ((-0.11, 0.2, 0.18, 0.336, 0.7), (-0.03, 0.182, 0.175, 0.308, 0.69), (0.04, 0.152, 0.165, 0.252, 0.67), (0.09, 0.112, 0.155, 0.19, 0.68))

    def pane(x_: float, v: float) -> P3:
        """Inside the glass from the sill (0) over the shoulder to the middle (1)."""
        half, z0, z1, crown = fair(table, x_)
        turn = 0.55
        if v < turn:
            t = v / turn
            a, b = (half - 0.002, z0 + (z1 - z0) * 0.55), (half * crown, z1 - 0.003)
            return (x_, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        t = (v - turn) / (1 - turn)
        return (x_, half * crown * (1 - t), z1 - 0.003)

    for x_, w in ((-0.1, 0.02), (0.052, 0.012)):
        rows = []
        for v in (0.02, 0.3, 0.52, 0.58, 0.8, 1.0):
            a, b = Vector(pane(x_ - w / 2, v)), Vector(pane(x_ + w / 2, v))
            deep = Vector((0, -0.55 if v < 0.56 else -0.1, -0.8)) * 0.012
            rows.append([tuple(a), tuple(b), tuple(b + deep), tuple(a + deep)])
        p.loft(rows, "mech", bevel=0.0013, angle=40, split=0.05, worn=1.0)
    # Overhead: a switch panel between the seats, and a lamp that lights the cab's back.
    p.slab(rounded(rect(-0.185, 0.0005, -0.108, 0.036), 0.003), 0.303, 0.322, "slate", 0.002, split=0.05)
    p.lamp((-0.198, 0.088, 0.3), (0.5, 0, -1), 0.0052, light="lamp", housing="steel")


def _half_panel(p: Part, half: float, z0: float, z1: float) -> None:
    """The port half of a panel as wide as the cab: two screens, the hood and its lamps."""
    lean = 0.014
    p.slab([(0, z0), (-lean, z0), (0, z1), (0.016, z1)], 0.0005, half, "mech", 0.002, plane="xz", split=0.05)
    tilt = math.degrees(math.atan2(lean, z1 - z0))
    for k, y in enumerate((0.026, 0.088)):
        wide = 0.048 if k == 0 else 0.062
        with p.at(at=(-lean / 2 - 0.0005, y, (z0 + z1) / 2), turn=(180, tilt, 0)):
            p.slab(rounded(rect(-wide / 2, -(z1 - z0) * 0.42, wide / 2, (z1 - z0) * 0.42), 0.002), -0.002, 0.003, "slate", 0.0008, plane="yz", split=1)
            p.slab(rounded(rect(-wide * 0.43, -(z1 - z0) * 0.34, wide * 0.43, (z1 - z0) * 0.36), 0.001), 0.002, 0.004, "screen", 0, plane="yz", plated=True, tone=0.4 if k == 0 else 0.0, split=1)
    hood = [(-0.022, z1 - 0.001), (-0.024, z1 + 0.004), (0.002, z1 + 0.0095), (0.018, z1 + 0.003), (0.018, z1 - 0.006), (0.004, z1)]
    p.slab(hood, 0.0005, half * 0.98, "rubber", 0.0022, plane="xz", split=0.05, tone=0.6)
    for k in range(6):
        p.box((-0.0225, 0.012 + 0.0195 * k, z1 + 0.0022), (0.0034, 0.013, 0.0052), ("light", "lamp", "light", "light", "amber", "light")[k], 0.0006, segments=1, split=1, tone=0.3)
    p.lathe((0.004, 0.088, z1 + 0.006), UP, [(0, 0.0075), (0.004, 0.0075), (0.006, 0.0062)], ["mech", "steel", "steel"], fillet=0.0006, sides=18, split=1)
    p.lathe((0.004, 0.088, z1 + 0.0115), UP, contour([(0, 0.0062), (0.0035, 0.0055), (0.0065, 0.0)], 3), "lens", fillet=0, sides=16, split=1, smooth=70)

