"""Clip authoring. A clip is (name, frames, loop, fn) with fn(frame) -> rig.Pose.

Poses are assembled from three layers: legs/pelvis (stance, gait, saddle), torso (lean, twist) and the
style's arm choreography expressed as hand grips (position + weapon direction + palm direction) in the
chest's rest space, so weapons follow the torso. Keyframe tracks interpolate with cosine easing.
"""
import math
from mathutils import Vector, Matrix
from .rig import Pose, Grip, V, UP, FWD, LEFT
from .body import fist

FPS = 30
FRAMES = {'idle': 60, 'walk': 32, 'run': 20, 'attack': 36, 'throw': 30, 'die': 40}
# Speeds the simulation moves units at (src/sim/units.ts INF/LIGHT/CAV); strides match them so feet do not skate.
SPEED = {'infantry': (1.5, 4.4), 'light': (1.6, 5.0)}


def ease(u):
    return 0.5 - 0.5 * math.cos(math.pi * max(0.0, min(1.0, u)))


def _lerp(a, b, u):
    if isinstance(a, Grip):
        return Grip(a.pos.lerp(b.pos, u), a.shaft.lerp(b.shaft, u).normalized(), a.palm.lerp(b.palm, u).normalized(), a.space)
    return a + (b - a) * u


def track(keys, t):
    """keys: [(t, value)] sorted by t in [0,1]; value: float, Vector or Grip."""
    if t <= keys[0][0]:
        return keys[0][1]
    for (t0, a), (t1, b) in zip(keys[:-1], keys[1:]):
        if t <= t1:
            return _lerp(a, b, ease((t - t0) / (t1 - t0)))
    return keys[-1][1]


def G(pos, shaft, palm):
    return Grip(V(*pos), V(*shaft).normalized(), V(*palm).normalized())


class Body:
    """Rest measurements the clips need, taken from the skeleton."""

    def __init__(self, sk):
        self.sk = sk
        self.hip0 = sk.head('pelvis')
        self.ankle = {s: sk.rest['calf_' + s] @ Vector((0, sk.length['calf_' + s], 0)) for s in 'lr'}
        self.foot = {s: sk.rest['foot_' + s].to_3x3().col[1].normalized() for s in 'lr'}
        self.ball = {s: sk.rest['ball_' + s].to_3x3().col[1].normalized() for s in 'lr'}
        self.foot_len = sk.length['foot_l']
        self.leg = sk.length['thigh_l'] + sk.length['calf_l']
        self.neck = sk.rest['neck_01'].to_3x3().col[1].normalized()
        self.head = sk.rest['head'].to_3x3().col[1].normalized()


# ---------------------------------------------------------------- layers

def torso(pose, lean=0.0, twist=0.0, side=0.0, hip_twist=0.0):
    """lean > 0 bends forward, twist > 0 turns the chest to the character's left, side > 0 tilts left."""
    for b, w in (('spine_01', 0.3), ('spine_02', 0.3), ('spine_03', 0.4)):
        pose.bends.setdefault(b, []).extend([(LEFT, lean * w), (UP, twist * w), (FWD, -side * w)])
    if hip_twist:
        pose.bends.setdefault('pelvis', []).append((UP, hip_twist))


def head_level(pose, b, look=0.0):
    pose.dirs['neck_01'] = b.neck
    pose.dirs['head'] = (Matrix.Rotation(look, 3, UP) @ b.head)
    pose.twist['head'] = (Vector((1, 0, 0)), Matrix.Rotation(look, 3, UP) @ LEFT)


def foot_flat(pose, b, s, pitch=0.0, toe=0.0):
    pose.dirs['foot_' + s] = Matrix.Rotation(pitch, 3, LEFT) @ b.foot[s]
    pose.dirs['ball_' + s] = Matrix.Rotation(toe, 3, LEFT) @ b.ball[s]


def stance(pose, b, crouch=0.05, depth=0.13, width=0.0, lead='l', hip=Vector((0, 0, 0))):
    for s in 'lr':
        sg = 1 if s == 'l' else -1
        f = depth if s == lead else -depth
        pose.legs[s] = (b.ankle[s] + V(f, sg * width, 0), V(1, sg * 0.15, 0))
        foot_flat(pose, b, s)
    pose.hip = V(0, 0, -crouch) + hip


