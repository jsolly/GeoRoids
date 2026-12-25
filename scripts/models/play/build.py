"""Build the hulls ships wear in play: `python3 scripts/models/play/build.py`. It needs Python alone.

Writes every part into `src/rendering/scene/play-hulls.bin`, which `playHulls.ts` reads: gzipped, a
little-endian uint32 with the length of a JSON table, the table, then for each part its corners
(x, y, z as int16 steps of `placeStep`, normal as three int8, coat as uint8) and its triangles
(uint16 corner numbers), stream by stream.
"""

from __future__ import annotations

import gzip
import json
import struct
from pathlib import Path

import hauler
import scout
from kit import Mount, Part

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
            for at, normal, coat in part.corners:
                if coat not in coats:
                    coats.append(coat)
                corner = (*(round(v / PLACE_STEP) for v in at), *(round(v * 127) for v in normal), coats.index(coat))
                index.append(seen.setdefault(corner, len(seen)))
            columns = list(zip(*seen, strict=True))
            for k, kind in enumerate("hhhbbbB"):
                streams.append(struct.pack(f"<{len(seen)}{kind}", *columns[k]))
            streams.append(struct.pack(f"<{len(index)}H", *index))
            table[f"{kit}/{name}"] = {
                "corners": len(seen),
                "triangles": len(index) // 3,
                "bells": mounts(part.bells),
                "guns": mounts(part.guns),
            }
            triangles += len(index) // 3
    head = json.dumps({"placeStep": PLACE_STEP, "coats": coats, "parts": table}, separators=(",", ":")).encode()
    packed = gzip.compress(len(head).to_bytes(4, "little") + head + b"".join(streams), 9, mtime=0)
    TARGET.write_bytes(packed)
    print(f"{TARGET.name}: {len(table)} parts, {triangles} triangles, {len(packed) / 1024:.1f} KiB")


if __name__ == "__main__":
    main()
