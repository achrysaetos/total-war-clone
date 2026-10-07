"""Kit: garments cut from the body, headgear, shields, weapons and accessories.

Every function takes the Char first and registers Parts on it. Props are authored in a local frame
and placed in the rest pose; rigid props are bound to one bone (see body.WEAPON_BONES).
Shield local frame: X = width, Z = up, -Y = outward face, origin at the hand grip.
Weapon local frame: origin at the grip, +Z = out of the thumb side of the fist.
"""
import math
import bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix, Euler

from . import geo, mats, tex
from .body import Char, BOW_BRACE, bow_local

UP, DOWN = Vector((0, 0, 1)), Vector((0, 0, -1))


# ---------------------------------------------------------------- binding helpers

def rigid(ch: Char, ob, bone, world, **kw):
    ob.matrix_world = world
    return ch.add(ob, bone=bone, **kw)


def on_grip(ch, ob, side, bone=None, local=Matrix.Identity(4), **kw):
    return rigid(ch, ob, bone or ('wpn_r' if side == 'r' else 'wpn_l'), ch.grip_world(side) @ local, **kw)


def _shield_to_grip(ch, side):
    """Local shield frame -> grip frame: shield up = against the palm, outward = the fist's punch direction."""
    gl = ch.sk.grip_local[side]
    finger = gl['rot'].transposed() @ Vector((0, 1, 0))
    s = 1.0 if finger.y > 0 else -1.0
    m = Matrix.Identity(4)
    m.col[0][:3] = (0, 0, -s)
    m.col[1][:3] = (0, -s, 0)
    m.col[2][:3] = (-1, 0, 0)
    return m


def weights_by_height(ob, bands):
    """bands: list of (z, {bone: w}) sorted by z; vertex weights lerp between bands by height."""
    for b in {b for _, d in bands for b in d}:
        if b not in ob.vertex_groups:
            ob.vertex_groups.new(name=b)
    zs = [z for z, _ in bands]
    for v in ob.data.vertices:
        z = (ob.matrix_world @ v.co).z
        k = int(np.searchsorted(zs, z))
        if k <= 0:
            w = bands[0][1]
        elif k >= len(bands):
            w = bands[-1][1]
        else:
            t = (z - zs[k - 1]) / (zs[k] - zs[k - 1])
            w = {}
            for b, x in bands[k - 1][1].items(): w[b] = w.get(b, 0) + x * (1 - t)
            for b, x in bands[k][1].items(): w[b] = w.get(b, 0) + x * t
        for b, x in w.items():
            if x > 1e-4:
                ob.vertex_groups[b].add([v.index], x, 'REPLACE')


# ---------------------------------------------------------------- garments (shells of the body)

def _shell(ch: Char, name, planes, offset, material, thickness=0.004, smooth=True, keep=None, hides=False, lod=1,
           min_tris=60, weight=1.0, hide_above=None):
    human = ch.body
    ob = human.copy(); ob.data = human.data.copy(); ob.name = name
    bpy.context.collection.objects.link(ob)
    ob.modifiers.remove(ob.modifiers['Hide helpers'])
    keep = set(ch.body_v) if keep is None else set(keep)
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.verts.ensure_lookup_table()
    orig = bm.verts.layers.int.new('orig')
    for v in bm.verts:
        v[orig] = v.index
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context='VERTS')
    sx = abs(ch.J['l-shoulder'].x) * 0.85
    arm_z = ch.J['pelvis'].z + 0.25          # below this only the hands reach out past the shoulders

    def on_arm(c, s):
        return c.x * s > sx and (c.z > arm_z or c.x * s > 0.3)
    for co, no, *side in planes:
        if side:
            faces = [f for f in bm.faces if on_arm(f.calc_center_median(), side[0])]
            geom = list({v for f in faces for v in f.verts}) + list({e for f in faces for e in f.edges}) + faces
        else:
            geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(bm, geom=geom, dist=0.0001, plane_co=co, plane_no=no, clear_outer=True)
    covered = set()
    if hides:
        # A vertex is covered when every plane keeps it with margin; cut vertices are excluded.
        for v in bm.verts:
            if all((v.co - Vector(co)).dot(Vector(no)) < -0.015 for co, no, *side in planes if not side) and \
                    (hide_above is None or v.co.z > hide_above):
                covered.add(v[orig])
        for co, no, *side in planes:
            if side:
                for v in bm.verts:
                    if on_arm(v.co, side[0]) and (v.co - Vector(co)).dot(Vector(no)) > -0.02:
                        covered.discard(v[orig])
    bm.verts.layers.int.remove(orig)
    bm.to_mesh(ob.data); bm.free()
    ob.data.materials.clear(); ob.data.materials.append(material)
    for p in ob.data.polygons:
        p.material_index = 0; p.use_smooth = True
    for a in list(ob.data.color_attributes):
        ob.data.color_attributes.remove(a)
    disp = ob.modifiers.new('push', 'DISPLACE'); disp.strength = offset; disp.mid_level = 0
    if smooth:
        sm = ob.modifiers.new('smooth', 'CORRECTIVE_SMOOTH'); sm.iterations = 3
    if thickness:
        sol = ob.modifiers.new('thick', 'SOLIDIFY'); sol.thickness = thickness; sol.offset = 1
    return ch.add(ob, hides=covered, lod=lod, min_tris=min_tris, weight=weight, keep_uv=True)


def _sleeve(ch, side, frac):
    """Cut plane across the arm: frac 0..1 runs shoulder to elbow, 1..2 elbow to wrist."""
    sh, el, hd = ch.J[f'{side}-shoulder'], ch.J[f'{side}-elbow'], ch.J[f'{side}-hand']
    a, b, t = (sh, el, frac) if frac <= 1 else (el, hd, frac - 1)
    return (a + (b - a) * t, (b - a).normalized(), 1 if side == 'l' else -1)


