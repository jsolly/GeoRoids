"""The hero models' workshop: bevelled, closed hard-surface parts built in headless Blender.

Model space is the hangar's own (x fore, y to port, z up, in hull radii), and materials are the
names in `HERO` (src/rendering/hangar/hero/solid.ts). A part is a list of closed pieces. Each piece
keeps real rounded edges, so a highlight runs along every one; `Part.bake` then joins them, splits
long sides, and stores the soft shadow the pieces lay on each other at every corner.
"""

from __future__ import annotations

import math
import os
import traceback
from collections.abc import Callable, Iterable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

import bpy  # isort: split  (bmesh and mathutils exist only once bpy is loaded)

import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

P2 = tuple[float, float]
P3 = tuple[float, float, float]
#: Tone at a point of a surface, given its material.
Tone = Callable[[Vector, str], float]

MATERIALS = (
    "paint ceramic steel mech glass hot light rubber copper amber slate lamp stencil foil deck "
    "heat carbon bore enamel bone cell lens floor gold cloth visor screen"
).split()

FORE: P3 = (1, 0, 0)
AFT: P3 = (-1, 0, 0)
PORT: P3 = (0, 1, 0)
UP: P3 = (0, 0, 1)
DOWN: P3 = (0, 0, -1)


def frame(direction: Sequence[float], up: Sequence[float] = UP) -> Matrix:
    """A rotation whose z runs along `direction` and whose x is as near `up` as it can be."""
    z = Vector(direction).normalized()
    reference = Vector(up)
    if abs(z.dot(reference.normalized())) > 0.95:
        reference = Vector((1, 0, 0)) if abs(z.x) < 0.9 else Vector((0, 1, 0))
    y = z.cross(reference).normalized()
    x = y.cross(z).normalized()
    return Matrix((x, y, z)).transposed().to_4x4()


def rounded(outline: Sequence[P2], radius: float | Sequence[float], steps: int = 4) -> list[P2]:
    """`outline` with every corner turned into an arc of `radius`."""
    points = [Vector(p) for p in outline]
    count = len(points)
    out: list[P2] = []
    for i, corner in enumerate(points):
        r = radius if isinstance(radius, (int, float)) else radius[i]
        a, b = points[i - 1] - corner, points[(i + 1) % count] - corner
        la, lb = a.length, b.length
        a.normalize()
        b.normalize()
        half = math.acos(max(-1, min(1, a.dot(b)))) / 2
        if r <= 0 or half > math.pi / 2 - 0.02:
            out.append((corner.x, corner.y))
            continue
        back = min(r / math.tan(half), la * 0.48, lb * 0.48)
        r = back * math.tan(half)
        start, end = corner + a * back, corner + b * back
        centre = corner + (a + b).normalized() * (r / math.sin(half))
        from_, to = start - centre, end - centre
        turn = math.atan2(from_.x * to.y - from_.y * to.x, from_.dot(to))
        for k in range(steps + 1):
            t = turn * k / steps
            c, s = math.cos(t), math.sin(t)
            out.append(
                (centre.x + from_.x * c - from_.y * s, centre.y + from_.x * s + from_.y * c)
            )
    return out


def circle(at: P2, radius: float, sides: int = 20) -> list[P2]:
    return [
        (
            at[0] + radius * math.cos(2 * math.pi * k / sides),
            at[1] + radius * math.sin(2 * math.pi * k / sides),
        )
        for k in range(sides)
    ]


def slot(a: P2, b: P2, radius: float, steps: int = 6) -> list[P2]:
    """A stadium: the outline of a round-ended slot from `a` to `b`."""
    along = math.atan2(b[1] - a[1], b[0] - a[0])
    out = []
    for centre, start in ((b, along - math.pi / 2), (a, along + math.pi / 2)):
        for k in range(steps + 1):
            t = start + math.pi * k / steps
            out.append((centre[0] + radius * math.cos(t), centre[1] + radius * math.sin(t)))
    return out


def rect(x0: float, y0: float, x1: float, y1: float) -> list[P2]:
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def contour(points: Sequence[P2], steps: int = 5) -> list[P2]:
    """A smooth curve through a profile's points."""
    return [(x, y) for x, y, _ in spline([(a, b, 0) for a, b in points], steps)]


def polar(radius: float, angle: float, along: float = 0) -> P3:
    """A point round the x axis, `angle` in degrees from port toward the crown."""
    t = math.radians(angle)
    return (along, radius * math.cos(t), radius * math.sin(t))


def smooth_path(points: Sequence[P3], bend: float, steps: int = 7) -> list[Vector]:
    """The polyline with each corner bent on a radius, the way pipe is."""
    path = [Vector(p) for p in points]
    out = [path[0]]
    for i in range(1, len(path) - 1):
        corner = path[i]
        a, b = path[i - 1] - corner, path[i + 1] - corner
        back = min(bend, a.length * 0.5, b.length * 0.5)
        start, end = corner + a.normalized() * back, corner + b.normalized() * back
        out += [
            start.lerp(corner, t).lerp(corner.lerp(end, t), t)
            for t in (k / steps for k in range(steps + 1))
        ]
    out.append(path[-1])
    return [p for i, p in enumerate(out) if i == 0 or (p - out[i - 1]).length > 1e-6]


def spline(points: Sequence[P3], steps: int = 8) -> list[P3]:
    """A smooth curve through every point (Catmull-Rom)."""
    path = [Vector(p) for p in points]
    path = [path[0] * 2 - path[1], *path, path[-1] * 2 - path[-2]]
    out: list[P3] = []
    for i in range(1, len(path) - 2):
        a, b, c, d = path[i - 1 : i + 3]
        for k in range(steps):
            t = k / steps
            p = 0.5 * (
                2 * b
                + (c - a) * t
                + (2 * a - 5 * b + 4 * c - d) * t * t
                + (3 * b - a - 3 * c + d) * t**3
            )
            out.append((p.x, p.y, p.z))
    out.append(tuple(path[-2]))  # type: ignore[arg-type]
    return out


