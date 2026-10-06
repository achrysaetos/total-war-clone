import bpy, bmesh, math, sys, os
import numpy as np
from mathutils import Vector, Matrix, Euler
from bl_ext.blender_org.mpfb.services.humanservice import HumanService
from bl_ext.blender_org.mpfb.services.materialservice import MaterialService

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else os.path.dirname(__file__)
POSE = argv[1] if len(argv) > 1 else 'brace'
VIEW = argv[2] if len(argv) > 2 else 'front'

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)

# ---------------- body ----------------
human = HumanService.create_human(macro_detail_dict={
    "gender": 1.0, "age": 0.45, "muscle": 0.78, "weight": 0.55, "proportions": 0.65, "height": 0.55,
    "cupsize": 0.5, "firmness": 0.6, "race": {"asian": 0.05, "caucasian": 0.8, "african": 0.15}})
human.name = 'Body'
from bl_ext.blender_org.mpfb.services.targetservice import TargetService
TargetService.bake_targets(human)
MaterialService.create_v2_skin_material('Skin', human)

mask = human.modifiers['Hide helpers']
vis = human.vertex_groups.new(name='visible')
groups = {g.name: g.index for g in human.vertex_groups}
def verts_in(name, thresh=0.5):
    gi = groups[name]
    return [v.index for v in human.data.vertices if any(g.group == gi and g.weight > thresh for g in v.groups)]
body_v = verts_in('body'); eye_v = verts_in('helper-l-eye') + verts_in('helper-r-eye')
vis.add(body_v + eye_v, 1.0, 'REPLACE')
mask.vertex_group = 'visible'

def rest_coords(obj):
    for m in obj.modifiers: m.show_viewport = False
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    co = np.array([v.co[:] for v in ev.data.vertices])
    for m in obj.modifiers: m.show_viewport = True
    return co
CO = rest_coords(human)

