"""MakeHuman body (MPFB) + game_engine rig + weapon bones, and the Char/Part records kit builds on."""
from dataclasses import dataclass, field
import bpy
import numpy as np
from mathutils import Vector, Matrix
from bl_ext.blender_org.mpfb.services.humanservice import HumanService
from bl_ext.blender_org.mpfb.services.targetservice import TargetService
from bl_ext.blender_org.mpfb.services.materialservice import MaterialService

from . import rig as R
from . import mats

# Extra deform bones carried by every soldier. Props bound to them can be hidden by scaling to 0.
WEAPON_BONES = {'wpn_r': 'hand_r', 'wpn_r2': 'hand_r', 'wpn_l': 'hand_l'}
BOW_BRACE = 0.16     # bow string distance from the grip, towards the archer
FINGERS = ['index', 'middle', 'ring', 'pinky']


@dataclass
class Part:
    obj: object
    bone: str | None = None       # rigid binding; None = uses its own vertex groups (copied from body)
    lod: int = 2                  # highest LOD index this part appears in (0 = LOD0 only)
    lod_min: int = 0              # lowest LOD index (the closed LOD2-only body uses 2)
    hides: set = field(default_factory=set)   # body vertex indices this part covers (deleted from body)
    min_tris: int = 24            # decimation floor
    weight: float = 1.0           # decimation importance: higher keeps more of its triangles
    uv_boost: tuple | None = None    # (zmin, factor): enlarge atlas islands above zmin
    lod2_textured: bool = False   # LOD2 keeps the atlas texture (painted shields) instead of flat colours
    keep_uv: bool = False         # keep authored UVs in the atlas (body shells, painted shields); else smart-project


@dataclass
class Char:
    body: object
    rig: object
    sk: R.Skeleton
    CO: np.ndarray
    groups: dict
    body_v: list
    J: dict
    eye_z: float
    head: dict
    parts: list = field(default_factory=list)

    def verts_in(self, name, thresh=0.5):
        gi = self.groups[name]
        return [v.index for v in self.body.data.vertices if any(g.group == gi and g.weight > thresh for g in v.groups)]

    def add(self, obj, **kw):
        p = Part(obj, **kw)
        self.parts.append(p)
        return p

    def grip_world(self, side):
        """Rest-pose grip frame (armature space) for props: origin at the grip, Z = shaft, X = palm."""
        gl = self.sk.grip_local[side]
        hand = self.sk.rest['hand_' + side]
        return hand @ Matrix.Translation(gl['pos']) @ gl['rot'].to_4x4()


def _skin_tone(material, tone, rough=0.6):
    """tone: absolute linear skin colour; MPFB's override switch makes it win over the race default."""
    for n in material.node_tree.nodes:
        if n.type != 'GROUP':
            continue
        if n.name == 'colorgroup':
            n.inputs['SkinColor'].default_value = (*tone, 1)
            n.inputs['SkinOverride'].default_value = 1.0
        for inp in n.inputs:
            if inp.name == 'Roughness' and not inp.is_linked:
                inp.default_value = rough


def _eye_material(body, CO, eye_sets):
    col = body.data.color_attributes.new('EyeColor', 'FLOAT_COLOR', 'POINT')
    for d in col.data:
        d.color = (1, 1, 1, 1)
    for idx in eye_sets:
        c = Vector(np.mean(CO[idx], axis=0))
        for i in idx:
            d = (Vector(CO[i]) - c).normalized().dot(Vector((0, -1, 0)))
            rgb = (0.02, 0.015, 0.01) if d > 0.975 else (0.16, 0.09, 0.04) if d > 0.9 else (0.82, 0.78, 0.74)
            col.data[i].color = (*rgb, 1)
    m = bpy.data.materials.new('eye')
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.1
    ca = m.node_tree.nodes.new('ShaderNodeVertexColor'); ca.layer_name = 'EyeColor'
    m.node_tree.links.new(ca.outputs['Color'], b.inputs['Base Color'])
    m['bake_metal'] = 0.0
    return m