@dataclass
class Baked:
    """Triangles ready to pack: one row per corner."""

    position: np.ndarray
    normal: np.ndarray
    material: np.ndarray
    tone: np.ndarray
    open: np.ndarray
    edge: np.ndarray
    #: Light its own lamps spill here: above 0 the crew's colour, below 0 a warm lamp's.
    spill: np.ndarray
    #: Where a corner lies on its plate, and the plate's size: `heroLight.ts` cuts the plate into panels by these.
    along: np.ndarray
    across: np.ndarray
    length: np.ndarray
    width: np.ndarray
    #: How hard the piece is worn, 0 to 1.
    worn: np.ndarray
    #: 1 on what only stood round the part while it was baked.
    ghost: np.ndarray
    index: np.ndarray


#: Every per-corner number of `Baked` after its position, normal and material.
SCALARS = ("tone", "open", "edge", "spill", "along", "across", "length", "width", "worn", "ghost")
#: The bmesh layer that carries where a corner lies on its plate.
PLATE_LAYER = "plate"
#: How worn a piece is unless told: only its most rubbed edges show metal.
WORN = 0.3


@dataclass
class Piece:
    mesh: bpy.types.Mesh
    tone: float | Tone
    split: float
    #: Points along the piece's outer edges as they were before rounding: wear starts there.
    edges: np.ndarray
    #: Length and width of the plate the shader cuts into panels; nothing where the piece is left whole.
    plate: P2 | None = None
    worn: float = WORN
    #: The source line that made it, for weighing a part.
    made: str = ""
    #: Only there to shade and light the rest: it is baked round, and left out of the part.
    ghost: bool = False


