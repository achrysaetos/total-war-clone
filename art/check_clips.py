"""Fast clip check without baking: every model's clips sample to finite poses and loops close.
blender -b --python art/check_clips.py"""
import math, os, sys
ART = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ART)
from lib import anim, body, horse, horse_anim, mounted, render, rig, mats
import models

render.reset_scene()
ch = body.make_body(models.ROMAN, models.TAN)
failed = []
cases = [(s.id, s.style, s.kind) for s in models.SOLDIERS]
for mid, style, kind in cases:
    clips = mounted.rider_clips(ch.sk, style) if kind == 'rider' else anim.infantry_clips(ch.sk, style, kind)
    for name, n, loop, fn in clips:
        mats_ = [rig.fk(ch.sk, fn(i)) for i in range(n)]
        heads = [{b: m[b].translation for b in ('head', 'hand_r', 'hand_l', 'foot_l')} for m in mats_]
        if not all(math.isfinite(c) for h in heads for v in h.values() for c in v):
            failed.append(f'{mid}/{name}: non-finite')
        if loop:
            step = max(max((a[b] - c[b]).length for b in a) for a, c in zip(heads, heads[1:]))
            wrap = max((heads[-1][b] - heads[0][b]).length for b in heads[0])
            if wrap > step * 1.6 + 0.005:
                failed.append(f'{mid}/{name}: loop wrap {wrap:.3f} > step {step:.3f}')
print('CLIPS', 'FAILED ' + '; '.join(failed) if failed else f'ok ({len(cases)} models)')
