"""Freeze parts, pack one atlas, bake textures, build LODs, sample VAT, export GLB + meta.json."""
import json, math, os
import bpy, bmesh
import numpy as np
from mathutils import Vector

from . import rig as R

# Atlas islands are squeezed into u < 0.875; the 128 px strip to their right holds LOD2 flat colours in 32 px cells
# aligned to the 32 px grid, so mip levels down to 32x32 never blend one cell with its neighbours.
PALETTE_U = 0.875
PALETTE_CELL = 32
PALETTE_COLOURS = 24
LOD_LIMIT = [8000, 1200, 350]       # docs/asset-format.md budgets
LOD_BUDGET = [7600, 1150, 330]      # first decimation targets, a little under the limits
ATLAS = 1024


# ---------------------------------------------------------------- freeze

def _erode(bm, covered, rings):
    for _ in range(rings):
        drop = set()
        for v in bm.verts:
            if v.index in covered and any(e.other_vert(v).index not in covered for e in v.link_edges):
                drop.add(v.index)
        covered = covered - drop
    return covered


def hide_covered_body(ch, rings=2):
    covered = set()
    for p in ch.parts:
        covered |= p.hides
    if not covered:
        return 0
    bm = bmesh.new(); bm.from_mesh(ch.body.data); bm.verts.ensure_lookup_table()
    covered = _erode(bm, covered, rings)
    faces = [f for f in bm.faces if all(v.index in covered for v in f.verts)]
    bmesh.ops.delete(bm, geom=faces, context='FACES_ONLY')
    bm.to_mesh(ch.body.data); bm.free()
    return len(faces)


class Frozen:
    def __init__(self, obj, part):
        self.obj = obj
        self.lod = part.lod
        self.lod_min = part.lod_min
        self.weight = part.weight
        self.min_tris = part.min_tris
        self.keep_uv = part.keep_uv
        self.uv_boost = part.uv_boost
        self.lod2_textured = part.lod2_textured
        self.protect = None          # name of a vertex group marking regions decimated less (body)


def freeze(ch):
    """Soldier: drop body faces hidden under garments, then freeze body + kit."""
    from .body import Part
    # LOD2 uses the whole closed body, coloured by whatever covers it; LOD0/1 use the body minus covered skin.
    closed = freeze_parts([Part(ch.body, lod=2, lod_min=2, weight=1.6, min_tris=150)], ch.rig, ch.sk)
    body_part = Part(ch.body, lod=1, weight=2.2, min_tris=150, keep_uv=True,
                     uv_boost=(ch.J['neck'].z + 0.03, 2.0))      # faces read from up close: more texels
    hide_covered_body(ch)
    out = closed + freeze_parts([body_part] + ch.parts, ch.rig, ch.sk)
    for f in out[:2]:
        _mark_protected(f)
    ch.body.hide_render = True; ch.body.hide_viewport = True
    return out


PROTECT_BONES = ('head', 'neck_01', 'hand_', 'lowerarm_', 'index_', 'middle_', 'ring_', 'pinky_', 'thumb_')


def _mark_protected(f):
    """Face, hands and forearms are what is seen up close; they keep more of the LOD0/1 budget."""
    ob = f.obj
    names = {g.index: g.name for g in ob.vertex_groups}
    g = ob.vertex_groups.new(name='protect')
    for v in ob.data.vertices:
        w = sum(x.weight for x in v.groups if names[x.group].startswith(PROTECT_BONES))
        if w > 0.5:
            g.add([v.index], 1.0, 'REPLACE')
    f.protect = 'protect'