def gait(pose, b, p, speed, period, beta, lift, crouch, bob, sway=0.02):
    """Treadmill gait: stance foot slides back at `speed`; p in [0,1) is the cycle phase."""
    stride = speed * period / FPS
    S = stride * beta                      # distance a planted foot travels under the body
    for s, off in (('l', 0.0), ('r', 0.5)):
        q = (p + off) % 1.0
        sg = 1 if s == 'l' else -1
        if q < beta:
            u = q / beta
            f = S / 2 - S * u
            up = 0.0
            pitch = 0.6 * max(0.0, (u - 0.7) / 0.3) ** 2          # heel rises before toe-off
            up += b.foot_len * 0.5 * math.sin(pitch)
            toe = -pitch
        else:
            u = (q - beta) / (1 - beta)
            f = -S / 2 + S * ease(u)
            up = lift * math.sin(math.pi * u ** 0.75) + 0.02 * (1 - u)
            pitch = 0.6 * (1 - u) - 0.25 * math.sin(math.pi * min(1.0, u * 1.3))
            toe = 0.0
        pose.legs[s] = (b.ankle[s] + V(f, sg * 0.01, up), V(1, sg * 0.12, 0))
        foot_flat(pose, b, s, pitch, toe)
    ph = 2 * math.pi * p
    pose.hip = V(0, sway * math.sin(ph), -crouch - bob * 0.5 * (1 + math.cos(2 * ph)))
    pose.bends.setdefault('pelvis', []).append((UP, 0.12 * math.sin(ph)))
    return ph


def free_arm(pose, s, swing=0.0, out=0.15, bend=0.35):
    sg = 1 if s == 'l' else -1
    up = V(swing, sg * out, -1).normalized()
    fore = Matrix.Rotation(-(bend + max(0.0, swing) * 0.8), 3, LEFT) @ up
    pose.dirs['upperarm_' + s] = up
    pose.dirs['lowerarm_' + s] = fore
    pose.dirs['hand_' + s] = fore


NOT_FLESH = ('wpn_', 'nock', 'arrow', 'index', 'middle', 'ring', 'pinky', 'thumb', 'Root')


def settle(sk, pose, floor, snap):
    """Keep a falling body on the ground: lift it if any body bone dips below `floor` (bones sit inside the
    flesh), and with snap in [0,1] also pull it down onto the ground at the end of a death."""
    from .rig import fk
    m = fk(sk, pose)
    low = min(min((m[n] @ Vector((0, 0, 0))).z, (m[n] @ Vector((0, sk.length[n], 0))).z)
              for n in sk.names if not n.startswith(NOT_FLESH))
    d = max(0.0, floor - low) + snap * min(0.0, floor - low)
    pose.G = Matrix.Translation((0, 0, d)) @ pose.G
    return pose


# ---------------------------------------------------------------- weapon styles
# Grip tuples are G((fwd, left, up), shaft, palm). Shaft = the direction out of the thumb side of the fist,
# which is where spear heads, sword blades and javelin points are authored.

SHIELD_L = G((0.36, 0.16, 1.02), (0, -1, 0), (0, 0, -1))
SHIELD_L_SMALL = G((0.32, 0.18, 1.05), (0, -1, 0.1), (0, 0, -1))
SHIELD_POLE = V(-0.3, 1, -0.6)
ARM_POLE_R = V(-0.3, -1, -1)
STRIKE_POLE_R = V(-0.6, -1, 0.2)


class Style:
    """Arm choreography for one weapon set. Subclasses fill grips per clip; defaults keep hands still."""
    shield = SHIELD_L
    missile = False
    hide_main_when_throwing = True

    def __init__(self, b):
        self.b = b

    def left(self, clip, t):
        return (self.shield, SHIELD_POLE) if self.shield is not None else None

    def right(self, clip, t):
        raise NotImplementedError

    def extra(self, pose, clip, t):
        """Scales/places of prop bones. Default: main weapon visible, missile bone hidden."""
        pose.scale['wpn_r2'] = 0.0

    def torso(self, clip, t):
        return dict()


