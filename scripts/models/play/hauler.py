"""The Hauler in play: two thick booms and a broad deck as one machine, a cream cab, two big bells, a claw.

The blocks sit where the hangar's Hauler has them. Each boom runs crew colour, cream, orange tip.
"""

from __future__ import annotations

from kit import CHINED, Mount, Part, Station, bell, body, clipped, disc, girdle, level, mark, number, pipe, rect, seam, slab, tube, vent

#: How far out from the spine a boom's middle runs.
BOOM = 0.61


def core(p: Part) -> None:
    # One dark frame joins deck and booms, and carries on forward as a yoke that holds the cab between them.
    slab(p, clipped(-0.64, -0.64, 0.42, 0.64, 0.08), -0.06, level(0.05), "works", 0.02)
    p.pair(_boom)
    p.pair(_joint)
    # One broad deck in the pilot's colour, from boom to boom and up to the cab.
    deck = level(0.2)
    slab(p, clipped(-0.24, -0.385, 0.32, 0.385, 0.09), 0.0, deck, "crew", 0.05)
    # Behind it the cargo hold, ribbed from side to side between two bare rails, filling with ore (`HAULER_DECK`).
    slab(p, rect(-0.6, -0.385, -0.24, 0.385), 0.0, level(0.11), "works", 0.02)
    p.pair(lambda s: slab(s, rect(-0.6, 0.27, -0.265, 0.345), 0.05, level(0.2), "gunmetal", 0.03))
    for k in range(4):
        slab(p, rect(-0.565 + 0.075 * k, -0.235, -0.565 + 0.075 * k + 0.052, 0.235), 0.08, level(0.16), "slate", 0.02)
    # On the deck: a cut each side of the middle, the ship's number between two stripes, a hatch, a dab at each fore corner.
    p.pair(lambda s: seam(s, [(-0.235, 0.215), (-0.05, 0.215), (0.03, 0.3), (0.235, 0.3)], deck, "crew"))
    p.pair(lambda s: mark(s, rect(-0.2, 0.25, -0.155, 0.345), deck, "white"))
    p.pair(lambda s: mark(s, [(0.2, 0.325), (0.262, 0.325), (0.225, 0.362), (0.2, 0.362)], deck, "dab"))
    number(p, "24", (-0.13, 0), 0.17, deck, "white")
    vent(p, (-0.02, 0.315, 0.13, 0.36), deck, 4)
    # A cream cab over the deck's fore edge, with one big pane.
    slab(p, clipped(0.05, -0.28, 0.5, 0.28, 0.1), 0.0, level(0.27), "cream", 0.05)
    slab(p, clipped(0.105, -0.215, 0.455, 0.215, 0.07), 0.2, level(0.28), "gunmetal", 0.015)
    slab(p, clipped(0.14, -0.18, 0.42, 0.18, 0.055), 0.2, level(0.32), "glass", 0.045)


def _joint(p: Part) -> None:
    """What fills the gap between deck and boom: a pipe run on brackets, and the yoke's bare edge ahead of it."""
    for x in (-0.42, -0.12):
        slab(p, rect(x, 0.35, x + 0.05, 0.5), 0.0, level(0.12), "gunmetal", 0.015)
    pipe(p, [(-0.6, 0.425, 0.09), (0.08, 0.425, 0.09), (0.17, 0.47, 0.09)], 0.026)
    slab(p, rect(0.36, 0.27, 0.42, 0.48), 0.0, level(0.1), "gunmetal", 0.02)


def _boom(p: Part) -> None:
    y = BOOM

    def plate(x: float) -> Station:
        return Station(x, 0.15, 0.0, 0.25 - 0.012 * (x + 0.55), y)

    # Dark collar at the bell, crew plate, dark joint, cream block, orange tip.
    body(p, [Station(-0.7, 0.12, 0.0, 0.2, y), Station(-0.54, 0.14, 0.0, 0.22, y)], CHINED, "gunmetal")
    body(p, [plate(-0.55), plate(0.26)], CHINED, "crew", ends="works")
    for x in (-0.36, 0.1):
        girdle(p, x, plate(x), CHINED, "crew")
    # Along its crown, an intake; and one dab by the joint.
    vent(p, (-0.27, y - 0.034, -0.04, y + 0.034), level(0.25), 5)
    mark(p, rect(0.15, y - 0.03, 0.21, y + 0.03), level(0.243), "dab")
    body(p, [Station(0.24, 0.13, 0.0, 0.19, y), Station(0.34, 0.13, 0.0, 0.19, y)], CHINED, "works")
    body(p, [Station(0.3, 0.148, 0.0, 0.235, y), Station(0.52, 0.135, 0.0, 0.215, y)], CHINED, "cream", ends="works")
    body(p, [Station(0.51, 0.115, 0.0, 0.18, y), Station(0.56, 0.115, 0.0, 0.18, y)], CHINED, "works")
    body(p, [Station(0.55, 0.13, 0.0, 0.21, y), Station(0.76, 0.09, 0.02, 0.14, y)], CHINED, "amber", ends="works")