def freeze_parts(parts, rig, sk):
    """Bake every part to a plain mesh in armature space with bone-only vertex groups."""
    rig.data.pose_position = 'REST'
    bpy.context.view_layer.update()
    bones = set(sk.names)
    out = []
    for part in parts:
        ob = part.obj
        ob.hide_viewport = False
        for m in ob.modifiers:
            if m.type == 'ARMATURE':
                m.show_viewport = False
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
        me.transform(ob.matrix_world)
        names = [g.name for g in ob.vertex_groups]
        fo = bpy.data.objects.new(ob.name + '_f', me)
        bpy.context.collection.objects.link(fo)
        if part.bone:
            g = fo.vertex_groups.new(name=part.bone)
            g.add(list(range(len(me.vertices))), 1.0, 'REPLACE')
        else:
            idx = {}
            for gi, n in enumerate(names):
                if n in bones:
                    idx[gi] = fo.vertex_groups.new(name=n)
            for v in me.vertices:
                for g in v.groups:
                    if g.group in idx and g.weight > 1e-4:
                        idx[g.group].add([v.index], g.weight, 'REPLACE')
        for p in me.polygons:
            p.use_smooth = True
        for a in ('sharp_edge', 'sharp_face'):
            if a in me.attributes:
                me.attributes.remove(me.attributes[a])
        if not me.uv_layers:
            me.uv_layers.new(name='UVMap')
        me.uv_layers[0].name = 'UVMap'
        while len(me.uv_layers) > 1:
            me.uv_layers.remove(me.uv_layers[1])
        out.append(Frozen(fo, part))
        ob.hide_render = True; ob.hide_viewport = True
    rig.data.pose_position = 'POSE'
    return out


def bind_for_preview(frozen, rig):
    for f in frozen:
        m = f.obj.modifiers.new('arm', 'ARMATURE'); m.object = rig
        m.use_deform_preserve_volume = False


# ---------------------------------------------------------------- atlas UV + bake

def _select_only(objs, active=None):
    bpy.ops.object.mode_set(mode='OBJECT') if bpy.context.object and bpy.context.object.mode != 'OBJECT' else None
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.hide_viewport = False
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


def atlas_uv(frozen):
    frozen = [f for f in frozen if f.lod_min == 0]
    objs = [f.obj for f in frozen]
    for f in frozen:
        me = f.obj.data
        at = me.uv_layers.new(name='atlas')
        me.uv_layers.active = at
        if not f.keep_uv:
            _select_only([f.obj])
            bpy.ops.object.mode_set(mode='EDIT')
            bpy.ops.mesh.select_all(action='SELECT')
            bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.02)
            bpy.ops.object.mode_set(mode='OBJECT')
        else:
            src = me.uv_layers['UVMap'].data
            buf = np.zeros(len(src) * 2, np.float32); src.foreach_get('uv', buf)
            at.data.foreach_set('uv', buf)
    _select_only(objs)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    for f in frozen:
        if f.uv_boost:
            _boost_islands(f.obj.data, *f.uv_boost)
    _select_only(objs)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, margin=0.004, scale=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    for f in frozen:
        me = f.obj.data
        at = me.uv_layers['atlas'].data
        buf = np.zeros(len(at) * 2, np.float32); at.foreach_get('uv', buf)
        buf[0::2] *= PALETTE_U
        at.foreach_set('uv', buf)
        me.uv_layers['UVMap'].active_render = True
        me.uv_layers.active = me.uv_layers['atlas']


def _boost_islands(me, zmin, factor):
    """Scale the atlas-UV islands that contain faces above zmin (the head) about their centroids."""
    bm = bmesh.new(); bm.from_mesh(me)
    uv = bm.loops.layers.uv['atlas']
    bm.faces.ensure_lookup_table()

    def same(f, g, e):
        for v in e.verts:
            a = next(l for l in f.loops if l.vert is v)[uv].uv
            b = next(l for l in g.loops if l.vert is v)[uv].uv
            if (a - b).length > 1e-6:
                return False
        return True
    seen = set()
    for f0 in bm.faces:
        if f0.index in seen:
            continue
        island, stack = [], [f0]
        seen.add(f0.index)
        while stack:
            f = stack.pop(); island.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g.index not in seen and same(f, g, e):
                        seen.add(g.index); stack.append(g)
        if any(f.calc_center_median().z > zmin for f in island):
            loops = [l for f in island for l in f.loops]
            c = sum((l[uv].uv for l in loops), Vector((0, 0))) / len(loops)
            for l in loops:
                l[uv].uv = c + (l[uv].uv - c) * factor
    bm.to_mesh(me); bm.free()


def _cycles():
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'; prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = 'GPU'
    except Exception:
        sc.cycles.device = 'CPU'
    sc.cycles.samples = 1
    sc.render.bake.margin = 6
    sc.render.bake.use_clear = True
    return sc


def _materials(frozen):
    ms = []
    for f in frozen:
        for s in f.obj.material_slots:
            if s.material and s.material not in ms:
                ms.append(s.material)
    return ms