class SwordShield(Style):
    """Roman gladius: thrust over the shield rim. Gaulish long sword: overhead cut."""

    def __init__(self, b, cut=False, missile=False):
        super().__init__(b)
        self.cut = cut
        self.missile = missile
        self.ready = G((0.26, -0.3, 1.0), (1, -0.2, 0.35), (0, 1, 0)) if not cut else G((0.26, -0.26, 1.02), (0.7, 0, 1), (0, 1, 0))

    def right(self, clip, t):
        r = self.ready
        if clip == 'attack':
            if not self.cut:
                keys = [(0.0, G((0.25, -0.24, 1.12), (1, 0, 0.2), (0, 1, 0))),
                        (0.22, G((-0.02, -0.3, 1.18), (1, 0.05, 0.12), (0, 1, 0.2))),
                        (0.36, G((0.62, -0.1, 1.24), (1, 0.12, 0.02), (0, 1, 0.2))),
                        (0.48, G((0.58, -0.12, 1.2), (1, 0.1, 0.0), (0, 1, 0.2))),
                        (0.75, G((0.3, -0.24, 1.12), (1, 0, 0.15), (0, 1, 0))),
                        (1.0, G((0.25, -0.24, 1.12), (1, 0, 0.2), (0, 1, 0)))]
            else:
                keys = [(0.0, G((0.26, -0.26, 1.08), (0.7, 0, 1), (0, 1, 0))),
                        (0.28, G((-0.05, -0.25, 1.68), (-0.7, -0.1, 0.6), (0, 1, 0))),
                        (0.42, G((0.5, -0.02, 1.3), (0.7, 0.3, -0.4), (0, 1, 0.3))),
                        (0.52, G((0.38, 0.18, 0.85), (0.2, 0.6, -0.8), (0, 1, 0.6))),
                        (0.78, G((0.26, -0.26, 1.02), (0.7, 0, 1), (0, 1, 0))),
                        (1.0, G((0.26, -0.26, 1.08), (0.7, 0, 1), (0, 1, 0)))]
            return track(keys, t), STRIKE_POLE_R
        if clip == 'throw':
            keys = [(0.0, G((0.1, -0.26, 1.38), (1, 0, 0.3), (0, 1, 0.4))),
                    (0.35, G((-0.32, -0.3, 1.55), (1, 0, 0.4), (0, 1, 0.5))),
                    (0.52, G((0.45, -0.14, 1.62), (1, 0, 0.12), (0, 1, 0.3))),
                    (0.72, G((0.42, 0.05, 1.0), (1, 0.3, -0.6), (0, 1, 0.3))),
                    (1.0, r)]
            return track(keys, t), STRIKE_POLE_R
        if clip == 'run':
            return G((0.3, -0.22, 1.1), (1, 0, 0.5), (0, 1, 0)), ARM_POLE_R
        return r, ARM_POLE_R

    def left(self, clip, t):
        s = self.shield
        if clip == 'attack' and not self.cut:
            return track([(0.0, s), (0.3, G((0.44, 0.1, 1.05), (0, -1, 0), (0, 0, -1))), (0.6, s), (1.0, s)], t), SHIELD_POLE
        if clip == 'attack' and self.cut:
            return track([(0.0, s), (0.3, G((0.3, 0.26, 1.0), (0.3, -1, 0), (0, 0, -1))), (0.5, G((0.25, 0.3, 0.98), (0.4, -1, 0), (0, 0, -1))), (1.0, s)], t), SHIELD_POLE
        if clip == 'throw':
            return track([(0.0, s), (0.35, G((0.42, 0.06, 1.12), (0.2, -1, 0), (0, 0, -1))), (0.6, G((0.24, 0.24, 0.98), (0, -1, 0), (0, 0, -1))), (1.0, s)], t), SHIELD_POLE
        return s, SHIELD_POLE

    def extra(self, pose, clip, t):
        if clip == 'throw' and self.missile:
            pose.scale['wpn_r'] = 0.0 if t < 0.85 else 1.0
            pose.scale['wpn_r2'] = 1.0 if t < 0.53 else 0.0
        else:
            pose.scale['wpn_r2'] = 0.0

    def torso(self, clip, t):
        if clip == 'attack' and not self.cut:
            return dict(twist=track([(0, 0.05), (0.22, -0.3), (0.36, 0.3), (0.5, 0.25), (0.8, 0.0), (1, 0.05)], t),
                        lean=track([(0, 0.08), (0.22, 0.02), (0.36, 0.22), (0.5, 0.2), (1, 0.08)], t),
                        hip=track([(0, V(0, 0, 0)), (0.22, V(-0.04, 0, 0)), (0.36, V(0.08, 0, -0.03)), (0.6, V(0.05, 0, -0.02)), (1, V(0, 0, 0))], t))
        if clip == 'attack':
            return dict(twist=track([(0, 0.0), (0.28, -0.4), (0.45, 0.45), (0.55, 0.5), (0.8, 0.05), (1, 0.0)], t),
                        lean=track([(0, 0.05), (0.28, -0.08), (0.45, 0.3), (0.55, 0.32), (1, 0.05)], t),
                        hip=track([(0, V(0, 0, 0)), (0.28, V(-0.05, 0, 0.0)), (0.45, V(0.1, 0, -0.06)), (0.7, V(0.04, 0, -0.03)), (1, V(0, 0, 0))], t))
        if clip == 'throw':
            return dict(twist=track([(0, 0), (0.35, -0.55), (0.52, 0.4), (0.72, 0.35), (1, 0)], t),
                        lean=track([(0, 0.0), (0.35, -0.15), (0.52, 0.25), (0.72, 0.3), (1, 0.05)], t),
                        hip=track([(0, V(0, 0, 0)), (0.35, V(-0.08, 0, 0)), (0.55, V(0.1, 0, -0.04)), (1, V(0, 0, 0))], t))
        return {}


