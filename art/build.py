"""Blender entry point: build models by id into public/assets/models/<id>/.

blender -b --python art/build.py -- <id> [<id> ...] [--no-card]
"""
import json, os, sys, time

ART = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(ART)
sys.path.insert(0, ART)

import bpy
from lib import anim, bake, body, kit, mats, render, rig
import models

OUT_ROOT = os.path.join(ROOT, 'public', 'assets', 'models')
WORK_ROOT = os.path.join(ART, 'out', 'work')


def sample(sk, clips):
    frames, meta, start = [], {}, 0
    for name, n, loop, fn in clips:
        for i in range(n):
            frames.append(rig.fk(sk, fn(i)))
        meta[name] = {'start': start, 'frames': n, 'loop': loop}
        start += n
    return frames, meta


def export(model_id, sk, frozen, clips, extra_meta=None, card=None):
    out = os.path.join(OUT_ROOT, model_id)
    work = os.path.join(WORK_ROOT, model_id)
    os.makedirs(out, exist_ok=True); os.makedirs(work, exist_ok=True)
    for f in os.listdir(out):
        if f.startswith('lod') or f in ('meta.json',):
            os.remove(os.path.join(out, f))
    t0 = time.time()
    frames, clip_meta = sample(sk, clips)
    print(f'[{model_id}] sampled {len(frames)} frames in {time.time() - t0:.1f}s'); t0 = time.time()
    if card:
        card(out)
        print(f'[{model_id}] card in {time.time() - t0:.1f}s'); t0 = time.time()
    if os.environ.get('ART_SAVE'):
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(work, 'frozen.blend'))
    bake.atlas_uv(frozen)
    color, orm = bake.bake_atlas(frozen, work)
    print(f'[{model_id}] atlas in {time.time() - t0:.1f}s'); t0 = time.time()
    material = bake.atlas_material(color, orm)
    lods = []
    P0 = None
    obs = [bake.build_lod(frozen, level, material) for level in range(3)]
    ncol = bake.flat_palette(obs[2], frozen, color, orm)
    print(f'[{model_id}] lod2 palette: {ncol} colours')
    for level, ob in enumerate(obs):
        info, P = bake.export_lod(ob, sk, frames, out, f'lod{level}', frozen)
        lods.append(info)
        if level == 0:
            P0 = P
        print(f'[{model_id}] lod{level}: {info} ({time.time() - t0:.1f}s)'); t0 = time.time()
    first = P0[0]
    meta = {
        'id': model_id, 'fps': anim.FPS, 'frameCount': len(frames),
        'height': round(float(first[:, 1].max()), 3),
        'radius': round(float((first[:, 0] ** 2 + first[:, 2] ** 2).max() ** 0.5), 3),
        'clips': clip_meta, 'lods': lods,
    }
    meta.update(extra_meta or {})
    with open(os.path.join(out, 'meta.json'), 'w') as fh:
        json.dump(meta, fh, indent=2)
    return meta


def card_only(row):
    """Rebuild just card.png (fast): body, kit, idle frame 0, render."""
    from lib import card as C
    render.reset_scene(); mats.reset()
    ch = body.make_body(row.macro, row.tone)
    for fn, kw in row.kit:
        getattr(kit, fn)(ch, **kw)
    if row.kind == 'rider':
        from lib import mounted
        clips = mounted.rider_clips(ch.sk, row.style)
    else:
        clips = anim.infantry_clips(ch.sk, row.style, row.kind)
    frozen = bake.freeze(ch)
    C.render_card(ch, frozen, clips, os.path.join(OUT_ROOT, row.id), row)


def build_soldier(row, with_card=True):
    render.reset_scene(); mats.reset()
    ch = body.make_body(row.macro, row.tone)
    for fn, kw in row.kit:
        getattr(kit, fn)(ch, **kw)
    if row.kind == 'rider':
        from lib import mounted
        clips = mounted.rider_clips(ch.sk, row.style)
        extra = {'seatHeight': mounted.SEAT_HEIGHT}
    else:
        clips = anim.infantry_clips(ch.sk, row.style, row.kind)
        extra = None
    frozen = bake.freeze(ch)
    card = None
    if with_card:
        from lib import card as C
        card = lambda out: C.render_card(ch, frozen, clips, out, row)
    return export(row.id, ch.sk, frozen, clips, extra, card)


def build(model_id, with_card=True):
    t = time.time()
    if model_id == 'horse':
        from lib import horse
        render.reset_scene(); mats.reset()
        sk, frozen, clips = horse.build()
        meta = export('horse', sk, frozen, clips)
    else:
        meta = build_soldier(models.BY_ID[model_id], with_card)
    print(f'[{model_id}] built in {time.time() - t:.1f}s: frames={meta["frameCount"]} lods={[l["triangles"] for l in meta["lods"]]}')


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    with_card = '--no-card' not in argv
    ids = [a for a in argv if not a.startswith('--')] or models.ALL_IDS + ['horse']
    for i in ids:
        if '--card-only' in argv:
            card_only(models.BY_ID[i])
        else:
            build(i, with_card)
