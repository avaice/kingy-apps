"""水面の波と、それが集めるゆれる光(コースティクス)。空間も時間も周期的で、つなぎ目がない"""
import numpy as np

TILE = 4.0  # 模様の 1 辺


def waves(seed=3, count=46):
    r = np.random.default_rng(seed)
    out = []
    while len(out) < count:
        m, n = r.integers(-9, 10, 2)
        k = np.hypot(m, n)
        if not 2 <= k <= 9:
            continue
        # 1 周の間に進む波の数。長い波ほどゆっくり
        speed = int(np.clip(round(.45 * np.sqrt(k) + r.normal(0, .35)), 1, 2)) * r.choice((-1, 1), p=(.3, .7))
        out.append((m, n, speed, r.random() * 2 * np.pi, .021 / k ** 1.25 * r.uniform(.6, 1.4)))
    return out


W = waves()


def height(x, y, t):
    """(高さ, x の傾き, y の傾き)。t は 0〜1 で一周"""
    q = 2 * np.pi / TILE
    h = gx = gy = 0
    for m, n, s, p, a in W:
        c = q * (m * x + n * y) - 2 * np.pi * s * t + p
        h = h + a * np.cos(c)
        d = -a * np.sin(c) * q
        gx, gy = gx + d * m, gy + d * n
    return h, gx, gy


def caustic(t, depth=2.3, n=512, over=4):
    """平均が 1 の明るさの模様 (n, n)。行が y"""
    g = (np.arange(n * over) + .5) / (n * over) * TILE
    x, y = np.meshgrid(g, g)
    _, gx, gy = height(x, y, t)
    u = (x - depth * .25 * gx) / TILE * n - .5
    v = (y - depth * .25 * gy) / TILE * n - .5
    ui, vi = np.floor(u).astype(int), np.floor(v).astype(int)
    fu, fv = u - ui, v - vi
    out = np.zeros(n * n)
    for a, wa in ((0, 1 - fv), (1, fv)):
        for b, wb in ((0, 1 - fu), (1, fu)):
            out += np.bincount((((vi + a) % n) * n + (ui + b) % n).ravel(), (wa * wb).ravel(), n * n)
    return out.reshape(n, n) / over ** 2
