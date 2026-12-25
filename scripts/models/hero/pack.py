"""The hero mesh files: each built part on its own, quantised, split into byte planes and gzipped.

`src/rendering/hangar/hero/heroMeshes.ts` reads one back. Layout: a little-endian uint32 with the
length of a JSON table, the table, then the part's streams in turn. First the places its corners stand
at, each once and measured from the part's low corner, and which place each corner takes: a hard edge
has several corners at one place. Then for every corner its folded (octahedral) normals, a byte each for material, tone, open sky,
edge distance and lamp spill, then the plate they lie on: where along and across it, its length and width, and
how worn it is; every stream is stored as steps from the corner before, which gzip packs well.
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import numpy as np
from kit import Baked

#: One step of the edge byte, model units: distances past 255 steps count as no edge near.
EDGE_STEP = 0.0002
#: One step of a position, model units: under a third of a pixel at the closest the stage comes.
PLACE_STEP = 0.00018
#: One step along or across a plate, model units: half the width of the seams cut by it.
PLATE_STEP = 0.0005
#: Steps across the folded normal's square.
NORMAL_STEPS = 1023
#: Shades of baked light and tone: the eye cannot tell more apart once they are blended across a triangle.
SHADES = 51


def _fold(normal: np.ndarray) -> np.ndarray:
    n = normal / np.abs(normal).sum(axis=1, keepdims=True)
    sign = np.where(n[:, :2] >= 0, 1, -1)
    return np.where(n[:, 2:] >= 0, n[:, :2], (1 - np.abs(n[:, 1::-1])) * sign)


def _walk(index: np.ndarray, count: int) -> tuple[np.ndarray, np.ndarray]:
    """Corners renumbered in the order the triangles first use them."""
    order = np.full(count, -1, np.int64)
    flat = index.reshape(-1)
    _, first = np.unique(flat, return_index=True)
    used = flat[np.sort(first)]
    order[used] = np.arange(len(used))
    return used, order[index]


def _strip(index: np.ndarray) -> np.ndarray:
    """
    The same triangles in the order a walk across their shared sides meets them, each turned so its
    fresh corner comes last: neighbours then differ by small steps, which pack to far fewer bytes.
    """
    rows = index.tolist()
    beside: dict[tuple[int, int], int] = {}
    for t, (a, b, c) in enumerate(rows):
        beside[a, b] = beside[b, c] = beside[c, a] = t
    left = [True] * len(rows)
    order = []
    for start in range(len(rows)):
        walk = [(start, 0)]
        while walk:
            t, turn = walk.pop()
            if not left[t]:
                continue
            left[t] = False
            row = rows[t]
            a, b, c = row[turn], row[turn - 2], row[turn - 1]
            order.append((a, b, c))
            # Across the two sides at the fresh corner; the first one pushed is the last one walked.
            for p, q in ((c, a), (b, c)):
                near = beside.get((q, p))
                if near is not None and left[near]:
                    walk.append((near, rows[near].index(q)))
    return np.array(order, np.int64)


def _planes(values: np.ndarray, width: int) -> bytes:
    """Steps between neighbours, folded so small ones either way are small numbers, byte by byte."""
    values = values.astype(np.int64)
    step = np.diff(values, prepend=0)
    half = 1 << (width * 8 - 1)
    step = (step + half) % (half * 2) - half
    zigzag = np.where(step >= 0, step * 2, -step * 2 - 1).astype(np.uint32)
    return b"".join(((zigzag >> (8 * b)) & 255).astype(np.uint8).tobytes() for b in range(width))


def _back(references: list[int]) -> bytes:
    """References as steps back from the newest thing: 0 is one not seen before."""
    seen, back = 0, []
    for i in references:
        back.append(seen - i)
        seen = max(seen, i + 1)
    steps = np.array(back, np.uint32)
    return b"".join(((steps >> (8 * b)) & 255).astype(np.uint8).tobytes() for b in range(3))


def pack(parts: dict[str, Baked], target: Path) -> None:
    """Write each part into the folder `target`, and clear out the parts that are no longer built."""
    target.mkdir(exist_ok=True)
    for left in target.glob("*.bin"):
        if left.stem not in parts:
            left.unlink()
    total = 0
    for name, part in parts.items():
        packed = gzip.compress(_packed(name, part), 9, mtime=0)
        (target / f"{name}.bin").write_bytes(packed)
        total += len(packed)
    triangles = sum(len(part.index) for part in parts.values())
    print(f"{target}: {len(parts)} parts, {triangles} triangles, {total / 1024:.0f} KiB")


def _packed(name: str, part: Baked) -> bytes:
    used, index = _walk(_strip(part.index), len(part.position))
    at, normal = part.position[used], part.normal[used]
    low = at.min(axis=0)
    whole = np.round((at - low) / PLACE_STEP).astype(np.int64)
    if whole.max() > 65535:
        raise ValueError(f"{name} is too large for its position steps")
    folded = np.round((_fold(normal) * 0.5 + 0.5) * NORMAL_STEPS).astype(np.int64)
    byte = lambda v: np.round(np.clip(v, 0, 1) * 255).astype(np.int64)  # noqa: E731
    shade = lambda v: np.round(np.clip(v, 0, 1) * SHADES).astype(np.int64)  # noqa: E731
    known: dict[tuple[int, int, int], int] = {}
    stands = [known.setdefault((x, y, z), len(known)) for x, y, z in whole.tolist()]
    places = np.array(list(known), np.int64)
    streams = [_planes(places[:, k], 2) for k in range(3)] + [_back(stands)]
    streams += [_planes(folded[:, k], 2) for k in range(2)]
    streams += [
        _planes(v, 1)
        for v in (
            part.material[used],
            shade(part.tone[used]),
            shade(part.open[used]),
            byte(part.edge[used] / (255 * EDGE_STEP)),
            np.round(part.spill[used] * SHADES).astype(np.int64) + SHADES,
        )
    ]
    for spot in (part.along, part.across, part.length, part.width):
        streams.append(_planes(np.round(spot[used] / PLATE_STEP).astype(np.int64), 2))
    streams.append(_planes(shade(part.worn[used]), 1))
    streams.append(_back(index.reshape(-1).tolist()))
    table = {
        "edgeStep": EDGE_STEP,
        "placeStep": PLACE_STEP,
        "plateStep": PLATE_STEP,
        "normalSteps": NORMAL_STEPS,
        "shades": SHADES,
        "places": len(places),
        "corners": len(used),
        "triangles": len(index),
        "low": [round(float(v), 6) for v in low],
    }
    head = json.dumps(table, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    return len(head).to_bytes(4, "little") + head + b"".join(streams)
