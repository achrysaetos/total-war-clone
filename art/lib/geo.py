"""Parametric mesh builders (bmesh) used by kit and horse."""
import math
import bpy, bmesh
from mathutils import Vector, Matrix


def obj_from_bm(name, bm, material=None, smooth=True):
    me = bpy.data.meshes.new(name)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if material is not None:
        me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = smooth
    return ob


def surface(bm, fn, nu, nv, closed_u=False, uv_rect=(0, 0, 1, 1), flip=False):
    """Quad grid over u in [0,1], v in [0,1]. fn(u, v) -> Vector. Returns the vertex grid."""
    uv = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')
    cu = nu if closed_u else nu + 1
    grid = [[bm.verts.new(fn(i / nu, j / nv)) for i in range(cu)] for j in range(nv + 1)]
    u0, v0, u1, v1 = uv_rect
    for j in range(nv):
        for i in range(nu):
            i2 = (i + 1) % cu if closed_u else i + 1
            q = [grid[j][i], grid[j][i2], grid[j + 1][i2], grid[j + 1][i]]
            coords = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            if flip:
                q.reverse(); coords.reverse()
            try:
                f = bm.faces.new(q)
            except ValueError:
                continue
            for loop, (a, b) in zip(f.loops, coords):
                loop[uv].uv = (u0 + (u1 - u0) * a / nu, v0 + (v1 - v0) * b / nv)
    return grid


def lathe(bm, profile, segs=16, matrix=None, flip=False):
    """profile: list of (radius, z) from bottom to top, revolved about Z. radius may be (rx, ry)."""
    M = matrix or Matrix.Identity(4)
    n = len(profile) - 1

    def fn(u, v):
        k = min(n, int(round(v * n)))
        r, z = profile[k]
        rx, ry = (r, r) if not isinstance(r, tuple) else r
        a = 2 * math.pi * u
        return M @ Vector((rx * math.cos(a), ry * math.sin(a), z))
    return surface(bm, fn, segs, n, closed_u=True, flip=flip)


def tube(bm, pts, radii, segs=8, up=Vector((0, 0, 1)), cap=True):
    """Sweep along polyline pts. radii: float or (rx, ry) per point (rx along the side vector)."""
    pts = [Vector(p) for p in pts]
    n = len(pts)
    frames = []
    for i, p in enumerate(pts):
        t = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
        side = t.cross(up)
        if side.length < 1e-5:
            side = t.orthogonal()
        side.normalize()
        frames.append((t, side, side.cross(t).normalized()))

    def fn(u, v):
        k = min(n - 1, int(round(v * (n - 1))))
        r = radii[k] if isinstance(radii, list) else radii
        rx, ry = (r, r) if not isinstance(r, tuple) else r
        t, s, w = frames[k]
        a = 2 * math.pi * u
        return pts[k] + s * (rx * math.cos(a)) + w * (ry * math.sin(a))
    grid = surface(bm, fn, segs, n - 1, closed_u=True)
    if cap:
        for ring in (grid[0], grid[-1]):
            c = sum((v.co for v in ring), Vector()) / len(ring)
            if (ring[0].co - c).length > 1e-6:
                bmesh.ops.contextual_create(bm, geom=list(ring))
    return grid


def superellipse(u, a, b, n=2.0):
    t = 2 * math.pi * u
    c, s = math.cos(t), math.sin(t)
    return a * math.copysign(abs(c) ** (2 / n), c), b * math.copysign(abs(s) ** (2 / n), s)


def disc(bm, a, b, n, depth_fn, rings=8, segs=32, uv_scale=None):
    """Shield-like board: superellipse outline (half-width a, half-height b) in XZ, y = depth_fn(x, z).
    UVs are planar: u = x/2a + .5, v = z/2b + .5."""
    uv = bm.loops.layers.uv.get('UVMap') or bm.loops.layers.uv.new('UVMap')

    def pt(i, j):
        r = j / rings
        x, z = superellipse(i / segs, a, b, n)
        x *= r; z *= r
        return Vector((x, depth_fn(x, z), z))
    center = bm.verts.new(pt(0, 0))
    grid = [[bm.verts.new(pt(i, j)) for i in range(segs)] for j in range(1, rings + 1)]
    def uvof(v):
        return (v.co.x / (2 * a) + 0.5, v.co.z / (2 * b) + 0.5)
    for i in range(segs):
        i2 = (i + 1) % segs
        f = bm.faces.new([center, grid[0][i2], grid[0][i]])
        for l in f.loops: l[uv].uv = uvof(l.vert)
    for j in range(rings - 1):
        for i in range(segs):
            i2 = (i + 1) % segs
            f = bm.faces.new([grid[j][i], grid[j][i2], grid[j + 1][i2], grid[j + 1][i]])
            for l in f.loops: l[uv].uv = uvof(l.vert)
    return grid


def transform(bm, M):
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
