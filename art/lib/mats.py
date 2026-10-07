"""Source materials for the high-quality build scene (cards) and the atlas bake.

Every material is a Principled BSDF with optional procedural detail. `metal` is also stored as a
custom property so the bake can read it without walking node trees.
"""
import bpy
import numpy as np

_cache = {}


def _principled(m):
    return m.node_tree.nodes['Principled BSDF']


def _bump(m, scale, strength, kind='noise', detail=8.0):
    nt = m.node_tree; n = nt.nodes; l = nt.links
    tc = n.new('ShaderNodeTexCoord')
    if kind == 'rings':
        t = n.new('ShaderNodeTexVoronoi'); t.inputs['Scale'].default_value = scale
        r = n.new('ShaderNodeMath'); r.operation = 'PINGPONG'; r.inputs[1].default_value = 0.35
        l.new(t.outputs['Distance'], r.inputs[0]); out = r.outputs[0]
    elif kind == 'wave':
        t = n.new('ShaderNodeTexWave'); t.inputs['Scale'].default_value = scale; out = t.outputs['Fac']
    else:
        t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale
        t.inputs['Detail'].default_value = detail; out = t.outputs['Fac']
    l.new(tc.outputs['Object'], t.inputs['Vector'])
    b = n.new('ShaderNodeBump'); b.inputs['Strength'].default_value = strength
    l.new(out, b.inputs['Height']); l.new(b.outputs['Normal'], _principled(m).inputs['Normal'])


def _color_input(m):
    """Socket feeding Base Color: returns (node_tree, from_socket or None)."""
    b = _principled(m)
    s = b.inputs['Base Color']
    return s.links[0].from_socket if s.is_linked else None


def _grime(m, amount, scale):
    nt = m.node_tree; n = nt.nodes; l = nt.links
    b = _principled(m)
    src = _color_input(m)
    tc = n.new('ShaderNodeTexCoord')
    t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale; t.inputs['Detail'].default_value = 10
    l.new(tc.outputs['Object'], t.inputs['Vector'])
    ramp = n.new('ShaderNodeMapRange')
    ramp.inputs['From Min'].default_value = 0.35; ramp.inputs['From Max'].default_value = 0.65
    ramp.inputs['To Min'].default_value = 1 - amount; ramp.inputs['To Max'].default_value = 1.0
    l.new(t.outputs['Fac'], ramp.inputs['Value'])
    mix = n.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
    mix.inputs['Factor'].default_value = 1.0
    if src is not None:
        l.new(src, mix.inputs['A'])
    else:
        mix.inputs['A'].default_value = b.inputs['Base Color'].default_value
    l.new(ramp.outputs['Result'], mix.inputs['B'])
    l.new(mix.outputs['Result'], b.inputs['Base Color'])


