"""Horse clips (same names and lengths as the riders') and the saddle motion riders inherit."""
import math
from mathutils import Matrix, Vector
from .rig import Pose, LEFT, UP, FWD, fk
from .anim import FRAMES, ease, track

# Clip lengths are shared with rider clips so a rider and his horse started together stay in step.
HORSE_FRAMES = dict(FRAMES)
HORSE_FRAMES.pop('throw')


def _bend(p, bone, ang, axis=LEFT):
    p.bends.setdefault(bone, []).append((axis, ang))


def _front(p, s, q, beta, amp, lift):
    if q < beta:
        u = q / beta
        swing = -amp + 2 * amp * u
        flex = 0.0
        heel = 0.25 * max(0.0, (u - 0.6) / 0.4)
    else:
        u = (q - beta) / (1 - beta)
        swing = amp - 2 * amp * ease(u)
        flex = math.sin(math.pi * u) ** 1.2 * lift
        heel = 0.25 * (1 - u)
    _bend(p, f'scap_{s}', swing * 0.6)
    _bend(p, f'humerus_{s}', swing * 0.4 - 0.45 * flex)
    _bend(p, f'fore_{s}', -0.25 * flex)
    _bend(p, f'fcannon_{s}', 1.5 * flex)
    _bend(p, f'fpastern_{s}', heel + 0.6 * flex)


def _hind(p, s, q, beta, amp, lift):
    if q < beta:
        u = q / beta
        swing = -amp + 2 * amp * u
        flex = 0.0
        heel = 0.2 * max(0.0, (u - 0.6) / 0.4)
    else:
        u = (q - beta) / (1 - beta)
        swing = amp - 2 * amp * ease(u)
        flex = math.sin(math.pi * u) ** 1.2 * lift
        heel = 0.2 * (1 - u)
    _bend(p, f'femur_{s}', swing - 0.35 * flex)
    _bend(p, f'tibia_{s}', 0.5 * flex)
    _bend(p, f'hcannon_{s}', -0.8 * flex)
    _bend(p, f'hpastern_{s}', heel + 0.7 * flex)


def _gait(p, ph, offsets, beta, amp, lift):
    for leg, off in offsets.items():
        q = (ph + off) % 1.0
        kind, s = leg.split('_')
        (_front if kind == 'f' else _hind)(p, s, q, beta, amp, lift)


def idle(i):
    t = i / HORSE_FRAMES['idle']
    p = Pose()
    br = math.sin(2 * math.pi * t)
    p.G = Matrix.Translation((0, 0, 0.004 * br))
    _bend(p, 'neck1', 0.12 + 0.1 * track([(0, 0), (0.3, 1), (0.55, 1), (0.8, 0), (1, 0)], t))
    _bend(p, 'head', -0.1 * track([(0, 0), (0.3, 1), (0.55, 1), (0.8, 0), (1, 0)], t))
    _bend(p, 'head', 0.08 * math.sin(4 * math.pi * t), UP)
    for k, b in enumerate(('tail1', 'tail2', 'tail3')):
        _bend(p, b, 0.25 * math.sin(2 * math.pi * (2 * t) - k * 0.8) * track([(0, 0), (0.4, 0), (0.5, 1), (0.9, 1), (1, 0)], t), UP)
    _bend(p, 'hpastern_r', 0.25 * track([(0, 0), (0.2, 1), (0.6, 1), (0.8, 0), (1, 0)], t))
    _bend(p, 'hcannon_r', -0.1 * track([(0, 0), (0.2, 1), (0.6, 1), (0.8, 0), (1, 0)], t))
    return p


def walk(i):
    """The sim's cavalry 'walk' is 3.2 m/s: a working trot, diagonal pairs."""
    t = i / HORSE_FRAMES['walk']
    p = Pose()
    p.G = Matrix.Translation((0, 0, -0.025 * math.cos(4 * math.pi * t)))
    _gait(p, t, {'f_l': 0.0, 'h_r': 0.0, 'f_r': 0.5, 'h_l': 0.5}, 0.45, 0.32, 1.0)
    _bend(p, 'neck1', 0.05 + 0.04 * math.cos(4 * math.pi * t))
    for k, b in enumerate(('tail1', 'tail2', 'tail3')):
        _bend(p, b, -0.15 - 0.05 * math.cos(4 * math.pi * t - k))
    return p


