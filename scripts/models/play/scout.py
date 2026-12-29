"""The Scout in play: a broad crew-colour body behind one bright canopy, cream wings, one big bell.

The blocks sit where the hangar's Scout has them: dish, cream nose, canopy, body, swept wings with
orange fins, a nacelle on each wing, the bell on the spine.
"""

from __future__ import annotations

from kit import CHINED, Mount, Part, Station, bell, body, clipped, disc, girdle, level, mark, number, pipe, rect, seam, slab, sloped, tube, vent

#: The wing's upper plane falls away toward its tip, so each wing is one plane with its own light.
WING = sloped(0.1, (-0.3, 0.3), across=-0.1)


def core(p: Part) -> None:
    # Dark machinery under everything: the ground the bright blocks stand on.
    slab(p, [(-0.66, -0.2), (-0.5, -0.36), (0.12, -0.32), (0.6, -0.15), (0.6, 0.15), (0.12, 0.32), (-0.5, 0.36), (-0.66, 0.2)], -0.04, level(0.05), "works", 0.02)
    # One long body in the pilot's colour: a flat back between two broad shoulders, tapering past the canopy.
    body(
        p,
        [
            Station(-0.47, 0.225, 0.03, 0.22),
            Station(-0.2, 0.265, 0.03, 0.265),
            Station(0.1, 0.255, 0.03, 0.265),
            Station(0.35, 0.205, 0.03, 0.2),
            Station(0.55, 0.135, 0.03, 0.14),
        ],
        CHINED,
        "crew",
        ends="works",
    )
    # Two cuts round it, and a dab on each shoulder.
    girdle(p, -0.24, Station(-0.24, 0.26, 0.03, 0.26), CHINED, "crew")
    girdle(p, -0.02, Station(-0.02, 0.259, 0.03, 0.265), CHINED, "crew")
    p.pair(lambda s: mark(s, rect(-0.205, 0.115, -0.15, 0.15), sloped(0.262, (-0.2, 0.11), across=-0.99), "dab"))
    # A fuel line down each flank to the wing engines.
    p.pair(lambda s: pipe(s, [(-0.56, 0.24, 0.07), (-0.44, 0.292, 0.09), (-0.04, 0.297, 0.09)], 0.022))
    # The canopy, the brightest thing on the ship, in a dark frame.
    body(
        p,
        [Station(0.0, 0.1, 0.18, 0.275), Station(0.08, 0.18, 0.18, 0.285), Station(0.32, 0.172, 0.1, 0.25), Station(0.51, 0.105, 0.08, 0.17), Station(0.57, 0.055, 0.08, 0.14)],
        CHINED,
        "gunmetal",
    )
    body(
        p,
        [
            Station(0.035, 0.06, 0.2, 0.28),
            Station(0.11, 0.134, 0.2, 0.345),
            Station(0.27, 0.142, 0.18, 0.345),
            Station(0.43, 0.1, 0.12, 0.265),
            Station(0.525, 0.045, 0.1, 0.18),
        ],
        CHINED,
        "glass",
        smooth=True,
    )
    # Behind it the ship's number, then the dark radiator.
    number(p, "7", (-0.11, 0), 0.17, level(0.268), "white")
    vent(p, (-0.45, -0.1, -0.275, 0.1), sloped(0.258, (-0.28, 0), along=0.14), 4)
    # A cream nose, thick enough to hold the dish, and the engine's collar behind the body.
    body(p, [Station(0.57, 0.13, 0.0, 0.14), Station(0.73, 0.095, 0.0, 0.11)], CHINED, "cream")
    body(p, [Station(-0.63, 0.16, 0.0, 0.19), Station(-0.49, 0.2, 0.0, 0.21)], CHINED, "gunmetal")