class _NT:
    """Small node-graph helper: every method returns an output socket."""

    def __init__(self, m):
        self.nt = m.node_tree; self.n = self.nt.nodes; self.l = self.nt.links
        self.b = _principled(m)
        tc = self.n.new('ShaderNodeTexCoord')
        self.obj = tc.outputs['Object']

    def link(self, a, sock):
        if isinstance(a, (int, float)):
            sock.default_value = a
        elif isinstance(a, tuple):
            sock.default_value = (*a, 1) if len(a) == 3 else a
        else:
            self.l.new(a, sock)

    def math(self, op, a, b=0.0, clamp=False):
        m = self.n.new('ShaderNodeMath'); m.operation = op; m.use_clamp = clamp
        self.link(a, m.inputs[0]); self.link(b, m.inputs[1])
        return m.outputs[0]

    def smooth(self, x, lo, hi):
        r = self.n.new('ShaderNodeMapRange'); r.interpolation_type = 'SMOOTHSTEP'
        self.link(x, r.inputs['Value']); r.inputs['From Min'].default_value = lo; r.inputs['From Max'].default_value = hi
        return r.outputs['Result']

    def scaled(self, sx, sy, sz):
        mp = self.n.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (sx, sy, sz)
        self.l.new(self.obj, mp.inputs['Vector'])
        return mp.outputs['Vector']

    def noise(self, scale, detail=4.0, vec=None):
        t = self.n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale; t.inputs['Detail'].default_value = detail
        self.l.new(vec or self.obj, t.inputs['Vector'])
        return t.outputs['Fac']

    def voronoi(self, scale, out='Distance', vec=None):
        t = self.n.new('ShaderNodeTexVoronoi'); t.inputs['Scale'].default_value = scale
        self.l.new(vec or self.obj, t.inputs['Vector'])
        return t.outputs[out]

    def height(self):
        s = self.n.new('ShaderNodeSeparateXYZ'); self.l.new(self.obj, s.inputs[0])
        return s.outputs['Z']

    def mix(self, a, b, fac, blend='MIX'):
        x = self.n.new('ShaderNodeMix'); x.data_type = 'RGBA'; x.blend_type = blend
        self.link(fac, x.inputs['Factor']); self.link(a, x.inputs['A']); self.link(b, x.inputs['B'])
        return x.outputs['Result']

    def color(self):
        s = self.b.inputs['Base Color']
        return s.links[0].from_socket if s.is_linked else tuple(s.default_value)

    def rough(self):
        s = self.b.inputs['Roughness']
        return s.links[0].from_socket if s.is_linked else s.default_value

    def set(self, color=None, rough=None):
        if color is not None:
            self.link(color, self.b.inputs['Base Color'])
        if rough is not None:
            self.link(rough, self.b.inputs['Roughness'])