@dataclass
class Part:
    """One module or hull section under construction."""

    name: str
    #: Longest triangle side the bake leaves: shorter follows soft shadow more closely.
    split: float = 0.08
    pieces: list[Piece] = field(default_factory=list)
    matrix: Matrix = field(default_factory=lambda: Matrix.Identity(4))
    tones: int = 0
    ghosts: bool = False

    @contextmanager
    def surroundings(self) -> Iterator[None]:
        """What is built here stands round the part when it is baked, and belongs to another."""
        before, self.ghosts = self.ghosts, True
        yield
        self.ghosts = before

    @contextmanager
    def at(
        self,
        at: P3 = (0, 0, 0),
        turn: P3 = (0, 0, 0),
        scale: float | P3 = 1,
        axes: Matrix | None = None,
    ) -> Iterator[None]:
        """Build in a placed frame: `turn` is degrees about z, then y, then x."""
        before = self.matrix
        z, y, x = (math.radians(a) for a in turn)
        s = (scale, scale, scale) if isinstance(scale, (int, float)) else scale
        self.matrix = (
            before
            @ Matrix.Translation(at)
            @ (axes or Matrix.Identity(4))
            @ Matrix.Rotation(z, 4, "Z")
            @ Matrix.Rotation(y, 4, "Y")
            @ Matrix.Rotation(x, 4, "X")
            @ Matrix.Diagonal((*s, 1))
        )
        yield
        self.matrix = before

    def pair(self) -> Iterator[int]:
        """Build a thing to port, then mirrored to starboard."""
        for side in (1, -1):
            with self.at(scale=(1, side, 1)):
                yield side

    # --- pieces -----------------------------------------------------------------------------

    def _finish(
        self,
        bm: bmesh.types.BMesh,
        *,
        bevel: float = 0,
        segments: int | None = None,
        angle: float = 32,
        cuts: Sequence[bpy.types.Object] = (),
        tone: float | Tone | None = None,
        split: float | None = None,
        smooth: float = 40,
        bevel_material: str | None = None,
        plate: P2 | None = None,
        worn: float = WORN,
    ) -> None:
        bm.normal_update()
        mesh = bpy.data.meshes.new(self.name)
        bm.to_mesh(mesh)
        bm.free()
        for name in MATERIALS:
            mesh.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
        thing = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(thing)
        for cutter in cuts:
            cut = thing.modifiers.new("cut", "BOOLEAN")
            cut.operation = "DIFFERENCE"
            cut.solver = "EXACT"
            cut.object = cutter
        if cuts:
            thing = self._apply(thing)
        edges = self._outer_edges(thing.data, angle)
        if bevel > 0:
            rounding = thing.modifiers.new("round", "BEVEL")
            rounding.width = bevel
            # A narrow bevel needs only its smoothed normal to read as round.
            rounding.segments = segments or (2 if bevel > 0.0024 else 1)
            rounding.limit_method = "ANGLE"
            rounding.angle_limit = math.radians(angle)
            rounding.miter_outer = "MITER_ARC"
            rounding.use_clamp_overlap = True
            if bevel_material:
                rounding.material = MATERIALS.index(bevel_material)
        for polygon in thing.data.polygons:
            polygon.use_smooth = True
        if bevel > 0:
            thing = self._apply(thing)
        thing.data.set_sharp_from_angle(angle=math.radians(smooth))
        weigh = thing.modifiers.new("weigh", "WEIGHTED_NORMAL")
        weigh.mode = "FACE_AREA"
        weigh.keep_sharp = True
        thing = self._apply(thing)
        made = thing.data
        made.transform(self.matrix)
        if self.matrix.determinant() < 0:
            made.flip_normals()
        bpy.data.objects.remove(thing)
        if tone is None:
            self.tones += 1
            tone = (self.tones * 0.618034) % 1
        world = np.array(self.matrix)
        self.pieces.append(
            Piece(made, tone, split or self.split, edges @ world[:3, :3].T + world[:3, 3], plate, worn, _caller(), self.ghosts)
        )

    @staticmethod
    def _apply(thing: bpy.types.Object) -> bpy.types.Object:
        graph = bpy.context.evaluated_depsgraph_get()
        graph.update()
        mesh = bpy.data.meshes.new_from_object(thing.evaluated_get(graph), depsgraph=graph)
        name = thing.name
        bpy.data.objects.remove(thing)
        made = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(made)
        return made

    @staticmethod
    def _outer_edges(mesh: bpy.types.Mesh, angle: float) -> np.ndarray:
        """Points every 2 mm or so along the edges that stick out: paint rubs off these first."""
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.normal_update()
        points = [np.zeros((0, 3))]
        for edge in bm.edges:
            if len(edge.link_faces) == 2 and edge.calc_face_angle_signed(0) > math.radians(angle):
                a, b = (np.array(v.co) for v in edge.verts)
                n = max(2, int(np.linalg.norm(b - a) / 0.003))
                points.append(a + (b - a) * np.linspace(0, 1, n)[:, None])
        bm.free()
        return np.concatenate(points)

    def cutter(self, build: Callable[[Part], None]) -> bpy.types.Object:
        """A tool for `cuts`: whatever `build` makes, in the current frame's own space."""
        tool = Part("tool")
        build(tool)
        bm = bmesh.new()
        for piece in tool.pieces:
            bm.from_mesh(piece.mesh)
            bpy.data.meshes.remove(piece.mesh)
        mesh = bpy.data.meshes.new("tool")
        bm.to_mesh(mesh)
        bm.free()
        return bpy.data.objects.new("tool", mesh)

    def box(
        self,
        centre: P3,
        size: P3,
        material: str,
        bevel: float = 0.004,
        *,
        taper: P2 = (1, 1),
        shift: P2 = (0, 0),
        segments: int | None = None,
        cuts: Sequence[bpy.types.Object] = (),
        **finish: object,
    ) -> None:
        """A rounded box; `taper` scales its top face, `shift` slides it."""
        x, y, z = (s / 2 for s in size)
        bm = bmesh.new()
        low = [bm.verts.new((centre[0] + a * x, centre[1] + b * y, centre[2] - z)) for a, b in _QUAD]
        high = [
            bm.verts.new(
                (
                    centre[0] + a * x * taper[0] + shift[0],
                    centre[1] + b * y * taper[1] + shift[1],
                    centre[2] + z,
                )
            )
            for a, b in _QUAD
        ]
        faces = [bm.faces.new(low[::-1]), bm.faces.new(high)]
        for k in range(4):
            n = (k + 1) % 4
            faces.append(bm.faces.new((low[k], low[n], high[n], high[k])))
        for face in faces:
            face.material_index = MATERIALS.index(material)
        self._finish(bm, bevel=bevel, segments=segments, cuts=cuts, **finish)

    def slab(
        self,
        outline: Sequence[P2],
        lo: float,
        hi: float,
        material: str,
        bevel: float = 0.004,
        *,
        plane: str = "xy",
        corner: float | Sequence[float] = 0,
        holes: Sequence[Sequence[P2]] = (),
        inner: str | None = None,
        shrink: float = 0,
        steps: int = 4,
        plated: bool = False,
        **finish: object,
    ) -> None:
        """
        A flat plate of any outline, its corners rounded by `corner`, pierced by `holes` (walls in
        `inner`), and drawn in by `shrink` toward its far face; `plated` cuts its face into panels.
        """
        ring = rounded(outline, corner, steps)
        if _area(ring) < 0:
            ring.reverse()
        rings = [ring] + [list(h) if _area(h) < 0 else list(reversed(h)) for h in holes]
        points = [Vector(p) for r in rings for p in r]
        edges, start = [], 0
        for r in rings:
            edges += [(start + k, start + (k + 1) % len(r)) for k in range(len(r))]
            start += len(r)
        flat, _, faces, *_ = delaunay_2d_cdt(points, edges, [], 1 if not holes else 2, 1e-7)
        if holes:
            faces = [f for f in faces if not any(_inside(_centre(flat, f), h) for h in holes)]
        lift = _LIFTS[plane]
        middle = (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring))
        bm = bmesh.new()
        layers = []
        for height, draw in ((lo, 0.0), (hi, shrink)):
            layers.append(
                [
                    bm.verts.new(
                        lift(
                            p[0] + (middle[0] - p[0]) * draw,
                            p[1] + (middle[1] - p[1]) * draw,
                            height,
                        )
                    )
                    for p in flat
                ]
            )
        outer = MATERIALS.index(material)
        wall = MATERIALS.index(inner or material)
        used: dict[tuple[int, int], int] = {}
        for f in faces:
            if _area([flat[i] for i in f]) < 0:
                f = list(reversed(f))
            bm.faces.new([layers[1][i] for i in f]).material_index = outer
            bm.faces.new([layers[0][i] for i in reversed(f)]).material_index = outer
            for a, b in zip(f, [*f[1:], f[0]], strict=True):
                used[a, b] = used.get((a, b), 0) + 1
        for a, b in used:
            if (b, a) not in used:
                face = bm.faces.new((layers[0][a], layers[0][b], layers[1][b], layers[1][a]))
                on_hole = any(_near(flat[a], h) for h in rings[1:])
                face.material_index = wall if on_hole else outer
        if plane == "xz":
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        if plated:
            low = Vector((min(p[0] for p in ring), min(p[1] for p in ring)))
            high = Vector((max(p[0] for p in ring), max(p[1] for p in ring)))
            spot = {v: Vector(flat[i]) - low for layer in layers for i, v in enumerate(layer)}
            layer = bm.loops.layers.uv.new(PLATE_LAYER)
            for face in bm.faces:
                for loop in face.loops:
                    loop[layer].uv = spot[loop.vert]
            finish["plate"] = tuple(high - low)
        bmesh.ops.dissolve_limit(
            bm, angle_limit=math.radians(1), verts=bm.verts, edges=bm.edges, delimit={"MATERIAL"}
        )
        self._finish(bm, bevel=bevel, **finish)

    def lathe(
        self,
        at: P3,
        direction: P3,
        profile: Sequence[P2],
        material: str | Sequence[str],
        *,
        fillet: float | Sequence[float] = 0.003,
        sides: int | None = None,
        squash: float = 1,
        closed: bool = False,
        arc_steps: int | None = None,
        plated: bool = False,
        **finish: object,
    ) -> None:
        """
        A turned part: `profile` is (along, radius) pairs. Its ends are capped where they stop short
        of the axis; `closed` joins the last point back to the first instead (a ring). Every corner
        carries a `fillet`; `material` may name one per band; `plated` cuts its skin into panels.
        """
        points = [(float(a), max(0.0, float(r))) for a, r in profile]
        bands = [material] * len(points) if isinstance(material, str) else list(material)
        radii = [fillet] * len(points) if isinstance(fillet, (int, float)) else list(fillet)
        if not closed:
            if points[0][1] > 0:
                points.insert(0, (points[0][0], 0.0))
                bands.insert(0, bands[0])
                radii.insert(0, 0.0)
            if points[-1][1] > 0:
                points.append((points[-1][0], 0.0))
                bands.append(bands[-1])
                radii.append(0.0)
        line: list[tuple[float, float, int]] = []
        count = len(points)
        for i, (a, r) in enumerate(points):
            ends = not closed and i in (0, count - 1)
            if ends or radii[i] <= 0:
                line.append((a, r, min(i, len(bands) - 1)))
                continue
            before, after = points[i - 1], points[(i + 1) % count]
            arc = rounded([before, (a, r), after], [0, radii[i], 0], arc_steps or (2 if radii[i] > 0.0024 else 1))[1:-1]
            for k, (x, y) in enumerate(arc):
                line.append((x, max(0.0, y), (i if k * 2 >= len(arc) - 1 else i - 1) % len(bands)))
        widest = max(r for _, r, _ in line)
        sides = sides or roundness(widest)
        turned = frame(direction)
        bm = bmesh.new()
        rings = []
        for a, r, _ in line:
            if r < 1e-6:
                rings.append([bm.verts.new((0, 0, a))])
            else:
                rings.append(
                    [
                        bm.verts.new((r * squash * math.cos(t), r * math.sin(t), a))
                        for t in (2 * math.pi * k / sides for k in range(sides))
                    ]
                )
        spans = len(line) if closed else len(line) - 1
        layer = bm.loops.layers.uv.new(PLATE_LAYER) if plated else None
        reach = [0.0]
        for (a0, r0, _), (a1, r1, _) in pairwise(line):
            reach.append(reach[-1] + math.hypot(a1 - a0, r1 - r0))
        round_ = 2 * math.pi * widest
        for i in range(spans):
            low, high = rings[i], rings[(i + 1) % len(rings)]
            which = MATERIALS.index(bands[line[i][2] % len(bands)])
            for k in range(sides):
                n = (k + 1) % sides
                corners = [low[k % len(low)], low[n % len(low)], high[n % len(high)], high[k % len(high)]]
                spots = [(reach[i], k), (reach[i], k + 1), (reach[(i + 1) % len(reach)], k + 1), (reach[(i + 1) % len(reach)], k)]
                kept = [j for j, v in enumerate(corners) if v is not corners[j - 1]]
                if len(kept) > 2:
                    face = bm.faces.new([corners[j] for j in kept])
                    face.material_index = which
                    if layer:
                        for loop, j in zip(face.loops, kept, strict=True):
                            loop[layer].uv = (spots[j][0], spots[j][1] / sides * round_)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.transform(bm, matrix=Matrix.Translation(at) @ turned, verts=bm.verts)
        if plated:
            finish["plate"] = (reach[-1], round_)
        self._finish(bm, **finish)

    def ring(
        self, centre: P3, axis: P3, radius: float, tube: float, material: str, **finish: object
    ) -> None:
        """A round hoop."""
        steps = 10 if tube > 0.004 else 6
        profile = [
            (tube * math.sin(2 * math.pi * k / steps), radius + tube * math.cos(2 * math.pi * k / steps))
            for k in range(steps)
        ]
        self.lathe(centre, axis, profile, material, fillet=0, closed=True, smooth=80, **finish)

    def tube(
        self,
        points: Sequence[P3],
        radius: float | Callable[[float], float],
        material: str,
        *,
        bend: float | None = None,
        sides: int | None = None,
        dome: float = 0.45,
        flat: float = 1,
        **finish: object,
    ) -> None:
        """A bent bar or hose with domed ends; `radius` may change along it, `flat` squeezes it."""
        size = radius if callable(radius) else (lambda _: radius)
        path = smooth_path(points, bend if bend is not None else size(0.5) * 3.2)
        sides = sides or roundness(size(0.5))
        lengths = [0.0]
        for a, b in zip(path, path[1:], strict=False):
            lengths.append(lengths[-1] + (b - a).length)
        whole = lengths[-1] or 1
        rows: list[tuple[Vector, Vector, float]] = []
        for i, p in enumerate(path):
            ahead = path[min(i + 1, len(path) - 1)]
            behind = path[max(i - 1, 0)]
            rows.append((p, (ahead - behind).normalized(), size(lengths[i] / whole)))
        # The ends round over instead of stopping on a hard rim.
        cap = 3
        ends: list[list[tuple[Vector, Vector, float]]] = []
        for (p, along, r), way in ((rows[0], 1), (rows[-1], -1)):
            deep = r * dome
            ends.append(
                [
                    (p + along * (way * deep * (1 - math.cos(t))), along, r - deep * (1 - math.sin(t)))
                    for t in (math.pi / 2 * k / cap for k in range(cap + 1))
                ]
            )
        reach = (size(0) * dome, whole - size(1) * dome)
        middle = [r for r, at in zip(rows, lengths, strict=True) if reach[0] + 1e-5 < at < reach[1] - 1e-5]
        rows = [*ends[0], *middle, *reversed(ends[1])]
        bm = bmesh.new()
        up = frame(rows[0][1]).col[0].to_3d()
        rings = []
        for p, along, r in rows:
            side = along.cross(up).normalized()
            up = side.cross(along).normalized()
            rings.append(
                [
                    bm.verts.new(p + up * (r * math.cos(t) * flat) + side * (r * math.sin(t)))
                    for t in (2 * math.pi * k / sides for k in range(sides))
                ]
            )
        which = MATERIALS.index(material)
        for low, high in zip(rings, rings[1:], strict=False):
            for k in range(sides):
                n = (k + 1) % sides
                bm.faces.new((low[k], low[n], high[n], high[k])).material_index = which
        for ends in (rings[0], rings[-1]):
            bm.faces.new(ends).material_index = which
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._finish(bm, smooth=75, **finish)

    def rod(self, a: P3, b: P3, radius: float, material: str, **finish: object) -> None:
        self.tube([a, b], radius, material, **finish)

    def bolt(self, at: P3, direction: P3, radius: float, material: str = "steel") -> None:
        """A socket-head cap: a round head with a drilled eye."""
        r = radius
        self.lathe(
            at,
            direction,
            [(-0.2 * r, 1.25 * r), (0.18 * r, 1.25 * r), (0.24 * r, r), (0.9 * r, r), (0.9 * r, 0.52 * r), (0.4 * r, 0.46 * r)],
            [material, material, material, material, "rubber", "rubber"],
            fillet=[0, 0, 0, 0.22 * r, 0, 0],
            sides=10,
            arc_steps=1,
            split=1,
        )

    def bolts(self, a: P3, b: P3, direction: P3, count: int, radius: float, material: str = "steel") -> None:
        for k in range(count):
            t = 0.5 if count == 1 else k / (count - 1)
            self.bolt(tuple(p + (q - p) * t for p, q in zip(a, b, strict=True)), direction, radius, material)

    def bolt_ring(
        self, centre: P3, axis: P3, ring: float, count: int, radius: float, material: str = "steel", phase: float = 0.5
    ) -> None:
        turned = Matrix.Translation(centre) @ frame(axis)
        for k in range(count):
            t = 2 * math.pi * (k + phase) / count
            self.bolt(tuple(turned @ Vector((ring * math.cos(t), ring * math.sin(t), 0))), axis, radius, material)

    def lamp(
        self, at: P3, direction: P3, radius: float, light: str = "light", housing: str = "mech"
    ) -> None:
        """A round lamp set down inside its housing: a dark rim, a reflector, a domed core."""
        r = radius
        self.lathe(
            at,
            direction,
            [(-0.4 * r, 1.3 * r), (0.35 * r, 1.3 * r), (0.35 * r, r), (-0.15 * r, 0.8 * r), (-0.15 * r, 0.1 * r)],
            [housing, housing, "steel", "steel", "steel"],
            fillet=[0, 0.12 * r, 0.08 * r, 0, 0],
            closed=False,
        )
        self.lathe(
            at,
            direction,
            [(-0.15 * r, 0.72 * r), (0.0, 0.66 * r), (0.12 * r, 0.4 * r), (0.16 * r, 0.0)],
            light,
            fillet=0,
            smooth=80,
            tone=self._core(at, r * 0.72),
            split=1,
        )

    def _core(self, at: P3, radius: float) -> Tone:
        """Tone of a lit lens: 1 at its hot middle, 0 at its rim."""
        centre = self.matrix @ Vector(at)
        reach = radius * self.matrix.to_scale()[0]
        return lambda p, _: max(0.02, 1 - ((p - centre).length / reach) ** 2)

    def strip(self, points: Sequence[P3], width: float, light: str = "light", **finish: object) -> None:
        """The glass rod of a strip lamp. A tone of 0 leaves its hot core to the eye that looks down on it."""
        self.tube(points, width, light, tone=0.0, sides=14, **finish)

    def loft(
        self,
        rings: Sequence[Sequence[P3]],
        material: str | Callable[[int, int], str],
        *,
        caps: bool = True,
        closed: bool = True,
        thickness: float = 0,
        plated: bool = False,
        **finish: object,
    ) -> None:
        """
        A skin over rings of equal point count. `closed` joins each ring round; an open skin with
        `thickness` becomes a closed shell standing that far in from the surface. `plated` cuts it into panels.
        """
        bm = bmesh.new()
        grid = [[bm.verts.new(p) for p in ring] for ring in rings]
        layer = bm.loops.layers.uv.new(PLATE_LAYER) if plated else None
        if plated:
            # Even steps along the middle of the plate, so its panels run with its sides.
            points = [[Vector(p) for p in ring] for ring in rings]
            mid, half = len(points) // 2, len(points[0]) // 2
            far = [0.0]
            for a, b in pairwise(points):
                far.append(far[-1] + ((b[0] - a[0]).length + (b[half] - a[half]).length + (b[-1] - a[-1]).length) / 3)
            wide = [0.0]
            for a, b in pairwise([*points[mid], *(points[mid][:1] if closed else [])]):
                wide.append(wide[-1] + (b - a).length)
            finish["plate"] = (far[-1], wide[-1])
        pick = material if callable(material) else (lambda _i, _k: material)
        across = len(grid[0])
        for i in range(len(grid) - 1):
            for k in range(across if closed else across - 1):
                n = (k + 1) % across
                face = bm.faces.new((grid[i][k], grid[i][n], grid[i + 1][n], grid[i + 1][k]))
                face.material_index = MATERIALS.index(pick(i, k))
                if layer:
                    spots = ((far[i], wide[k]), (far[i], wide[k + 1]), (far[i + 1], wide[k + 1]), (far[i + 1], wide[k]))
                    for loop, spot in zip(face.loops, spots, strict=True):
                        loop[layer].uv = spot
        if closed and caps:
            bm.faces.new(grid[0]).material_index = MATERIALS.index(pick(0, 0))
            bm.faces.new(grid[-1]).material_index = MATERIALS.index(pick(len(grid) - 2, 0))
        if thickness:
            bm.normal_update()
            back = [[bm.verts.new(v.co - v.normal * thickness) for v in row] for row in grid]
            last, side = len(grid) - 1, across - 1
            for i in range(last):
                for k in range(side):
                    bm.faces.new((back[i][k], back[i + 1][k], back[i + 1][k + 1], back[i][k + 1])).material_index = MATERIALS.index("mech")
            rim = (
                [((0, k + 1), (0, k)) for k in range(side)]
                + [((last, k), (last, k + 1)) for k in range(side)]
                + [((i, 0), (i + 1, 0)) for i in range(last)]
                + [((i + 1, side), (i, side)) for i in range(last)]
            )
            for (i, k), (j, n) in rim:
                bm.faces.new((grid[i][k], grid[j][n], back[j][n], back[i][k])).material_index = (
                    MATERIALS.index(pick(min(i, j, last - 1), min(k, n, side - 1)))
                )
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._finish(bm, **finish)

    def panel(
        self,
        surface: Callable[[float, float], P3],
        corners: Sequence[P2],
        material: str,
        *,
        thickness: float = 0.006,
        grid: tuple[int, int] = (8, 6),
        gap: float = 0.0,
        bevel: float = 0.0016,
        plated: bool = True,
        **finish: object,
    ) -> None:
        """
        A plate that follows `surface` (u, v to a point): `corners` are its four corners in u, v, in
        turn round it, and `gap` draws its rim in, so neighbours leave a real groove.
        """
        a, b, c, d = (Vector(q) for q in corners)
        rows = []
        for i in range(grid[0] + 1):
            s = i / grid[0]
            near, far = a.lerp(b, s), d.lerp(c, s)
            rows.append([surface(*near.lerp(far, k / grid[1])) for k in range(grid[1] + 1)])
        if gap:
            rows = _drawn_in(rows, gap)
        self.loft(rows, material, closed=False, thickness=thickness, bevel=bevel, angle=50, plated=plated, **finish)

    # --- the bake ---------------------------------------------------------------------------

    def bake(self, reach: float = 0.14, rays: int = 72) -> Baked:
        """Join the pieces, split long sides, and measure the open sky at every corner."""
        rows = [_corners(piece) for piece in self.pieces]
        if "HERO_WEIGHT" in os.environ:
            weights = sorted(((len(r.index), i) for i, r in enumerate(rows)), reverse=True)
            print(self.name, sum(w for w, _ in weights), [f"{w}@{self.pieces[i].made}" for w, i in weights[:14]])
        offsets = np.cumsum([0, *[len(r.position) for r in rows]])
        joined = Baked(
            *(np.concatenate([getattr(r, k) for r in rows]) for k in ("position", "normal", "material", *SCALARS)),
            index=np.concatenate([r.index + o for r, o in zip(rows, offsets, strict=False)]),
        )
        joined.open, joined.spill = _open_sky(joined, reach, rays)
        # A lamp's pool of light ends within a hand's width: plates get more corners to hold its edge.
        for _ in range(2):
            joined = _split_lamplight(joined)
            joined.open, joined.spill = _open_sky(joined, reach, rays)
        return _without(joined, joined.ghost > 0)



