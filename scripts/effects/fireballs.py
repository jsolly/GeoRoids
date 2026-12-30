"""Simulates the fireballs that broken metal and rubble go up in, and films them from straight above.

Each blast is a small 3D fluid simulation: hot fuel thrown out of the rock burns, swells, rises
toward the camera, cools to soot and rolls into billows. What is filmed is data, not color
(`src/rendering/scene/fireballs.ts` colors and lights it): how far each fold has burned down, how solid, how open to the sky,
and how much more light reaches a point from the right than the left and from below than
above, so a blast can be turned any way and still be lit from the top left. Every number is seeded:
the same machine films the same blasts again.

    bash scripts/asset-tools/run.sh sound scripts/effects/fireballs.py [--cells 112 --shots draft.npy]
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import numpy.typing as npt
import scipy.fft
from numba import njit, prange
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates

Field = npt.NDArray[np.float32]

# How the fluid moves. Lengths are in shares of the tank's half width; time in simulated seconds.
STEP = 1 / 60


@njit(parallel=True, cache=True)
def carry(field, u, v, w, dt, out):
    """Moves `field` along the flow: where was the stuff that is now in each cell?"""
    nz, ny, nx = field.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                x = min(max(i - dt * u[k, j, i], 0.0), nx - 1.001)
                y = min(max(j - dt * v[k, j, i], 0.0), ny - 1.001)
                z = min(max(k - dt * w[k, j, i], 0.0), nz - 1.001)
                a, b, c = int(x), int(y), int(z)
                fx, fy, fz = x - a, y - b, z - c
                near = (field[c, b, a] * (1 - fx) + field[c, b, a + 1] * fx) * (1 - fy) + (
                    field[c, b + 1, a] * (1 - fx) + field[c, b + 1, a + 1] * fx
                ) * fy
                far = (field[c + 1, b, a] * (1 - fx) + field[c + 1, b, a + 1] * fx) * (1 - fy) + (
                    field[c + 1, b + 1, a] * (1 - fx) + field[c + 1, b + 1, a + 1] * fx
                ) * fy
                out[k, j, i] = near * (1 - fz) + far * fz


@njit(parallel=True, cache=True)
def sharpen(field, there, back, u, v, w, dt, out):
    """MacCormack: takes back what `carry` blurred, never past the values it came from."""
    nz, ny, nx = field.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                x = min(max(i - dt * u[k, j, i], 0.0), nx - 1.001)
                y = min(max(j - dt * v[k, j, i], 0.0), ny - 1.001)
                z = min(max(k - dt * w[k, j, i], 0.0), nz - 1.001)
                a, b, c = int(x), int(y), int(z)
                low = 1e9
                high = -1e9
                for q in range(8):
                    value = field[c + (q >> 2), b + ((q >> 1) & 1), a + (q & 1)]
                    low = min(low, value)
                    high = max(high, value)
                out[k, j, i] = min(max(there[k, j, i] + 0.5 * (field[k, j, i] - back[k, j, i]), low), high)


def advect(field: Field, flow: tuple[Field, Field, Field], dt: float) -> Field:
    there = np.empty_like(field)
    back = np.empty_like(field)
    out = np.empty_like(field)
    carry(field, *flow, dt, there)
    carry(there, *flow, -dt, back)
    sharpen(field, there, back, *flow, dt, out)
    return out


@njit(parallel=True, cache=True)
def push(u, v, w, heat, dt, buoyancy, swirl, drag):
    """Hot gas rises toward the camera, whirls keep turning, and all of it slows in the cold air."""
    nz, ny, nx = u.shape
    cx = np.zeros_like(u)
    cy = np.zeros_like(u)
    cz = np.zeros_like(u)
    size = np.zeros_like(u)
    for k in prange(1, nz - 1):
        for j in range(1, ny - 1):
            for i in range(1, nx - 1):
                a = (w[k, j + 1, i] - w[k, j - 1, i] - v[k + 1, j, i] + v[k - 1, j, i]) * 0.5
                b = (u[k + 1, j, i] - u[k - 1, j, i] - w[k, j, i + 1] + w[k, j, i - 1]) * 0.5
                c = (v[k, j, i + 1] - v[k, j, i - 1] - u[k, j + 1, i] + u[k, j - 1, i]) * 0.5
                cx[k, j, i] = a
                cy[k, j, i] = b
                cz[k, j, i] = c
                size[k, j, i] = math.sqrt(a * a + b * b + c * c)
    keep = math.exp(-drag * dt)
    for k in prange(2, nz - 2):
        for j in range(2, ny - 2):
            for i in range(2, nx - 2):
                gx = size[k, j, i + 1] - size[k, j, i - 1]
                gy = size[k, j + 1, i] - size[k, j - 1, i]
                gz = size[k + 1, j, i] - size[k - 1, j, i]
                g = math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-5
                gx, gy, gz = gx / g, gy / g, gz / g
                a, b, c = cx[k, j, i], cy[k, j, i], cz[k, j, i]
                warm = min(heat[k, j, i], 1.0)
                u[k, j, i] = (u[k, j, i] + dt * swirl * (0.15 + warm) * (gy * c - gz * b)) * keep
                v[k, j, i] = (v[k, j, i] + dt * swirl * (0.15 + warm) * (gz * a - gx * c)) * keep
                w[k, j, i] = (w[k, j, i] + dt * (swirl * (0.15 + warm) * (gx * b - gy * a) + buoyancy * heat[k, j, i])) * keep


class Tank:
    """The air a blast goes off in: `n` cells across a width of 2, `deep` toward the camera. Its walls lie outside it."""

    def __init__(self, n: int, deep: int) -> None:
        self.shape = (deep, n, n)
        self.n = n
        kz = 2 * np.pi * scipy.fft.fftfreq(deep)[:, None, None]
        ky = 2 * np.pi * scipy.fft.fftfreq(n)[None, :, None]
        kx = 2 * np.pi * scipy.fft.rfftfreq(n)[None, None, :]
        self.waves = tuple(k.astype(np.float32) for k in (kx, ky, kz))
        square = kx**2 + ky**2 + kz**2
        #: The finest ripples a grid can hold are noise: they are left out of the flow.
        self.keeps = np.exp(-((np.sqrt(square) / 2.6) ** 8)).astype(np.float32)
        square[0, 0, 0] = 1
        self.square = square.astype(np.float32)
        self.flow = tuple(np.zeros(self.shape, np.float32) for _ in range(3))
        self.heat = np.zeros(self.shape, np.float32)
        self.fuel = np.zeros(self.shape, np.float32)
        self.soot = np.zeros(self.shape, np.float32)
        place = (np.arange(n, dtype=np.float32) + 0.5) * 2 / n - 1
        self.x = place[None, None, :]
        self.y = place[None, :, None]
        self.z = ((np.arange(deep, dtype=np.float32) + 0.5) * 2 / n)[:, None, None]

    def settle(self, swells: Field) -> None:
        """Takes from the flow all that would squeeze the air, but for where burning gas `swells`."""
        spectra = [scipy.fft.rfftn(f, workers=4) for f in self.flow]
        gap = scipy.fft.rfftn(swells, workers=4)
        for s, k in zip(spectra, self.waves, strict=True):
            gap = gap - 1j * k * s
        gap /= self.square
        self.flow = tuple(
            scipy.fft.irfftn((s - 1j * k * gap) * self.keeps, s=self.shape, workers=4).astype(np.float32)
            for s, k in zip(spectra, self.waves, strict=True)
        )

    def advance(self, look: Look) -> None:
        dt = STEP
        # The middle of a lump finds no air until the rim has burned: fire lives on in there.
        burns = np.minimum(self.fuel, self.fuel * (look.air - self.fuel).clip(0) * look.burn * dt + 0.02 * dt)
        self.fuel -= burns
        self.heat += burns * look.hot
        self.soot += burns * look.soot
        # Glowing gas loses its heat fastest while it is brightest and where cold air is near: it
        # crusts over from the outside in.
        buried = gaussian_filter(self.soot, self.n / 70, truncate=2)
        self.heat /= 1 + dt * look.cool * (0.25 + self.heat) * (0.3 + look.crust * np.exp(-3 * buried))
        push(*self.flow, self.heat, dt, look.rise * self.n / 2, look.swirl * self.n / 2, look.drag)
        self.soot *= 1 - dt * look.clears
        self.settle(burns * (look.swell / dt))
        flow = self.flow
        self.heat = advect(self.heat, flow, dt)
        self.fuel = advect(self.fuel, flow, dt)
        self.soot = advect(self.soot, flow, dt)
        moved = []
        for part in flow:
            out = np.empty_like(part)
            carry(part, *flow, dt, out)
            moved.append(out)
        self.flow = (moved[0], moved[1], moved[2])


@dataclass(frozen=True)
class Look:
    """How one blast goes: its lumps of fuel and what burning does to them."""

    seed: int
    lumps: int = 30
    #: Speed the lumps are thrown at, in half widths a second, and how fast the air stops them.
    thrown: float = 3.4
    drag: float = 2.6
    burn: float = 9
    hot: float = 3
    soot: float = 1.6
    cool: float = 1.5
    swell: float = 2.2
    rise: float = 0.9
    swirl: float = 0.35
    crust: float = 2.5
    air: float = 1.12
    clears: float = 0.25
    #: How big the lumps are. None is flung far ahead of the rest: the blast stays one body.
    size: float = 0.13
    #: How hard the air is already churning, in half widths a second, so no lobe stays round.
    gusts: float = 0.0
    #: Share of lumps so rich that they burn on inside long after the rest have gone to soot.
    rich: float = 0.4


def kindle(tank: Tank, look: Look) -> None:
    """Fuel in ragged lumps, each flying out its own way."""
    rng = np.random.default_rng(look.seed)
    n = tank.n
    noise = rng.standard_normal(tank.shape).astype(np.float32)
    rough = sum(
        (gaussian_filter(noise, s) * s**1.5 for s in (n / 90, n / 45, n / 22)),
        start=np.zeros(tank.shape, np.float32),
    )
    rough /= rough.std()
    turn = rng.random() * 2 * math.pi
    total, warm, there = (np.zeros(tank.shape, np.float32) for _ in range(3))
    flow = [np.zeros(tank.shape, np.float32) for _ in range(3)]
    for i in range(look.lumps):
        angle = turn + i * 2.39996 + rng.normal() * 0.3
        out = math.sqrt((i + 0.5) / look.lumps)
        far = 0.26 * out
        size = look.size * (0.8 + 0.7 * rng.random() ** 2)
        x, y, z = far * math.cos(angle), far * math.sin(angle), 0.36 + 0.1 * rng.normal()
        away = np.sqrt((tank.x - x) ** 2 + (tank.y - y) ** 2 + (tank.z - z) ** 2)
        lump = np.clip(1.5 * (1 - away / size) + 0.25 * rough, 0, 1) * (away < size * 1.3)
        speed = look.thrown * out * (0.55 + 0.45 * rng.random()) * n / 2
        way = (math.cos(angle) * speed, math.sin(angle) * speed, rng.normal() * 0.2 * speed)
        for axis in range(3):
            flow[axis] += lump * way[axis]
        total += lump * (1.7 if rng.random() < look.rich else 0.8)
        warm += lump * (0.7 + 0.9 * rng.random())
        there += lump
    spread = np.maximum(there, 1)
    tank.fuel = (total / spread).astype(np.float32)
    tank.heat = (warm / spread).astype(np.float32)
    churn = [sum(gaussian_filter(rng.standard_normal(tank.shape).astype(np.float32), s) * s**1.5 for s in (n / 40, n / 16)) for _ in range(3)]
    near = np.clip(gaussian_filter(there, n / 40) * 3, 0, 1)
    tank.flow = tuple(
        (f / spread + near * c / c.std() * look.gusts * n / 2).astype(np.float32) for f, c in zip(flow, churn, strict=True)
    )


@njit(parallel=True, cache=True)
def shaded(soot, dx, dy, dz, thick, out):
    """How much light from (dx, dy, dz) comes through the smoke to each cell: 1 is all of it."""
    nz, ny, nx = soot.shape
    for k in prange(nz):
        for j in range(ny):
            for i in range(nx):
                if soot[k, j, i] < 0.002:
                    out[k, j, i] = 1
                    continue
                x, y, z = i + 0.0, j + 0.0, k + 0.0
                sum_ = 0.0
                step = 1.0
                for _ in range(40):
                    x += dx * step
                    y += dy * step
                    z += dz * step
                    a, b, c = int(x), int(y), int(z)
                    if a < 0 or b < 0 or a >= nx - 1 or b >= ny - 1 or c >= nz - 1:
                        break
                    fx, fy, fz = x - a, y - b, z - c
                    sum_ += step * (
                        ((soot[c, b, a] * (1 - fx) + soot[c, b, a + 1] * fx) * (1 - fy)
                         + (soot[c, b + 1, a] * (1 - fx) + soot[c, b + 1, a + 1] * fx) * fy) * (1 - fz)
                        + ((soot[c + 1, b, a] * (1 - fx) + soot[c + 1, b, a + 1] * fx) * (1 - fy)
                           + (soot[c + 1, b + 1, a] * (1 - fx) + soot[c + 1, b + 1, a + 1] * fx) * fy) * fz
                    )
                    step = min(step * 1.06, 3.0)
                out[k, j, i] = math.exp(-thick * sum_)


@njit(parallel=True, cache=True)
def seen(soot, heat, lights, thick, bright):
    """Looks straight down: how much smoke there is, heat and the share of each light that reaches the eye's end of each ray."""
    count, nz, ny, nx = lights.shape
    out = np.zeros((2 + count, ny, nx), np.float32)
    for j in prange(ny):
        for i in range(nx):
            through = 1.0
            deep = 0.0
            for k in range(nz - 1, -1, -1):
                s = soot[k, j, i] * thick
                h = heat[k, j, i]
                if s < 1e-4 and h < 0.02:
                    continue
                deep += s
                if through < 0.004:
                    continue
                stops = 1 - math.exp(-s)
                out[1, j, i] += through * bright * h * h
                for q in range(count):
                    out[2 + q, j, i] += through * stops * lights[q, k, j, i]
                through *= 1 - stops
            out[0, j, i] = deep
            for q in range(count):
                out[2 + q, j, i] /= max(1 - through, 1e-3)
    return out