class SpearShield(Style):
    """Spear held upright at rest, levelled underhand to thrust."""
    upright = G((0.14, -0.3, 1.12), (0.08, 0, 1), (0, 1, 0))
    level = G((0.15, -0.22, 1.0), (1, 0, 0.06), (0, 1, 0))

    def right(self, clip, t):
        if clip == 'attack':
            keys = [(0.0, self.level),
                    (0.25, G((-0.14, -0.25, 1.05), (1, 0.03, 0.08), (0, 1, 0))),
                    (0.38, G((0.56, -0.1, 1.16), (1, 0.08, 0.04), (0, 1, 0))),
                    (0.5, G((0.52, -0.12, 1.14), (1, 0.06, 0.03), (0, 1, 0))),
                    (0.78, self.level), (1.0, self.level)]
            return track(keys, t), STRIKE_POLE_R
        if clip == 'run':
            return self.level, ARM_POLE_R
        return self.upright, ARM_POLE_R

    def torso(self, clip, t):
        if clip == 'attack':
            return dict(twist=track([(0, 0.05), (0.25, -0.3), (0.38, 0.28), (0.5, 0.25), (0.8, 0.05), (1, 0.05)], t),
                        lean=track([(0, 0.08), (0.25, 0.0), (0.38, 0.22), (0.55, 0.2), (1, 0.08)], t),
                        hip=track([(0, V(0, 0, 0)), (0.25, V(-0.05, 0, 0)), (0.38, V(0.09, 0, -0.04)), (0.6, V(0.06, 0, -0.03)), (1, V(0, 0, 0))], t))
        return {}


class Javelin(SwordShield):
    shield = SHIELD_L_SMALL
    hold = G((0.16, -0.27, 1.0), (0.25, 0, 1), (0, 1, 0))

    def __init__(self, b):
        super().__init__(b, cut=False, missile=True)

    def right(self, clip, t):
        if clip == 'throw':
            keys = [(0.0, G((0.1, -0.26, 1.38), (1, 0, 0.3), (0, 1, 0.4))),
                    (0.35, G((-0.34, -0.3, 1.55), (1, 0, 0.4), (0, 1, 0.5))),
                    (0.52, G((0.45, -0.14, 1.62), (1, 0, 0.12), (0, 1, 0.3))),
                    (0.72, G((0.42, 0.05, 1.0), (1, 0.3, -0.6), (0, 1, 0.3))),
                    (1.0, self.hold)]
            return track(keys, t), STRIKE_POLE_R
        if clip == 'attack':
            high = G((0.12, -0.26, 1.5), (1, 0, -0.25), (0, 1, 0.3))
            keys = [(0.0, high), (0.25, G((-0.05, -0.28, 1.58), (1, 0, -0.15), (0, 1, 0.3))),
                    (0.4, G((0.55, -0.1, 1.38), (1, 0.08, -0.4), (0, 1, 0.3))), (0.52, G((0.5, -0.12, 1.36), (1, 0.05, -0.35), (0, 1, 0.3))),
                    (0.8, high), (1.0, high)]
            return track(keys, t), STRIKE_POLE_R
        if clip == 'run':
            return G((0.18, -0.24, 1.25), (1, 0, 0.15), (0, 1, 0.2)), ARM_POLE_R
        return self.hold, ARM_POLE_R

    def extra(self, pose, clip, t):
        pose.scale['wpn_r2'] = 0.0
        if clip == 'throw':
            pose.scale['wpn_r'] = 1.0 if (t < 0.53 or t > 0.9) else 0.0



