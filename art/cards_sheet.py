"""All unit cards side by side at 3x: art/out/sheets/cards.png.  blender -b --python art/cards_sheet.py"""
import os, sys
import bpy
import numpy as np

ART = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ART)
import models

MODELS = os.path.join(os.path.dirname(ART), 'public', 'assets', 'models')
ids = [s.id for s in models.SOLDIERS]
W, H, S = 120, 160, 3
cols = 6
rows = -(-len(ids) // cols)
out = np.full(((H * S + 8) * rows, (W * S + 8) * cols, 4), 0.2, np.float32)
out[..., 3] = 1
for k, mid in enumerate(ids):
    p = os.path.join(MODELS, mid, 'card.png')
    if not os.path.exists(p):
        continue
    im = bpy.data.images.load(p)
    px = np.array(im.pixels[:], np.float32).reshape(H, W, 4)
    big = px.repeat(S, 0).repeat(S, 1)
    r, c = rows - 1 - k // cols, k % cols
    out[r * (H * S + 8) + 4:r * (H * S + 8) + 4 + H * S, c * (W * S + 8) + 4:c * (W * S + 8) + 4 + W * S] = big
img = bpy.data.images.new('cards', out.shape[1], out.shape[0])
img.pixels.foreach_set(out.ravel())
img.filepath_raw = os.path.join(ART, 'out', 'sheets', 'cards.png'); img.file_format = 'PNG'; img.save()
print('wrote', img.filepath_raw)
