"""Procedural horse: hand-placed primitives voxel-remeshed and smoothed into one hide, its own armature,
bay coat with black points, saddle cloth, four-horned saddle and bridle. Faces -Y like the soldiers."""
import math
import bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix, Euler
from mathutils.bvhtree import BVHTree

from . import geo, mats, rig as R
from .body import Part

# name: (head, tail, parent). Coordinates in metres, x = horse's left, -y = forward, z = up.
BONES = {
    'root': ((0, 0, 0), (0, -0.3, 0), None),
    'pelvis': ((0, 0.42, 1.17), (0, 0.0, 1.2), 'root'),
    'chest': ((0, 0.0, 1.2), (0, -0.42, 1.24), 'pelvis'),
    'neck1': ((0, -0.48, 1.3), (0, -0.7, 1.56), 'chest'),
    'neck2': ((0, -0.7, 1.56), (0, -0.84, 1.78), 'neck1'),
    'head': ((0, -0.84, 1.78), (0, -1.2, 1.42), 'neck2'),
    'tail1': ((0, 0.66, 1.24), (0, 0.78, 1.08), 'pelvis'),
    'tail2': ((0, 0.78, 1.08), (0, 0.84, 0.82), 'tail1'),
    'tail3': ((0, 0.84, 0.82), (0, 0.86, 0.55), 'tail2'),
}
for s, x in (('l', 0.155), ('r', -0.155)):
    BONES.update({
        f'scap_{s}': ((x * 0.8, -0.36, 1.3), (x, -0.58, 1.05), 'chest'),
        f'humerus_{s}': ((x, -0.58, 1.05), (x, -0.47, 0.86), f'scap_{s}'),
        f'fore_{s}': ((x, -0.47, 0.86), (x, -0.48, 0.5), f'humerus_{s}'),
        f'fcannon_{s}': ((x, -0.48, 0.5), (x, -0.48, 0.17), f'fore_{s}'),
        f'fpastern_{s}': ((x, -0.48, 0.17), (x, -0.53, 0.05), f'fcannon_{s}'),
        f'femur_{s}': ((x, 0.4, 1.12), (x, 0.34, 0.8), 'pelvis'),
        f'tibia_{s}': ((x, 0.34, 0.8), (x, 0.56, 0.52), f'femur_{s}'),
        f'hcannon_{s}': ((x, 0.56, 0.52), (x, 0.54, 0.17), f'tibia_{s}'),
        f'hpastern_{s}': ((x, 0.54, 0.17), (x, 0.5, 0.05), f'hcannon_{s}'),
    })
FRONT = ['scap', 'humerus', 'fore', 'fcannon', 'fpastern']
HIND = ['femur', 'tibia', 'hcannon', 'hpastern']


def make_armature(name='HorseRig'):
    arm = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, arm)
    bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    for n, (h, t, p) in BONES.items():
        b = arm.edit_bones.new(n)
        b.head = h; b.tail = t
    for n, (h, t, p) in BONES.items():
        if p:
            arm.edit_bones[n].parent = arm.edit_bones[p]
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob


# ---------------------------------------------------------------- hide

def _ell(bm, c, sx, sy, sz, rot=(0, 0, 0), segs=20):
    m = Matrix.Translation(c) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((sx, sy, sz, 1))
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=segs // 2, radius=1.0, matrix=m)


def _limb(bm, pts, radii):
    geo.tube(bm, [Vector(p) for p in pts], radii, 12)
    for p, r in ((pts[0], radii[0]), (pts[-1], radii[-1])):
        rr = r if not isinstance(r, tuple) else max(r)
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=6, radius=rr, matrix=Matrix.Translation(p))