def mat(name, color, rough=0.5, metal=0.0, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    for k, v in kw.items(): b.inputs[k].default_value = v
    return m

def add_bump(m, scale=60.0, strength=0.3, kind='noise', detail=8.0, coord='Object'):
    nt = m.node_tree; n = nt.nodes; l = nt.links
    b = n['Principled BSDF']
    tc = n.new('ShaderNodeTexCoord')
    if kind == 'noise':
        t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale; t.inputs['Detail'].default_value = detail
        out = t.outputs['Fac']
    elif kind == 'rings':
        t = n.new('ShaderNodeTexVoronoi'); t.inputs['Scale'].default_value = scale
        r = n.new('ShaderNodeMath'); r.operation = 'PINGPONG'; r.inputs[1].default_value = 0.35
        l.new(t.outputs['Distance'], r.inputs[0]); out = r.outputs[0]
    else:
        t = n.new('ShaderNodeTexWave'); t.inputs['Scale'].default_value = scale
        out = t.outputs['Fac']
    l.new(tc.outputs[coord], t.inputs['Vector'])
    bump = n.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = strength
    l.new(out, bump.inputs['Height']); l.new(bump.outputs['Normal'], b.inputs['Normal'])
    return out

def grime(m, amount=0.5, scale=8.0):
    nt = m.node_tree; n = nt.nodes; l = nt.links
    b = n['Principled BSDF']
    base = tuple(b.inputs['Base Color'].default_value)
    tc = n.new('ShaderNodeTexCoord')
    t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale; t.inputs['Detail'].default_value = 10
    l.new(tc.outputs['Object'], t.inputs['Vector'])
    ramp = n.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = tuple(c * (1 - amount) for c in base[:3]) + (1,)
    ramp.color_ramp.elements[1].color = base
    ramp.color_ramp.elements[0].position = 0.35; ramp.color_ramp.elements[1].position = 0.6
    l.new(t.outputs['Fac'], ramp.inputs['Fac']); l.new(ramp.outputs['Color'], b.inputs['Base Color'])

M_EYE = bpy.data.materials.new('Eye'); M_EYE.use_nodes = True
import json
from bl_ext.blender_org.mpfb.services.nodeservice import NodeService
from bl_ext.blender_org.mpfb.services.locationservice import LocationService
with open(os.path.join(LocationService.get_mpfb_data('node_trees'), 'procedural_eyes.json')) as fh:
    NodeService.apply_node_tree_from_dict(M_EYE.node_tree, json.load(fh), wipe_node_tree=True)
M_TUNIC = mat('Tunic', (0.32, 0.025, 0.02), 0.95, **{'Sheen Weight': 0.6}); add_bump(M_TUNIC, 900, 0.15, 'wave'); grime(M_TUNIC, 0.45, 6)
M_MAIL = mat('Mail', (0.36, 0.35, 0.33), 0.62, 1.0); add_bump(M_MAIL, 140, 0.9, 'rings'); grime(M_MAIL, 0.55, 10)
M_BRONZE = mat('Bronze', (0.78, 0.5, 0.24), 0.28, 1.0); add_bump(M_BRONZE, 40, 0.12); grime(M_BRONZE, 0.55, 14)
M_LEATHER = mat('Leather', (0.16, 0.08, 0.04), 0.65); add_bump(M_LEATHER, 120, 0.25); grime(M_LEATHER, 0.4)
M_WOOD = mat('Wood', (0.36, 0.22, 0.11), 0.6); add_bump(M_WOOD, 300, 0.1, 'wave')
M_IRON = mat('Iron', (0.42, 0.41, 0.4), 0.38, 1.0); add_bump(M_IRON, 80, 0.15); grime(M_IRON, 0.5, 20)
M_HAIR = mat('Hair', (0.05, 0.035, 0.025), 0.85); add_bump(M_HAIR, 900, 0.6)
M_FEATHER = mat('Feather', (0.03, 0.025, 0.02), 0.7, **{'Sheen Weight': 0.8})
M_FEATHER_RED = mat('FeatherRed', (0.45, 0.02, 0.02), 0.7, **{'Sheen Weight': 0.8})

eye_col = human.data.color_attributes.new('EyeColor', 'FLOAT_COLOR', 'POINT')
for d in eye_col.data: d.color = (1, 1, 1, 1)
for side in ('helper-l-eye', 'helper-r-eye'):
    idx = verts_in(side); c = Vector(np.mean(CO[idx], axis=0))
    for i in idx:
        d = (Vector(CO[i]) - c).normalized().dot(Vector((0, -1, 0)))
        col = (0.02, 0.015, 0.01) if d > 0.975 else (0.16, 0.09, 0.04) if d > 0.9 else (0.12, 0.08, 0.05) if d > 0.885 else (0.82, 0.78, 0.74)
        eye_col.data[i].color = (*col, 1)
M_EYE = mat('Eye', (1, 1, 1), 0.08, **{'Coat Weight': 1.0})
_ca = M_EYE.node_tree.nodes.new('ShaderNodeVertexColor'); _ca.layer_name = 'EyeColor'
M_EYE.node_tree.links.new(_ca.outputs['Color'], M_EYE.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
human.data.materials.append(M_EYE)
eye_set = set(eye_v)
for p in human.data.polygons:
    if all(v in eye_set for v in p.vertices): p.material_index = 1

rig = HumanService.add_builtin_rig(human, 'game_engine')
# ---------------- garments (cut from the body with planes, in rest pose) ----------------
z = CO[:, 2]; x = CO[:, 0]; y = CO[:, 1]
def jc(name): return Vector(np.mean(CO[verts_in(name, 0.1)], axis=0))
J = {n: jc('joint-' + n) for n in ['l-shoulder', 'l-elbow', 'r-shoulder', 'r-elbow', 'neck', 'l-knee', 'pelvis', 'l-ankle', 'r-ankle', 'l-hand']}
eye_z = float(np.mean(CO[eye_v][:, 2]))

def shell(name, planes, offset, material, thickness=0.004, smooth=True, keep=None):
    ob = human.copy(); ob.data = human.data.copy(); ob.name = name
    bpy.context.collection.objects.link(ob)
    ob.modifiers.remove(ob.modifiers['Hide helpers'])
    keep = set(body_v) if keep is None else set(keep)
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context='VERTS')
    for co, no, *side in planes:
        if side:
            sx = abs(J['l-shoulder'].x) * 0.85
            faces = [f for f in bm.faces if f.calc_center_median().x * side[0] > sx]
            edges = {e for f in faces for e in f.edges}; verts = {v for f in faces for v in f.verts}
            geom = list(verts) + list(edges) + faces
        else:
            geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(bm, geom=geom, dist=0.0001, plane_co=co, plane_no=no, clear_outer=True)
    bm.to_mesh(ob.data); bm.free()
    ob.data.materials.clear(); ob.data.materials.append(material)
    for p in ob.data.polygons: p.material_index = 0; p.use_smooth = True
    disp = ob.modifiers.new('push', 'DISPLACE'); disp.strength = offset; disp.mid_level = 0
    if smooth:
        sm = ob.modifiers.new('smooth', 'CORRECTIVE_SMOOTH'); sm.iterations = 3
    sol = ob.modifiers.new('thick', 'SOLIDIFY'); sol.thickness = thickness; sol.offset = 1
    return ob

def sleeve(side, frac):
    sh_, el = J[f'{side}-shoulder'], J[f'{side}-elbow']
    d = (el - sh_).normalized()
    return (sh_ + (el - sh_) * frac, d, 1 if side == 'l' else -1)
UP, DOWN = Vector((0, 0, 1)), Vector((0, 0, -1))
_hy = CO[[i for i in body_v if z[i] > eye_z]][:, 1]; yc_hair = float(_hy.min()) + 0.045
def forearm_band(side, a, b):
    el, hd = J[f'{side}-elbow'], J[f'{side}-hand']
    d = hd - el; L = d.length; d.normalize()
    sgn = 1 if side == 'l' else -1
    return [i for i in body_v if CO[i][0] * sgn > abs(el.x) * 0.8 and a * L < Vector(CO[i]).__sub__(el).dot(d) < b * L]
neck_cut = (J['neck'] + Vector((0, 0, -0.02)), UP)
GARMENTS = [
    shell('Tunic', [neck_cut, (Vector((0, 0, J['l-knee'].z + 0.16)), DOWN), sleeve('l', 0.42), sleeve('r', 0.42)], 0.011, M_TUNIC),
    shell('Mail', [(J['neck'] + Vector((0, 0, -0.035)), UP), (Vector((0, 0, J['pelvis'].z - 0.07)), DOWN), sleeve('l', 0.28), sleeve('r', 0.28)], 0.022, M_MAIL, 0.006),
    shell('Belt', [(Vector((0, 0, J['pelvis'].z + 0.07)), UP), (Vector((0, 0, J['pelvis'].z + 0.02)), DOWN), sleeve('l', 0.0), sleeve('r', 0.0)], 0.036, M_LEATHER, 0.012, False),
    shell('Greave', [(J['l-knee'] + Vector((0, 0, 0.03)), UP), (J['l-ankle'] + Vector((0, 0, 0.06)), DOWN), (Vector((0.0, J['l-knee'].y + 0.01, 0)), Vector((0, 1, 0))), (Vector((0, 0, 0)), Vector((-1, 0, 0)))], 0.008, M_BRONZE, 0.003),
    shell('Skirt', [(Vector((0, 0, J['pelvis'].z + 0.02)), UP), (Vector((0, 0, J['l-knee'].z + 0.1)), DOWN)], 0.006, M_TUNIC, 0.004, True, keep=verts_in('helper-skirt')),
    shell('Hair', [(Vector((0, 0, eye_z + 0.035)), DOWN), (Vector((0, yc_hair, 0)), Vector((0, -1, 0)))], 0.003, M_HAIR, 0.002, False, keep=verts_in('scalp', 0.1) + [i for i in body_v if z[i] > eye_z + 0.03]),
    shell('Sandals', [(J['l-ankle'] + Vector((0, 0, 0.03)), UP)], 0.004, M_LEATHER, 0.008, False),
    shell('Bracer', [], 0.006, M_LEATHER, 0.004, False, keep=forearm_band('l', 0.25, 0.85)),
]

# ---------------- helmet (rest pose, fitted to the head) ----------------
head_idx = [i for i in body_v if z[i] > eye_z + 0.03]
hc = CO[head_idx]
brow_z = eye_z + 0.03
rx = float(np.abs(hc[:, 0]).max()) + 0.014
yc = float((hc[:, 1].max() + hc[:, 1].min()) / 2); ry = float((hc[:, 1].max() - hc[:, 1].min()) / 2) + 0.016
rz = float(hc[:, 2].max()) - brow_z + 0.02
HC = Vector((0, yc, brow_z))
def link(ob, material):
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(material)
    for p in ob.data.polygons: p.use_smooth = True
    return ob
def bm_obj(name, build):
    me = bpy.data.meshes.new(name); bm = bmesh.new(); build(bm); bm.to_mesh(me); bm.free()
    return bpy.data.objects.new(name, me)
def bowl(bm):
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=1)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -0.02], context='VERTS')
    for v in bm.verts:
        front = max(0.0, -v.co.y)
        v.co.x *= rx; v.co.y *= ry; v.co.z = v.co.z * rz + 0.012 * front
