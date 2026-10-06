"""Skeleton snapshot, forward kinematics with IK helpers, and linear blend skinning.

A pose is a `Pose` spec in the character's body frame (Blender axes: +X = character's left,
-Y = forward, +Z = up). `fk` turns it into armature-space pose matrices; `skin` applies those
to a mesh. Nothing here touches Blender's animation system, so clips are pure functions.
"""
from dataclasses import dataclass, field
import math
import numpy as np
from mathutils import Matrix, Vector

FWD = Vector((0, -1, 0))
LEFT = Vector((1, 0, 0))
UP = Vector((0, 0, 1))


def V(fwd=0.0, left=0.0, up=0.0):
    """Body-frame vector from forward/left/up components."""
    return Vector((left, -fwd, up))


@dataclass
class Grip:
    """Where a hand holds something: grip point, shaft direction (out of the thumb side), palm normal."""
    pos: Vector
    shaft: Vector
    palm: Vector
    space: str | None = 'spine_03'   # bone whose motion the grip follows (rest-relative); None = body frame


@dataclass
class Pose:
    G: Matrix = field(default_factory=lambda: Matrix.Identity(4))
    hip: Vector = field(default_factory=lambda: Vector((0, 0, 0)))
    dirs: dict = field(default_factory=dict)       # bone -> body-frame direction for the bone's Y axis
    twist: dict = field(default_factory=dict)      # bone -> (local axis, body-frame target) roll after aiming
    bends: dict = field(default_factory=dict)      # bone -> list of (body-frame axis, angle) applied after aiming
    legs: dict = field(default_factory=dict)       # 'l'/'r' -> (ankle target, knee pole) body frame
    grips: dict = field(default_factory=dict)      # 'l'/'r' -> (Grip, elbow pole) body frame
    scale: dict = field(default_factory=dict)      # bone -> uniform scale (0 hides a prop)
    local: dict = field(default_factory=dict)      # bone -> Matrix3 rotation in the bone's own axes (fingers)
    place: dict = field(default_factory=dict)      # bone -> (point, space) head position override
    aim_at: dict = field(default_factory=dict)     # bone -> (point, space) aim the bone's Y at a point


class Skeleton:
    def __init__(self, rig):
        bones = rig.data.bones
        order = []
        def walk(b):
            order.append(b.name)
            for c in b.children:
                walk(c)
        for b in bones:
            if b.parent is None:
                walk(b)
        self.names = order
        self.index = {n: i for i, n in enumerate(order)}
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in bones}
        self.rest = {b.name: b.matrix_local.copy() for b in bones}
        self.rest_inv = {n: m.inverted() for n, m in self.rest.items()}
        self.length = {b.name: b.length for b in bones}
        self.rel = {n: (self.rest_inv[p] @ self.rest[n] if p else self.rest[n]) for n, p in self.parent.items()}
        self.grip_local = {}

    def head(self, name):
        return self.rest[name].translation.copy()


def _swing(rot, target):
    q = rot.col[1].normalized().rotation_difference(target.normalized())
    return q.to_matrix() @ rot


def _roll(rot, axis_local, target):
    y = rot.col[1].normalized()
    a = (rot @ axis_local)
    a = a - y * a.dot(y)
    t = target - y * target.dot(y)
    if a.length < 1e-6 or t.length < 1e-6:
        return rot
    ang = a.normalized().angle(t.normalized())
    if a.cross(t).dot(y) < 0:
        ang = -ang
    return Matrix.Rotation(ang, 3, y) @ rot


def frame_rot(z, x):
    """Rotation whose local Z maps to z and local X to x (orthogonalised)."""
    z = z.normalized()
    x = (x - z * x.dot(z)).normalized()
    y = z.cross(x)
    m = Matrix.Identity(3)
    m.col[0] = x; m.col[1] = y; m.col[2] = z
    return m


def two_bone(a, l1, l2, target, pole):
    d = target - a
    D = max(abs(l1 - l2) + 1e-4, min(l1 + l2 - 1e-4, d.length))
    dh = d.normalized()
    p = pole - dh * pole.dot(dh)
    p = p.normalized() if p.length > 1e-6 else dh.orthogonal().normalized()
    ca = max(-1.0, min(1.0, (l1 * l1 + D * D - l2 * l2) / (2 * l1 * D)))
    knee = a + l1 * (ca * dh + math.sqrt(1 - ca * ca) * p)
    end = a + dh * D
    return knee - a, end - knee


LEG = {'l': ('thigh_l', 'calf_l'), 'r': ('thigh_r', 'calf_r')}
ARM = {'l': ('upperarm_l', 'lowerarm_l', 'hand_l'), 'r': ('upperarm_r', 'lowerarm_r', 'hand_r')}