class Bow(Style):
    shield = None
    missile = True
    bow_low = G((0.2, 0.2, 0.92), (0.5, 0, 1), (0, -1, 0))
    bow_up = G((0.56, 0.1, 1.42), (0.05, -0.12, 1), (0, -1, 0))

    def left(self, clip, t):
        if clip == 'throw':
            return track([(0.0, self.bow_low), (0.15, self.bow_up), (0.75, self.bow_up), (1.0, self.bow_low)], t), V(-0.2, 1, -0.3)
        if clip == 'attack':
            swing = G((0.5, -0.05, 1.3), (0.3, -1, 0.3), (0, 0, -1))
            return track([(0.0, self.bow_low), (0.3, G((0.15, 0.35, 1.35), (0.2, 0.5, 1), (0, -1, 0))), (0.45, swing), (0.6, swing), (1.0, self.bow_low)], t), V(-0.3, 1, -0.3)
        return self.bow_low, V(-0.3, 1, -0.6)

    def right(self, clip, t):
        if clip == 'throw':
            string = G((0.4, 0.06, 1.42), (0, 0, -1), (0, 1, 0))
            draw = G((0.03, -0.08, 1.52), (0, 0, -1), (0, 1, 0))
            keys = [(0.0, G((0.1, -0.24, 1.25), (0, 0, -1), (0, 1, 0))), (0.18, string), (0.5, draw), (0.62, draw),
                    (0.7, G((-0.12, -0.14, 1.5), (0, -0.3, -1), (0, 1, 0))), (1.0, G((0.1, -0.26, 1.0), (0, 0, -1), (0, 1, 0)))]
            return track(keys, t), V(-1, -0.4, 0.0)
        return None

    def extra(self, pose, clip, t):
        pose.scale['wpn_r2'] = 0.0
        drawing = clip == 'throw' and 0.18 <= t < 0.62
        pose.scale['arrow'] = 1.0 if (clip == 'throw' and 0.1 <= t < 0.62) else 0.0
        if drawing:
            g, _ = self.right(clip, t)
            pose.place['nock'] = (g.pos, 'spine_03')
        if clip == 'throw' and 0.1 <= t < 0.62:
            gl, _ = self.left(clip, t)
            pose.aim_at['nock'] = (gl.pos, 'spine_03')

    def torso(self, clip, t):
        if clip == 'throw':
            return dict(twist=track([(0, 0), (0.15, 0.55), (0.75, 0.55), (1, 0)], t), lean=track([(0, 0.02), (0.5, -0.04), (1, 0.02)], t))
        if clip == 'attack':
            return dict(twist=track([(0, 0), (0.3, 0.4), (0.45, -0.35), (0.6, -0.3), (1, 0)], t), lean=track([(0, 0.05), (0.45, 0.2), (1, 0.05)], t))
        return {}