#: The five lights each blast is filmed under: from the right, the left, below, above and the camera.
_SIDE = (0.8, 0.6)
LIGHTS = ((_SIDE[0], 0, _SIDE[1]), (-_SIDE[0], 0, _SIDE[1]), (0, _SIDE[0], _SIDE[1]), (0, -_SIDE[0], _SIDE[1]), (0, 0, 1))


def film(tank: Tank) -> Field:
    n = tank.n
    lights = np.empty((len(LIGHTS), *tank.shape), np.float32)
    for q, way in enumerate(LIGHTS):
        shaded(tank.soot, *way, 50 / n, lights[q])
    return seen(tank.soot, tank.heat, lights, 80 / n, 24 / n)


#: Frames a blast is kept in, texels a side of one, and how the sheet lays them out.
FRAMES = 32
SIZE = 224
ACROSS = 16
#: A frame of a blast's `share` through its life is frame `FRAMES * share ** PACE`: its first moments get the most.
PACE = 0.62
#: The step its last frame is filmed at.
LAST_STEP = 104
#: What heat fills a texel, and how much thicker than nothing smoke must be to fill one.
FULL_HEAT = 7.0
FULL_DEPTH = 24.0

BLASTS = (
    Look(seed=3, thrown=5.2, swirl=1.4, swell=2.4, rise=1.2, rich=0.35, lumps=60, size=0.1, crust=3, gusts=0.7),
    Look(seed=5, thrown=4.8, swirl=1.4, swell=2.3, rise=1.05, rich=0.35, lumps=52, size=0.1, crust=4, gusts=1.4),
)