def fk(sk: Skeleton, pose: Pose):
    G = pose.G
    G3 = G.to_3x3()

    def space_m(space):
        return (out[space] @ sk.rest_inv[space]) if space else G
    dirs = {k: G3 @ v for k, v in pose.dirs.items()}
    twist = {k: (a, G3 @ t) for k, (a, t) in pose.twist.items()}
    hand_rot = {}
    leg_first = {LEG[s][0]: s for s in pose.legs}
    arm_first = {ARM[s][0]: s for s in pose.grips}
    out = {}
    for n in sk.names:
        p = sk.parent[n]
        P0 = (out[p] @ sk.rel[n]) if p else (G @ sk.rest[n])
        head = P0.translation.copy()
        if n == 'pelvis':
            head = G @ (sk.rest[n].translation + pose.hip)
        if n in pose.place:
            pt, sp = pose.place[n]
            head = space_m(sp) @ pt
        rot = P0.to_3x3().normalized()
        if n in pose.aim_at:
            pt, sp = pose.aim_at[n]
            dirs[n] = space_m(sp) @ pt - head
        if n in leg_first:
            t, pole = pose.legs[leg_first[n]]
            b1, b2 = LEG[leg_first[n]]
            d1, d2 = two_bone(head, sk.length[b1], sk.length[b2], G @ t, G3 @ pole)
            dirs[b1] = d1; dirs[b2] = d2
        if n in arm_first:
            s = arm_first[n]
            grip, pole = pose.grips[s]
            gl = sk.grip_local[s]
            M = space_m(grip.space)
            M3 = M.to_3x3().normalized()
            hr = frame_rot(M3 @ grip.shaft, M3 @ grip.palm) @ gl['rot'].transposed()
            wrist = M @ grip.pos - hr @ gl['pos']
            b1, b2, b3 = ARM[s]
            d1, d2 = two_bone(head, sk.length[b1], sk.length[b2], wrist, M3 @ pole)
            dirs[b1] = d1; dirs[b2] = d2
            hand_rot[b3] = hr
        if n in hand_rot:
            rot = hand_rot[n]
        elif n in dirs:
            rot = _swing(rot, dirs[n])
        if n in twist:
            rot = _roll(rot, *twist[n])
        if n in pose.local:
            rot = rot @ pose.local[n]
        for axis, ang in pose.bends.get(n, ()):
            rot = Matrix.Rotation(ang, 3, (G3 @ axis).normalized()) @ rot
        m = Matrix.Translation(head) @ rot.to_4x4()
        s = pose.scale.get(n)
        if s is not None:
            m = m @ Matrix.Scale(max(s, 1e-4), 4)
        out[n] = m
    return out


def apply_to_rig(rig, sk: Skeleton, mats):
    for n in sk.names:
        p = sk.parent[n]
        base = (mats[p] @ sk.rel[n]) if p else sk.rest[n]
        rig.pose.bones[n].matrix_basis = base.inverted() @ mats[n]


class Skinner:
    """Linear blend skinning of a fixed vertex set against a skeleton (numpy)."""

    def __init__(self, sk: Skeleton, co, nrm, weights):
        # weights: list per vertex of (bone name, w)
        self.sk = sk
        K = max(1, max(len(w) for w in weights))
        V_ = len(weights)
        self.idx = np.zeros((V_, K), np.int32)
        self.w = np.zeros((V_, K), np.float64)
        for i, ws in enumerate(weights):
            tot = sum(w for _, w in ws)
            assert tot > 0, f'vertex {i} has no weights'
            for k, (b, w) in enumerate(ws):
                self.idx[i, k] = sk.index[b]
                self.w[i, k] = w / tot
        self.co = np.c_[np.asarray(co, np.float64), np.ones(V_)]
        self.nrm = np.asarray(nrm, np.float64)
        self.inv = np.array([np.array(sk.rest_inv[n]) for n in sk.names])

    def __call__(self, mats):
        M = np.array([np.array(mats[n]) for n in self.sk.names]) @ self.inv
        Mi = M[self.idx]                                  # V,K,4,4
        pos = np.einsum('vkij,vj,vk->vi', Mi[:, :, :3, :], self.co, self.w)
        nrm = np.einsum('vkij,vj,vk->vi', Mi[:, :, :3, :3], self.nrm, self.w)
        ln = np.linalg.norm(nrm, axis=1, keepdims=True)
        nrm = np.where(ln > 1e-8, nrm / np.maximum(ln, 1e-8), np.array([0, 0, 1.0]))
        return pos, nrm