def _forearm(ch, side, a, b):
    el, hd = ch.J[f'{side}-elbow'], ch.J[f'{side}-hand']
    d = hd - el; L = d.length; d.normalize()
    sgn = 1 if side == 'l' else -1
    CO = ch.CO
    return [i for i in ch.body_v if CO[i][0] * sgn > abs(el.x) * 0.8 and a * L < (Vector(CO[i]) - el).dot(d) < b * L]


def skirt_weights(ch, ob, top=None, keep=0.75):
    """Skirt below the hips: the centre front/back panels hang from the pelvis, the sides follow each thigh with at
    most `keep` of their weight, so a stride or a seat on a horse lifts the hem instead of stretching it."""
    J = ch.J
    top = J['pelvis'].z + 0.03 if top is None else top
    leg = [g.name for g in ob.vertex_groups if g.name.startswith(('thigh_', 'calf_', 'foot_', 'ball_'))]
    if not leg:
        return
    pel = ob.vertex_groups.get('pelvis') or ob.vertex_groups.new(name='pelvis')
    leg_idx = {ob.vertex_groups[n].index for n in leg}
    for v in ob.data.vertices:
        if v.co.z >= top:
            continue
        L = sum(g.weight for g in v.groups if g.group in leg_idx)
        if L <= 0:
            continue
        depth = min(1.0, (top - v.co.z) / 0.12)
        over = max(0.0, min(1.0, (abs(v.co.x) - 0.03) / 0.07))       # 0 on the centre line, 1 over the thigh
        thigh_w = L * ((1 - depth) + depth * keep * over)
        for n in leg:
            ob.vertex_groups[n].remove([v.index])
        side = 'thigh_l' if v.co.x > 0 else 'thigh_r'
        (ob.vertex_groups.get(side) or ob.vertex_groups.new(name=side)).add([v.index], thigh_w, 'REPLACE')
        pel.add([v.index], L - thigh_w, 'ADD')


def tunic(ch, mat='tunic_red', hem=0.16, sleeve=0.42, offset=0.011):
    J = ch.J
    planes = [(J['neck'] + Vector((0, 0, -0.02)), UP), (Vector((0, 0, J['l-knee'].z + hem)), DOWN)]
    if sleeve is not None:
        planes += [_sleeve(ch, 'l', sleeve), _sleeve(ch, 'r', sleeve)]
    p = _shell(ch, 'tunic', planes, offset, mats.get(mat), hides=True, weight=0.9, hide_above=J['pelvis'].z - 0.1)
    skirt_weights(ch, p.obj)
    # A real skirt drapes across the gap between the thighs; the helper skirt mesh does that.
    s = _shell(ch, 'tunic_skirt', [(Vector((0, 0, J['pelvis'].z + 0.02)), UP), (Vector((0, 0, J['l-knee'].z + hem - 0.02)), DOWN)],
               offset * 0.6, mats.get(mat), keep=ch.verts_in('helper-skirt'), lod=1, weight=0.6)
    skirt_weights(ch, s.obj)
    return p


def mail(ch, sleeve=0.28, hem=-0.07, offset=0.022, mat='mail'):
    J = ch.J
    return _shell(ch, 'mail', [(J['neck'] + Vector((0, 0, -0.035)), UP), (Vector((0, 0, J['pelvis'].z + hem)), DOWN),
                               _sleeve(ch, 'l', sleeve), _sleeve(ch, 'r', sleeve)], offset, mats.get(mat), 0.006,
                  hides=True, weight=0.85)


def shoulder_doubling(ch, mat='mail'):
    """Humeralia: a cape of mail over the shoulders, the Roman tell-tale."""
    J = ch.J
    return _shell(ch, 'humeralia', [(J['neck'] + Vector((0, 0, -0.03)), UP), (J['neck'] + Vector((0, 0, -0.17)), DOWN),
                                    _sleeve(ch, 'l', 0.32), _sleeve(ch, 'r', 0.32)], 0.032, mats.get(mat), 0.006, lod=1,
                  weight=0.6)


def cuirass(ch, mat='bronze'):
    J = ch.J
    p = _shell(ch, 'cuirass', [(J['neck'] + Vector((0, 0, -0.03)), UP), (Vector((0, 0, J['pelvis'].z + 0.0)), DOWN),
                               _sleeve(ch, 'l', 0.08), _sleeve(ch, 'r', 0.08)], 0.03, mats.get(mat), 0.006, smooth=False,
               hides=True, weight=1.0)
    pt = _shell(ch, 'pteruges', [(Vector((0, 0, J['pelvis'].z + 0.02)), UP), (Vector((0, 0, J['l-knee'].z + 0.22)), DOWN)],
                0.014, mats.get('leather_light'), keep=ch.verts_in('helper-skirt'), lod=1, weight=0.5)
    skirt_weights(ch, pt.obj)
    return p


def belt(ch, mat='leather', z=0.045):
    J = ch.J
    return _shell(ch, 'belt', [(Vector((0, 0, J['pelvis'].z + z + 0.025)), UP), (Vector((0, 0, J['pelvis'].z + z - 0.02)), DOWN),
                               _sleeve(ch, 'l', 0.0), _sleeve(ch, 'r', 0.0)], 0.04, mats.get(mat), 0.012, False, lod=1,
                  weight=0.4)


def trousers(ch, mat_name, plaid=None, base=(0.3, 0.2, 0.1)):
    J = ch.J
    m = mats.material(mat_name, base, 0.95, sheen=0.4, bump=(600, 0.12, 'wave'), grime=(0.35, 6), plaid=plaid, detail='cloth')
    return _shell(ch, 'bracae', [(Vector((0, 0, J['pelvis'].z + 0.09)), UP), (J['l-ankle'] + Vector((0, 0, 0.05)), DOWN),
                                 _sleeve(ch, 'l', 0.0), _sleeve(ch, 'r', 0.0)], 0.012, m, 0.004, hides=True, weight=1.0)