def _bake(frozen, img, pass_type, samples=1, **kw):
    import time
    t0 = time.time()
    sc = bpy.context.scene
    sc.cycles.samples = samples
    for m in _materials(frozen):
        nt = m.node_tree
        n = nt.nodes.get('__bake') or nt.nodes.new('ShaderNodeTexImage')
        n.name = '__bake'; n.image = img
        for x in nt.nodes:
            x.select = False
        n.select = True; nt.nodes.active = n
    _select_only([f.obj for f in frozen])
    bpy.ops.object.bake(type=pass_type, **kw)
    print(f'bake {pass_type}: {time.time() - t0:.1f}s')


def _with_emission(frozen, value_fn):
    """Temporarily drive every material's output by an emission of value_fn(material) and return an undo fn."""
    undo = []
    for m in _materials(frozen):
        nt = m.node_tree
        out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output)
        prev = out.inputs['Surface'].links[0].from_socket if out.inputs['Surface'].is_linked else None
        em = nt.nodes.new('ShaderNodeEmission')
        v = value_fn(m)
        em.inputs['Color'].default_value = (v, v, v, 1)
        nt.links.new(em.outputs[0], out.inputs['Surface'])
        undo.append((nt, out, prev, em))

    def restore():
        for nt, out, prev, em in undo:
            nt.nodes.remove(em)
            if prev is not None:
                nt.links.new(prev, out.inputs['Surface'])
    return restore


def _img(name, colorspace='sRGB'):
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    im = bpy.data.images.new(name, ATLAS, ATLAS, alpha=False, float_buffer=False)
    im.colorspace_settings.name = colorspace
    return im


def _px(im):
    a = np.zeros(ATLAS * ATLAS * 4, np.float32); im.pixels.foreach_get(a)
    return a.reshape(ATLAS, ATLAS, 4)


def bake_atlas(frozen, out_dir):
    for f in frozen:
        f.obj.hide_render = f.lod_min > 0
    frozen = [f for f in frozen if f.lod_min == 0]
    _cycles()
    from . import mats as M
    for m in _materials(frozen):
        M.add_cavity(m)
    base = _img('atlas_base')
    metals = {}
    for m in _materials(frozen):
        b = m.node_tree.nodes.get('Principled BSDF')
        if b is not None and not b.inputs['Metallic'].is_linked:
            metals[m.name] = b.inputs['Metallic'].default_value
            b.inputs['Metallic'].default_value = 0.0
    _bake(frozen, base, 'DIFFUSE', samples=8, pass_filter={'COLOR'})
    for m in _materials(frozen):
        if m.name in metals:
            m.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = metals[m.name]
    rough = _img('atlas_rough', 'Non-Color')
    _bake(frozen, rough, 'ROUGHNESS', samples=8)
    metal = _img('atlas_metal', 'Non-Color')
    restore = _with_emission(frozen, lambda m: float(m.get('bake_metal', 0.0)))
    _bake(frozen, metal, 'EMIT')
    restore()
    ao = _img('atlas_ao', 'Non-Color')
    _bake(frozen, ao, 'AO', samples=16)
    for m in _materials(frozen):
        n = m.node_tree.nodes.get('__bake')
        if n:
            m.node_tree.nodes.remove(n)

    B = _px(base); A = _px(ao)[..., :1]
    B[..., :3] *= 0.5 + 0.5 * A
    bimg = bpy.data.images.new('atlas_color', ATLAS, ATLAS, alpha=False)
    bimg.pixels.foreach_set(B.ravel())
    orm = np.ones((ATLAS, ATLAS, 4), np.float32)
    orm[..., 0] = 1.0
    orm[..., 2] = _px(metal)[..., 0]
    # Skin's subsurface sheen bakes as low roughness and reads as plastic under a plain PBR material.
    orm[..., 1] = np.where(orm[..., 2] < 0.5, np.maximum(_px(rough)[..., 0], 0.55), _px(rough)[..., 0])
    oimg = bpy.data.images.new('atlas_orm', ATLAS, ATLAS, alpha=False)
    oimg.colorspace_settings.name = 'Non-Color'
    oimg.pixels.foreach_set(orm.ravel())
    for im, fn, fmt in ((bimg, 'atlas_color.png', 'PNG'), (oimg, 'atlas_orm.png', 'PNG')):
        im.filepath_raw = os.path.join(out_dir, fn); im.file_format = fmt; im.save()
    return bimg, oimg