def _hide_mesh():
    bm = bmesh.new()
    _ell(bm, (0, 0.02, 1.05), 0.25, 0.55, 0.29)                 # barrel
    _ell(bm, (0, -0.4, 1.06), 0.22, 0.24, 0.29)                 # chest
    _ell(bm, (0, -0.56, 0.98), 0.17, 0.12, 0.17)                # breast
    _ell(bm, (0, -0.3, 1.27), 0.11, 0.24, 0.12)                 # withers
    _ell(bm, (0, 0.42, 1.1), 0.25, 0.28, 0.25)                  # haunch
    _ell(bm, (0, 0.5, 1.22), 0.19, 0.24, 0.13)                  # croup
    _ell(bm, (0, 0.66, 1.15), 0.13, 0.1, 0.12)                  # tail head / buttock
    for s in (1, -1):
        _ell(bm, (s * 0.135, -0.46, 1.06), 0.09, 0.17, 0.22, (0.35, 0, 0))     # shoulder
        _ell(bm, (s * 0.15, 0.47, 0.96), 0.1, 0.2, 0.24, (-0.25, 0, 0))        # thigh / gaskin muscle
        _ell(bm, (s * 0.13, 0.62, 0.88), 0.07, 0.1, 0.16, (-0.3, 0, 0))        # hamstring
    # Neck: deep and flat, a crest on top.
    for t in np.linspace(0, 1, 8):
        c = Vector((0, -0.44, 1.16)).lerp(Vector((0, -0.84, 1.72)), t)
        _ell(bm, c + Vector((0, 0.04 * t, 0.05 * (1 - t))), 0.15 - 0.065 * t, 0.24 - 0.12 * t, 0.27 - 0.16 * t, (0.75 - 0.1 * t, 0, 0))
    # Head: wide forehead, cheeks, tapering face, soft muzzle.
    _ell(bm, (0, -0.9, 1.74), 0.095, 0.12, 0.1, (0.9, 0, 0))
    _ell(bm, (0, -0.92, 1.64), 0.09, 0.11, 0.1, (0.9, 0, 0))
    _ell(bm, (0, -1.02, 1.6), 0.07, 0.15, 0.08, (0.85, 0, 0))
    _ell(bm, (0, -1.13, 1.48), 0.066, 0.1, 0.08, (0.85, 0, 0))
    for s in (1, -1):
        _ell(bm, (s * 0.05, -0.92, 1.62), 0.05, 0.08, 0.08, (0.9, 0, 0))     # jowls
    for s, x in (('l', 0.155), ('r', -0.155)):
        sg = 1 if s == 'l' else -1
        _limb(bm, [(x * 0.95, -0.5, 1.02), (x, -0.47, 0.86), (x, -0.475, 0.68), (x, -0.48, 0.5)],
              [(0.085, 0.11), (0.082, 0.1), (0.065, 0.075), (0.048, 0.055)])
        _ell(bm, (x, -0.46, 0.8), 0.075, 0.09, 0.12)                                       # forearm muscle
        _limb(bm, [(x, -0.48, 0.5), (x, -0.48, 0.32), (x, -0.48, 0.18)], [(0.035, 0.045), (0.03, 0.04), (0.04, 0.045)])
        _limb(bm, [(x, -0.48, 0.17), (x, -0.505, 0.1), (x, -0.52, 0.06)], [0.042, 0.036, 0.04])
        _limb(bm, [(x * 0.95, 0.38, 0.92), (x, 0.36, 0.8), (x, 0.46, 0.65), (x, 0.56, 0.52)],
              [(0.09, 0.14), (0.085, 0.12), (0.06, 0.085), (0.048, 0.065)])
        _limb(bm, [(x, 0.56, 0.52), (x, 0.55, 0.34), (x, 0.54, 0.18)], [(0.035, 0.05), (0.03, 0.042), (0.04, 0.046)])
        _limb(bm, [(x, 0.54, 0.17), (x, 0.52, 0.1), (x, 0.5, 0.06)], [0.042, 0.036, 0.04])
    ob = geo.obj_from_bm('horse_hide', bm)
    rm = ob.modifiers.new('remesh', 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = 0.016
    sm = ob.modifiers.new('smooth', 'SMOOTH'); sm.factor = 1.0; sm.iterations = 24
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data; ob.data = me; ob.modifiers.clear(); bpy.data.meshes.remove(old)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def _coat():
    m = mats.material('coat_bay', (0.13, 0.05, 0.022), 0.7, sheen=0.4, bump=(300, 0.08), grime=(0.25, 3))
    nt = m.node_tree; n = nt.nodes; l = nt.links
    b = n['Principled BSDF']
    src = b.inputs['Base Color'].links[0].from_socket
    tc = n.new('ShaderNodeTexCoord'); sep = n.new('ShaderNodeSeparateXYZ'); l.new(tc.outputs['Object'], sep.inputs[0])
    legs = n.new('ShaderNodeMapRange'); legs.inputs['From Min'].default_value = 0.62; legs.inputs['From Max'].default_value = 0.45
    l.new(sep.outputs['Z'], legs.inputs['Value'])
    muzzle = n.new('ShaderNodeMapRange'); muzzle.inputs['From Min'].default_value = -1.06; muzzle.inputs['From Max'].default_value = -1.16
    l.new(sep.outputs['Y'], muzzle.inputs['Value'])
    mx = n.new('ShaderNodeMath'); mx.operation = 'MAXIMUM'
    l.new(legs.outputs['Result'], mx.inputs[0]); l.new(muzzle.outputs['Result'], mx.inputs[1])
    mix = n.new('ShaderNodeMix'); mix.data_type = 'RGBA'
    l.new(mx.outputs[0], mix.inputs['Factor']); l.new(src, mix.inputs['A'])
    mix.inputs['B'].default_value = (0.025, 0.02, 0.018, 1)
    l.new(mix.outputs['Result'], b.inputs['Base Color'])
    return m


def _weights(ob, rig, exclusive=None):
    """Envelope weights: inverse 4th power of distance to bone segments, legs restricted to their side."""
    co = np.array([v.co[:] for v in ob.data.vertices])
    names = list(BONES)
    heads = np.array([BONES[n][0] for n in names], float)
    tails = np.array([BONES[n][1] for n in names], float)
    d = tails - heads
    L2 = (d * d).sum(1)
    t = np.clip(((co[:, None, :] - heads[None]) * d[None]).sum(2) / np.maximum(L2, 1e-9)[None], 0, 1)
    proj = heads[None] + t[..., None] * d[None]
    dist = np.linalg.norm(co[:, None, :] - proj, axis=2)
    side = np.array([1 if n.endswith('_l') else -1 if n.endswith('_r') else 0 for n in names])
    wrong = (side[None] != 0) & (np.sign(co[:, 0:1]) != side[None]) & (np.abs(co[:, 0:1]) > 0.03)
    dist = np.where(wrong, 1e3, dist)
    if exclusive:
        mask = np.array([n in exclusive for n in names])
        dist = np.where(mask[None], dist, 1e3)
    dist[:, names.index('root')] = 1e3
    w = 1.0 / (dist ** 4 + 1e-6)
    w /= w.sum(1, keepdims=True)
    top = np.argsort(-w, 1)[:, :3]
    for n in names:
        if n not in ob.vertex_groups:
            ob.vertex_groups.new(name=n)
    for i in range(len(co)):
        ws = w[i, top[i]]; ws = ws / ws.sum()
        for k, wt in zip(top[i], ws):
            if wt > 0.01:
                ob.vertex_groups[names[k]].add([i], float(wt), 'REPLACE')


def _rigid(ob, bone):
    g = ob.vertex_groups.new(name=bone)
    g.add(list(range(len(ob.data.vertices))), 1.0, 'REPLACE')


def _drape(bvh, name, y0, y1, a0, a1, off, material, nu=14, nv=8, thick=0.01, center_z=1.05):
    """Sheet following the hide: rays from the body axis outward at angle a (0 = up) between y0 and y1."""
    def fn(u, v):
        a = math.radians(a0 + (a1 - a0) * u)
        y = y0 + (y1 - y0) * v
        o = Vector((0, y, center_z))
        dvec = Vector((math.sin(a), 0, math.cos(a)))
        hit = bvh.ray_cast(o + dvec * 1.0, -dvec, 2.0)
        p = hit[0] if hit[0] is not None else o + dvec * 0.3
        return p + dvec * off
    bm = bmesh.new()
    geo.surface(bm, fn, nu, nv)
    ob = geo.obj_from_bm(name, bm, material)
    if thick:
        ob.modifiers.new('t', 'SOLIDIFY').thickness = thick
    return ob


def seat_height(bvh):
    hit = bvh.ray_cast(Vector((0, 0.02, 2.5)), Vector((0, 0, -1)), 3.0)
    return hit[0].z + SADDLE_PAD


SADDLE_PAD = 0.075
SEAT_HEIGHT = 1.40      # top of the saddle at its centre; riders sit here (build() asserts the hide agrees)


def build():
    rig = make_armature()
    sk = R.Skeleton(rig)
    parts = []
    hide = _hide_mesh()
    hide.data.materials.append(_coat())
    _weights(hide, rig)
    parts.append(Part(hide, lod=2, weight=1.6, min_tris=150))
    bvh = BVHTree.FromObject(hide, bpy.context.evaluated_depsgraph_get())
    dark = mats.get('horsehair_black')

    # Mane: a ridge of hair along the crest, and a forelock.
    pts, radii = [], []
    for t in np.linspace(0, 1, 10):
        c = Vector((0, -0.44, 1.38)).lerp(Vector((0, -0.84, 1.86)), t)
        hit = bvh.ray_cast(c + Vector((0, 0.3, 0.3)), Vector((0, -0.6, -0.6)).normalized(), 1.0)
        p = hit[0] if hit[0] is not None else c
        pts.append(p + Vector((0, 0.015, 0.03))); radii.append((0.04, 0.075 - 0.025 * t))
    bm = bmesh.new()
    geo.tube(bm, pts, radii, 6, up=Vector((1, 0, 0)))
    mane = geo.obj_from_bm('mane', bm, dark)
    _weights(mane, rig, exclusive={'chest', 'neck1', 'neck2', 'head'})
    parts.append(Part(mane, lod=2, weight=0.5, min_tris=24))

    # Tail: thick at the dock, a full switch hanging to the hocks.
    tp = [Vector((0, 0.68, 1.24)), Vector((0, 0.78, 1.1)), Vector((0, 0.84, 0.88)), Vector((0, 0.86, 0.66)), Vector((0, 0.86, 0.45))]
    bm = bmesh.new()
    geo.tube(bm, tp, [(0.05, 0.06), (0.07, 0.08), (0.085, 0.1), (0.08, 0.09), (0.035, 0.04)], 8)
    tail = geo.obj_from_bm('tail', bm, dark)
    _weights(tail, rig, exclusive={'pelvis', 'tail1', 'tail2', 'tail3'})
    parts.append(Part(tail, lod=2, weight=0.5, min_tris=16))

    # Ears, eyes, hooves.
    bm = bmesh.new()
    for s in (1, -1):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.03, radius2=0.004, depth=0.12,
                              matrix=Matrix.Translation((s * 0.06, -0.84, 1.86)) @ Euler((-0.25, s * 0.25, 0)).to_matrix().to_4x4() @ Matrix.Diagonal((1, 0.6, 1, 1)))
    ears = geo.obj_from_bm('ears', bm, mats.material('ear', (0.17, 0.07, 0.03), 0.8))
    _rigid(ears, 'head'); parts.append(Part(ears, lod=1, weight=0.3))
    bm = bmesh.new()
    for s in (1, -1):
        hit = bvh.ray_cast(Vector((s * 0.5, -0.94, 1.69)), Vector((-s, 0, 0)), 1.0)
        if hit[0] is not None:
            bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=5, radius=0.02, matrix=Matrix.Translation(hit[0]))
    eyes = geo.obj_from_bm('eyes', bm, mats.material('horse_eye', (0.01, 0.008, 0.006), 0.1))
    _rigid(eyes, 'head'); parts.append(Part(eyes, lod=0, weight=0.2))
    hoof_m = mats.material('hoof', (0.05, 0.045, 0.04), 0.5)
    for s, x in (('l', 0.155), ('r', -0.155)):
        for pre, y in (('fpastern', -0.53), ('hpastern', 0.5)):
            bm = bmesh.new()
            geo.lathe(bm, [(0.0, 0.0), (0.058, 0.0), (0.054, 0.04), (0.044, 0.075), (0.0, 0.08)], 12,
                      matrix=Matrix.Translation((x, y, 0.0)))
            h = geo.obj_from_bm(f'hoof_{pre}_{s}', bm, hoof_m)
            _rigid(h, f'{pre}_{s}'); parts.append(Part(h, lod=2, weight=0.3, min_tris=8))

    # Tack: saddle cloth, four-horned saddle, girth, bridle and reins.
    cloth_m = mats.get('cloak_red')
    cloth = _drape(bvh, 'saddle_cloth', -0.3, 0.3, -105, 105, 0.012, cloth_m)
    _weights(cloth, rig, exclusive={'chest', 'pelvis'})
    parts.append(Part(cloth, lod=2, weight=0.6, min_tris=24))
    leather = mats.get('leather')
    pad = _drape(bvh, 'saddle', -0.22, 0.24, -48, 48, 0.035, leather, 10, 6, 0.04)
    _weights(pad, rig, exclusive={'chest', 'pelvis'})
    parts.append(Part(pad, lod=2, weight=0.6, min_tris=24))
    bm = bmesh.new()
    top = bvh.ray_cast(Vector((0, 0.0, 2.5)), Vector((0, 0, -1)), 3.0)[0].z
    for sx in (1, -1):
        for y, tilt in ((-0.2, -0.5), (0.22, 0.5)):
            bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.035, radius2=0.02, depth=0.12,
                                  matrix=Matrix.Translation((sx * 0.1, y, top + 0.07)) @ Euler((tilt, sx * 0.4, 0)).to_matrix().to_4x4())
    horns = geo.obj_from_bm('saddle_horns', bm, leather)
    _weights(horns, rig, exclusive={'chest', 'pelvis'})
    parts.append(Part(horns, lod=1, weight=0.3))
    girth = _drape(bvh, 'girth', -0.26, -0.18, -180, 180, 0.012, leather, 20, 1, 0.006)
    _weights(girth, rig, exclusive={'chest'})
    parts.append(Part(girth, lod=1, weight=0.3))
    bm = bmesh.new()
    # Noseband, cheek pieces and browband follow the head axis.
    hh = Vector(BONES['head'][0]); ht = Vector(BONES['head'][1]); ax = (ht - hh).normalized()
    side = Vector((1, 0, 0)); upv = side.cross(ax)
    for t, r in ((0.72, (0.08, 0.075)), (0.12, (0.105, 0.1))):
        c = hh.lerp(ht, t)
        ring = [c + side * (r[0] * math.cos(a)) + upv * (r[1] * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 17)]
        geo.tube(bm, ring, 0.008, 4, up=ax, cap=False)
    for s in (1, -1):
        geo.tube(bm, [hh.lerp(ht, 0.12) + side * s * 0.1, hh.lerp(ht, 0.72) + side * s * 0.08], 0.008, 4)
    bridle = geo.obj_from_bm('bridle', bm, leather)
    _rigid(bridle, 'head'); parts.append(Part(bridle, lod=1, weight=0.3))
    bm = bmesh.new()
    bit = hh.lerp(ht, 0.8)
    for s in (1, -1):
        geo.tube(bm, [bit + side * s * 0.075, Vector((s * 0.12, -0.6, 1.4)), Vector((s * 0.1, -0.3, top + 0.05))], 0.007, 4)
    reins = geo.obj_from_bm('reins', bm, leather)
    _weights(reins, rig, exclusive={'head', 'neck2', 'neck1', 'chest'})
    parts.append(Part(reins, lod=0, weight=0.2))

    measured = seat_height(bvh)
    assert abs(measured - SEAT_HEIGHT) < 0.02, f'saddle seat is at {measured:.3f} m; update SEAT_HEIGHT (riders are authored to it)'
    from .bake import freeze_parts
    frozen = freeze_parts(parts, rig, sk)
    from . import horse_anim
    return sk, frozen, horse_anim.clips(sk)

