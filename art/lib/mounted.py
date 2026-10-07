"""Rider clips. Riders are authored in the horse's space, seated on the saddle at SEAT_HEIGHT, and inherit the
horse's back motion (lib/horse_anim.saddle) for idle/walk/run/attack so the two instances move together."""
import math
import bpy
from mathutils import Matrix, Vector
from . import horse, horse_anim
from .rig import Pose, Grip, Skeleton, V, UP, FWD, LEFT
from .anim import Body, FRAMES, G, track, torso, head_level, foot_flat, free_arm, settle, STRIKE_POLE_R, ARM_POLE_R, SHIELD_POLE
from .body import fist

SEAT_HEIGHT = horse.SEAT_HEIGHT
SHIELD_RIDER = G((0.24, 0.27, 1.05), (0.25, -1, 0.0), (0, 0, -1))
REINS = G((0.3, 0.06, 1.0), (0, -1, 0.2), (0, 0, -1))


def _seat(p, b, lean=0.0):
    p.hip = V(0.0, 0.0, SEAT_HEIGHT + 0.07 - b.hip0.z)
    for s in 'lr':
        sg = 1 if s == 'l' else -1
        p.legs[s] = (Vector((sg * 0.29, -0.14, SEAT_HEIGHT - 0.6)), V(1, sg * 0.9, 0))
        foot_flat(p, b, s, pitch=0.35)


class Rider:
    def __init__(self, b, weapon):
        self.b = b
        self.weapon = weapon   # 'spear' | 'sword'
        self.shield = weapon == 'spear'

    def left(self, clip, t):
        g = SHIELD_RIDER if self.shield else REINS
        if clip == 'attack' and self.shield:
            g = track([(0, g), (0.35, G((0.32, 0.18, 1.12), (0.2, -1, 0), (0, 0, -1))), (0.7, g), (1, g)], t)
        return g, SHIELD_POLE

    def right(self, clip, t):
        if self.weapon == 'spear':
            # Overhand grip (spear head out of the pinky side): the grip's shaft vector points at the butt.
            def S(pos, spear_dir, palm):
                d = V(*spear_dir).normalized()
                return Grip(V(*pos), -d, V(*palm).normalized())
            upright = S((0.14, -0.3, 1.05), (0.1, 0, 1), (0, 1, 0))
            raised = S((0.02, -0.3, 1.62), (1, 0, -0.2), (0, 1, -0.3))
            if clip == 'attack':
                return track([(0, raised), (0.25, S((-0.2, -0.3, 1.7), (1, 0.02, -0.05), (0, 1, -0.3))),
                              (0.4, S((0.5, -0.18, 1.42), (1, 0.06, -0.5), (0, 1, -0.4))),
                              (0.52, S((0.48, -0.18, 1.4), (1, 0.06, -0.48), (0, 1, -0.4))),
                              (0.8, raised), (1, raised)], t), V(-0.2, -1, 0.6)
            return (raised if clip == 'run' else upright), (V(-0.2, -1, 0.6) if clip == 'run' else ARM_POLE_R)
        ready = G((0.25, -0.3, 1.1), (0.7, -0.2, 0.8), (0, 1, 0))
        if clip == 'attack':
            return track([(0, ready), (0.28, G((-0.08, -0.3, 1.72), (-0.6, -0.3, 0.6), (0, 1, 0))),
                          (0.42, G((0.45, -0.42, 1.15), (0.5, -0.5, -0.6), (0, 1, 0.3))),
                          (0.52, G((0.3, -0.45, 0.85), (0.1, -0.4, -0.9), (0, 1, 0.5))), (0.8, ready), (1, ready)], t), STRIKE_POLE_R
        if clip == 'run':
            return G((0.3, -0.28, 1.2), (0.9, -0.1, 0.6), (0, 1, 0)), ARM_POLE_R
        return ready, ARM_POLE_R

    def torso(self, clip, t):
        if clip == 'attack' and self.weapon == 'spear':
            return dict(twist=track([(0, 0), (0.25, -0.35), (0.4, 0.25), (0.55, 0.2), (1, 0)], t),
                        lean=track([(0, 0.05), (0.25, 0.0), (0.4, 0.25), (1, 0.05)], t))
        if clip == 'attack':
            return dict(twist=track([(0, 0), (0.28, 0.3), (0.42, -0.45), (0.55, -0.5), (1, 0)], t),
                        lean=track([(0, 0.05), (0.28, -0.1), (0.45, 0.3), (1, 0.05)], t),
                        side=track([(0, 0), (0.28, 0.05), (0.45, -0.25), (0.6, -0.25), (1, 0)], t))
        return {}