def _detail(m, kind):
    """Surface detail that survives the bake into baseColor/roughness (no normal maps reach the game)."""
    g = _NT(m)
    col, rough = g.color(), g.rough()
    if kind == 'mail':
        f1 = g.voronoi(70)
        gap = g.smooth(g.math('ABSOLUTE', g.math('SUBTRACT', f1, 0.3)), 0.12, 0.2)   # 1 between rings and in the holes
        hole = g.smooth(f1, 0.14, 0.08)
        dark = g.math('MAXIMUM', g.math('MULTIPLY', gap, 0.6), hole)
        col = g.mix(col, g.math('SUBTRACT', 1.2, g.math('MULTIPLY', dark, 0.85)), 1.0, 'MULTIPLY')
        rough = g.math('ADD', 0.32, g.math('MULTIPLY', dark, 0.5))
        rust = g.smooth(g.noise(7, 6), 0.58, 0.72)
        col = g.mix(col, (0.2, 0.09, 0.04), g.math('MULTIPLY', rust, 0.7))
        rough = g.math('MAXIMUM', rough, g.math('MULTIPLY', rust, 0.9))
    elif kind in ('bronze', 'iron'):
        dimple = g.voronoi(42)
        col = g.mix(col, g.math('ADD', 0.82, g.math('MULTIPLY', dimple, 0.3)), 1.0, 'MULTIPLY')
        scratch = g.smooth(g.noise(28, 2, g.scaled(1, 1, 14)), 0.6, 0.66)
        col = g.mix(col, (1.4, 1.35, 1.25), g.math('MULTIPLY', scratch, 0.5), 'MULTIPLY')
        base_r = rough if not isinstance(rough, float) else rough
        rough = g.math('SUBTRACT', g.math('ADD', base_r, g.math('MULTIPLY', g.math('SUBTRACT', 1.0, dimple), 0.18)),
                       g.math('MULTIPLY', scratch, 0.15))
        stain = g.smooth(g.noise(5, 5), 0.6, 0.72)
        tint = (0.16, 0.17, 0.11) if kind == 'bronze' else (0.22, 0.09, 0.035)
        col = g.mix(col, tint, g.math('MULTIPLY', stain, 0.35 if kind == 'bronze' else 0.6))
        rough = g.math('ADD', rough, g.math('MULTIPLY', stain, 0.3), clamp=True)
    elif kind == 'cloth':
        z = g.height()
        low = g.smooth(z, 0.8, 0.15)
        mud = g.math('MULTIPLY', low, g.smooth(g.noise(9, 6), 0.3, 0.7))
        col = g.mix(col, (0.10, 0.075, 0.05), g.math('MULTIPLY', mud, 0.75))
        cells = g.voronoi(11, 'Color', g.scaled(1, 1, 0.7))
        sep = g.n.new('ShaderNodeSeparateColor'); g.l.new(cells, sep.inputs[0])
        pick = g.smooth(sep.outputs['Red'], 0.82, 0.86)
        spot = g.smooth(g.math('ADD', g.voronoi(11, 'Distance', g.scaled(1, 1, 0.7)), g.math('MULTIPLY', g.noise(60, 3), 0.08)), 0.2, 0.12)
        band = g.math('MULTIPLY', g.smooth(z, 0.3, 0.5), g.smooth(z, 1.35, 1.15))
        blood = g.math('MULTIPLY', g.math('MULTIPLY', pick, spot), band)
        col = g.mix(col, (0.09, 0.008, 0.006), g.math('MULTIPLY', blood, 0.85))
        rough = g.math('SUBTRACT', rough, g.math('MULTIPLY', blood, 0.35))
        wear = g.smooth(g.noise(140, 2), 0.55, 0.75)
        col = g.mix(col, (1.18, 1.15, 1.1), g.math('MULTIPLY', wear, 0.35), 'MULTIPLY')
    elif kind == 'leather':
        var = g.noise(18, 6)
        col = g.mix(col, g.math('ADD', 0.75, g.math('MULTIPLY', var, 0.5)), 1.0, 'MULTIPLY')
        scuff = g.smooth(g.noise(35, 3, g.scaled(1, 1, 6)), 0.62, 0.7)
        col = g.mix(col, (1.6, 1.45, 1.3), g.math('MULTIPLY', scuff, 0.4), 'MULTIPLY')
        rough = g.math('ADD', rough, g.math('MULTIPLY', scuff, 0.2), clamp=True)
    elif kind == 'paint':
        chips = g.smooth(g.noise(45, 4), 0.66, 0.72)
        col = g.mix(col, (0.22, 0.15, 0.09), g.math('MULTIPLY', chips, 0.5))
        rough = g.math('ADD', rough, g.math('MULTIPLY', chips, 0.2), clamp=True)
        z = g.height()
        col = g.mix(col, (0.12, 0.09, 0.06), g.math('MULTIPLY', g.smooth(z, 0.6, 0.1), 0.45))
    else:
        raise ValueError(kind)
    g.set(col, rough)


def add_cavity(m, strength=0.45):
    """Darken creases (Cycles pointiness) in base colour before the bake."""
    if 'Principled BSDF' not in m.node_tree.nodes or m.get('_cavity'):
        return
    g = _NT(m)
    geo = g.n.new('ShaderNodeNewGeometry')
    cav = g.smooth(geo.outputs['Pointiness'], 0.44, 0.52)
    g.set(color=g.mix(g.color(), g.math('ADD', 1 - strength, g.math('MULTIPLY', cav, strength)), 1.0, 'MULTIPLY'))
    m['_cavity'] = 1


def image(name, rgb):
    """rgb: HxWx3 float array in linear-ish display space, row 0 = top."""
    H, W = rgb.shape[:2]
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    im = bpy.data.images.new(name, W, H, alpha=True)
    px = np.ones((H, W, 4), np.float32); px[..., :3] = np.clip(rgb, 0, 1)
    im.pixels.foreach_set(px[::-1].ravel()); im.pack()
    return im


