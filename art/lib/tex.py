"""Numpy-painted shield faces. Coordinates: u right, v up, both in [0,1] over the board's bounding box."""
import math
import numpy as np
from . import mats


def _noise(rng, H, W, cell):
    g = rng.random((H // cell + 2, W // cell + 2))
    yi = np.arange(H) / cell; xi = np.arange(W) / cell
    y0 = yi.astype(int); x0 = xi.astype(int)
    fy = (yi - y0)[:, None]; fx = (xi - x0)[None, :]
    fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
    a = g[y0][:, x0]; b = g[y0][:, x0 + 1]; c = g[y0 + 1][:, x0]; d = g[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def _poly(poly, X, Y):
    inside = np.zeros(X.shape, bool)
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        inside ^= ((y1 > Y) != (y2 > Y)) & (X < (x2 - x1) * (Y - y1) / (y2 - y1 + 1e-9) + x1)
    return inside


def _stroke(img, X, Y, pts, width, color):
    for (x1, y1), (x2, y2) in zip(pts[:-1], pts[1:]):
        dx, dy = x2 - x1, y2 - y1
        L2 = dx * dx + dy * dy + 1e-12
        t = np.clip(((X - x1) * dx + (Y - y1) * dy) / L2, 0, 1)
        d2 = (X - x1 - t * dx) ** 2 + (Y - y1 - t * dy) ** 2
        img[d2 < width * width] = color


def shield(name, design, base, accent, accent2=(0.75, 0.66, 0.48), size=(512, 512), aspect=1.0, seed=1):
    """aspect = board height / width, so painted circles stay round on the board."""
    W, H = size
    rng = np.random.default_rng(seed)
    v, u = np.mgrid[0:H, 0:W].astype(np.float32)
    u = u / W; v = 1 - v / H
    X = (u - 0.5); Y = (v - 0.5) * aspect          # metric-ish board coords, X in [-.5,.5]
    coarse = 0.6 * _noise(rng, H, W, 64) + 0.4 * _noise(rng, H, W, 16)
    fine = rng.random((H, W))
    img = np.zeros((H, W, 3), np.float32)
    img[:] = np.array(base) * (0.75 + 0.3 * coarse[..., None] + 0.06 * fine[..., None])
    A = np.array(accent); A2 = np.array(accent2)
    R = np.sqrt(X * X + Y * Y)
    ang = np.arctan2(Y, X)

    if design == 'scutum':
        for cx, cy, s in [(-0.24, 0.32, 1), (0.24, 0.32, -1), (-0.24, -0.32, -1), (0.24, -0.32, 1)]:
            pts = [(cx + s * math.cos(t) * (0.01 + t * 0.011), cy + math.sin(t) * (0.01 + t * 0.011)) for t in np.linspace(0, 11, 300)]
            _stroke(img, X, Y * 1.0, pts, 0.012, A2)
        for side in (-1, 1):
            wing = [(0, 0.17), (side * 0.36, 0.1), (side * 0.12, 0.05), (side * 0.38, -0.12), (0, -0.04)]
            img[_poly(wing, X, Y)] = A
        for side in (-1, 1):
            bolt = [(0, 0), (side * 0.1, -0.28), (side * 0.05, -0.27), (side * 0.13, -0.5)]
            _stroke(img, X, Y, [(x, y * 1.0) for x, y in bolt], 0.012, A)
    elif design == 'parma':
        img[(R > 0.40) & (R < 0.46)] = A2
        img[(R > 0.16) & (R < 0.19)] = A
        for k in range(8):
            a = k * math.pi / 4
            _stroke(img, X, Y, [(0.2 * math.cos(a), 0.2 * math.sin(a)), (0.38 * math.cos(a), 0.38 * math.sin(a))], 0.012, A)
    elif design == 'triskele':
        for k in range(3):
            a0 = k * 2 * math.pi / 3
            pts = [(math.cos(a0 + t) * (0.06 + 0.11 * t), math.sin(a0 + t) * (0.06 + 0.11 * t)) for t in np.linspace(0, 2.6, 80)]
            _stroke(img, X, Y, pts, 0.03, A)
        img[R < 0.07] = A
        edge = _edge(X, Y, aspect)
        img[(edge < 0.045)] = A2
        dots = (np.mod(ang * 12 / math.pi, 1.0) < 0.35) & (edge > 0.06) & (edge < 0.08)
        img[dots] = A
    elif design == 'rings':
        for r0, c in [(0.08, A2), (0.16, A), (0.24, A2)]:
            img[(R > r0) & (R < r0 + 0.035)] = c
        img[_edge(X, Y, aspect) < 0.04] = A
    elif design == 'chevron':
        img[X > 0] = np.array(accent2) * (0.75 + 0.3 * coarse[X > 0][..., None])
        zig = np.abs(np.mod(Y * 6, 1.0) - 0.5) * 0.12 - 0.03
        img[np.abs(X - zig) < 0.03] = A
        img[_edge(X, Y, aspect) < 0.04] = A
    elif design == 'plain':
        img[_edge(X, Y, aspect) < 0.035] = A
    else:
        raise ValueError(design)
    wear = (coarse > 0.8) & (fine > 0.55)
    img[wear] = img[wear] * 0.55 + np.array([0.18, 0.12, 0.08]) * 0.45
    img *= (0.88 + 0.12 * fine[..., None])
    return mats.image(name, img)


def _edge(X, Y, aspect):
    """Approximate distance to an elliptical board rim in board units."""
    ex, ey = 0.5, 0.5 * aspect
    r = np.sqrt((X / ex) ** 2 + (Y / ey) ** 2)
    return (1 - r) * min(ex, ey)