def rider_clips(sk, style):
    b = Body(sk)
    rider = Rider(b, 'spear' if style == 'rider_spear' else 'sword')
    hrig = horse.make_armature('HorseRef')
    hsk = Skeleton(hrig)
    bpy.data.objects.remove(hrig)

    def mounted(clip, lean, sway=0.0):
        def fn(i):
            t = i / FRAMES[clip]
            p = fist(Pose())
            p.G = horse_anim.saddle(hsk, clip, i)
            _seat(p, b)
            tw = rider.torso(clip, t)
            ph = 2 * math.pi * t
            torso(p, lean=lean + tw.get('lean', 0.0) + sway * math.sin(2 * ph), twist=tw.get('twist', 0.0), side=tw.get('side', 0.0))
            head_level(p, b, look=-0.4 * tw.get('twist', 0.0))
            p.grips['l'] = rider.left(clip, t)
            p.grips['r'] = rider.right(clip, t)
            p.scale['wpn_r2'] = 0.0
            return p
        return fn

    def die(i):
        t = i / (FRAMES['die'] - 1)
        p = fist(Pose(), amount=track([(0, 1), (0.6, 0.4), (1, 0.3)], t))
        fall = track([(0, 0), (0.12, 0.05), (0.62, 1.0), (0.7, 0.96), (0.78, 1.0), (1, 1.0)], t)
        pivot = Vector((-0.28, 0, SEAT_HEIGHT))
        rot = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(88) * fall, 4, FWD) @ Matrix.Translation(-pivot)
        drop = Matrix.Translation((-0.25 * fall, 0, -(SEAT_HEIGHT + 0.28 - 0.18) * fall ** 2))
        p.G = drop @ rot
        _seat(p, b)
        relax = track([(0, 0), (0.3, 0.2), (0.7, 1), (1, 1)], t)
        for s in 'lr':
            sg = 1 if s == 'l' else -1
            seated, pole = p.legs[s]
            standing = b.ankle[s] + V(0.05 * sg, 0.08 * sg, 0) + p.hip
            p.legs[s] = (seated.lerp(standing + V(0, 0, 0.1 * (1 - relax)), relax), V(1, sg * 0.4, 0))
        torso(p, lean=track([(0, 0.05), (0.15, -0.35), (0.6, 0.1), (1, 0.0)], t), twist=track([(0, 0), (0.3, 0.3), (1, 0.2)], t))
        head_level(p, b)
        lg, _ = rider.left('idle', 0); rg, _ = rider.right('idle', 0)
        p.grips['l'] = (track([(0, lg), (0.2, Grip(V(0.2, 0.42, 1.5), V(0.3, -0.5, 0.5).normalized(), V(0, 0.2, -1).normalized())),
                               (0.8, Grip(V(0.0, 0.55, 1.25), V(1, 0, 0.2).normalized(), V(0, 0, -1))), (1, Grip(V(0.0, 0.55, 1.25), V(1, 0, 0.2).normalized(), V(0, 0, -1)))], t), V(-0.3, 1, -0.3))
        p.grips['r'] = (track([(0, rg), (0.2, Grip(V(0.2, -0.45, 1.5), V(0.5, -0.5, 0.6).normalized(), V(0, 1, 0))),
                               (0.8, Grip(V(0.0, -0.58, 1.22), V(0.2, 0.2, 1).normalized(), V(0, 1, 0))), (1, Grip(V(0.0, -0.58, 1.22), V(0.2, 0.2, 1).normalized(), V(0, 1, 0)))], t), V(-0.3, -1, -0.3))
        p.scale['wpn_r2'] = 0.0
        return settle(sk, p, 0.07, track([(0, 0), (0.55, 0), (0.7, 1), (1, 1)], t))

    return [('idle', FRAMES['idle'], True, mounted('idle', 0.02)), ('walk', FRAMES['walk'], True, mounted('walk', 0.06, 0.03)),
            ('run', FRAMES['run'], True, mounted('run', 0.22, 0.04)), ('attack', FRAMES['attack'], True, mounted('attack', 0.05)),
            ('die', FRAMES['die'], False, die)]