helm = link(bm_obj('Helmet', bowl), M_BRONZE); helm.location = HC
helm.modifiers.new('t', 'SOLIDIFY').thickness = 0.004
def brim(bm):
    bmesh.ops.create_circle(bm, cap_ends=False, segments=48, radius=1)
    inner = list(bm.verts)
    ext = bmesh.ops.extrude_edge_only(bm, edges=list(bm.edges))
    for v in inner: v.co.x *= rx; v.co.y *= ry
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]:
        back = max(0.0, v.co.y)
        v.co.x *= rx * (1.03 + 0.08 * back); v.co.y *= ry * (1.02 + 0.35 * back); v.co.z = -0.006 - 0.035 * back
neck_guard = link(bm_obj('Brim', brim), M_BRONZE); neck_guard.location = HC
neck_guard.modifiers.new('t', 'SOLIDIFY').thickness = 0.003
def knob(bm):
    bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.02, radius2=0.011, depth=0.03)
kn = link(bm_obj('Knob', knob), M_BRONZE); kn.location = HC + Vector((0, 0, rz + 0.012))
headgear = [helm, neck_guard, kn]
for s_ in (-1, 1):
    def cheek(bm):
        bmesh.ops.create_grid(bm, x_segments=6, y_segments=8, size=1)
        for v in bm.verts:
            t = (1 - v.co.y) / 2
            v.co.x *= 0.035 * (1 - 0.35 * t)
            v.co.y *= 0.05
            v.co.z = 0.01 * (v.co.x / 0.035) ** 2
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Y'))
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'X'))
    c = link(bm_obj(f'Cheek{s_}', cheek), M_BRONZE)
    c.location = HC + Vector((s_ * (rx - 0.016), -ry * 0.3, -0.058))
    c.rotation_euler = Euler((0.1, s_ * 0.22, 0))
    c.modifiers.new('t', 'SOLIDIFY').thickness = 0.003
    headgear.append(c)
