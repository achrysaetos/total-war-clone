"""Contact sheets rendered from the exported files only (GLB + VAT bins), as the game would see them.

blender -b --python art/sheet.py -- <id> [<id> ...]
Writes art/out/sheets/<id>.png (clips x frames, LOD0 front/side, LOD1, LOD2) and <id>_hero.png.
"""
import json, os, sys, tempfile, math

ART = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ART)
import bpy
import numpy as np
from mathutils import Vector
from lib import gltf, render

MODELS = os.path.join(os.path.dirname(ART), 'public', 'assets', 'models')
SHEETS = os.path.join(ART, 'out', 'sheets')


def load_lod(mid, meta, n):
    lod = meta['lods'][n]
    js, prims, images = gltf.read(os.path.join(MODELS, mid, lod['file'] + '.glb'))
    P = gltf.vat(os.path.join(MODELS, mid, lod['file'] + '.pos.bin'), meta['frameCount'], lod['vertexCount'], lod['texWidth'])
    N = gltf.vat(os.path.join(MODELS, mid, lod['file'] + '.nrm.bin'), meta['frameCount'], lod['vertexCount'], lod['texWidth'])
    P = (P, N)
    tmp = tempfile.mkdtemp()
    imgs = []
    for i, (mime, data) in enumerate(images):
        p = os.path.join(tmp, f'{mid}_{n}_{i}' + ('.png' if 'png' in mime else '.jpg'))
        open(p, 'wb').write(data)
        imgs.append(bpy.data.images.load(p))
    mats = []
    for m in js.get('materials', []):
        mat = bpy.data.materials.new(m.get('name', 'm'))
        b = mat.node_tree.nodes['Principled BSDF']
        pbr = m.get('pbrMetallicRoughness', {})
        if 'baseColorTexture' in pbr:
            t = mat.node_tree.nodes.new('ShaderNodeTexImage'); t.image = imgs[js['textures'][pbr['baseColorTexture']['index']]['source']]
            mat.node_tree.links.new(t.outputs['Color'], b.inputs['Base Color'])
        if 'metallicRoughnessTexture' in pbr:
            t = mat.node_tree.nodes.new('ShaderNodeTexImage'); t.image = imgs[js['textures'][pbr['metallicRoughnessTexture']['index']]['source']]
            t.image.colorspace_settings.name = 'Non-Color'
            sep = mat.node_tree.nodes.new('ShaderNodeSeparateColor')
            mat.node_tree.links.new(t.outputs['Color'], sep.inputs['Color'])
            mat.node_tree.links.new(sep.outputs['Green'], b.inputs['Roughness'])
            mat.node_tree.links.new(sep.outputs['Blue'], b.inputs['Metallic'])
        mats.append(mat)
    return prims, P, mats


def make_obj(name, prims, PN, mats, frame, loc, rot_z=0.0):
    """Mesh at one VAT frame, shaded with the VAT normals exactly as the renderer does."""
    P, N = PN
    me = bpy.data.meshes.new(name)
    verts, faces, uvs, mat_idx, nrms = [], [], [], [], []
    base = 0
    for k, p in enumerate(prims):
        pos = P[frame][p['vid']]
        nr = N[frame][p['vid']]
        verts.append(np.stack([pos[:, 0], -pos[:, 2], pos[:, 1]], 1))
        nrms.append(np.stack([nr[:, 0], -nr[:, 2], nr[:, 1]], 1))
        tri = p['index'].reshape(-1, 3) + base
        faces.append(tri)
        uvs.append(p['uv'][p['index']])
        mat_idx += [k] * len(tri)
        base += len(pos)
    V_ = np.concatenate(verts); F = np.concatenate(faces); UV = np.concatenate(uvs)
    me.from_pydata(V_.tolist(), [], F.tolist())
    uvl = me.uv_layers.new(name='UV')
    uvl.data.foreach_set('uv', np.stack([UV[:, 0], 1 - UV[:, 1]], 1).astype(np.float32).ravel())
    for i, p in enumerate(prims):
        me.materials.append(mats[p['material'] or 0] if mats else None)
    me.polygons.foreach_set('material_index', mat_idx)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.normals_split_custom_set_from_vertices([tuple(n) for n in np.concatenate(nrms)])
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.location = loc; ob.rotation_euler = (0, 0, rot_z)
    return ob


def _head_height(prims, P):
    """Eye height estimate: the 92nd height percentile of the idle pose (ignores tall crests and spears)."""
    return float(np.percentile(P[0][0][:, 1], 92))


def label(text, loc, size):
    cu = bpy.data.curves.new('t', 'FONT'); cu.body = text; cu.size = size; cu.align_x = 'CENTER'
    ob = bpy.data.objects.new('t', cu); bpy.context.collection.objects.link(ob)
    ob.location = loc; ob.rotation_euler = (math.pi / 2, 0, 0)
    m = bpy.data.materials.new('ink'); m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.02, 0.02, 0.02, 1)
    cu.materials.append(m)


