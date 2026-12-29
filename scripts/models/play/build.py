"""Build the hulls ships wear in play: `python3 scripts/models/play/build.py`, or
`bash scripts/asset-tools/run.sh blender scripts/models/play/build.py`: it needs numpy.

Writes every part into `src/rendering/scene/play-hulls.bin`, which `playHulls.ts` reads: gzipped, a
little-endian uint32 with the length of a JSON table, the table, then for each part its corners
(x, y, z as int16 steps of `placeStep`, coat as uint8), its triangles (uint16 corner numbers) and its
sculpted surface (`sculpt.py`): lean in x, lean in y and tone, a byte a texel, each as its step from
what its neighbours foretell (`steps`). Stream by stream.
"""

from __future__ import annotations

import gzip
import json
import struct
import zlib
from pathlib import Path

import hauler
import numpy as np
import scout
from kit import Mount, Part
from numpy.typing import NDArray
from sculpt import LEAN_LEVELS, TONE_LEVELS, sculpt

TARGET = Path(__file__).resolve().parents[3] / "src/rendering/scene/play-hulls.bin"
PLACE_STEP = 0.0005
SLOTS = {
    "scout": {
        "core": scout.core,
        "frame-standard": scout.survey,
        "frame-bastion": scout.bastion,
        "frame-gossamer": scout.gossamer,
        "engine-standard": scout.kestrel,
        "engine-torch": scout.torch,
        "engine-vane": scout.vane,
        "laser-standard": scout.cutter,
        "laser-lance": scout.lance,
        "laser-stitcher": scout.stitcher,
        "scan-standard": scout.dish,
        "scan-deep": scout.deep,
        "scan-quick": scout.quick,
    },
    "hauler": {
        "core": hauler.core,
        "frame-standard": hauler.survey,
        "frame-bastion": hauler.bastion,
        "frame-gossamer": hauler.gossamer,
        "engine-standard": hauler.kestrel,
        "engine-torch": hauler.torch,
        "engine-vane": hauler.vane,
        "laser-standard": hauler.cutter,
        "laser-lance": hauler.lance,
        "laser-stitcher": hauler.stitcher,
        "tow-standard": hauler.winch,
        "tow-heavy": hauler.heavy,
        "tow-longline": hauler.longline,
        "tow_cable": hauler.claw,
        "boost_coupling": hauler.nozzle,
        "resource_tap": hauler.drill,
    },
}


def mounts(found: list[Mount]) -> list[list[float]]:
    return [[round(v, 4) for v in (m.x, m.y, m.z, m.radius)] for m in found]


def steps(picture: NDArray[np.uint8]) -> bytes:
    """
    Every texel as its difference from a guess: its left and upper neighbours' plane, held between the
    two (LOCO-I's predictor). A smooth surface is nearly all zeros, which zip small.
    """
    here = picture.astype(np.int16)
    above, left, corner = (np.pad(here, pad)[: here.shape[0], : here.shape[1]] for pad in (((1, 0), (0, 0)), ((0, 0), (1, 0)), ((1, 0), (1, 0))))
    guess = np.clip(above + left - corner, np.minimum(above, left), np.maximum(above, left))
    return ((here - guess) & 255).astype(np.uint8).tobytes()


def main() -> None:
    coats: list[str] = []
    table: dict[str, dict[str, object]] = {}
    streams: list[bytes] = []
    triangles = 0
    for kit, parts in SLOTS.items():
        for name, build in parts.items():
            part = Part()
            build(part)
            seen: dict[tuple[int, ...], int] = {}
            index = []
            for at, _, coat in part.corners:
                if coat not in coats:
                    coats.append(coat)
                corner = (*(round(v / PLACE_STEP) for v in at), coats.index(coat))
                index.append(seen.setdefault(corner, len(seen)))
            columns = list(zip(*seen, strict=True))
            for k, kind in enumerate("hhhB"):
                streams.append(struct.pack(f"<{len(seen)}{kind}", *columns[k]))
            streams.append(struct.pack(f"<{len(index)}H", *index))
            # Wear differs from side to side only where the pilot looks longest, on the body itself.
            surface = sculpt(part, zlib.crc32(f"{kit}/{name}".encode()), mirrored=name != "core")
            streams += [steps(picture) for picture in (surface.lean_x, surface.lean_y, surface.tone)]
            rows, columns = surface.tone.shape
            table[f"{kit}/{name}"] = {
                "surface": [surface.column, surface.row, columns, rows],
                "corners": len(seen),
                "triangles": len(index) // 3,
                "bells": mounts(part.bells),
                "guns": mounts(part.guns),
            }
            triangles += len(index) // 3
    head = json.dumps({"placeStep": PLACE_STEP, "leanLevels": LEAN_LEVELS, "toneLevels": TONE_LEVELS, "coats": coats, "parts": table}, separators=(",", ":")).encode()
    packed = gzip.compress(len(head).to_bytes(4, "little") + head + b"".join(streams), 9, mtime=0)
    TARGET.write_bytes(packed)
    print(f"{TARGET.name}: {len(table)} parts, {triangles} triangles, {len(packed) / 1024:.1f} KiB")


if __name__ == "__main__":
    main()
