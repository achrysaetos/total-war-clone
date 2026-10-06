# Unit model asset format

The Blender pipeline in `art/` writes one directory per model to `public/assets/models/<modelId>/`.
The renderer draws thousands of soldiers per model with one instanced draw call per material, and animates them on the GPU with vertex animation textures (VAT).

## Files

| File | Contents |
| --- | --- |
| `meta.json` | Model metadata, see below. |
| `lod0.glb`, `lod1.glb`, `lod2.glb` | Static mesh in the first frame of the `idle` clip. One mesh primitive per material. Y up, model faces +Z, feet at y = 0, meters. |
| `lod0.pos.bin`, `lod1.pos.bin`, `lod2.pos.bin` | VAT positions. Little-endian float16, RGBA per texel, A unused. |
| `lod0.nrm.bin`, `lod1.nrm.bin`, `lod2.nrm.bin` | VAT normals. Same layout as positions. |
| `card.png` | 120×160 unit card portrait. Present only on the model listed first in a unit's `models`. |

Every vertex of every primitive in a LOD glb carries a float attribute `_VID` (loaded by three.js as `_vid`). It holds that vertex's row index into the LOD's VAT, and it is unique across the whole LOD, not per primitive.

## VAT layout

For LOD `n` with `vertexCount` vertices and `texWidth` from `meta.json`:

- `rowsPerFrame = ceil(vertexCount / texWidth)`
- Texel for vertex `vid` in frame `f` sits at column `vid % texWidth`, row `f * rowsPerFrame + floor(vid / texWidth)`.
- Texture height is `frameCount * rowsPerFrame`.
- Positions are absolute model-space positions, not offsets from the rest pose.

## meta.json

```json
{
  "id": "rome_hastati",
  "fps": 30,
  "frameCount": 212,
  "height": 1.85,
  "radius": 0.6,
  "clips": {
    "idle":   { "start": 0,   "frames": 60, "loop": true },
    "walk":   { "start": 60,  "frames": 32, "loop": true },
    "run":    { "start": 92,  "frames": 20, "loop": true },
    "attack": { "start": 112, "frames": 36, "loop": true },
    "throw":  { "start": 148, "frames": 30, "loop": false },
    "die":    { "start": 178, "frames": 34, "loop": false }
  },
  "lods": [
    { "file": "lod0", "vertexCount": 5800, "triangles": 7400, "texWidth": 2048 },
    { "file": "lod1", "vertexCount": 900,  "triangles": 1100, "texWidth": 1024 },
    { "file": "lod2", "vertexCount": 260,  "triangles": 300,  "texWidth": 512 }
  ]
}
```

Clip names map to the simulation's `Anim` ids: Idle, Walk, Run, Attack, Throw, Die. `Dead` is the last frame of `die`.
Models without a missile weapon may omit `throw`. The renderer falls back to `attack`.
Mounts (`horse`) use the same clip names. Their `attack` is a rear or kick.

## Budgets

- LOD0: at most 8,000 triangles per soldier including kit. Used within about 30 m of the camera.
- LOD1: at most 1,200 triangles. Used from about 30 m to 90 m.
- LOD2: at most 350 triangles, silhouette only (body, head, helmet, shield, weapon). Used beyond about 90 m and for most of a 6,000-man battle at the default camera. It must keep the unit's colours and silhouette readable.
- `frameCount * rowsPerFrame` at most 4096 rows.
