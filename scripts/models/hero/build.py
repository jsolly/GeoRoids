"""Build every hero mesh: `bash scripts/asset-tools/run.sh blender scripts/models/hero/build.py`.

Name parts to rebuild only those (the rest are taken from the last run's cache beside Blender).
"""

from __future__ import annotations

import hashlib
import json
import multiprocessing
import os
import pickle
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
TARGET = HERE.parents[2] / "src/rendering/hangar/hero/meshes"
COUNTS = HERE / "counts.json"
CACHE = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "georoids-asset-tools/hero-parts"


def parts() -> dict[str, tuple[str, str]]:
    """Every part's name, with the module and function that build it."""
    return {
        "scout-core": ("scout", "core"),
        "scout-canopy": ("scout", "canopy"),
        "scout-cabin": ("crew", "scout_cabin"),
        "scout-gear": ("scout", "gear"),
        "scout-frame-standard": ("scout", "survey"),
        "scout-frame-bastion": ("scout", "bastion"),
        "scout-frame-gossamer": ("scout", "gossamer"),
        "engine-standard": ("drives", "kestrel"),
        "engine-torch": ("drives", "torch"),
        "engine-vane": ("drives", "vane"),
        "nacelle-standard": ("drives", "nacelle_standard"),
        "nacelle-torch": ("drives", "nacelle_torch"),
        "nacelle-vane": ("drives", "nacelle_vane"),
        "laser-standard": ("guns", "cutter"),
        "laser-lance": ("guns", "lance"),
        "laser-stitcher": ("guns", "stitcher"),
        "scan-standard": ("arrays", "survey"),
        "scan-deep": ("arrays", "deep"),
        "scan-quick": ("arrays", "quick"),
        "tow-standard": ("tow", "standard"),
        "tow-heavy": ("tow", "heavy"),
        "tow-longline": ("tow", "longline"),
        "hauler-core": ("hauler", "core"),
        "hauler-canopy": ("hauler", "canopy"),
        "hauler-cabin": ("crew", "hauler_cabin"),
        "hauler-gear": ("hauler", "gear"),
        "hauler-frame-standard": ("hauler", "survey"),
        "hauler-frame-bastion": ("hauler", "bastion"),
        "hauler-frame-gossamer": ("hauler", "gossamer"),
        "tool-boost_coupling": ("hauler", "coupling"),
        "tool-tow_cable": ("hauler", "cable"),
        "tool-resource_tap": ("hauler", "tap"),
        "crew-head": ("crew", "head"),
        "crew-reach": ("crew", "reach"),
        "crew-grip": ("crew", "grip"),
        "crew-lever": ("crew", "lever"),
        "bay-crew": ("bay", "crew"),
        "bay-welder": ("bay", "welder"),
        "bay-tug": ("bay", "tug"),
    }


def build(job: tuple[str, str, str]) -> tuple[str, float, int]:
    name, module, function = job
    import importlib

    import kit

    began = time.monotonic()
    kit.fresh()
    part = kit.Part(name)
    getattr(importlib.import_module(module), function)(part)
    baked = part.bake()
    (CACHE / f"{name}.pickle").write_bytes(pickle.dumps(baked))
    return name, time.monotonic() - began, len(baked.index)


def main(only: list[str], accept: bool) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    wanted = parts()
    shared = b"".join((HERE / name).read_bytes() for name in ("kit.py", "recess.py"))
    kit_stamp = hashlib.sha256(shared).hexdigest()
    jobs, stamps = [], {}
    for name, (module, function) in wanted.items():
        source = hashlib.sha256((HERE / f"{module}.py").read_bytes() + kit_stamp.encode()).hexdigest()
        stamps[name] = source
        stamp = CACHE / f"{name}.stamp"
        fresh = stamp.exists() and stamp.read_text() == source and (CACHE / f"{name}.pickle").exists()
        if not fresh or name in only:
            jobs.append((name, module, function))
    with multiprocessing.get_context("spawn").Pool(3, maxtasksperchild=1) as pool:
        for name, seconds, count in pool.imap_unordered(build, jobs):
            (CACHE / f"{name}.stamp").write_text(stamps[name])
            print(f"  {name}: {count} triangles in {seconds:.1f} s", flush=True)
    from pack import pack

    baked = {name: pickle.loads((CACHE / f"{name}.pickle").read_bytes()) for name in wanted}
    hold_counts({name: [len(part.position), len(part.index)] for name, part in baked.items()}, accept)
    pack(baked, TARGET)


def hold_counts(made: dict[str, list[int]], accept: bool) -> None:
    """
    Hold every part to its recorded corner and triangle counts: a bmesh operation that quietly does
    nothing shows up here, before it ships. `--accept` records what a deliberate change makes.
    """
    if accept:
        rows = ",\n".join(f'  "{name}": [{corners}, {faces}]' for name, (corners, faces) in made.items())
        COUNTS.write_text("{\n" + rows + "\n}\n")
        return
    told = json.loads(COUNTS.read_text())
    off = [f"{name}: {told.get(name)} recorded, {made.get(name)} built" for name in sorted({*told, *made}) if told.get(name) != made.get(name)]
    assert not off, "Corner and triangle counts moved; look at the parts, then rebuild with --accept:\n" + "\n".join(off)


if __name__ == "__main__":
    names = sys.argv[1:]
    main([name for name in names if name != "--accept"], "--accept" in names)
