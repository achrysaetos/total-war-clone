"""Distance check: each model's LOD1 and LOD2 rendered small (as at ~60-150 m) under the same light, side by side,
plus mean lit colour of each. Writes art/out/sheets/lod_distance.png and prints per-model colour differences.

blender -b --python art/lod_check.py
"""
import json, os, sys, tempfile
ART = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ART)
import bpy
import numpy as np
from lib import render
from sheet import MODELS, SHEETS, load_lod, make_obj

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ids = argv or sorted(d for d in os.listdir(MODELS) if os.path.exists(os.path.join(MODELS, d, 'meta.json')))
PX = 48            # a 1.8 m soldier is ~48 px tall at about 60 m on a 1080p screen with a 45 degree lens


def lit_mean(path):
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.array(im.pixels[:], np.float32).reshape(h, w, 4)
    bpy.data.images.remove(im)
    m = a[..., 3] > 0.5
    return a[..., :3][m].mean(0) if m.any() else np.zeros(3)


rows = []
tmp = tempfile.mkdtemp()
for mid in ids:
    meta = json.load(open(os.path.join(MODELS, mid, 'meta.json')))
    res = {}
    for n in (0, 1, 2):
        render.reset_scene()
        prims, P, mats = load_lod(mid, meta, n)
        make_obj('m', prims, P, mats, 0, (0, 0, 0), 0.6)
        H = meta['height']
        sc = render.eevee((PX * 3 if mid == 'horse' else PX, PX), 16, transparent=True)
        render.lights(3.5, 1.0)
        render.camera((0, -60, H * 0.5 + 20), (0, 0, H * 0.45), 50, ortho=max(H, 2.6 if mid == 'horse' else 1.0) * 1.1)
        p = os.path.join(tmp, f'{mid}_{n}.png')
        render.render(p)
        res[n] = (p, lit_mean(p))
    d1 = res[2][1] - res[1][1]
    rows.append((mid, res))
    print(f'LODCOLOR {mid:16s} lod0 {np.round(res[0][1], 3)} lod1 {np.round(res[1][1], 3)} lod2 {np.round(res[2][1], 3)} '
          f'lod2-lod1 {np.round(d1, 3)} rel {np.linalg.norm(d1) / max(1e-3, np.linalg.norm(res[1][1])):.2f}')

# Mosaic: per model LOD0 | LOD1 | LOD2 at native size, scaled x4 nearest for viewing.
tiles = []
for mid, res in rows:
    ims = []
    for n in (0, 1, 2):
        im = bpy.data.images.load(res[n][0]); w, h = im.size
        a = np.array(im.pixels[:], np.float32).reshape(h, w, 4)
        bg = np.array([0.42, 0.40, 0.30], np.float32)
        a = a[..., :3] * a[..., 3:] + bg * (1 - a[..., 3:])
        ims.append(a)
    tiles.append(np.concatenate([np.pad(t, ((2, 2), (2, 2), (0, 0)), constant_values=0.2) for t in ims], 1))
W = max(t.shape[1] for t in tiles)
tiles = [np.pad(t, ((0, 0), (0, W - t.shape[1]), (0, 0)), constant_values=0.2) for t in tiles]
cols = 4
grid_rows = [np.concatenate(tiles[i:i + cols] + [np.full_like(tiles[0], 0.2)] * (cols - len(tiles[i:i + cols])), 1)
             for i in range(0, len(tiles), cols)]
mosaic = np.concatenate(grid_rows[::-1], 0).repeat(4, 0).repeat(4, 1)
img = bpy.data.images.new('lod', mosaic.shape[1], mosaic.shape[0])
px = np.ones(mosaic.shape[:2] + (4,), np.float32); px[..., :3] = mosaic
img.pixels.foreach_set(px.ravel())
img.filepath_raw = os.path.join(SHEETS, 'lod_distance.png'); img.file_format = 'PNG'; img.save()
print('wrote', img.filepath_raw)