def _part_way(a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
    """Where the flap is cut, from the leading edge `a` toward the trailing edge `b`."""
    return (a[0] + 0.62 * (b[0] - a[0]), a[1] + 0.62 * (b[1] - a[1]))


def _wing(p: Part, plan: list[tuple[float, float]], stripe: list[tuple[float, float]], fin: list[tuple[float, float]], bevel: float = 0.03) -> None:
    slab(p, plan, 0.0, WING, "cream", bevel)
    mark(p, stripe, WING, "crew")
    # Two cuts: where the stripe meets the root, and the flap's, across the stripe.
    seam(p, [stripe[0], stripe[3]], WING, "cream")
    seam(p, [_part_way(stripe[0], stripe[3]), _part_way(stripe[1], stripe[2])], WING, "crew")
    # The orange fin stands on the tip.
    slab(p, fin, 0.0, level(0.19), "amber", 0.03)


def survey(p: Part) -> None:
    """The stock delta."""
    p.pair(
        lambda s: _wing(
            s,
            [(0.12, 0.28), (-0.3, 0.76), (-0.62, 0.76), (-0.52, 0.28)],
            [(0.0, 0.46), (-0.2, 0.69), (-0.58, 0.69), (-0.53, 0.46)],
            [(-0.22, 0.74), (-0.36, 0.86), (-0.7, 0.86), (-0.64, 0.74)],
        )
    )


def bastion(p: Part) -> None:
    """Armour: short, square wings with a second plate bolted on."""

    def side(s: Part) -> None:
        _wing(
            s,
            [(0.24, 0.26), (0.1, 0.62), (-0.08, 0.74), (-0.62, 0.74), (-0.56, 0.26)],
            [(0.2, 0.29), (0.07, 0.6), (-0.1, 0.71), (-0.24, 0.71), (0.0, 0.29)],
            [(-0.1, 0.73), (-0.2, 0.86), (-0.7, 0.86), (-0.63, 0.73)],
            0.045,
        )
        slab(s, [(0.02, 0.5), (-0.12, 0.7), (-0.56, 0.7), (-0.56, 0.5)], 0.05, sloped(0.17, (-0.3, 0.6), across=-0.1), "steel", 0.035)

    p.pair(side)


def gossamer(p: Part) -> None:
    """Light blades: a slim swept wing with open air behind it."""
    p.pair(
        lambda s: _wing(
            s,
            [(0.06, 0.26), (-0.46, 0.76), (-0.64, 0.76), (-0.24, 0.26)],
            [(0.02, 0.29), (-0.45, 0.74), (-0.54, 0.74), (-0.1, 0.29)],
            [(-0.4, 0.74), (-0.5, 0.82), (-0.78, 0.82), (-0.7, 0.74)],
            0.025,
        )
    )


def _nacelle(p: Part, coat: str, half: float, back: float) -> None:
    body(p, [Station(-0.42, half, 0.04, 0.2, 0.4), Station(-0.12, half, 0.04, 0.2, 0.4), Station(-0.03, half * 0.6, 0.04, 0.14, 0.4)], CHINED, coat, ends="slate")
    bell(p, -0.42, (0.4, 0.1), half * 0.95, back)


def kestrel(p: Part) -> None:
    """The stock drive."""
    bell(p, -0.6, (0, 0.06), 0.185, 0.32)
    p.pair(lambda s: _nacelle(s, "slate", 0.075, 0.15))


def torch(p: Part) -> None:
    """One long, hot bell."""
    tube(p, ((-0.72, 0.15), (-0.6, 0.15)), (0, 0.06), "copper")
    bell(p, -0.7, (0, 0.06), 0.21, 0.27, "copper")
    p.pair(lambda s: _nacelle(s, "gunmetal", 0.07, 0.2))


def vane(p: Part) -> None:
    """A broad flat nozzle between two vanes."""
    slab(p, [(-0.6, -0.15), (-0.88, -0.23), (-0.88, 0.23), (-0.6, 0.15)], -0.02, level(0.14), "steel", 0.04)
    slab(p, rect(-0.86, -0.17, -0.7, 0.17), 0.1, level(0.155), "bell", 0)
    p.pair(lambda s: slab(s, [(-0.56, 0.17), (-0.9, 0.23), (-0.9, 0.3), (-0.56, 0.25)], -0.02, level(0.2), "steel", 0.03))
    p.bells.append(Mount(-0.89, 0, 0.06, 0.2))
    p.pair(lambda s: _nacelle(s, "slate", 0.07, 0.1))


def _gun(p: Part, half: float, tip: float) -> None:
    # At the wing's root, clear of the nose, so their fire runs in to where the shot is born ahead of it.
    y = 0.3
    slab(p, clipped(tip - 0.3, y - half - 0.025, tip - 0.13, y + half + 0.025, 0.02), 0.04, level(0.17), "gunmetal", 0.025)
    tube(p, ((tip - 0.16, half), (tip, half)), (y, 0.1), "gunmetal")
    p.guns.append(Mount(tip, y, 0.1, half))


def cutter(p: Part) -> None:
    p.pair(lambda s: _gun(s, 0.036, 0.48))


def lance(p: Part) -> None:
    p.pair(lambda s: _gun(s, 0.03, 0.62))


def stitcher(p: Part) -> None:
    p.pair(lambda s: _gun(s, 0.055, 0.42))


def _dish(p: Part, half: float, deep: float) -> None:
    """A solid bowl looking ahead: pale face, steel back."""
    tube(p, ((0.7, 0.05), (0.8, 0.05)), (0, 0.05), "steel")
    slab(p, [(0.78, -0.07), (0.78 + deep, -half), (0.86 + deep, -half), (0.86 + deep, half), (0.78 + deep, half), (0.78, 0.07)], 0.0, sloped(0.12, (0.8, 0), along=-0.2), "enamel", 0.03)


def dish(p: Part) -> None:
    _dish(p, 0.19, 0.06)


def deep(p: Part) -> None:
    _dish(p, 0.28, 0.08)
    p.pair(lambda s: slab(s, disc((0.82, 0.24), 0.055, 8), 0.0, level(0.16), "amber", 0.02))


def quick(p: Part) -> None:
    slab(p, disc((0.83, 0), 0.105, 10), 0.0, level(0.15), "enamel", 0.045)