def greaves(ch, sides='l', mat='bronze'):
    J = ch.J
    out = []
    for s in sides:
        sg = 1 if s == 'l' else -1
        out.append(_shell(ch, f'greave_{s}', [(J[f'{s}-knee'] + Vector((0, 0, 0.04)), UP), (J[f'{s}-ankle'] + Vector((0, 0, 0.06)), DOWN),
                                               (Vector((0.0, J[f'{s}-knee'].y + 0.01, 0)), Vector((0, 1, 0))),
                                               (Vector((0, 0, 0)), Vector((-sg, 0, 0)))], 0.009, mats.get(mat), 0.003, lod=1,
                          weight=0.5))
    return out


def footwear(ch, mat='leather', height=0.03):
    J = ch.J
    return _shell(ch, 'shoes', [(J['l-ankle'] + Vector((0, 0, height)), UP)], 0.005, mats.get(mat), 0.006, False, hides=True,
                  lod=1, weight=0.25)


def bracer(ch, side='l', mat='leather'):
    return _shell(ch, f'bracer_{side}', [], 0.007, mats.get(mat), 0.004, False, keep=_forearm(ch, side, 0.3, 0.85), lod=0,
                  weight=0.3)


def hair(ch, mat='hair_dark', length='short'):
    """Scalp cap; 'long' adds a mass hanging to the shoulders."""
    CO = ch.CO; z = CO[:, 2]
    eye_z = ch.eye_z
    hy = CO[[i for i in ch.body_v if z[i] > eye_z]][:, 1]
    yc = float(hy.min()) + 0.045
    keep = ch.verts_in('scalp', 0.1) + [i for i in ch.body_v if z[i] > eye_z + 0.03]
    drop = 0.035 if length == 'short' else 0.0
    p = _shell(ch, 'hair', [(Vector((0, 0, eye_z + drop)), DOWN), (Vector((0, yc, 0)), Vector((0, -1, 0)))],
               0.006 if length == 'long' else 0.003, mats.get(mat), 0.003, False, keep=keep, hides=True, weight=1.1)
    if length == 'long':
        _long_hair(ch, mats.get(mat))
    return p


def _long_hair(ch, material, n=18, seed=11):
    """Loose locks from the crown to the shoulders: flat ribbons with ragged ends, layered over the cap."""
    h = ch.head
    rng = np.random.default_rng(seed)
    top = h['brow_z'] + h['rz'] * 0.75
    ear = h['brow_z'] - 0.06
    base_bot = ch.J['neck'].z - 0.13
    bm = bmesh.new()
    for i in range(n):
        a = math.radians(-96 + 192 * (i + 0.5) / n + rng.uniform(-3, 3))
        bot = base_bot - rng.uniform(0.0, 0.11) + (0.05 if abs(a) > math.radians(80) else 0.0)
        pts = []
        for t in np.linspace(0, 1, 8):
            z = top + (bot - top) * t
            over = max(0.0, (ear - z) / (ear - bot))           # 0 on the skull, 1 at the tip
            el = max(0.0, min(1.0, (z - h['brow_z'] + 0.08) / (h['rz'] + 0.08)))
            sq = math.sqrt(max(0.0, 1 - el * el))
            rx = (h['rx'] + 0.012) * (sq if t < 0.4 else 1.0) + 0.03 * over + 0.015 * over * over
            ry = (h['ry'] + 0.012) * (sq if t < 0.4 else 1.0) + 0.02 * over
            y = h['yc'] + 0.015 + ry * math.cos(a) + 0.05 * over * max(0.0, math.cos(a))
            pts.append(Vector((rx * math.sin(a), y, z)))
        w = 0.05 + 0.02 * rng.random()
        radii = [(w * (1 - 0.6 * t ** 2), 0.007) for t in np.linspace(0, 1, 8)]
        geo.tube(bm, pts, radii, 4, up=Vector((math.sin(a), math.cos(a), 0)))   # ribbon width runs around the head
    ob = geo.obj_from_bm('hair_long', bm, material)
    J = ch.J
    weights_by_height(ob, [(base_bot - 0.1, {'spine_03': 1.0}), (J['neck'].z - 0.05, {'spine_03': 0.5, 'neck_01': 0.5}),
                           (J['neck'].z + 0.04, {'neck_01': 0.5, 'head': 0.5}), (h['brow_z'] - 0.06, {'head': 1.0})])
    ch.add(ob, weight=0.7, min_tris=60)


def moustache(ch, mat='hair_brown', beard=False):
    """Gaulish drooping moustache: full over the upper lip, falling past the mouth corners to the jaw."""
    m = ch.J['mouth']
    CO = ch.CO
    lip = [i for i in ch.body_v if abs(CO[i, 0]) < 0.012 and m.z + 0.004 < CO[i, 2] < m.z + 0.03]
    y = float(CO[lip, 1].min()) - 0.004
    z = m.z + 0.016
    bm = bmesh.new()
    for s in (1, -1):
        pts = [Vector((0, y, z)), Vector((s * 0.018, y + 0.003, z - 0.002)), Vector((s * 0.032, y + 0.012, z - 0.012)),
               Vector((s * 0.038, y + 0.018, z - 0.035)), Vector((s * 0.037, y + 0.02, z - 0.06))]
        geo.tube(bm, pts, [(0.011, 0.006), (0.012, 0.007), (0.01, 0.007), (0.007, 0.006), (0.003, 0.003)], 6)
    ob = geo.obj_from_bm('moustache', bm, mats.get(mat))
    rigid(ch, ob, 'head', Matrix.Identity(4), lod=1, min_tris=30, weight=0.6)
    if beard:
        # Beard: a shell of the lower face and jaw, so it hugs the chin instead of floating in front of it.
        CO = ch.CO
        h = ch.head
        keep = [i for i in ch.body_v if CO[i, 2] < m.z + 0.004 and CO[i, 2] > ch.J['neck'].z + 0.02 and CO[i, 1] < h['yc'] + 0.01]
        _shell(ch, 'beard', [], 0.01, mats.get(mat), 0.008, True, keep=keep, lod=1, weight=0.5)