def material(name, color=(0.5, 0.5, 0.5), rough=0.6, metal=0.0, sheen=0.0, bump=None, grime=None,
             tex=None, plaid=None, detail=None):
    """bump: (scale, strength, kind); grime: (amount, scale); tex: bpy image on the 'UVMap' layer;
    plaid: (colorA, colorB, colorC, period_m) object-space check for Gaulish cloth."""
    key = name
    if key in _cache:
        return _cache[key]
    m = bpy.data.materials.new(name)
    if hasattr(m, 'use_nodes') and not m.use_nodes:
        m.use_nodes = True
    b = _principled(m)
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if sheen:
        b.inputs['Sheen Weight'].default_value = sheen
    nt = m.node_tree; n = nt.nodes; l = nt.links
    if tex is not None:
        t = n.new('ShaderNodeTexImage'); t.image = tex
        uvn = n.new('ShaderNodeUVMap'); uvn.uv_map = 'UVMap'
        l.new(uvn.outputs['UV'], t.inputs['Vector'])
        l.new(t.outputs['Color'], b.inputs['Base Color'])
    if plaid is not None:
        ca, cb, cc, period = plaid
        tc = n.new('ShaderNodeTexCoord'); sep = n.new('ShaderNodeSeparateXYZ')
        l.new(tc.outputs['Object'], sep.inputs[0])

        def stripe(sock, width):
            mul = n.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = 1.0 / period
            l.new(sock, mul.inputs[0])
            fr = n.new('ShaderNodeMath'); fr.operation = 'FRACT'; l.new(mul.outputs[0], fr.inputs[0])
            lt = n.new('ShaderNodeMath'); lt.operation = 'LESS_THAN'; lt.inputs[1].default_value = width
            l.new(fr.outputs[0], lt.inputs[0])
            return lt.outputs[0]
        # Diagonal-free twill check: broad bands on X and Z, thin accent lines offset by half a period.
        sx, sz = stripe(sep.outputs['X'], 0.5), stripe(sep.outputs['Z'], 0.5)
        add = n.new('ShaderNodeMath'); add.operation = 'ADD'; l.new(sx, add.inputs[0]); l.new(sz, add.inputs[1])
        half = n.new('ShaderNodeMath'); half.operation = 'MULTIPLY'; half.inputs[1].default_value = 0.5
        l.new(add.outputs[0], half.inputs[0])
        mix = n.new('ShaderNodeMix'); mix.data_type = 'RGBA'
        mix.inputs['A'].default_value = (*ca, 1); mix.inputs['B'].default_value = (*cb, 1)
        l.new(half.outputs[0], mix.inputs['Factor'])
        offx = n.new('ShaderNodeMath'); offx.operation = 'ADD'; offx.inputs[1].default_value = period * 0.43
        l.new(sep.outputs['X'], offx.inputs[0])
        offz = n.new('ShaderNodeMath'); offz.operation = 'ADD'; offz.inputs[1].default_value = period * 0.43
        l.new(sep.outputs['Z'], offz.inputs[0])
        tx, tz = stripe(offx.outputs[0], 0.08), stripe(offz.outputs[0], 0.08)
        mx = n.new('ShaderNodeMath'); mx.operation = 'MAXIMUM'; l.new(tx, mx.inputs[0]); l.new(tz, mx.inputs[1])
        mix2 = n.new('ShaderNodeMix'); mix2.data_type = 'RGBA'
        l.new(mix.outputs['Result'], mix2.inputs['A']); mix2.inputs['B'].default_value = (*cc, 1)
        l.new(mx.outputs[0], mix2.inputs['Factor'])
        l.new(mix2.outputs['Result'], b.inputs['Base Color'])
    if bump:
        _bump(m, *bump)
    if detail:
        _detail(m, detail)
    if grime:
        _grime(m, *grime)
    m['bake_metal'] = float(metal)
    _cache[key] = m
    return m


def reset():
    _cache.clear()


# Palette shared by the model table. Colours are linear-space albedo.
def _kw(color, rough=0.6, metal=0.0, **kw):
    return dict(color=color, rough=rough, metal=metal, **kw)