def run(i):
    """Rotary gallop at 9.5 m/s."""
    t = i / HORSE_FRAMES['run']
    ph = 2 * math.pi * t
    p = Pose()
    pitch = 0.07 * math.sin(ph)
    p.G = Matrix.Translation((0, 0, 0.05 * math.sin(ph - 0.8) - 0.02)) @ Matrix.Rotation(pitch, 4, LEFT)
    _gait(p, t, {'h_l': 0.0, 'h_r': 0.1, 'f_r': 0.38, 'f_l': 0.48}, 0.32, 0.62, 1.3)
    _bend(p, 'neck1', 0.15 - 0.12 * math.sin(ph))
    _bend(p, 'head', 0.1 + 0.05 * math.sin(ph))
    for k, b in enumerate(('tail1', 'tail2', 'tail3')):
        _bend(p, b, -0.5 + 0.1 * math.sin(ph - k))
    return p


def attack(i):
    """Rear and strike with the forelegs, then come down."""
    t = i / HORSE_FRAMES['attack']
    p = Pose()
    up = track([(0, 0), (0.3, 1), (0.6, 1), (0.85, 0), (1, 0)], t)
    pivot = Vector((0, 0.52, 0.0))
    p.G = Matrix.Translation(pivot) @ Matrix.Rotation(-0.62 * up, 4, LEFT) @ Matrix.Translation(-pivot)
    paw = math.sin(2 * math.pi * 3 * t) * up
    for s, off in (('l', 0.0), ('r', 0.6)):
        _bend(p, f'humerus_{s}', -0.9 * up - 0.3 * math.sin(2 * math.pi * 3 * t + off) * up)
        _bend(p, f'fcannon_{s}', 1.5 * up + 0.3 * paw)
        _bend(p, f'fpastern_{s}', 0.5 * up)
        _bend(p, f'femur_{s}', 0.45 * up)
        _bend(p, f'tibia_{s}', 0.3 * up)
        _bend(p, f'hcannon_{s}', -0.2 * up)
    _bend(p, 'neck1', 0.35 * up)
    _bend(p, 'head', -0.3 * up)
    for b in ('tail1', 'tail2', 'tail3'):
        _bend(p, b, 0.3 * up)
    return p


def die(i):
    t = i / (HORSE_FRAMES['die'] - 1)
    p = Pose()
    kneel = track([(0, 0), (0.3, 1), (1, 1)], t)
    roll = track([(0, 0), (0.3, 0), (0.72, 1), (0.8, 0.94), (0.88, 1), (1, 1)], t)
    drop = Matrix.Translation((0, 0, -0.32 * kneel)) @ Matrix.Rotation(0.12 * kneel * (1 - roll), 4, LEFT)
    pivot = Vector((-0.27, 0, 0.0))
    R = Matrix.Translation(pivot) @ Matrix.Rotation(-math.pi / 2 * roll, 4, 'Y') @ Matrix.Translation(-pivot)
    p.G = R @ Matrix.Translation((0, 0, 0.32 * kneel * roll)) @ drop
    for s in 'lr':
        _bend(p, f'fcannon_{s}', 1.6 * kneel * (1 - 0.6 * roll))
        _bend(p, f'humerus_{s}', -0.3 * kneel)
        _bend(p, f'femur_{s}', -0.5 * kneel * (1 - 0.5 * roll))
        _bend(p, f'tibia_{s}', 0.6 * kneel * (1 - 0.5 * roll))
        _bend(p, f'hcannon_{s}', -0.6 * kneel * (1 - 0.5 * roll))
    _bend(p, 'neck1', -0.3 * roll + 0.2 * kneel * (1 - roll))
    _bend(p, 'head', -0.2 * roll)
    return p


def clips(sk):
    return [('idle', HORSE_FRAMES['idle'], True, idle), ('walk', HORSE_FRAMES['walk'], True, walk),
            ('run', HORSE_FRAMES['run'], True, run), ('attack', HORSE_FRAMES['attack'], True, attack),
            ('die', HORSE_FRAMES['die'], False, die)]


POSES = {'idle': idle, 'walk': walk, 'run': run, 'attack': attack}


def saddle(sk, clip, i):
    """Armature-space transform of the horse's back (chest bone) relative to rest, for the rider."""
    m = fk(sk, POSES[clip](i))
    return m['chest'] @ sk.rest_inv['chest']