def atlas_material(color_img, orm_img):
    m = bpy.data.materials.new('atlas')
    nt = m.node_tree; n = nt.nodes; l = nt.links
    b = n['Principled BSDF']
    uv = n.new('ShaderNodeUVMap'); uv.uv_map = 'atlas'
    tc = n.new('ShaderNodeTexImage'); tc.image = color_img
    to = n.new('ShaderNodeTexImage'); to.image = orm_img
    sep = n.new('ShaderNodeSeparateColor')
    l.new(uv.outputs['UV'], tc.inputs['Vector']); l.new(uv.outputs['UV'], to.inputs['Vector'])
    l.new(tc.outputs['Color'], b.inputs['Base Color'])
    l.new(to.outputs['Color'], sep.inputs['Color'])
    l.new(sep.outputs['Green'], b.inputs['Roughness'])
    l.new(sep.outputs['Blue'], b.inputs['Metallic'])
    return m


# ---------------------------------------------------------------- LOD meshes

def _tris(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def _allocate(tris, weights, floors, budget, power=1.0):
    """Per-part triangle targets r * weight * tris**power, never above the source or below a floor.
    power < 1 shifts budget from the dense body to small props as the LOD gets coarser."""
    def total(r):
        return sum(min(t, max(min(f, t), r * w * t ** power)) for t, w, f in zip(tris, weights, floors))
    if total(1e9) <= budget:
        return list(tris)
    lo, hi = 0.0, 10.0
    for _ in range(60):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if total(mid) <= budget else (lo, mid)
    return [min(t, max(min(f, t), lo * w * t ** power)) for t, w, f in zip(tris, weights, floors)]


PROTECT_SHARE = [0.62, 0.5]     # share of the body's LOD0/LOD1 triangles kept by face, hands and forearms


def _decimate(o, ratio, group=None, invert=False):
    d = o.modifiers.new('dec', 'DECIMATE'); d.ratio = max(0.001, min(1.0, ratio)); d.use_collapse_triangulate = True
    if group:
        d.vertex_group = group; d.invert_vertex_group = invert
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    o.modifiers.clear()
    old = o.data; o.data = me; bpy.data.meshes.remove(old)


def _region_tris(o, group):
    gi = o.vertex_groups[group].index
    inside = np.zeros(len(o.data.vertices), bool)
    for v in o.data.vertices:
        inside[v.index] = any(g.group == gi and g.weight > 0.5 for g in v.groups)
    return sum(len(p.vertices) - 2 for p in o.data.polygons if inside[list(p.vertices)].mean() > 0.5)


def _decimate_protected(o, group, total, target, share):
    """Decimate the unprotected region to (1-share)*target, then the protected one to share*target."""
    p_full = _region_tris(o, group)
    rest_full = total - p_full
    p_tgt = min(p_full, share * target)
    r_tgt = max(target - p_tgt, 0.0)
    if r_tgt < rest_full:
        _decimate(o, (r_tgt + p_full) / total, group, invert=True)
    now = _tris(o.data)
    if now > target:
        _decimate(o, target / now, group, invert=False)


def build_lod(frozen, level, material):
    budget = LOD_BUDGET[level]
    for _ in range(8):
        ob = _build_lod(frozen, level, material, budget)
        tris = _tris(ob.data)
        if tris <= LOD_LIMIT[level]:
            return ob
        bpy.data.objects.remove(ob)
        budget *= 0.97 * LOD_LIMIT[level] / tris
    raise RuntimeError(f'lod{level} cannot reach {LOD_LIMIT[level]} triangles (last {tris})')


def _build_lod(frozen, level, material, budget):
    flat = level == 2
    parts = [f for f in frozen if f.lod_min <= level <= f.lod]
    floors_scale = [1.0, 0.35, 0.12][level]
    tris = [_tris(f.obj.data) for f in parts]
    floors = [max(f.min_tris * floors_scale, 24 if (flat and f.lod2_textured) else 0) for f in parts]
    targets = _allocate(tris, [f.weight for f in parts], floors, budget, [1.0, 0.8, 0.55][level])
    copies = []
    for f, t, tgt in zip(parts, tris, targets):
        o = f.obj.copy(); o.data = f.obj.data.copy()
        bpy.context.collection.objects.link(o)
        o.modifiers.clear()
        if flat and not f.lod2_textured:
            while o.data.uv_layers:
                o.data.uv_layers.remove(o.data.uv_layers[0])
            bm = bmesh.new(); bm.from_mesh(o.data)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
            bm.to_mesh(o.data); bm.free()
        src = o.data.attributes.new('src', 'INT', 'POINT')
        src.data.foreach_set('value', [frozen.index(f)] * len(o.data.vertices))
        if f.lod2_textured and flat:
            tx = o.data.attributes.new('textured', 'INT', 'FACE')
            tx.data.foreach_set('value', [1] * len(o.data.polygons))
        if tgt < t:
            if f.protect and level < 2:
                _decimate_protected(o, f.protect, t, tgt, PROTECT_SHARE[level])
            else:
                _decimate(o, tgt / t)
        if os.environ.get('ART_DEBUG_LOD'):
            print(f'  lod{level} {f.obj.name:24s} {t:6d} -> target {tgt:7.1f} got {_tris(o.data)}')
        copies.append(o)
    _select_only(copies)
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = f'lod{level}'
    me = ob.data
    me.materials.clear(); me.materials.append(material)
    for p in me.polygons:
        p.material_index = 0
    if 'UVMap' in me.uv_layers:
        me.uv_layers.remove(me.uv_layers['UVMap'])
    if flat and 'atlas' not in me.uv_layers:
        me.uv_layers.new(name='atlas')
    for a in list(me.color_attributes):
        me.color_attributes.remove(a)
    return ob


def flat_palette(ob, frozen, color_img, orm_img):
    """Give every LOD2 face the atlas colour of the outermost LOD0 surface over it, via a palette cell."""
    from mathutils.bvhtree import BVHTree
    S = color_img.size[0]
    C = _px(color_img); O = _px(orm_img)
    me = ob.data
    src = [f for f in frozen if f.lod_min == 0]
    verts, polys, owner = [], [], []
    for k, f in enumerate(src):
        m = f.obj.data
        base = len(verts)
        verts += [v.co.copy() for v in m.vertices]
        for p in m.polygons:
            polys.append([base + v for v in p.vertices]); owner.append((k, p.index))
    tree = BVHTree.FromPolygons(verts, polys)

    def color_at(loc, fi):
        k, pi = owner[fi]
        m = src[k].obj.data; uv = m.uv_layers['atlas'].data
        poly = m.polygons[pi]
        w = [1.0 / ((m.vertices[v].co - loc).length + 1e-4) for v in poly.vertices]
        u = sum((uv[li].uv * wi for li, wi in zip(poly.loop_indices, w)), Vector((0, 0))) / sum(w)
        x = min(S - 1, int(u.x * S)); y = min(S - 1, int(u.y * S))
        return C[y, x, :3], O[y, x, :3]

    def sample(pt, n):
        hit = tree.ray_cast(pt + n * 0.05, -n, 0.1)
        if hit[0] is None:
            hit = tree.find_nearest(pt)
        return color_at(hit[0], hit[2])
    textured = np.zeros(len(me.polygons), np.int32)
    if 'textured' in me.attributes:
        me.attributes['textured'].data.foreach_get('value', textured)
    rng = np.random.default_rng(5)
    bary = rng.dirichlet((1, 1, 1), 12)
    cols, orms, areas = [], [], []
    for p in me.polygons:
        if textured[p.index]:
            cols.append(np.zeros(3)); orms.append(np.zeros(3)); areas.append(0.0); continue
        vs = [me.vertices[v].co for v in p.vertices][:3]
        cs = [sample(vs[0] * a + vs[1] * b + vs[2] * c, p.normal) for a, b, c in bary]
        cols.append(np.mean([a for a, _ in cs], 0)); orms.append(np.mean([b for _, b in cs], 0)); areas.append(p.area)
    cols = np.array(cols); orms = np.array(orms); areas = np.array(areas)
    flat = textured == 0
    # Quantise to a few colours (area-weighted k-means) so each gets a big mip-safe cell.
    X = np.c_[cols, orms[:, 1:] * 0.25][flat]
    w = areas[flat] + 1e-6
    k = min(PALETTE_COLOURS, len(X))
    centers = [X[np.argmax(w)]]
    for _ in range(1, k):
        d = np.min([((X - c) ** 2).sum(1) for c in centers], 0)
        centers.append(X[np.argmax(d * w)])
    C_ = np.array(centers)
    for _ in range(25):
        lab = np.argmin(((X[:, None] - C_[None]) ** 2).sum(2), 1)
        for j in range(k):
            m = lab == j
            if m.any():
                C_[j] = (X[m] * w[m, None]).sum(0) / w[m].sum()
    lab = np.argmin(((X[:, None] - C_[None]) ** 2).sum(2), 1)
    x0 = int(round(PALETTE_U * S))
    ncols = (S - x0) // PALETTE_CELL
    assert k <= ncols * (S // PALETTE_CELL)
    cell_uv = []
    for j in range(k):
        cx, cy = x0 + (j % ncols) * PALETTE_CELL, (j // ncols) * PALETTE_CELL
        m = lab == j
        col = (cols[flat][m] * w[m, None]).sum(0) / w[m].sum() if m.any() else C_[j, :3]
        orm = (orms[flat][m] * w[m, None]).sum(0) / w[m].sum() if m.any() else np.array([1, 0.6, 0])
        C[cy:cy + PALETTE_CELL, cx:cx + PALETTE_CELL, :3] = col
        O[cy:cy + PALETTE_CELL, cx:cx + PALETTE_CELL, :3] = orm
        cell_uv.append(((cx + PALETTE_CELL / 2) / S, (cy + PALETTE_CELL / 2) / S))
    color_img.pixels.foreach_set(C.ravel()); orm_img.pixels.foreach_set(O.ravel())
    color_img.update(); orm_img.update()
    color_img.save(); orm_img.save()
    uvl = me.uv_layers['atlas'].data
    face_lab = np.full(len(me.polygons), -1); face_lab[flat] = lab
    for p in me.polygons:
        if textured[p.index]:
            continue
        u = cell_uv[face_lab[p.index]]
        for li in p.loop_indices:
            uvl[li].uv = u
    return k


def split_for_export(ob):
    """Triangulate, split UV seams so each vertex has one UV, and record smooth rest normals per vertex."""
    me = ob.data
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.normal_update()
    rn = bm.verts.layers.float_vector.new('rn')
    for v in bm.verts:
        v[rn] = v.normal
    uv = bm.loops.layers.uv['atlas']

    def key(l):
        return (round(l[uv].uv.x, 5), round(l[uv].uv.y, 5))
    seams = []
    for e in bm.edges:
        if len(e.link_faces) != 2:
            continue
        f1, f2 = e.link_faces
        for v in e.verts:
            l1 = next(l for l in f1.loops if l.vert is v); l2 = next(l for l in f2.loops if l.vert is v)
            if key(l1) != key(l2):
                seams.append(e); break
    bmesh.ops.split_edges(bm, edges=seams)
    # Any vertex still carrying two UVs (a seam that ends at a single vertex) is separated per loop.
    for v in list(bm.verts):
        ks = {key(l) for l in v.link_loops}
        while len(ks) > 1:
            first = key(v.link_loops[0])
            other = next(l for l in v.link_loops if key(l) != first)
            bmesh.utils.loop_separate(other)
            ks = {key(l) for l in v.link_loops}
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-7)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.to_mesh(me); bm.free()
    if me.validate(clean_customdata=False):
        # loop_separate can leave duplicate faces; drop what validate removed and any vertices it orphaned.
        bm = bmesh.new(); bm.from_mesh(me)
        n = len([v for v in bm.verts if not v.link_faces])
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        bm.to_mesh(me); bm.free()
        print(f'split_for_export: repaired mesh, removed {n} orphan vertices')
    for p in me.polygons:
        p.use_smooth = True
    rest_n = np.array([d.vector[:] for d in me.attributes['rn'].data])
    me.attributes.remove(me.attributes['rn'])
    return rest_n


def mesh_weights(ob, sk):
    names = {g.index: g.name for g in ob.vertex_groups}
    out = []
    for v in ob.data.vertices:
        ws = [(names[g.group], g.weight) for g in v.groups if g.weight > 1e-4 and names[g.group] in sk.index]
        ws.sort(key=lambda x: -x[1])
        out.append(ws[:8])
    return out


# ---------------------------------------------------------------- VAT + export

def to_gltf(a):
    """Blender (x, y, z) -> glTF (x, z, -y)."""
    return np.stack([a[:, 0], a[:, 2], -a[:, 1]], axis=1)


def tex_width(V, frames):
    best = None
    for w in (256, 512, 1024, 2048, 4096):
        rows = math.ceil(V / w) * frames
        if rows > 4096:
            continue
        cost = w * rows
        if best is None or cost < best[1] or (cost == best[1] and w < best[0]):
            best = (w, cost)
    assert best, f'{V} vertices x {frames} frames do not fit 4096 rows'
    return best[0]


def write_vat(path, data, W):
    V_ = data.shape[1]
    F = data.shape[0]
    rpf = math.ceil(V_ / W)
    tex = np.zeros((F, rpf * W, 4), np.float16)
    tex[:, :V_, :3] = data.astype(np.float16)
    tex.astype('<f2').tofile(path)
    return rpf


def hires_normals(ob, frozen, rest_n):
    """Replace each LOD vertex's normal by the smooth normal of the full-resolution part it came from, so a
    decimated silhouette still shades like the source. Falls back where the nearest source surface faces away
    (thin shells: the other side of a solidified garment)."""
    from mathutils.bvhtree import BVHTree
    from mathutils.interpolate import poly_3d_calc
    me = ob.data
    src = np.zeros(len(me.vertices), np.int32)
    me.attributes['src'].data.foreach_get('value', src)
    out = rest_n.copy()
    for k in np.unique(src):
        hm = frozen[k].obj.data
        hv = [v.co for v in hm.vertices]
        hn = [v.normal for v in hm.vertices]
        tree = BVHTree.FromPolygons(hv, [p.vertices[:] for p in hm.polygons])
        for i in np.nonzero(src == k)[0]:
            loc, fn, fi, d = tree.find_nearest(me.vertices[i].co)
            if fi is None:
                continue
            poly = hm.polygons[fi]
            w = poly_3d_calc([hv[j] for j in poly.vertices], loc)
            n = sum((hn[j] * wj for j, wj in zip(poly.vertices, w)), Vector((0, 0, 0)))
            if n.length > 1e-6 and n.normalized().dot(Vector(rest_n[i])) > 0.3:
                out[i] = n.normalized()
    me.attributes.remove(me.attributes['src'])
    return out


def export_lod(ob, sk, frames, out_dir, name, frozen):
    rest_n = hires_normals(ob, frozen, split_for_export(ob))
    me = ob.data
    V_ = len(me.vertices)
    co = np.array([v.co[:] for v in me.vertices])
    skin = R.Skinner(sk, co, rest_n, mesh_weights(ob, sk))
    P = np.zeros((len(frames), V_, 3)); N = np.zeros((len(frames), V_, 3))
    for i, mats in enumerate(frames):
        p, n = skin(mats)
        P[i] = to_gltf(p); N[i] = to_gltf(n)
    assert np.isfinite(P).all() and np.isfinite(N).all()
    W = tex_width(V_, len(frames))
    write_vat(os.path.join(out_dir, f'{name}.pos.bin'), P, W)
    write_vat(os.path.join(out_dir, f'{name}.nrm.bin'), N, W)
    # Static mesh = frame 0 of idle (the first clip).
    p0, n0 = skin(frames[0])
    me.vertices.foreach_set('co', p0.astype(np.float32).ravel())
    me.update()
    # No custom normals: they are stored per corner in a compressed form and decode to slightly different floats,
    # which makes the glTF exporter split vertices (duplicate _VID). The renderer takes normals from the VAT.
    attr = me.attributes.new('_VID', 'FLOAT', 'POINT')
    attr.data.foreach_set('value', np.arange(V_, dtype=np.float32))
    for g in list(ob.vertex_groups):
        ob.vertex_groups.remove(g)
    _select_only([ob])
    kw = dict(filepath=os.path.join(out_dir, f'{name}.glb'), export_format='GLB', use_selection=True, export_apply=False,
              export_attributes=True, export_normals=True, export_tangents=False, export_texcoords=True,
              export_skins=False, export_animations=False, export_morph=False, export_yup=True,
              export_image_format='JPEG', export_jpeg_quality=88, export_materials='EXPORT', export_extras=False)
    try:
        bpy.ops.export_scene.gltf(export_vertex_color='NONE', **kw)
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    tris = len(me.polygons)
    return dict(file=name, vertexCount=V_, triangles=tris, texWidth=W), P