PALETTE = {
    'tunic_red': _kw((0.30, 0.022, 0.018), 0.95, sheen=0.5, bump=(900, 0.15, 'wave'), grime=(0.45, 6), detail='cloth'),
    'tunic_white': _kw((0.72, 0.67, 0.56), 0.95, sheen=0.5, bump=(900, 0.15, 'wave'), grime=(0.2, 6), detail='cloth'),
    'tunic_brown': _kw((0.20, 0.12, 0.06), 0.95, sheen=0.4, bump=(900, 0.15, 'wave'), grime=(0.4, 6), detail='cloth'),
    'tunic_green': _kw((0.10, 0.19, 0.07), 0.95, sheen=0.4, bump=(900, 0.15, 'wave'), grime=(0.4, 6), detail='cloth'),
    'tunic_blue': _kw((0.04, 0.07, 0.17), 0.95, sheen=0.4, bump=(900, 0.15, 'wave'), grime=(0.4, 6), detail='cloth'),
    'tunic_ochre': _kw((0.40, 0.25, 0.06), 0.95, sheen=0.4, bump=(900, 0.15, 'wave'), grime=(0.4, 6), detail='cloth'),
    'cloak_red': _kw((0.36, 0.02, 0.02), 0.9, sheen=0.6, bump=(400, 0.12, 'wave'), grime=(0.35, 5), detail='cloth'),
    'cloak_blue': _kw((0.05, 0.08, 0.22), 0.9, sheen=0.6, bump=(400, 0.12, 'wave'), grime=(0.35, 5), detail='cloth'),
    'mail': _kw((0.46, 0.45, 0.43), 0.5, 0.8, bump=(140, 0.9, 'rings'), grime=(0.35, 160), detail='mail'),
    'bronze': _kw((0.78, 0.50, 0.24), 0.30, 1.0, bump=(40, 0.12), grime=(0.45, 14), detail='bronze'),
    'iron': _kw((0.42, 0.41, 0.40), 0.40, 1.0, bump=(80, 0.15), grime=(0.5, 20), detail='iron'),
    'steel': _kw((0.62, 0.62, 0.62), 0.25, 1.0, grime=(0.3, 20)),
    'gold': _kw((0.90, 0.66, 0.22), 0.25, 1.0, grime=(0.2, 20), detail='bronze'),
    'leather': _kw((0.15, 0.075, 0.04), 0.65, bump=(120, 0.25), grime=(0.4, 8), detail='leather'),
    'leather_light': _kw((0.32, 0.18, 0.08), 0.65, bump=(120, 0.25), grime=(0.35, 8), detail='leather'),
    'wood': _kw((0.36, 0.22, 0.11), 0.6, bump=(300, 0.1, 'wave')),
    'wood_dark': _kw((0.17, 0.10, 0.05), 0.55, bump=(300, 0.1, 'wave')),
    'hair_dark': _kw((0.045, 0.032, 0.022), 0.8, bump=(900, 0.6)),
    'hair_brown': _kw((0.14, 0.07, 0.03), 0.8, bump=(900, 0.6)),
    'hair_blond': _kw((0.42, 0.26, 0.10), 0.75, bump=(900, 0.6)),
    'hair_red': _kw((0.30, 0.09, 0.03), 0.75, bump=(900, 0.6)),
    'feather_black': _kw((0.03, 0.025, 0.02), 0.7, sheen=0.8),
    'feather_red': _kw((0.45, 0.02, 0.02), 0.7, sheen=0.8),
    'horsehair_red': _kw((0.40, 0.025, 0.02), 0.8, bump=(900, 0.5, 'wave')),
    'horsehair_black': _kw((0.03, 0.025, 0.02), 0.8, bump=(900, 0.5, 'wave')),
    'fur_wolf': _kw((0.30, 0.25, 0.19), 0.95, bump=(500, 0.8), grime=(0.3, 60)),
    'linen': _kw((0.62, 0.56, 0.45), 0.9, bump=(600, 0.1, 'wave'), grime=(0.3, 6), detail='cloth'),
    'string': _kw((0.55, 0.48, 0.36), 0.9),
    'stone': _kw((0.35, 0.33, 0.30), 0.9),
}


def get(name):
    return material(name, **PALETTE[name])