def torc(ch, mat='gold'):
    n = ch.J['neck']
    pts = []
    for a in np.linspace(math.radians(-150), math.radians(150), 17):
        pts.append(Vector((0.065 * math.sin(a), n.y + 0.005 - 0.06 * math.cos(a), n.z - 0.045 + 0.012 * math.cos(a))))
    bm = bmesh.new()
    geo.tube(bm, pts, [0.007] * 16 + [0.012], 6)
    for p in (pts[0], pts[-1]):
        bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=0.012, matrix=Matrix.Translation(p))
    ob = geo.obj_from_bm('torc', bm, mats.get(mat))
    rigid(ch, ob, 'neck_01', Matrix.Identity(4), lod=1, weight=0.4)


def cloak(ch, mat='cloak_red', length=0.55, width=1.0):
    """Cloak pinned at the shoulders hanging behind; length = fraction from shoulders to the ankles."""
    CO = ch.CO
    J = ch.J
    top = J['neck'].z - 0.06
    bottom = top - (top - J['l-ankle'].z) * length
    sw = abs(J['l-shoulder'].x) + 0.07

    def back_y(z):
        sel = (np.abs(CO[ch.body_v, 2] - z) < 0.03) & (np.abs(CO[ch.body_v, 0]) < 0.17)
        ys = CO[ch.body_v][sel][:, 1]
        return float(ys.max()) if len(ys) else 0.1
    zs = np.linspace(top, J['pelvis'].z - 0.15, 12)
    max_back = max(back_y(z) for z in zs)

    def fn(u, v):
        x = (u - 0.5) * 2
        zz = top + (bottom - top) * v
        hang = min(1.0, v * 3)
        y_body = back_y(max(zz, J['pelvis'].z - 0.12)) if zz > J['pelvis'].z - 0.12 else max_back
        y_body = max(y_body, max_back * hang + y_body * (1 - hang))
        wid = sw * width * (0.85 + 0.35 * v)
        y = y_body + 0.045 + 0.03 * v - 0.13 * (1 - abs(x) ** 2) * 0 - (0.16 * abs(x) ** 2) * (1 - 0.5 * v)
        drape = 0.02 * math.sin(x * 9) * v
        return Vector((x * wid, y + drape, zz + 0.04 * (1 - abs(x)) * (1 - v) * 0))
    bm = bmesh.new()
    geo.surface(bm, fn, 16, 12)
    ob = geo.obj_from_bm('cloak', bm, mats.get(mat))
    ob.modifiers.new('t', 'SOLIDIFY').thickness = 0.008
    weights_by_height(ob, [(bottom, {'spine_01': 0.5, 'pelvis': 0.5}), (J['pelvis'].z, {'spine_01': 0.6, 'spine_02': 0.4}),
                           (J['neck'].z - 0.2, {'spine_03': 1.0}), (top, {'spine_03': 0.7, 'clavicle_l': 0.15, 'clavicle_r': 0.15})])
    return ch.add(ob, weight=0.8, min_tris=40)


# ---------------------------------------------------------------- headgear

def _helm_bowl(ch, name, material, rx_add=0.0, ry_add=0.0, rz_mul=1.0, peak=0.0, segs=32, rings=12, front_drop=0.012):
    h = ch.head
    rx, ry, rz = h['rx'] + rx_add, h['ry'] + ry_add, h['rz'] * rz_mul
    bm = bmesh.new()

    def fn(u, v):
        a = 2 * math.pi * u
        el = (math.pi / 2) * (1 - v)
        c = math.cos(el); s = math.sin(el)
        y = math.sin(a) * c
        front = max(0.0, -y)
        z = s * rz + front_drop * front * (1 - s) + peak * s ** 6
        return Vector((rx * math.cos(a) * c, ry * y, z))
    geo.surface(bm, fn, segs, rings, closed_u=True)
    ob = geo.obj_from_bm(name, bm, material)
    ob.location = h['HC']
    ob.modifiers.new('t', 'SOLIDIFY').thickness = 0.004
    return ob, (rx, ry, rz)


def _brim(ch, material, rx, ry, back=0.35, front=0.02, drop=0.035):
    bm = bmesh.new()

    def fn(u, v):
        a = 2 * math.pi * u
        y = math.sin(a)
        bk = max(0.0, y)
        sx = 1.0 + v * (0.03 + 0.08 * bk)
        sy = 1.0 + v * (0.02 + back * bk + front * max(0.0, -y))
        return Vector((rx * math.cos(a) * sx, ry * y * sy, -0.004 - v * drop * bk))
    geo.surface(bm, fn, 32, 1, closed_u=True)
    ob = geo.obj_from_bm('brim', bm, material)
    ob.location = ch.head['HC']
    ob.modifiers.new('t', 'SOLIDIFY').thickness = 0.003
    return ob


def _cheek(ch, material, s, rx, ry, w=0.036, hgt=0.055):
    bm = bmesh.new()

    def fn(u, v):
        x = (u - 0.5) * w * (1 - 0.35 * v)
        return Vector((0.008 * ((u - 0.5) * 2) ** 2, x, -v * hgt))
    geo.surface(bm, fn, 4, 5)
    ob = geo.obj_from_bm(f'cheek{s}', bm, material)
    ob.location = ch.head['HC'] + Vector((s * (rx - 0.012), -ry * 0.3, -0.002))
    ob.rotation_euler = Euler((0.0, s * -0.12, s * 0.15))
    ob.modifiers.new('t', 'SOLIDIFY').thickness = 0.003
    return ob


def _plume_feather(material, length=0.24, width=0.05):
    bm = bmesh.new()

    def fn(u, v):
        return Vector(((u - 0.5) * width * (0.35 + 0.65 * math.sin(v * math.pi * 0.9)), 0.03 * v * v, v * length))
    geo.surface(bm, fn, 2, 10)
    ob = geo.obj_from_bm('feather', bm, material)
    ob.modifiers.new('t', 'SOLIDIFY').thickness = 0.003
    return ob