def make_body(macro, tone=(1, 1, 1)):
    human = HumanService.create_human(macro_detail_dict=macro)
    human.name = 'Body'
    TargetService.bake_targets(human)
    skin = MaterialService.create_v2_skin_material('skin', human)
    skin['bake_metal'] = 0.0
    _skin_tone(skin, tone)

    groups = {g.name: g.index for g in human.vertex_groups}

    def verts_in(name, thresh=0.5):
        gi = groups[name]
        return [v.index for v in human.data.vertices if any(g.group == gi and g.weight > thresh for g in v.groups)]

    for m in human.modifiers:
        m.show_viewport = False
    CO = np.array([v.co[:] for v in human.data.vertices])
    for m in human.modifiers:
        m.show_viewport = True

    body_v = verts_in('body')
    eyes = [verts_in('helper-l-eye'), verts_in('helper-r-eye')]
    vis = human.vertex_groups.new(name='visible')
    vis.add(body_v + eyes[0] + eyes[1], 1.0, 'REPLACE')
    human.modifiers['Hide helpers'].vertex_group = 'visible'

    human.data.materials.append(_eye_material(human, CO, eyes))
    eye_set = set(eyes[0] + eyes[1])
    for p in human.data.polygons:
        if all(v in eye_set for v in p.vertices):
            p.material_index = 1

    rig = HumanService.add_builtin_rig(human, 'game_engine')
    rig.name = 'Rig'

    def jc(name):
        return Vector(np.mean(CO[verts_in('joint-' + name, 0.1)], axis=0))
    J = {n: jc(n) for n in ['l-shoulder', 'l-elbow', 'r-shoulder', 'r-elbow', 'neck', 'l-knee', 'r-knee', 'pelvis',
                            'l-ankle', 'r-ankle', 'l-hand', 'r-hand', 'mouth', 'head']}
    eye_z = float(np.mean(CO[eyes[0] + eyes[1]][:, 2]))

    head_idx = [i for i in body_v if CO[i, 2] > eye_z + 0.03]
    hc = CO[head_idx]
    brow_z = eye_z + 0.03
    head = dict(
        rx=float(np.abs(hc[:, 0]).max()) + 0.014,
        yc=float((hc[:, 1].max() + hc[:, 1].min()) / 2),
        ry=float((hc[:, 1].max() - hc[:, 1].min()) / 2) + 0.016,
        rz=float(hc[:, 2].max()) - brow_z + 0.02,
        brow_z=brow_z,
        top=float(hc[:, 2].max()),
        front=float(CO[[i for i in body_v if CO[i, 2] > eye_z - 0.1], 1].min()),
    )
    head['HC'] = Vector((0, head['yc'], brow_z))

    sk = _add_weapon_bones(rig)
    return Char(human, rig, sk, CO, groups, body_v, J, eye_z, head)


def _add_weapon_bones(rig):
    sk = R.Skeleton(rig)
    grips = {s: _grip_local(sk, s) for s in 'lr'}
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    eb = rig.data.edit_bones
    for name, parent in WEAPON_BONES.items():
        s = parent[-1]
        hand = sk.rest[parent]
        g = hand @ Matrix.Translation(grips[s]['pos']) @ grips[s]['rot'].to_4x4()
        b = eb.new(name)
        b.head = g.translation
        b.tail = g.translation + g.to_3x3().col[2] * 0.1
        b.parent = eb[parent]
        b.use_deform = True
    # Bow string nock (child of the bow hand) and the arrow on it; posed explicitly when drawing.
    pos, fwd = _nock_rest(sk.rest['hand_l'], grips['l'])
    for name, par in (('nock', 'hand_l'), ('arrow', 'nock')):
        b = eb.new(name)
        b.head = pos; b.tail = pos + fwd * 0.1
        b.parent = eb[par]; b.use_deform = True
    bpy.ops.object.mode_set(mode='OBJECT')
    sk = R.Skeleton(rig)
    sk.grip_local = grips
    return sk


def bow_local(grip_local_l):
    """Bow frame relative to the left grip frame: +Z along the limbs, +Y towards the archer (the string side)."""
    finger = grip_local_l['rot'].transposed() @ Vector((0, 1, 0))
    s = -1.0 if finger.y > 0 else 1.0
    return Matrix.Diagonal((s, s, 1, 1))


def _nock_rest(hand_l, gl):
    g = hand_l @ Matrix.Translation(gl['pos']) @ gl['rot'].to_4x4() @ bow_local(gl)
    return g @ Vector((0, BOW_BRACE, 0)), (g.to_3x3() @ Vector((0, -1, 0))).normalized()


def _grip_local(sk, s):
    hand = sk.rest['hand_' + s]
    h = hand.translation
    mid = sk.head('middle_01_' + s)
    shaft = (sk.head('index_01_' + s) - sk.head('pinky_01_' + s)).normalized()
    palm = sk.rest['middle_01_' + s].to_3x3().col[2]
    palm = (palm - shaft * palm.dot(shaft)).normalized()
    pos = h + (mid - h) * 0.75 + palm * 0.028
    inv = hand.inverted()
    rot3 = hand.to_3x3().transposed() @ R.frame_rot(shaft, palm)
    return {'pos': inv @ pos, 'rot': rot3}


# Finger bones: local Z is the palm normal on both sides, so a positive rotation about local X curls.


def fist(pose, sides='lr', amount=1.0):
    for s in sides:
        for f in FINGERS:
            for k, a in zip('123', (1.0, 1.2, 0.9)):
                pose.local[f'{f}_0{k}_{s}'] = Matrix.Rotation(a * amount, 3, 'X')
        pose.local[f'thumb_02_{s}'] = Matrix.Rotation(0.5 * amount, 3, 'X')
        pose.local[f'thumb_03_{s}'] = Matrix.Rotation(0.6 * amount, 3, 'X')
    return pose