def steps() -> list[int]:
    """When each frame is filmed."""
    shares = [((i + 0.5) / FRAMES) ** (1 / PACE) for i in range(FRAMES)]
    return [1 + round(share * (LAST_STEP - 1)) for share in shares]


def shoot(look: Look, n: int, deep: int) -> list[Field]:
    tank = Tank(n, deep)
    kindle(tank, look)
    frames = []
    step = 0
    began = time.monotonic()
    for want in steps():
        while step < want:
            tank.advance(look)
            step += 1
        frames.append(film(tank))
        print(f"  seed {look.seed} step {step}/{LAST_STEP} {time.monotonic() - began:.0f} s", flush=True)
    return frames


def reach(frame: Field) -> float:
    """How far from the middle the blast's outermost smoke is, in half widths."""
    n = frame.shape[-1]
    place = (np.arange(n) + 0.5) * 2 / n - 1
    far = np.hypot(place[None, :], place[:, None])[frame[0] > 0.08]
    return float(far.max())


def ramp(low: float, high: float, x: Field | float) -> Field:
    t = np.clip((np.asarray(x, np.float32) - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def painted(frame: Field, share: float) -> Field:
    """Light, heat, thickness and both slants of a frame `share` of the way through its blast.

    The simulation knows where the billows are. Where they burn is drawn from that: white in the
    middle and orange round it at first; then the skin turns to smoke from the rim in and only
    the folds between the billows, and the heart, still show the fire inside.
    """
    depth, heat, right, left, below, above, front = frame
    texel = frame.shape[-1] / 224
    solid = np.minimum(depth / FULL_DEPTH * np.interp(share, (0, 0.03, 0.12), (14, 7, 1)), 1) ** 0.5
    there = (depth > 0.05).astype(np.float32)
    light = (0.55 * (right + left + below + above) / 4 + 0.45 * front) * (depth > 0.004)
    # A fold is darker than what is round it, near by, further off and further still.
    fold = np.zeros_like(light)
    for size, weight in ((3, 0.25), (7, 0.4), (15, 0.45)):
        about = np.maximum(gaussian_filter(light, size * texel) / np.maximum(gaussian_filter(there, size * texel), 0.2), 0.03)
        fold += weight * np.clip((about - light) / about * 2.4, -0.6, 1)
    down, across = np.mgrid[0 : frame.shape[-1], 0 : frame.shape[-1]]
    total = solid.sum()
    middle = (solid * down).sum() / total, (solid * across).sum() / total
    away = np.hypot(down - middle[0], across - middle[1]) / (math.sqrt(total / math.pi) * 1.12)
    burning = np.clip((heat / FULL_HEAT) ** 0.5, 0, 1) * np.interp(share, (0, 0.1, 0.5, 1), (1, 1.3, 1.35, 1.1))
    burning = gaussian_filter(burning, 2.5 * texel)
    young = 1.16 - 0.5 * away**1.5 - 0.42 * np.clip(fold, -0.4, 1) - 0.5 * (1 - solid) + 0.12 * (burning - 0.5)
    young = np.maximum(young, 0.42) * (1 - 0.9 * ramp(0, 0.4, share))
    late = min(share / 0.12, 1)
    crust = ramp(0.05, 0.34, share + 0.1 * (away - 0.75) - 0.1 * (burning - 0.45) * late)
    heart = np.clip(1.05 - away * (0.8 + 1.1 * share), 0, 1)
    old = ramp(-0.05, 0.6, gaussian_filter(fold, 0.8 * texel) + 0.25 * heart - 0.05) * (0.55 + 0.45 * heart)
    old += 0.35 * heart + 0.35 * burning * (1 - ramp(0.2, 0.6, share))
    old *= max(1.15 - 1.35 * share, 0)
    fire = np.clip(young * (1 - crust) + old * ramp(0, 0.5, crust), 0, 1) * np.minimum(solid * 1.5, 1)
    # Lobes too fine to read in the game are smoothed over, and more as the smoke ages and softens.
    crisp = gaussian_filter(light * np.clip(1 - 0.75 * fold, 0.3, 1.5), (0.7 + 1.3 * float(ramp(0.25, 0.8, share))) * texel)
    slants = 0.5 + (right - left) / 2, 0.5 + (below - above) / 2
    return np.stack([crisp, gaussian_filter(fire, 0.8 * texel), solid, *slants])


def pictured(frame: Field, scale: float, size: int) -> Field:
    """`frame` cut to `scale` half widths round its middle, `size` texels a side."""
    n = frame.shape[-1]
    place = (((np.arange(size) + 0.5) * 2 / size - 1) * scale + 1) * n / 2 - 0.5
    grid = np.meshgrid(place, place, indexing="ij")
    beyond = (0, 0, 0, 0.5, 0.5)
    return np.stack([map_coordinates(part, grid, order=1, mode="constant", cval=c) for part, c in zip(frame, beyond, strict=True)])


def packed(shots: list[list[Field]]) -> tuple[npt.NDArray[np.uint8], list[list[float]]]:
    """One grey picture of every blast: whole frames of light and of heat, half-size ones of depth and of each slant."""
    down = math.ceil(FRAMES / ACROSS)
    half = SIZE // 2
    block = down * SIZE * 2 + math.ceil(FRAMES * 3 / (ACROSS * 2)) * half
    sheet = np.zeros((block * len(shots), ACROSS * SIZE), np.uint8)
    scales = []
    for b, shot in enumerate(shots):
        # Its reach only grows, and evenly, so that frames blend into each other.
        reaches = np.maximum.accumulate([reach(frame) for frame in shot])
        reaches = np.minimum(gaussian_filter1d(reaches, 1.5, mode="nearest") * 1.04, 1.0)
        scales.append([round(float(r), 4) for r in reaches])
        for i, frame in enumerate(shot):
            light, heat, solid, *slants = pictured(painted(frame, ((i + 0.5) / FRAMES) ** (1 / PACE)), float(reaches[i]), SIZE)
            row, column = divmod(i, ACROSS)
            for p, plane in enumerate((light, heat)):
                top = b * block + (p * down + row) * SIZE
                sheet[top : top + SIZE, column * SIZE : (column + 1) * SIZE] = levels(plane)
            for p, plane in enumerate((solid, *slants)):
                row, column = divmod(i * 3 + p, ACROSS * 2)
                top = b * block + down * 2 * SIZE + row * half
                small = plane.reshape(half, 2, half, 2).mean(axis=(1, 3))
                sheet[top : top + half, column * half : (column + 1) * half] = levels(small)
    return sheet, scales


def levels(plane: Field) -> npt.NDArray[np.uint8]:
    return (np.clip(plane, 0, 1) * 255 + 0.5).astype(np.uint8)


def main() -> None:
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--cells", type=int, default=224, help="cells across the tank; fewer are a quicker draft")
    options.add_argument("--quality", type=int, default=52)
    options.add_argument("--out", type=Path, default=Path(__file__).parents[2] / "src/rendering/scene/fireballs")
    options.add_argument("--shots", type=Path, help="keep the raw frames here, or pack the ones already there")
    asked = options.parse_args()
    if asked.shots is not None and asked.shots.exists():
        shots = list(np.load(asked.shots))
    else:
        shots = [shoot(look, asked.cells, asked.cells * 27 // 32) for look in BLASTS]
        if asked.shots is not None:
            np.save(asked.shots, np.array(shots, np.float32))
    sheet, scales = packed(shots)
    asked.out.mkdir(parents=True, exist_ok=True)
    picture = asked.out / "fireballs.webp"
    high, wide = sheet.shape
    encode = f"ffmpeg -y -v error -f rawvideo -pix_fmt gray -s {wide}x{high} -i - -c:v libwebp"
    subprocess.run(
        [*encode.split(), "-quality", str(asked.quality), "-compression_level", "6", str(picture)],
        input=sheet.tobytes(),
        check=True,
    )
    layout = {"frames": FRAMES, "size": SIZE, "across": ACROSS, "pace": PACE, "reach": scales}
    (asked.out / "fireballs.json").write_text(json.dumps(layout) + "\n")
    print(f"{picture}: {wide}x{high}, {picture.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