_QUAD = ((-1, -1), (1, -1), (1, 1), (-1, 1))
_LIFTS: dict[str, Callable[[float, float, float], P3]] = {
    "xy": lambda a, b, h: (a, b, h),
    "xz": lambda a, b, h: (a, h, b),
    "yz": lambda a, b, h: (h, a, b),
}


def _caller() -> str:
    here = Path(__file__).name
    return next(
        (f"{Path(f.filename).stem}:{f.lineno}" for f in reversed(traceback.extract_stack()) if Path(f.filename).name != here),
        "",
    )


def roundness(radius: float) -> int:
    """Sides that keep a turned part's outline round as near as the stage brings it."""
    return int(min(72, max(8, 4 * round(0.7 + math.sqrt(radius) * 30))))


def _area(ring: Sequence[P2]) -> float:
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, [*ring[1:], ring[0]], strict=True)) / 2


def _centre(points: Sequence[Vector], face: Sequence[int]) -> P2:
    return (sum(points[i][0] for i in face) / len(face), sum(points[i][1] for i in face) / len(face))


def _inside(p: P2, ring: Sequence[P2]) -> bool:
    inside = False
    for a, b in zip(ring, [*ring[1:], ring[0]], strict=True):
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]:
            inside = not inside
    return inside


def _near(p: Vector, ring: Sequence[P2]) -> bool:
    return any(abs(p[0] - q[0]) + abs(p[1] - q[1]) < 1e-6 for q in ring)


