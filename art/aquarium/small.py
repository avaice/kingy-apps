"""泡・えさ・影の絵を作る。 python3 small.py <出力先>"""
import sys
import numpy as np
from PIL import Image


def save(c, a, path):
    x = np.concatenate([np.broadcast_to(c, a.shape + (3,)), a[..., None]], -1)
    Image.fromarray((np.clip(x, 0, 1) * 255 + .5).astype(np.uint8), "RGBA").save(path, "WEBP", lossless=True)


def grid(w, h, k=8):
    """画素ごとに k x k の点。(-1〜1)"""
    x = (np.arange(w * k) + .5) / (w * k) * 2 - 1
    y = (np.arange(h * k) + .5) / (h * k) * 2 - 1
    return np.meshgrid(x, y)


def down(v, k=8):
    h, w = v.shape[:2]
    return v.reshape(h // k, k, w // k, k, *v.shape[2:]).mean((1, 3))


def main(out):
    for d in (5, 7, 9, 11):
        x, y = grid(d, d)
        r = np.hypot(x, y)
        inside = np.clip((.96 - r) * d, 0, 1)
        rim = np.clip((r - .45) / .5, 0, 1) ** 2
        up = np.clip(-y * .8 + .35, 0, 1)
        spot = np.exp(-((x + .34) ** 2 + (y + .40) ** 2) / .045) + .5 * np.exp(-((x - .30) ** 2 + (y - .45) ** 2) / .06)
        a = inside * np.clip(.10 + rim * (.25 + .55 * up) + spot, 0, 1)
        c = np.array([.75, .95, 1.])[None, None] * (.55 + .45 * up[..., None]) + spot[..., None] * .5
        a, c = down(a), down(c * a[..., None])
        save(c / np.maximum(a, 1e-3)[..., None], a, f"{out}/bubble{d}.webp")
    x, y = grid(8, 8)
    a = np.linspace(0, 2 * np.pi, 9)
    r = np.hypot(x, y) / (.74 + .09 * np.sin(np.arctan2(y, x) * 3 + 1))
    light = np.clip(.55 - .5 * y - .25 * x, 0, 1.2) * np.sqrt(np.clip(1.15 - r ** 2, 0, 1))
    m = np.clip((1 - r) * 5, 0, 1)
    save(down((np.array([.46, .23, .09]) * (.25 + 1.0 * light[..., None])) * m[..., None]) / np.maximum(down(m), 1e-3)[..., None], down(m), f"{out}/grain.webp")
    x, y = grid(210, 26, 2)
    r = np.hypot(x / .95, y / .95)
    save(np.array([.06, .07, .04]), down(np.clip(1 - r, 0, 1) ** 1.2 * .85, 2), f"{out}/shadow.webp")


main(sys.argv[1])