for i, (dx, m) in enumerate([(-0.022, M_FEATHER), (0.0, M_FEATHER_RED), (0.022, M_FEATHER)]):
    def feather(bm):
        bmesh.ops.create_grid(bm, x_segments=2, y_segments=14, size=0.5)
        for v in bm.verts:
            t = v.co.y + 0.5
            v.co.x *= 0.05 * (0.35 + 0.65 * math.sin(t * math.pi * 0.9))
            v.co.y = 0.03 * t * t
            v.co.z = t * 0.24
    f = link(bm_obj(f'Plume{i}', feather), m)
    f.location = HC + Vector((dx, 0.0, rz + 0.02))
    f.rotation_euler = Euler((0.15, (i - 1) * 0.2, 0))
    f.modifiers.new('t', 'SOLIDIFY').thickness = 0.002
    headgear.append(f)

# ---------------- pose ----------------
for g in GARMENTS:
    for m in list(g.modifiers):
        if m.type == 'ARMATURE': m.object = rig; g.modifiers.move(g.modifiers.find(m.name), 0)
rest_head = rig.matrix_world @ rig.data.bones['head'].matrix_local

def aim(name, d):
    pb = rig.pose.bones[name]
    cur = pb.matrix.copy()
    q = cur.to_3x3().col[1].normalized().rotation_difference(Vector(d).normalized())
    hd = cur.translation.copy()
    pb.matrix = Matrix.Translation(hd) @ q.to_matrix().to_4x4() @ Matrix.Translation(-hd) @ cur
    bpy.context.view_layer.update()