def _drawn_in(rows: list[list[P3]], gap: float) -> list[list[P3]]:
    """The grid with its rim moved `gap` inward along the surface."""
    grid = [[Vector(p) for p in row] for row in rows]

    def shorten(line: list[Vector]) -> None:
        for end, step in ((0, 1), (len(line) - 1, -1)):
            run = line[end + step] - line[end]
            line[end] += run * min(0.7, gap / max(1e-9, run.length))

    for row in grid:
        shorten(row)
    for k in range(len(grid[0])):
        column = [row[k] for row in grid]
        shorten(column)
        grid[0][k], grid[-1][k] = column[0], column[-1]
    return [[(p.x, p.y, p.z) for p in row] for row in grid]


def _corners(piece: Piece) -> Baked:
    """A piece's corners, one per smooth run of faces, its long sides split."""
    mesh = piece.mesh
    mesh.calc_loop_triangles()
    count = len(mesh.loops)
    where = np.empty(count, np.int32)
    mesh.loops.foreach_get("vertex_index", where)
    at = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", at)
    normals = np.empty(count * 3, np.float32)
    mesh.corner_normals.foreach_get("vector", normals)
    loops = np.empty(len(mesh.loop_triangles) * 3, np.int32)
    mesh.loop_triangles.foreach_get("loops", loops)
    kinds = np.empty(len(mesh.loop_triangles), np.int32)
    mesh.loop_triangles.foreach_get("material_index", kinds)
    loops = loops.reshape(-1, 3)
    position = at.reshape(-1, 3)[where].astype(np.float64)
    normal = normals.reshape(-1, 3).astype(np.float64)
    tri = loops
    spot = np.zeros(count * 2, np.float32)
    if piece.plate:
        mesh.uv_layers[PLATE_LAYER].data.foreach_get("uv", spot)
    rows = np.concatenate(
        [
            position[tri].reshape(-1, 3).round(6),
            normal[tri].reshape(-1, 3).round(4),
            np.repeat(kinds, 3)[:, None],
            spot.reshape(-1, 2)[tri].reshape(-1, 2).round(5),
        ],
        axis=1,
    )
    unique, index = np.unique(rows, axis=0, return_inverse=True)
    index = index.reshape(-1, 3)
    a, b, c = (unique[index[:, k], :3] for k in range(3))
    index = index[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-11]
    unique, index = _split(
        unique, index, lambda rows, a, b: np.linalg.norm(rows[a, :3] - rows[b, :3]) > piece.split
    )
    if callable(piece.tone):
        tone = np.array([piece.tone(Vector(r[:3]), MATERIALS[int(r[6])]) for r in unique])
    else:
        tone = np.full(len(unique), piece.tone)
    return Baked(
        unique[:, :3],
        unique[:, 3:6] / np.linalg.norm(unique[:, 3:6], axis=1, keepdims=True),
        unique[:, 6].astype(np.int32),
        tone,
        np.ones(len(unique)),
        _wear_reach(unique[:, :3], piece.edges),
        np.zeros(len(unique)),
        unique[:, 7],
        unique[:, 8],
        np.full(len(unique), piece.plate[0] if piece.plate else 0.0),
        np.full(len(unique), piece.plate[1] if piece.plate else 0.0),
        np.full(len(unique), piece.worn),
        np.full(len(unique), float(piece.ghost)),
        index,
    )


