# Unit art pipeline

Blender 5.2 + MPFB build every unit model from code into `public/assets/models/<id>/` in the format
`docs/asset-format.md` specifies (three LOD GLBs with `_VID`, float16 VAT bins, `meta.json`, `card.png`).

## Rebuild

```sh
art/build.sh                 # every model, 3 Blender processes in parallel, then sheets + validator
art/build.sh rome_hastati    # one model (any ids)
art/build.sh -j 1 horse      # the horse; riders read its exported files only for their contact sheets
node art/validate.mjs        # validator alone
```

A model takes 2 to 6 minutes. Logs go to `art/out/logs/<id>.log`, contact sheets to `art/out/sheets/<id>.png`
(clips by row; LOD0 front and side, then LOD1 and LOD2; riders drawn on the horse) and `<id>_hero.png`.

## Layout

- `models.py` is the roster as data: body sliders, skin tone, kit list, animation style per model.
- `lib/body.py` makes the MakeHuman body, rig, weapon bones (`wpn_r`, `wpn_r2`, `wpn_l`, `nock`, `arrow`) and hand grip frames.
- `lib/kit.py` holds garments (shells cut from the body), helmets, shields, weapons and accessories.
- `lib/anim.py` defines infantry clips; `lib/mounted.py` rider clips; `lib/horse.py` and `lib/horse_anim.py` the horse.
  A clip is a pure function from frame to a `rig.Pose`; `lib/rig.py` turns poses into bone matrices (FK, two-bone IK,
  grips) and skins vertices in numpy for the VAT.
- `lib/bake.py` freezes parts, packs one atlas, bakes colour/roughness/metal/AO with Cycles, builds LODs
  (LOD2 is the closed body plus silhouette props with per-face palette colours), samples the VAT and exports.
- `lib/card.py` renders the unit card; `sheet.py` renders contact sheets from the exported files only.

## Invariants the code relies on

- Characters face -Y in Blender; export converts to +Z forward, Y up.
- Each LOD is split at atlas-UV seams before export, so glTF vertex count equals `vertexCount` and `_VID` is a
  permutation. Do not add custom split normals: they make the exporter split vertices again.
- Riders sit at `horse.SEAT_HEIGHT` and replay the horse's back motion (`horse_anim.saddle`) per frame; clip lengths
  are shared, so rider and horse stay in step when started together. The horse build asserts the saddle height.