def pick(c, k=4):
    n = c['frames']
    if c['loop']:
        return [c['start'] + round(i * n / k) for i in range(k)]
    return [c['start'] + round(i * (n - 1) / (k - 1)) for i in range(k)]


def sheet(mid):
    render.reset_scene()
    meta = json.load(open(os.path.join(MODELS, mid, 'meta.json')))
    lods = [load_lod(mid, meta, n) for n in range(len(meta['lods']))]
    # Riders are drawn on their horse (same transform, same clip and frame) to check the pairing.
    mount = None
    if 'seatHeight' in meta and os.path.exists(os.path.join(MODELS, 'horse', 'meta.json')):
        hmeta = json.load(open(os.path.join(MODELS, 'horse', 'meta.json')))
        mount = (hmeta, [load_lod('horse', hmeta, n) for n in range(len(hmeta['lods']))])
    H = max(meta['height'], 1.0)
    big = mid == 'horse' or mount is not None
    cw = 2.9 if big else 1.25 * max(1.2, min(meta['radius'] * 1.4, 2.2))
    rh = H * 1.25 + 0.35
    clips = sorted(meta['clips'].items(), key=lambda kv: kv[1]['start'])
    cols = []      # (lod, frame index in pick, view rot)
    for k in range(4):
        cols.append((0, k, 0.0))
    for k in range(4):
        cols.append((0, k, math.pi / 2))
    cols += [(1, 0, 0.0), (1, 2, math.pi / 2), (2, 0, 0.0), (2, 2, math.pi / 2)]
    for r, (name, c) in enumerate(clips):
        frames = pick(c)
        z = -r * rh
        for j, (lod, k, rot) in enumerate(cols):
            if lod >= len(lods):
                continue
            prims, P, mats = lods[lod]
            x = j * cw + (0.4 * cw if j >= 8 else 0)
            make_obj(f'{name}{j}', prims, P, mats, frames[k], (x, 0, z), rot)
            if mount and name != 'die':
                hmeta, hl = mount
                hc = hmeta['clips'][name]
                hp, hP, hm = hl[lod]
                make_obj(f'h{name}{j}', hp, hP, hm, hc['start'] + frames[k] - c['start'], (x, 0, z), rot)
            label(f'{name} f{frames[k] - c["start"]} L{lod}', (x, -1.5, z + H * 1.12), 0.11 * (2 if big else 1))
        bpy.ops.mesh.primitive_plane_add(size=1, location=((len(cols) * cw) / 2, 0, z - 0.002))
        g = bpy.context.active_object; g.scale = (len(cols) * cw + 2, 4, 1)
        gm = bpy.data.materials.new('g'); gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.32, 0.29, 0.22, 1)
        g.data.materials.append(gm)
    width = len(cols) * cw + 0.4 * cw + 0.4
    height = len(clips) * rh
    sc = render.eevee((int(width * 105), int(height * 105)), 16)
    sc.render.film_transparent = False
    render.lights(3.5, 1.0)
    render.camera((width / 2 - cw / 2, -20, -height / 2 + rh * 0.6), (width / 2 - cw / 2, 0, -height / 2 + rh * 0.6), ortho=max(width, height))
    sc.render.resolution_x = int(min(2400, width * 105)); sc.render.resolution_y = int(sc.render.resolution_x * height / width)
    os.makedirs(SHEETS, exist_ok=True)
    render.render(os.path.join(SHEETS, f'{mid}.png'))
    # Hero: LOD0 idle frame 0 close up, three-quarter view.
    for o in list(bpy.data.objects):
        if o.type in ('MESH', 'FONT'):
            bpy.data.objects.remove(o)
    prims, P, mats = lods[0]
    make_obj('hero', prims, P, mats, 0, (0, 0, 0), 0)
    if mount:
        hp, hP, hm = mount[1][0]
        make_obj('hero_horse', hp, hP, hm, 0, (0, 0, 0), 0)
    bpy.ops.mesh.primitive_plane_add(size=12)
    gm = bpy.data.materials.new('g'); gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.32, 0.29, 0.22, 1)
    bpy.context.active_object.data.materials.append(gm)
    sc = render.eevee((900, 1100) if not big else (1400, 1000), 32)
    tgt = (0, 0, meta['height'] * 0.55)
    d = 2.6 if not big else 4.8
    render.camera((-d * 0.55, -d, meta['height'] * 0.7), tgt, 50)
    render.render(os.path.join(SHEETS, f'{mid}_hero.png'))
    if not big or mount:
        # Face close-up: the LOD0 head and hands at about 1 m.
        hz = _head_height(prims, P)
        sc = render.eevee((900, 900), 32)
        render.camera((-0.45, -0.8, hz + 0.05), (0, 0, hz - 0.12), 50)
        render.render(os.path.join(SHEETS, f'{mid}_face.png'))


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    for mid in argv:
        sheet(mid)