def _crest(material, length=0.3, height=0.12, thick=0.03, transverse=False):
    """Horsehair crest: a brush seated on the knob, arching up and falling down the back of the helmet."""
    pts, radii = [], []
    for t in np.linspace(0, 1, 10):
        a = math.pi * t
        y = -0.35 * length + length * 0.5 * (1 - math.cos(a)) * 1.1
        z = height * math.sin(a) ** 0.8 - 0.05 * t * t
        pts.append(Vector((0, y, z)))
        radii.append((thick * 0.5, 0.025 + 0.025 * math.sin(a)))
    bm = bmesh.new()
    geo.tube(bm, pts, radii, 6, up=Vector((1, 0, 0)))
    return geo.obj_from_bm('crest', bm, material)


def _bind_head(ch, obs, lod=2, weight=0.8):
    for ob in obs:
        rigid(ch, ob, 'head', ob.matrix_world.copy(), lod=lod, weight=weight)


def montefortino(ch, mat='bronze', crest='feathers', cheeks=True):
    M = mats.get(mat)
    bowl, (rx, ry, rz) = _helm_bowl(ch, 'helmet', M)
    parts = [bowl]
    small = [_brim(ch, M, rx, ry)]
    bm = bmesh.new()
    geo.lathe(bm, [(0.0, 0.0), (0.02, 0.0), (0.017, 0.015), (0.011, 0.03), (0.0, 0.034)], 10)
    kn = geo.obj_from_bm('knob', bm, M); kn.location = ch.head['HC'] + Vector((0, 0, rz - 0.005))
    small.append(kn)
    if cheeks:
        small += [_cheek(ch, M, s, rx, ry) for s in (-1, 1)]
    top = ch.head['HC'] + Vector((0, 0, rz + 0.02))
    seat = ch.head['HC'] + Vector((0, 0, rz))           # crest brushes sit down on the bowl, over the knob
    if crest == 'feathers':
        for i, (dx, m) in enumerate([(-0.024, 'feather_black'), (0.0, 'feather_red'), (0.024, 'feather_black')]):
            f = _plume_feather(mats.get(m))
            f.location = top + Vector((dx, 0, 0)); f.rotation_euler = Euler((0.15, (i - 1) * 0.22, 0))
            (parts if i == 1 else small).append(f)
    elif crest in ('horsehair', 'horsehair_black'):
        c = _crest(mats.get('horsehair_red' if crest == 'horsehair' else 'horsehair_black'), 0.34, 0.12)
        c.location = seat; parts.append(c)
    elif crest == 'plume':
        c = _crest(mats.get('horsehair_red'), 0.4, 0.15, 0.04); c.location = seat; parts.append(c)
        for s in (-1, 1):
            f = _plume_feather(mats.get('feather_black'), 0.2, 0.04)
            f.location = ch.head['HC'] + Vector((s * rx * 0.9, 0, rz * 0.5)); f.rotation_euler = Euler((0.1, s * 0.3, 0))
            small.append(f)
    bpy.context.view_layer.update()
    _bind_head(ch, parts[:1], weight=1.4)
    _bind_head(ch, parts[1:])
    _bind_head(ch, small, lod=1, weight=0.4)


def gallic_helmet(ch, mat='iron', wings=False, crest=None):
    """Agen/Port-style iron bowl with a ribbed brim and cheek guards; chieftain variant adds wings."""
    M = mats.get(mat)
    bowl, (rx, ry, rz) = _helm_bowl(ch, 'helmet', M, 0.004, 0.004, 1.05, peak=0.025)
    parts = [bowl]
    small = [_brim(ch, M, rx, ry, back=0.12, front=0.08, drop=0.01)]
    small += [_cheek(ch, M, s, rx, ry, 0.045, 0.065) for s in (-1, 1)]
    bm = bmesh.new()
    geo.lathe(bm, [((rx + 0.004, ry + 0.004), -0.002), ((rx + 0.006, ry + 0.006), 0.006), ((rx + 0.004, ry + 0.004), 0.014)], 32)
    band = geo.obj_from_bm('band', bm, mats.get('bronze')); band.location = ch.head['HC']
    small.append(band)
    if wings:
        for s in (-1, 1):
            bm = bmesh.new()

            def fn(u, v, s=s):
                # A swept bird's wing: broad at the root, feathered tip curling up and back.
                span = 0.16 * v
                chord = 0.09 * (1 - 0.55 * v)
                return Vector((s * (0.01 + span), (u - 0.3) * chord + 0.06 * v * v, 0.02 + 0.06 * v + 0.07 * v * v + 0.03 * (u - 0.5) * v))
            geo.surface(bm, fn, 3, 8)
            w = geo.obj_from_bm('wing', bm, mats.get('bronze'))
            w.location = ch.head['HC'] + Vector((s * rx * 0.75, 0.0, rz * 0.65))
            w.modifiers.new('t', 'SOLIDIFY').thickness = 0.006
            parts.append(w)
    if crest:
        c = _crest(mats.get(crest), 0.3, 0.1); c.location = ch.head['HC'] + Vector((0, 0, rz + 0.03)); parts.append(c)
    bpy.context.view_layer.update()
    _bind_head(ch, parts[:1], weight=1.4)
    _bind_head(ch, parts[1:])
    _bind_head(ch, small, lod=1, weight=0.4)


def pilos(ch, mat='leather_light'):
    M = mats.get(mat)
    h = ch.head
    rx, ry = h['rx'] + 0.006, h['ry'] + 0.006
    bm = bmesh.new()
    prof = [((rx, ry), -0.01), ((rx * 1.01, ry * 1.01), 0.03), ((rx * 0.9, ry * 0.9), 0.08), ((rx * 0.6, ry * 0.6), 0.13),
            ((rx * 0.25, ry * 0.25), 0.16), ((0.0, 0.0), 0.17)]
    geo.lathe(bm, prof, 24)
    ob = geo.obj_from_bm('pilos', bm, M); ob.location = h['HC'] + Vector((0, 0.0, 0.0))
    ob.rotation_euler = Euler((-0.12, 0, 0))
    ob.modifiers.new('t', 'SOLIDIFY').thickness = 0.004
    bpy.context.view_layer.update()
    _bind_head(ch, [ob])