class Sling(Javelin):
    shield = None

    def left(self, clip, t):
        return None

    def right(self, clip, t):
        hang = G((0.12, -0.28, 0.98), (0, 0, 1), (0, 1, 0))
        if clip == 'throw':
            if t < 0.6:
                a = t / 0.6 * 4 * math.pi
                return G((0.02 + 0.06 * math.cos(a), -0.18 + 0.06 * math.sin(a), 1.78), (0, 0, 1), (0, 1, 0)), V(-0.2, -1, 0.3)
            return track([(0.6, G((0.08, -0.18, 1.78), (0, 0, 1), (0, 1, 0))), (0.7, G((0.5, -0.12, 1.55), (0.3, 0, 1), (0, 1, 0))),
                          (0.82, G((0.4, 0.05, 1.05), (0.5, 0.3, 0.2), (0, 1, 0))), (1.0, hang)], t), V(-0.3, -1, 0)
        if clip == 'attack':
            keys = [(0.0, hang), (0.3, G((-0.05, -0.3, 1.6), (0, 0, 1), (0, 1, 0))), (0.45, G((0.45, -0.1, 1.3), (0.5, 0.2, 0.5), (0, 1, 0))),
                    (0.55, G((0.35, 0.1, 0.95), (0.5, 0.4, 0.2), (0, 1, 0))), (1.0, hang)]
            return track(keys, t), STRIKE_POLE_R
        return hang, ARM_POLE_R

    def extra(self, pose, clip, t):
        pose.scale['wpn_r2'] = 0.0
        if clip == 'throw' and t < 0.6:
            a = t / 0.6 * 4 * math.pi
            cord = V(math.cos(a), math.sin(a), -0.25).normalized()
            pose.dirs['wpn_r'] = -cord
        elif clip == 'throw' and t < 0.72:
            pose.dirs['wpn_r'] = -V(1, 0, 0.6).normalized().lerp(V(0.3, 0, -1).normalized(), (t - 0.6) / 0.12).normalized()
        elif clip == 'attack' and 0.3 < t < 0.6:
            u = (t - 0.3) / 0.3
            pose.dirs['wpn_r'] = -V(-1 + 2 * u, 0, 1 - 2 * u).normalized()

    def torso(self, clip, t):
        if clip == 'throw':
            return dict(twist=track([(0, 0), (0.55, -0.45), (0.7, 0.4), (0.82, 0.4), (1, 0)], t),
                        lean=track([(0, 0), (0.55, -0.08), (0.7, 0.25), (1, 0.05)], t),
                        hip=track([(0, V(0, 0, 0)), (0.55, V(-0.06, 0, 0)), (0.72, V(0.08, 0, -0.04)), (1, V(0, 0, 0))], t))
        return super().torso(clip, t)


STYLES = {
    'gladius': lambda b: SwordShield(b, cut=False, missile=True),
    'gladius_nomissile': lambda b: SwordShield(b, cut=False),
    'longsword': lambda b: SwordShield(b, cut=True),
    'spear': SpearShield,
    'javelin': Javelin,
    'bow': Bow,
    'sling': Sling,
}


# ---------------------------------------------------------------- clip assembly (infantry)

def _arms(pose, style, clip, t, swing=0.0):
    l = style.left(clip, t)
    r = style.right(clip, t)
    if l is not None:
        pose.grips['l'] = l
    else:
        free_arm(pose, 'l', swing=-swing)
    if r is not None:
        pose.grips['r'] = r
    else:
        free_arm(pose, 'r', swing=swing)
    style.extra(pose, clip, t)