POSES = {
    'brace': [
        ('spine_01', (0, -0.22, 0.97)), ('spine_02', (0.04, -0.2, 0.98)), ('spine_03', (0.06, -0.12, 0.99)),
        ('neck_01', (0, -0.3, 0.95)), ('head', (0, -0.08, 1)),
        ('thigh_l', (0.06, -0.5, -0.86)), ('calf_l', (0.04, 0.12, -0.99)), ('foot_l', (0.02, -0.95, -0.3)),
        ('thigh_r', (-0.08, 0.32, -0.94)), ('calf_r', (-0.04, 0.55, -0.83)), ('foot_r', (-0.05, -0.75, -0.65)),
        ('upperarm_l', (0.32, -0.45, -0.83)), ('lowerarm_l', (-0.45, -0.88, 0.12)), ('hand_l', (-0.5, -0.86, 0.05)),
        ('upperarm_r', (-0.86, 0.25, 0.12)), ('lowerarm_r', (0.1, -0.5, 0.86)), ('hand_r', (0.1, -0.7, 0.7)),
    ],
}
for name, d in POSES[POSE]: aim(name, d)
rig.pose.bones['Root'].location = (0, 0, 0)
rig.pose.bones['pelvis'].location = (0, 0, 0)
for fingers in ['index', 'middle', 'ring', 'pinky', 'thumb']:
    for side in 'lr':
        for k in '123':
            rig.pose.bones[f'{fingers}_0{k}_{side}'].rotation_euler = Euler((0, 0, 0.9 if side == 'r' else -0.9) if fingers != 'thumb' else (0, 0, 0.3), 'XYZ')
bpy.context.view_layer.update()
lowest = min((rig.matrix_world @ rig.pose.bones[b].tail).z for b in ['ball_l', 'ball_r', 'foot_l', 'foot_r'])
rig.location.z -= lowest - 0.03
bpy.context.view_layer.update()

def bone_world(name, tail=False):
    pb = rig.pose.bones[name]
    return rig.matrix_world @ (pb.tail if tail else pb.head)
def bone_matrix(name):
    return rig.matrix_world @ rig.pose.bones[name].matrix
def attach(ob, bone, world):
    pb = rig.pose.bones[bone]
    pm = rig.matrix_world @ pb.matrix @ Matrix.Translation((0, pb.bone.length, 0))
    ob.parent = rig; ob.parent_type = 'BONE'; ob.parent_bone = bone
    ob.matrix_parent_inverse = pm.inverted()
    ob.matrix_basis = world
for ob in headgear:
    attach(ob, 'head', bone_matrix('head') @ rest_head.inverted() @ ob.matrix_world.copy())
bpy.context.view_layer.update()

# ---------------- scutum ----------------
def fill_poly(mask_shape, poly, xx, yy):
    inside = np.zeros(mask_shape, bool)
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        cond = ((y1 > yy) != (y2 > yy)) & (xx < (x2 - x1) * (yy - y1) / (y2 - y1 + 1e-9) + x1)
        inside ^= cond
    return inside
