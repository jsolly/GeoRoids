"""The hero mesh file: every built part, quantised, split into byte planes and gzipped.

`src/rendering/hangar/hero/heroMeshes.ts` reads it back. Layout: a little-endian uint32 with the
length of a JSON table, the table, then each part's streams in turn. A part's corners are stored as
positions from the part's low corner, folded (octahedral) normals, and a byte each for material, tone, open sky,
edge distance and lamp spill; every stream is stored as steps from the corner before, which gzip packs well.
"""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import numpy as np
from kit import Baked

#: One step of the edge byte, model units: distances past 255 steps count as no edge near.
EDGE_STEP = 0.0002
#: One step of a position, model units: a fifth of a pixel at the closest the stage comes.
PLACE_STEP = 0.00006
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


def _planes(values: np.ndarray, width: int) -> bytes:
    """Steps between neighbours, folded so small ones either way are small numbers, byte by byte."""
    values = values.astype(np.int64)
    step = np.diff(values, prepend=0)
    half = 1 << (width * 8 - 1)
    step = (step + half) % (half * 2) - half
    zigzag = np.where(step >= 0, step * 2, -step * 2 - 1).astype(np.uint32)
    return b"".join(((zigzag >> (8 * b)) & 255).astype(np.uint8).tobytes() for b in range(width))


def pack(parts: dict[str, Baked], target: Path) -> None:
    table, body = [], []
    for name, part in parts.items():
        used, index = _walk(part.index, len(part.position))
        at, normal = part.position[used], part.normal[used]
        low = at.min(axis=0)
        whole = np.round((at - low) / PLACE_STEP).astype(np.int64)
        if whole.max() > 65535:
            raise ValueError(f"{name} is too large for its position steps")
        folded = np.round((_fold(normal) * 0.5 + 0.5) * NORMAL_STEPS).astype(np.int64)
        byte = lambda v: np.round(np.clip(v, 0, 1) * 255).astype(np.int64)  # noqa: E731
        shade = lambda v: np.round(np.clip(v, 0, 1) * SHADES).astype(np.int64)  # noqa: E731
        streams = [_planes(whole[:, k], 2) for k in range(3)]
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
        # Triangles as steps back from the newest corner: 0 is a corner not seen before.
        seen, back = 0, []
        for i in index.reshape(-1).tolist():
            back.append(seen - i)
            seen = max(seen, i + 1)
        steps = np.array(back, np.uint32)
        streams += [((steps >> (8 * b)) & 255).astype(np.uint8).tobytes() for b in range(3)]
        table.append(
            {
                "name": name,
                "corners": len(used),
                "triangles": len(index),
                "low": [round(float(v), 6) for v in low],
            }
        )
        body += streams
    head = json.dumps({"edgeStep": EDGE_STEP, "placeStep": PLACE_STEP, "normalSteps": NORMAL_STEPS, "shades": SHADES, "parts": table}, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    raw = len(head).to_bytes(4, "little") + head + b"".join(body)
    target.write_bytes(gzip.compress(raw, 9, mtime=0))
    print(f"{target}: {len(table)} parts, {sum(t['triangles'] for t in table)} triangles, "
          f"{target.stat().st_size / 1024:.0f} KiB")