def wolf_pelt(ch):
    """Velites' wolf skin over a plain bronze cap: fur bowl, ears, muzzle over the brow, flap down the back."""
    montefortino(ch, 'bronze', crest=None, cheeks=False)
    F = mats.get('fur_wolf')
    bowl, (rx, ry, rz) = _helm_bowl(ch, 'pelt', F, 0.02, 0.02, 1.12, front_drop=0.0)
    parts = [bowl]
    h = ch.head
    bm = bmesh.new()
    geo.lathe(bm, [((0.045, 0.035), 0.0), ((0.04, 0.03), 0.05), ((0.025, 0.02), 0.1), ((0.008, 0.008), 0.13)], 10,
              matrix=Matrix.Rotation(math.radians(100), 4, 'X'))
    muzzle = geo.obj_from_bm('muzzle', bm, F); muzzle.location = h['HC'] + Vector((0, -ry * 0.75, rz * 0.6))
    parts.append(muzzle)
    for s in (-1, 1):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.028, radius2=0.0, depth=0.07)
        e = geo.obj_from_bm('ear', bm, F); e.location = h['HC'] + Vector((s * rx * 0.55, -ry * 0.1, rz * 1.05))
        e.rotation_euler = Euler((-0.2, s * 0.35, 0)); e.scale = (1, 0.55, 1)
        parts.append(e)
    bm = bmesh.new()
    top = h['brow_z'] + rz * 0.4
    bot = ch.J['neck'].z - 0.22

    def fn(u, v):
        a = math.radians(-100 + 200 * u)
        zz = top + (bot - top) * v
        r = (rx + 0.03) * (1 + 0.8 * v)
        return Vector((r * math.sin(a), h['yc'] + 0.02 + (ry + 0.03) * math.cos(a) * (1 - 0.3 * v) + 0.06 * v, zz))
    geo.surface(bm, fn, 10, 6)
    flap = geo.obj_from_bm('pelt_flap', bm, F)
    flap.modifiers.new('t', 'SOLIDIFY').thickness = 0.015
    weights_by_height(flap, [(bot, {'spine_03': 1.0}), (ch.J['neck'].z, {'neck_01': 0.5, 'spine_03': 0.5}), (top, {'head': 1.0})])
    ch.add(flap, weight=0.6)
    bpy.context.view_layer.update()
    _bind_head(ch, parts)


# ---------------------------------------------------------------- shields

SHIELDS = {
    # kind: (half width, half height, superellipse n, curvature radius or None, dome depth, front offset)
    'scutum': (0.33, 0.56, 3.2, 0.42, 0.0, 0.07),
    'parma': (0.45, 0.45, 2.0, None, 0.06, 0.06),
    'oval': (0.29, 0.55, 2.0, None, 0.02, 0.06),
    'small_oval': (0.23, 0.36, 2.0, None, 0.02, 0.05),
    'round_cav': (0.34, 0.34, 2.0, None, 0.04, 0.05),
}