#: The most the lamplight may change along a side, and the shortest side worth halving for it.
LAMP_STEP, LAMP_SIDE = 0.05, 0.009


def _split_lamplight(part: Baked) -> Baked:
    """Every side along which the lamplight changes sharply halved once."""
    key = [tuple(p) for p in part.position.round(6).tolist()]
    sides = np.concatenate([part.index[:, [0, 1]], part.index[:, [1, 2]], part.index[:, [2, 0]]])
    long = np.linalg.norm(part.position[sides[:, 0]] - part.position[sides[:, 1]], axis=1) > LAMP_SIDE
    sharp = np.abs(part.spill[sides[:, 0]] - part.spill[sides[:, 1]]) > LAMP_STEP
    # Told by place, so two faces that only touch along a hard edge split it alike and leave no gap.
    chosen = {frozenset((key[a], key[b])) for a, b in sides[long & sharp].tolist()}
    names = ("position", "normal", "material", *SCALARS)
    columns = [np.asarray(getattr(part, name), dtype=float).reshape(len(key), -1) for name in names]
    rows, index = _split(
        np.concatenate(columns, axis=1),
        part.index,
        lambda _rows, a, b: a < len(key) and b < len(key) and frozenset((key[a], key[b])) in chosen,
    )
    normal = rows[:, 3:6] / np.linalg.norm(rows[:, 3:6], axis=1, keepdims=True)
    return Baked(rows[:, :3], normal, rows[:, 6].astype(np.int32), *rows[:, 7:].T, index)