def survey(p: Part) -> None:
    """Stock: a cream tank slung outside each boom."""

    def side(s: Part) -> None:
        slab(s, rect(-0.36, 0.74, -0.08, 0.82), 0.0, level(0.1), "gunmetal", 0.02)
        tube(s, ((-0.5, 0.05), (-0.44, 0.075), (-0.04, 0.075), (0.02, 0.05)), (0.87, 0.05), "gunmetal")
        tube(s, ((-0.42, 0.085), (-0.06, 0.085)), (0.87, 0.05), "cream")

    p.pair(side)


def bastion(p: Part) -> None:
    """Armour: a slab down the whole flank."""
    p.pair(lambda s: slab(s, [(-0.56, 0.77), (0.36, 0.77), (0.24, 0.9), (-0.44, 0.9)], -0.04, level(0.2), "steel", 0.05))


def gossamer(p: Part) -> None:
    """Light: two open outriggers instead of tanks."""

    def side(s: Part) -> None:
        for x in (-0.44, -0.08):
            slab(s, rect(x, 0.72, x + 0.06, 0.9), 0.0, level(0.08), "gunmetal", 0.015)
        slab(s, rect(-0.5, 0.86, 0.04, 0.92), 0.0, level(0.12), "cream", 0.02)

    p.pair(side)


def kestrel(p: Part) -> None:
    p.pair(lambda s: bell(s, -0.66, (BOOM, 0.08), 0.18, 0.24))


def torch(p: Part) -> None:
    def side(s: Part) -> None:
        tube(s, ((-0.76, 0.12), (-0.64, 0.12)), (BOOM, 0.08), "copper")
        bell(s, -0.74, (BOOM, 0.08), 0.185, 0.2, "copper")

    p.pair(side)


def vane(p: Part) -> None:
    def side(s: Part) -> None:
        slab(s, [(-0.66, BOOM - 0.1), (-0.86, BOOM - 0.17), (-0.86, BOOM + 0.17), (-0.66, BOOM + 0.1)], 0.0, level(0.17), "steel", 0.04)
        bell(s, -0.7, (BOOM, 0.08), 0.13, 0.18)

    p.pair(side)


def _gun(p: Part, half: float, tip: float) -> None:
    y = 0.375
    slab(p, clipped(0.2, y - half - 0.02, 0.38, y + half + 0.02, 0.02), 0.04, level(0.2), "gunmetal", 0.025)
    tube(p, ((0.34, half), (tip, half)), (y, 0.12), "gunmetal")
    p.guns.append(Mount(tip, y, 0.12, half))


def cutter(p: Part) -> None:
    p.pair(lambda s: _gun(s, 0.036, 0.6))


def lance(p: Part) -> None:
    p.pair(lambda s: _gun(s, 0.03, 0.76))


def stitcher(p: Part) -> None:
    p.pair(lambda s: _gun(s, 0.05, 0.5))


def _winch(p: Part, half: float, wide: float, coat: str) -> None:
    """The tow rig: a drum across the stern between two cheeks, and its fairlead."""
    slab(p, rect(-0.6 - 2 * half, -wide, -0.6, wide), 0.0, level(0.16), coat, half * 0.6)
    p.pair(lambda s: slab(s, rect(-0.63 - 2 * half, wide, -0.57, wide + 0.06), 0.0, level(0.2), "gunmetal", 0.02))
    slab(p, clipped(-0.72 - 2 * half, -0.055, -0.6 - 2 * half, 0.055, 0.02), 0.0, level(0.14), "steel", 0.02)


def winch(p: Part) -> None:
    _winch(p, 0.08, 0.16, "steel")


def heavy(p: Part) -> None:
    _winch(p, 0.1, 0.24, "amber")


def longline(p: Part) -> None:
    _winch(p, 0.095, 0.12, "copper")


def claw(p: Part) -> None:
    """The tow cable's clamp on its arm."""
    slab(p, rect(0.46, -0.05, 0.72, 0.05), 0.02, level(0.13), "steel", 0.025)
    slab(p, disc((0.72, 0), 0.085, 10), 0.02, level(0.17), "gunmetal", 0.03)
    p.pair(
        lambda s: slab(
            s,
            [(0.7, 0.05), (0.76, 0.17), (0.88, 0.2), (0.98, 0.12), (0.95, 0.06), (0.87, 0.115), (0.81, 0.1), (0.77, 0.03)],
            0.02,
            level(0.14),
            "steel",
            0.02,
        )
    )


def nozzle(p: Part) -> None:
    """The boost coupling: a broad flared mouth."""
    slab(p, rect(0.46, -0.1, 0.62, 0.1), 0.0, level(0.15), "gunmetal", 0.03)
    slab(p, [(0.6, -0.09), (0.84, -0.21), (0.84, 0.21), (0.6, 0.09)], 0.0, level(0.17), "copper", 0.04)
    slab(p, rect(0.84, -0.22, 0.91, 0.22), 0.0, level(0.19), "steel", 0.02)


def drill(p: Part) -> None:
    """The resource tap: a stepped bit."""
    slab(p, rect(0.46, -0.11, 0.58, 0.11), 0.0, level(0.16), "gunmetal", 0.03)
    for x, half in ((0.58, 0.14), (0.69, 0.1), (0.8, 0.062)):
        body(p, [Station(x, half, 0.0, half * 1.3), Station(x + 0.1, half * 0.66, 0.0, half)], CHINED, "amber" if x < 0.6 else "steel")