def infantry_clips(sk, style_name, kind='infantry'):
    b = Body(sk)
    style = STYLES[style_name](b)
    walk_v, run_v = SPEED[kind]

    def idle(i):
        t = i / FRAMES['idle']
        p = fist(Pose())
        br = math.sin(2 * math.pi * t)
        stance(p, b, crouch=0.045 + 0.006 * br, hip=V(0, 0.012 * math.sin(2 * math.pi * t), 0))
        torso(p, lean=0.06 + 0.012 * br, twist=0.03 * math.sin(2 * math.pi * t + 1), side=0.02 * math.sin(2 * math.pi * t))
        head_level(p, b, look=0.12 * math.sin(2 * math.pi * t + 0.5))
        _arms(p, style, 'idle', t)
        return p

    def walk(i):
        t = i / FRAMES['walk']
        p = fist(Pose())
        ph = gait(p, b, t, walk_v, FRAMES['walk'], beta=0.62, lift=0.09, crouch=0.045, bob=0.025)
        torso(p, lean=0.08, twist=-0.08 * math.sin(ph))
        head_level(p, b)
        _arms(p, style, 'walk', t, swing=0.35 * math.sin(ph))
        return p

    def run(i):
        t = i / FRAMES['run']
        p = fist(Pose())
        ph = gait(p, b, t, run_v, FRAMES['run'], beta=0.3, lift=0.32, crouch=0.1, bob=0.04, sway=0.015)
        p.hip += V(0, 0, 0.035 * math.sin(2 * ph - 0.6))
        torso(p, lean=0.28, twist=-0.14 * math.sin(ph))
        head_level(p, b)
        _arms(p, style, 'run', t, swing=0.8 * math.sin(ph))
        return p

    def attack(i):
        t = i / FRAMES['attack']
        p = fist(Pose())
        tw = style.torso('attack', t)
        stance(p, b, crouch=0.07, depth=0.18, hip=tw.get('hip', V()))
        torso(p, lean=tw.get('lean', 0.1), twist=tw.get('twist', 0.0))
        head_level(p, b, look=-0.5 * tw.get('twist', 0.0))
        _arms(p, style, 'attack', t)
        return p

    def throw(i):
        t = i / (FRAMES['throw'] - 1)
        p = fist(Pose())
        tw = style.torso('throw', t)
        stance(p, b, crouch=0.06, depth=0.2, hip=tw.get('hip', V()))
        torso(p, lean=tw.get('lean', 0.05), twist=tw.get('twist', 0.0))
        head_level(p, b, look=-0.8 * tw.get('twist', 0.0))
        _arms(p, style, 'throw', t)
        return p

    def die(i):
        t = i / (FRAMES['die'] - 1)
        p = fist(Pose(), amount=track([(0, 1.0), (0.5, 0.4), (1, 0.3)], t))
        ang = track([(0, 0.0), (0.12, -0.12), (0.2, -0.1), (0.68, -math.pi / 2), (0.76, -math.pi / 2 + 0.07), (0.84, -math.pi / 2), (1, -math.pi / 2)], t)
        pivot = Vector((0, 0.0, 0.13 * min(1.0, t / 0.6)))
        p.G = Matrix.Translation(pivot) @ Matrix.Rotation(ang, 4, LEFT) @ Matrix.Translation(-pivot)
        crouch = track([(0, 0.05), (0.15, 0.1), (0.45, 0.28), (0.7, 0.12), (1, 0.06)], t)
        stance(p, b, crouch=crouch, depth=track([(0, 0.13), (0.5, 0.05), (1, 0.1)], t), width=track([(0, 0), (1, 0.1)], t))
        torso(p, lean=track([(0, 0.05), (0.15, -0.25), (0.5, 0.25), (0.75, -0.05), (1, 0.0)], t),
              twist=track([(0, 0), (0.2, 0.25), (1, 0.15)], t))
        p.dirs['neck_01'] = Matrix.Rotation(track([(0, 0), (0.15, -0.4), (0.6, 0.35), (0.8, -0.2), (1, 0.0)], t), 3, LEFT) @ b.neck
        p.dirs['head'] = Matrix.Rotation(track([(0, 0), (0.15, -0.3), (0.6, 0.3), (0.8, -0.2), (1, 0.1)], t), 3, LEFT) @ b.head
        # Arms fly up on impact, then splay out to the sides as the body hits the ground.
        lg = style.left('idle', 0.0); rg = style.right('idle', 0.0)
        if lg:
            g0 = lg[0]
            g1 = Grip(V(0.25, 0.42, 1.15), V(0.3, -0.5, 0.5).normalized(), V(0, 0.2, -1).normalized())
            g2 = Grip(V(0.05, 0.55, 1.2), V(0.2, 0, 1).normalized(), V(0, -1, 0))
            p.grips['l'] = (track([(0, g0), (0.15, g1), (0.75, g2), (1, g2)], t), V(-0.3, 1, -0.3))
        else:
            free_arm(p, 'l', swing=track([(0, 0), (0.2, 1.2), (0.8, 0.2), (1, 0.1)], t), out=track([(0, 0.15), (1, 0.9)], t))
        if rg:
            g0 = rg[0]
            g1 = Grip(V(0.2, -0.45, 1.3), V(0.5, -0.5, 0.6).normalized(), V(0, 1, 0))
            g2 = Grip(V(0.0, -0.58, 1.22), V(0.2, -0.3, 1).normalized(), V(0, 1, 0))
            p.grips['r'] = (track([(0, g0), (0.15, g1), (0.75, g2), (1, g2)], t), V(-0.3, -1, -0.3))
        else:
            free_arm(p, 'r', swing=track([(0, 0), (0.2, 1.2), (0.8, 0.2), (1, 0.1)], t), out=track([(0, 0.15), (1, 0.9)], t))
        style.extra(p, 'die', t)
        return settle(sk, p, 0.07, track([(0, 0), (0.6, 0), (0.75, 1), (1, 1)], t))

    clips = [('idle', FRAMES['idle'], True, idle), ('walk', FRAMES['walk'], True, walk), ('run', FRAMES['run'], True, run),
             ('attack', FRAMES['attack'], True, attack)]
    if style.missile:
        clips.append(('throw', FRAMES['throw'], False, throw))
    clips.append(('die', FRAMES['die'], False, die))
    return clips