def _split(
    rows: np.ndarray, index: np.ndarray, wanted: Callable[[np.ndarray, int, int], bool]
) -> tuple[np.ndarray, np.ndarray]:
    """Halve every side that is `wanted` until none is left, both faces on it alike."""
    points = [tuple(r) for r in rows]
    faces = [tuple(int(i) for i in f) for f in index]
    place = np.array(points)
    while True:
        middles: dict[tuple[int, int], int] = {}

        def middle(a: int, b: int) -> int | None:
            if not wanted(place, a, b):
                return None
            key = (min(a, b), max(a, b))
            if key not in middles:
                middles[key] = len(place) + len(middles)
            return middles[key]

        out = []
        for a, b, c in faces:
            ab, bc, ca = middle(a, b), middle(b, c), middle(c, a)
            cut = [m is not None for m in (ab, bc, ca)]
            if not any(cut):
                out.append((a, b, c))
            elif all(cut):
                out += [(a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca)]
            else:
                # Turn the triangle so its first cut side comes first, then fan.
                for _ in range(3):
                    if ab is not None and ca is None:
                        break
                    a, b, c, ab, bc, ca = b, c, a, bc, ca, ab
                if bc is None:
                    out += [(a, ab, c), (ab, b, c)]
                else:
                    out += [(ab, b, bc), (a, ab, bc), (a, bc, c)]
        faces = out
        if not middles:
            return place, np.array(faces)
        pairs = np.array(list(middles))
        added = (place[pairs[:, 0]] + place[pairs[:, 1]]) / 2
        place = np.concatenate([place, added])


