"""Unit card: 120x160 three-quarter bust of the full-quality model on parchment."""
import os, tempfile
import bpy
import numpy as np
from mathutils import Vector
from . import rig as R, render

W, H, SS = 120, 160, 4


def _parchment(seed=7):
    rng = np.random.default_rng(seed)
    h, w = H * SS, W * SS
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = x / w - 0.5, y / h - 0.5
    from .tex import _noise
    noise = sum(amp * _noise(rng, h, w, cell) for cell, amp in ((96, 0.5), (24, 0.3), (6, 0.2))).astype(np.float32)
    base = np.array([0.80, 0.71, 0.54], np.float32)
    img = base * (0.86 + 0.16 * noise[..., None])
    vign = 1 - 0.55 * (u * u * 1.6 + v * v * 1.2)
    img *= vign[..., None]
    img[..., :3] *= (1 - 0.18 * np.clip(-v - 0.1, 0, 1))[..., None]
    return img


def _frame(img):
    h, w = img.shape[:2]
    b = 2 * SS
    dark = np.array([0.16, 0.10, 0.05]); gold = np.array([0.72, 0.55, 0.22])
    img[:b] = dark; img[-b:] = dark; img[:, :b] = dark; img[:, -b:] = dark
    g0, g1 = 3 * SS, 4 * SS
    img[g0:g1, g0:-g0] = gold; img[-g1:-g0, g0:-g0] = gold
    img[g0:-g0, g0:g1] = gold; img[g0:-g0, -g1:-g0] = gold
    return img


def render_card(ch, frozen, clips, out_dir, row):
    sk = ch.sk
    pose = clips[0][3](0)
    if row.style in ('spear', 'javelin', 'rider_spear'):
        pose.scale['wpn_r'] = 0.0          # an upright shaft would cut across the face
    mats = R.fk(sk, pose)
    R.apply_to_rig(ch.rig, sk, mats)
    mods = []
    for f in frozen:
        f.obj.hide_render = f.lod_min > 0
        m = f.obj.modifiers.new('arm', 'ARMATURE'); m.object = ch.rig
        mods.append((f.obj, m))
    bpy.context.view_layer.update()
    head = mats['head'].translation
    tgt = head + Vector((0, -0.02, -0.16))
    sc = render.eevee((W * SS, H * SS), 48, transparent=True)
    sun = render.lights(4.5, 0.7)
    rim = bpy.data.objects.new('Rim', bpy.data.lights.new('Rim', 'SUN'))
    rim.data.energy = 3.0; rim.data.color = (0.75, 0.82, 1.0)
    rim.rotation_euler = (-1.0, 0.6, 2.6)
    sc.collection.objects.link(rim)
    cam = render.camera(tgt + Vector((-0.95, -0.95, 0.1)) * row.card_zoom, tgt, 55)
    tmp = os.path.join(tempfile.mkdtemp(), 'card.png')
    render.render(tmp)
    im = bpy.data.images.load(tmp)
    px = np.array(im.pixels[:], np.float32).reshape(H * SS, W * SS, 4)[::-1]
    bpy.data.images.remove(im)
    bg = _parchment()
    a = px[..., 3:4]
    comp = px[..., :3] * a + bg * (1 - a)
    comp = _frame(comp)
    small = comp.reshape(H, SS, W, SS, 3).mean(axis=(1, 3))
    out = bpy.data.images.new('card', W, H, alpha=False)
    rgba = np.ones((H, W, 4), np.float32); rgba[..., :3] = np.clip(small, 0, 1)
    out.pixels.foreach_set(rgba[::-1].ravel())
    out.filepath_raw = os.path.join(out_dir, 'card.png'); out.file_format = 'PNG'; out.save()
    for o, m in mods:
        o.modifiers.remove(m)
    for o in (sun, rim, cam):
        bpy.data.objects.remove(o)
    for pb in ch.rig.pose.bones:
        pb.matrix_basis.identity()
    bpy.context.view_layer.update()