def shield(ch, kind, design, base, accent, accent2=(0.75, 0.66, 0.48), side='l', seed=1, rim='leather'):
    a, b, n, curv, dome, off = SHIELDS[kind]
    img = tex.shield(f'paint_{kind}', design, base, accent, accent2, size=(256, int(256 * b / a)), aspect=b / a, seed=seed)
    M = mats.material(f'shield_{kind}', (1, 1, 1), 0.65, tex=img, bump=(25, 0.2), grime=(0.3, 6), detail='paint')

    def depth(x, z):
        y = -off
        if curv:
            y += curv - math.sqrt(max(curv * curv - x * x, 0.0))
        r2 = (x / a) ** 2 + (z / b) ** 2
        return y - dome * max(0.0, 1 - r2)
    bm = bmesh.new()
    geo.disc(bm, a, b, n, depth, rings=6, segs=28)
    board = geo.obj_from_bm(f'shield_{kind}', bm, M)
    board.modifiers.new('t', 'SOLIDIFY').thickness = 0.02
    gm = ch.grip_world(side) @ _shield_to_grip(ch, side)
    rigid(ch, board, 'wpn_l' if side == 'l' else 'wpn_r', gm, weight=1.0, min_tris=60, keep_uv=True, lod2_textured=True)
    # Boss: Roman/Gallic shields have an iron boss; Gallic ones a vertical spine with a strip boss.
    bm = bmesh.new()
    y0 = depth(0, 0)
    if kind in ('oval', 'small_oval'):
        bm2 = bmesh.new()
        geo.tube(bm2, [Vector((0, y0 - 0.005, -b * 0.92)), Vector((0, y0 - 0.012, 0)), Vector((0, y0 - 0.005, b * 0.92))],
                 [(0.018, 0.008), (0.024, 0.016), (0.018, 0.008)], 6)
        sp = geo.obj_from_bm('spina', bm2, mats.get('wood_dark'))
        rigid(ch, sp, 'wpn_l', gm, lod=1, weight=0.3)
        geo.lathe(bm, [((0.07, 0.05), 0.0), ((0.065, 0.045), 0.02), ((0.03, 0.025), 0.04), ((0.0, 0.0), 0.042)], 12,
                  matrix=Matrix.Translation((0, y0 - 0.01, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))
    else:
        r0 = 0.085 if kind == 'scutum' else 0.07
        geo.lathe(bm, [(r0, 0.0), (r0 * 0.95, 0.01), (r0 * 0.75, 0.035), (r0 * 0.4, 0.055), (0.0, 0.06)], 14,
                  matrix=Matrix.Translation((0, y0 - 0.005, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))
        if kind == 'scutum':
            bm2 = bmesh.new()
            geo.tube(bm2, [Vector((0, y0 - 0.004, -b * 0.95)), Vector((0, y0 - 0.008, -0.1)), Vector((0, y0 - 0.008, 0.1)), Vector((0, y0 - 0.004, b * 0.95))],
                     [(0.022, 0.006), (0.028, 0.012), (0.028, 0.012), (0.022, 0.006)], 6)
            sp = geo.obj_from_bm('spina', bm2, mats.get('iron'))
            rigid(ch, sp, 'wpn_l', gm, lod=1, weight=0.3)
    boss = geo.obj_from_bm('boss', bm, mats.get('iron'))
    rigid(ch, boss, 'wpn_l' if side == 'l' else 'wpn_r', gm, lod=1, weight=0.4)
    # Rim binding
    pts = []
    for i in range(41):
        x, z = geo.superellipse(i / 40, a, b, n)
        pts.append(Vector((x, depth(x * 0.999, z * 0.999) + 0.01, z)))
    bm = bmesh.new()
    geo.tube(bm, pts, 0.012, 5, up=Vector((0, 1, 0)), cap=False)
    rimo = geo.obj_from_bm('rim', bm, mats.get(rim))
    rigid(ch, rimo, 'wpn_l' if side == 'l' else 'wpn_r', gm, lod=0, weight=0.3)


# ---------------------------------------------------------------- weapons

def _blade(length, width, tip=0.08, leaf=0.0, thick=0.006):
    """Blade along +Z from z=0, diamond cross-section."""
    pts, radii = [], []
    N = 12
    for i in range(N + 1):
        t = i / N
        z = t * length
        w = width * (1 + leaf * math.sin(t * math.pi * 0.9))
        if z > length - tip:
            w *= max(0.02, (length - z) / tip)
        pts.append(Vector((0, 0, z))); radii.append((w / 2, thick))
    bm = bmesh.new()
    geo.tube(bm, pts, radii, 4, up=Vector((0, 1, 0)))
    return bm


def sword(ch, kind='gladius', side='r', scabbard=True):
    if kind == 'gladius':
        L, Wd, tip, leaf, guard, grip_len = 0.58, 0.05, 0.11, 0.12, 0.075, 0.09
    else:  # Celtic long sword
        L, Wd, tip, leaf, guard, grip_len = 0.8, 0.045, 0.06, 0.0, 0.06, 0.1
    bm = _blade(L, Wd, tip, leaf)
    geo.transform(bm, Matrix.Translation((0, 0, grip_len * 0.55 + 0.012)))
    blade = geo.obj_from_bm('blade', bm, mats.get('steel'))
    on_grip(ch, blade, side, weight=0.5, min_tris=12)
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, -grip_len * 0.55)), Vector((0, 0, grip_len * 0.55))], 0.014, 6)
    bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=5, radius=0.024, matrix=Matrix.Translation((0, 0, -grip_len * 0.55 - 0.015)) @ Matrix.Scale(1, 4))
    bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation((0, 0, grip_len * 0.55 + 0.006)) @ Matrix.Diagonal((guard, 0.03, 0.014, 1)))
    hilt = geo.obj_from_bm('hilt', bm, mats.get('wood_dark' if kind == 'gladius' else 'bronze'))
    on_grip(ch, hilt, side, lod=1, weight=0.3)
    if scabbard:
        bm = bmesh.new()
        n = 6
        geo.tube(bm, [Vector((0, 0, -i * L / n)) for i in range(n + 1)], [(Wd * 0.75, 0.014)] * n + [(0.012, 0.01)], 6, up=Vector((1, 0, 0)))
        sc = geo.obj_from_bm('scabbard', bm, mats.get('leather'))
        J = ch.J
        hip = Vector((0.2 if kind != 'gladius' else -0.2, J['pelvis'].y + 0.03, J['pelvis'].z + 0.05))
        rot = Euler((0.25, 0.0, 0.1 if hip.x > 0 else -0.1)).to_matrix().to_4x4()
        rigid(ch, sc, 'pelvis', Matrix.Translation(hip) @ rot, lod=1, weight=0.3)


def spear(ch, length=2.3, grip_at=0.42, head=0.28, side='r', bone=None, butt=True, lod=2, overhand=False):
    """Thrusting spear, head out of the thumb side (pinky side when overhand); grip_at = grip position as a fraction
    from the butt."""
    local = Matrix.Rotation(math.pi, 4, 'X') if overhand else Matrix.Identity(4)

    def hold(ob, **kw):
        return on_grip(ch, ob, side, bone, local=local, **kw)
    z0 = -length * grip_at
    z1 = length * (1 - grip_at)
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, z0)), Vector((0, 0, z1 - head * 0.6))], [0.015, 0.013], 6)
    shaft = geo.obj_from_bm('spear_shaft', bm, mats.get('wood'))
    hold(shaft, lod=lod, weight=0.6, min_tris=10)
    bm = _blade(head, 0.045, head * 0.5, 0.35, 0.007)
    geo.transform(bm, Matrix.Translation((0, 0, z1 - head)))
    geo.tube(bm, [Vector((0, 0, z1 - head - 0.07)), Vector((0, 0, z1 - head + 0.02))], [0.016, 0.012], 6)
    sh = geo.obj_from_bm('spear_head', bm, mats.get('iron'))
    hold(sh, lod=lod, weight=0.4, min_tris=8)
    if butt:
        bm = bmesh.new()
        geo.tube(bm, [Vector((0, 0, z0 - 0.06)), Vector((0, 0, z0 + 0.04))], [0.008, 0.017], 6)
        bt = geo.obj_from_bm('spear_butt', bm, mats.get('bronze'))
        hold(bt, lod=0, weight=0.2)


def pilum(ch, side='r', bone='wpn_r2', lod=1):
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, -0.75)), Vector((0, 0, 0.45))], [0.017, 0.015], 6)
    bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation((0, 0, 0.48)) @ Matrix.Diagonal((0.04, 0.04, 0.08, 1)))
    w = geo.obj_from_bm('pilum_shaft', bm, mats.get('wood'))
    on_grip(ch, w, side, bone, lod=lod, weight=0.4)
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, 0.5)), Vector((0, 0, 1.08))], 0.006, 4)
    bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=0.014, radius2=0.0, depth=0.05, matrix=Matrix.Translation((0, 0, 1.1)))
    s = geo.obj_from_bm('pilum_shank', bm, mats.get('iron'))
    on_grip(ch, s, side, bone, lod=lod, weight=0.3)