def _without(part: Baked, gone: np.ndarray) -> Baked:
    """`part` less the corners that are `gone` and their triangles."""
    if not gone.any():
        return part
    kept = ~gone
    place = np.cumsum(kept) - 1
    columns = (getattr(part, name)[kept] for name in ("position", "normal", "material", *SCALARS))
    return Baked(*columns, index=place[part.index[kept[part.index[:, 0]]]])


def _wear_reach(points: np.ndarray, edges: np.ndarray) -> np.ndarray:
    """How far each corner stands from the piece's nearest outer edge, up to 1."""
    if not len(edges):
        return np.ones(len(points))
    from mathutils.kdtree import KDTree

    tree = KDTree(len(edges))
    for i, p in enumerate(edges):
        tree.insert(p, i)
    tree.balance()
    return np.array([min(1.0, tree.find(p)[2]) for p in points])


def _open_sky(part: Baked, reach: float, rays: int) -> tuple[np.ndarray, np.ndarray]:
    """
    At each corner, the cosine-weighted share of the half-sphere over it that nothing near fills,
    and how much of the rest is one of the part's own lamps.
    """
    tree = BVHTree.FromPolygons(part.position.tolist(), part.index.tolist(), epsilon=0)
    glow = np.zeros(len(MATERIALS))
    glow[MATERIALS.index("light")] = 1
    glow[MATERIALS.index("screen")] = 1
    glow[MATERIALS.index("lamp")] = -1
    lit = glow[part.material[part.index[:, 0]]].tolist()
    golden = math.pi * (3 - math.sqrt(5))
    fan = []
    for k in range(rays):
        r = math.sqrt((k + 0.5) / rays)
        fan.append(Vector((r * math.cos(golden * k), r * math.sin(golden * k), math.sqrt(1 - r * r))))
    count = len(part.position)
    open_, spill, buried = np.ones(count), np.zeros(count), np.zeros(count, bool)
    cast = tree.ray_cast
    for i, (p, n) in enumerate(zip(part.position.tolist(), part.normal.tolist(), strict=True)):
        up = Vector(n)
        turned = frame(up).to_3x3()
        start = Vector(p) + up * 0.0012
        shut, inside, seen = 0.0, 0, 0.0
        for way in fan:
            ray = turned @ way
            hit, face, which, distance = cast(start, ray, reach)
            if hit is None:
                continue
            near = 1 - distance / reach
            if lit[which]:
                seen += lit[which] * near**2
                continue
            if face.dot(ray) > 0:
                inside += 1
            shut += near**0.7
        open_[i] = 1 - shut / rays
        spill[i] = max(-1, min(1, 1.6 * seen / rays))
        buried[i] = inside > rays * 0.55
    # A corner sunk in its neighbour would drag a shadow over the face it belongs to.
    pairs = np.concatenate([part.index[:, [0, 1]], part.index[:, [1, 2]], part.index[:, [2, 0]]])
    pairs = np.concatenate([pairs, pairs[:, ::-1]])
    for _ in range(3):
        good = ~buried[pairs[:, 0]] & buried[pairs[:, 1]]
        if not good.any():
            break
        total, seen_ = np.zeros(count), np.zeros(count)
        np.add.at(total, pairs[good, 1], open_[pairs[good, 0]])
        np.add.at(seen_, pairs[good, 1], 1)
        fixed = seen_ > 0
        open_[fixed] = total[fixed] / seen_[fixed] * 0.8
        buried[fixed] = False
    return open_, spill


def fresh() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def section(
    x: float,
    half: float,
    z0: float,
    z1: float,
    *,
    y: float = 0,
    crown: float = 0.55,
    keel: float = 0.6,
    waist: float = 0.5,
    corner: float = 0.012,
) -> list[P3]:
    """A hull ring at `x`: eight sides with soft corners, from its keel round the port side."""
    h = z1 - z0
    lower, upper = z0 + h * waist * 0.5, z0 + h * (waist + (1 - waist) * 0.42)
    ring = [
        (half * keel, z0),
        (half, lower),
        (half, upper),
        (half * crown, z1),
        (-half * crown, z1),
        (-half, upper),
        (-half, lower),
        (-half * keel, z0),
    ]
    return [(x, y + a, b) for a, b in rounded(ring, corner, 3)]


def fair(table: Sequence[Sequence[float]], x: float) -> list[float]:
    """The other columns of `table` at `x` in its first, on a smooth curve through every row."""
    rows = list(table)
    if x <= rows[0][0]:
        return list(rows[0][1:])
    for i, (a, b) in enumerate(pairwise(rows)):
        if x > b[0]:
            continue
        before = rows[i - 1] if i else a
        after = rows[i + 2] if i + 2 < len(rows) else b
        span = b[0] - a[0]
        t = (x - a[0]) / span
        out = []
        for k in range(1, len(a)):
            into = (b[k] - before[k]) / (b[0] - before[0]) * span
            leave = (after[k] - a[k]) / (after[0] - a[0]) * span
            out.append(
                (2 * t**3 - 3 * t**2 + 1) * a[k]
                + (t**3 - 2 * t**2 + t) * into
                + (3 * t**2 - 2 * t**3) * b[k]
                + (t**3 - t**2) * leave
            )
        return out
    return list(rows[-1][1:])


def lifted(surface: Callable[[float, float], P3], height: float) -> Callable[[float, float], P3]:
    """`surface` raised along its own outward normal (u fore, v up the port side)."""

    def raised(u: float, v: float) -> P3:
        at, step = Vector(surface(u, v)), 0.002
        along = Vector(surface(u + step, v)) - Vector(surface(u - step, v))
        across = Vector(surface(u, v + step)) - Vector(surface(u, v - step))
        normal = across.cross(along).normalized()
        return tuple(at + normal * height)

    return raised


def pairwise(items: Iterable) -> Iterator[tuple]:
    items = list(items)
    return zip(items, items[1:], strict=False)