def shield_image():
    W, H = 512, 1024
    img = np.zeros((H, W, 4), np.float32); img[..., 3] = 1
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    u = xx / W; v = yy / H
    rng = np.random.default_rng(3)
    def smooth_noise(cell):
        g = rng.random((H // cell + 2, W // cell + 2))
        yi = np.arange(H) / cell; xi = np.arange(W) / cell
        y0 = yi.astype(int); x0 = xi.astype(int); fy = (yi - y0)[:, None]; fx = (xi - x0)[None, :]
        fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
        a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
        return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
    coarse = 0.6 * smooth_noise(64) + 0.4 * smooth_noise(16)
    fine = rng.random((H, W))
    img[..., :3] = np.array([0.36, 0.025, 0.02]) * (0.7 + 0.35 * coarse[..., None] + 0.08 * fine[..., None])
    cream = np.array([0.72, 0.62, 0.45]); gold = np.array([0.62, 0.44, 0.12])
    for cx, cy, s in [(0.26, 0.17, 1), (0.74, 0.17, -1), (0.26, 0.83, -1), (0.74, 0.83, 1)]:
        for t in np.linspace(0, 12, 1400):
            r = 0.01 + t * 0.0105
            px = (cx + s * np.cos(t) * r) * W; py = (cy + np.sin(t) * r * 0.5) * H
            img[(xx - px) ** 2 + (yy - py) ** 2 < 42, :3] = cream
    for side in (-1, 1):
        poly = np.array([[0.5, 0.36], [0.5 + side * 0.34, 0.42], [0.5 + side * 0.13, 0.47], [0.5 + side * 0.37, 0.6], [0.5, 0.53]]) * [W, H]
        img[fill_poly((H, W), poly, xx, yy), :3] = gold
    img[(u < 0.03) | (u > 0.97) | (v < 0.015) | (v > 0.985), :3] = np.array([0.45, 0.3, 0.14])
    wear = (coarse > 0.82) & (fine > 0.6)
    img[wear, :3] = img[wear, :3] * 0.55 + np.array([0.18, 0.12, 0.08]) * 0.45
    im = bpy.data.images.new('ScutumPaint', W, H, alpha=True)
    im.pixels.foreach_set(img[::-1].ravel()); im.pack()
    return im
M_SCUTUM = mat('Scutum', (1, 1, 1), 0.6)
_t = M_SCUTUM.node_tree.nodes.new('ShaderNodeTexImage'); _t.image = shield_image()
M_SCUTUM.node_tree.links.new(_t.outputs['Color'], M_SCUTUM.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
add_bump(M_SCUTUM, 25, 0.25)

def scutum(bm):
    R, ang, Hh = 0.55, 1.45, 1.08
    segs, rows = 24, 24
    verts = []
    for j in range(rows + 1):
        row = []
        zz = -Hh / 2 + Hh * j / rows
        for i in range(segs + 1):
            a = -ang / 2 + ang * i / segs
            row.append(bm.verts.new((R * math.sin(a), -(R * math.cos(a) - R), zz)))
        verts.append(row)
    uv = bm.loops.layers.uv.new()
    for j in range(rows):
        for i in range(segs):
            f = bm.faces.new([verts[j][i], verts[j + 1][i], verts[j + 1][i + 1], verts[j][i + 1]])
            for loop, (a, b) in zip(f.loops, [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]):
                loop[uv].uv = (1 - a / segs, b / rows)
sh = link(bm_obj('Scutum', scutum), M_SCUTUM)
sh.modifiers.new('t', 'SOLIDIFY').thickness = 0.02
def boss(bm):
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.09)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y > 0.01], context='VERTS')
    for v in bm.verts: v.co.y *= 0.55; v.co.x *= 0.85
bo = link(bm_obj('Boss', boss), M_IRON); bo.parent = sh; bo.location = (0, -0.004, 0)
def spine(bm):
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co.x *= 0.05; v.co.y *= 0.014; v.co.z *= 0.96
sp = link(bm_obj('Spine', spine), M_IRON); sp.parent = sh; sp.location = (0, -0.004, 0)
chest = bone_world('spine_03')
grip_l = bone_world('hand_l', True)
sh_world = Matrix.Translation(Vector((grip_l.x - 0.03, grip_l.y - 0.09, grip_l.z - 0.12))) @ Euler((-0.06, 0, 0.3)).to_matrix().to_4x4()
attach(sh, 'hand_l', sh_world)

# ---------------- spear ----------------
def shaft(bm):
    bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.015, radius2=0.013, depth=2.3)
sw = link(bm_obj('SpearShaft', shaft), M_WOOD)
def tip(bm):
    bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.03, radius2=0.0, depth=0.28)
    for v in bm.verts: v.co.x *= 0.3; v.co.z += 1.29