def javelins(ch, n=1, side='r', bone='wpn_r', lod=1, spread=0.0, upright=False):
    for i in range(n):
        bm = bmesh.new()
        geo.tube(bm, [Vector((0, 0, -0.55)), Vector((0, 0, 0.55))], [0.011, 0.01], 5)
        bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=0.014, radius2=0.0, depth=0.09, matrix=Matrix.Translation((0, 0, 0.6)))
        geo.transform(bm, Matrix.Rotation(spread * (i - (n - 1) / 2), 4, 'X') @ Matrix.Translation((0, 0.012 * i, 0)))
        ob = geo.obj_from_bm('javelin', bm, mats.get('wood'))
        # Spares in the shield hand stand upright behind the board (grip X is the palm, pointing down).
        local = Matrix.Rotation(-math.pi / 2, 4, 'Y') if upright else Matrix.Identity(4)
        on_grip(ch, ob, side, bone, local=local, lod=lod if i == 0 else 0, weight=0.4)


BOW_HALF = 0.6


def bow(ch):
    """Composite bow in the left hand; the string's middle is skinned to the 'nock' bone so it can be drawn."""
    pts = []
    for t in np.linspace(-1, 1, 13):
        z = t * BOW_HALF
        y = -0.06 * (1 - t * t) * 1.3 + 0.05 * abs(t) ** 6        # limbs bend away from the archer, tips recurve
        pts.append(Vector((0, -y, z)))
    bm = bmesh.new()
    geo.tube(bm, pts, [(0.016 - 0.008 * abs(t), 0.012 - 0.005 * abs(t)) for t in np.linspace(-1, 1, 13)], 5, up=Vector((1, 0, 0)))
    ob = geo.obj_from_bm('bow', bm, mats.get('wood_dark'))
    # Bow local frame: +Z along the limbs (thumb side), +Y towards the archer. Map +Y to the side away from the palm's punch.
    gm = ch.grip_world('l') @ bow_local(ch.sk.grip_local['l'])
    rigid(ch, ob, 'wpn_l', gm, weight=0.6, min_tris=16)
    top, bot = pts[-1], pts[0]
    nock = Vector((0, BOW_BRACE, 0))
    bm = bmesh.new()
    geo.tube(bm, [top, nock], 0.003, 3, up=Vector((1, 0, 0)))
    s1 = geo.obj_from_bm('string_top', bm, mats.get('string'))
    bm = bmesh.new()
    geo.tube(bm, [nock, bot], 0.003, 3, up=Vector((1, 0, 0)))
    s2 = geo.obj_from_bm('string_bot', bm, mats.get('string'))
    for s in (s1, s2):
        s.matrix_world = gm
        s.vertex_groups.new(name='wpn_l'); s.vertex_groups.new(name='nock')
        for v in s.data.vertices:
            near_nock = (v.co - nock).length < 0.02
            s.vertex_groups['nock' if near_nock else 'wpn_l'].add([v.index], 1.0, 'REPLACE')
        ch.add(s, lod=1, weight=0.2, min_tris=6)
    # Arrow, bound to the 'arrow' bone (child of nock); visible only while drawing.
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, 0)), Vector((0, 0, 0.72))], 0.005, 4)
    bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=0.009, radius2=0.0, depth=0.04, matrix=Matrix.Translation((0, 0, 0.74)))
    for k in range(3):
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Rotation(k * 2.094, 4, 'Z') @ Matrix.Translation((0.008, 0, 0.06)) @ Matrix.Diagonal((0.016, 0.001, 0.08, 1)))
    ar = geo.obj_from_bm('arrow', bm, mats.get('wood'))
    arrow_rest = ch.sk.rest['arrow']
    rigid(ch, ar, 'arrow', arrow_rest @ Matrix.Rotation(-math.pi / 2, 4, 'X'), lod=1, weight=0.3)


def quiver(ch, n_arrows=6):
    J = ch.J
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, 0)), Vector((0, 0, 0.55))], [0.045, 0.055], 10)
    q = geo.obj_from_bm('quiver', bm, mats.get('leather'))
    base = Vector((0.11, J['neck'].y + 0.13, J['pelvis'].z + 0.05))
    rot = Euler((0.0, -0.5, 0)).to_matrix().to_4x4()
    rigid(ch, q, 'spine_02', Matrix.Translation(base) @ rot, weight=0.4)
    bm = bmesh.new()
    for i in range(n_arrows):
        a = i / n_arrows * 2 * math.pi
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation((0.025 * math.cos(a), 0.025 * math.sin(a), 0.62)) @ Matrix.Diagonal((0.004, 0.02, 0.12, 1)))
    f = geo.obj_from_bm('fletch', bm, mats.get('linen'))
    rigid(ch, f, 'spine_02', Matrix.Translation(base) @ rot, lod=0, weight=0.2)


SLING_LEN = 0.5


def sling(ch):
    """Two cords from the fist to a pouch with a stone, along -Z of the right grip (wpn_r bone)."""
    bm = bmesh.new()
    for dx in (-0.012, 0.012):
        geo.tube(bm, [Vector((0, 0, 0)), Vector((dx, 0, -SLING_LEN * 0.5)), Vector((dx * 1.5, 0, -SLING_LEN))], 0.003, 3)
    c = geo.obj_from_bm('sling_cord', bm, mats.get('string'))
    on_grip(ch, c, 'r', 'wpn_r', lod=1, weight=0.2)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=0.03, matrix=Matrix.Translation((0, 0, -SLING_LEN - 0.02)) @ Matrix.Diagonal((1, 0.8, 1.2, 1)))
    p = geo.obj_from_bm('sling_pouch', bm, mats.get('leather_light'))
    on_grip(ch, p, 'r', 'wpn_r', lod=1, weight=0.2)
    bm = bmesh.new()
    geo.tube(bm, [Vector((0, 0, 0)), Vector((0, 0, 0.25))], [0.05, 0.06], 8)
    bag = geo.obj_from_bm('stone_bag', bm, mats.get('linen'))
    J = ch.J
    rigid(ch, bag, 'pelvis', Matrix.Translation((0.2, J['pelvis'].y - 0.02, J['pelvis'].z - 0.12)), lod=1, weight=0.3)