hd = link(bm_obj('SpearHead', tip), M_IRON); hd.parent = sw
def butt(bm):
    bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.012, radius2=0.017, depth=0.1)
    for v in bm.verts: v.co.z -= 1.17
bt = link(bm_obj('SpearButt', butt), M_BRONZE); bt.parent = sw
grip = bone_world('hand_r') + (bone_world('middle_01_r') - bone_world('hand_r')) * 0.9
dirv = Vector((0.06, -1.0, -0.22)).normalized()
spear_world = Matrix.Translation(grip + dirv * 0.35) @ Vector((0, 0, 1)).rotation_difference(dirv).to_matrix().to_4x4()
attach(sw, 'hand_r', spear_world)
bpy.context.view_layer.update()

# ---------------- scene ----------------
scene = bpy.context.scene
try:
    scene.render.engine = 'BLENDER_EEVEE'
except TypeError:
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
scene.render.resolution_x, scene.render.resolution_y = 1200, 1500
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
if hasattr(scene.eevee, 'use_raytracing'): scene.eevee.use_raytracing = True
scene.eevee.taa_render_samples = 64
if hasattr(scene.eevee, 'use_shadows'): scene.eevee.use_shadows = True

world = bpy.data.worlds.new('W'); scene.world = world; world.use_nodes = True
wn = world.node_tree.nodes; wl = world.node_tree.links
grad = wn.new('ShaderNodeTexGradient'); tc = wn.new('ShaderNodeTexCoord')
sep = wn.new('ShaderNodeSeparateXYZ'); wl.new(tc.outputs['Generated'], sep.inputs[0])
ramp = wn.new('ShaderNodeValToRGB')
ramp.color_ramp.elements[0].color = (0.95, 0.7, 0.45, 1); ramp.color_ramp.elements[1].color = (0.18, 0.3, 0.6, 1)
mz = wn.new('ShaderNodeMapRange'); mz.inputs['From Min'].default_value = 0.5; mz.inputs['From Max'].default_value = 0.8
wl.new(sep.outputs['Z'], mz.inputs['Value']); wl.new(mz.outputs['Result'], ramp.inputs['Fac'])
wl.new(ramp.outputs['Color'], wn['Background'].inputs['Color'])
wn['Background'].inputs['Strength'].default_value = 0.9

sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
sun.data.energy = 4.5; sun.data.color = (1.0, 0.82, 0.62); sun.data.angle = math.radians(2)
sun.rotation_euler = Euler((math.radians(62), 0, math.radians(-35)))
scene.collection.objects.link(sun)

bpy.ops.mesh.primitive_plane_add(size=40)
ground = bpy.context.active_object
gm = mat('Ground', (0.33, 0.27, 0.15), 0.95); add_bump(gm, 30, 0.4); grime(gm, 0.5, 3)
ground.data.materials.append(gm)

cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
scene.collection.objects.link(cam); scene.camera = cam
target = bone_world('spine_03') + Vector((0, 0, 0.05))
VIEWS = {'front': (Vector((-1.7, -2.2, 0.25)), 45), 'side': (Vector((-2.5, -0.3, 0.05)), 50), 'face': (Vector((-0.8, -0.4, 0.4)), 75), 'low': (Vector((1.0, -1.6, -0.45)), 35)}
offset, lens = VIEWS[VIEW]
cam.location = target + offset
cam.data.lens = lens
look = (bone_world('head') + Vector((0, 0, 0.05)) if VIEW == 'face' else target) - cam.location
cam.rotation_euler = look.to_track_quat('-Z', 'Y').to_euler()
cam.data.dof.use_dof = VIEW == 'face'
cam.data.dof.focus_object = helm; cam.data.dof.aperture_fstop = 2.8
scene.render.resolution_x, scene.render.resolution_y = (1200, 1500) if VIEW != 'face' else (1200, 1200)

scene.render.filepath = os.path.join(OUT, f'render-{POSE}-{VIEW}.png')
bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'soldier.blend'))
print('RENDERED', scene.render.filepath)
