"""EXR に、光の筋・にじみ・周辺減光・昼と夜の色を付けて、画面の色にする"""
import bpy
import numpy as np
import tank, water

W, H, WIDE = 720, 450, 4.35


def load(path):
    """(h, w, 4) のリニア。色は不透明度を掛けた値。行 0 が上"""
    i = bpy.data.images.load(path)
    i.colorspace_settings.name = "Non-Color"
    i.alpha_mode = "CHANNEL_PACKED"
    w, h = i.size
    a = np.empty(w * h * 4, np.float32)
    i.pixels.foreach_get(a)
    bpy.data.images.remove(i)
    return a.reshape(h, w, 4)[::-1].copy()


def blur(a, r):
    """箱を 3 回重ねて、にじませる"""
    for axis in (0, 1):
        for _ in range(3):
            p = [(0, 0)] * a.ndim
            p[axis] = (r + 1, r)
            c = np.cumsum(np.pad(a, p, "edge"), axis, dtype=np.float32)
            n = a.shape[axis]
            a = (np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis) - np.take(c, np.arange(n), axis)) / (2 * r + 1)
    return a


def shafts(t, step=2, depth=48):
    """水面のゆれで分かれた光の筋 (H, W)。視線に沿って、水中に届く光を足し合わせる"""
    pattern = water.caustic(t, over=3)
    n = len(pattern)
    pattern = np.clip(pattern, 0, 5) ** 1.3
    pattern = blur(np.tile(pattern, (3, 3)), 5)[n:2 * n, n:2 * n]
    # カメラは (0, -7.2, 1.72) から (0, 0, 1.17) を見る
    eye = np.array([0, -7.2, 1.72])
    f = np.array([0, 0, 1.17]) - eye
    f /= np.linalg.norm(f)
    right = np.array([1., 0, 0])
    up = np.cross(right, f)
    x = (np.arange(0, W, step) + step / 2) / W * 2 - 1
    y = 1 - (np.arange(0, H, step) + step / 2) / H * 2
    k = WIDE / 2 / 7.2
    d = f + right * (x[None, :, None] * k) + up * (y[:, None, None] * k * H / W)
    d = d / d[..., 1:2]
    out = 0
    for s in np.linspace(7.3, 8.7, depth):
        p = eye + d * s
        up_to = 3.2 - p[..., 2]
        gx = p[..., 0] - tank.SUN[0] * up_to
        gy = p[..., 1] - tank.SUN[1] * up_to
        a = pattern[(gy / water.TILE * n).astype(int) % n, (gx / water.TILE * n).astype(int) % n]
        out = out + a * np.exp(-.55 * np.clip(tank.SURFACE - p[..., 2], 0, None)) * (p[..., 2] < tank.SURFACE)
    out = out / depth
    out = np.repeat(np.repeat(out, step, 0), step, 1)[:H, :W]
    return blur(out, 2)


def neutral(c):
    """Khronos PBR Neutral のトーンマップ"""
    x = c.min(-1, keepdims=True)
    off = np.where(x < .08, x - 6.25 * x * x, .04)
    c = c - off
    peak = c.max(-1, keepdims=True)
    start, d = .76, .24
    new = 1 - d * d / (np.maximum(peak, start) + d - start)
    k = 1 / (.15 * (peak - new) + 1)
    return np.where(peak < start, c, (c * new / np.maximum(peak, 1e-6)) * k + new * (1 - k))


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def tone(c, night):
    """昼と夜の明るさと色"""
    if night:
        l = c @ np.array([.25, .60, .15], np.float32)
        c = (c * .62 + l[..., None] * .38) * np.array([.165, .220, .360])
    else:
        c = c * np.array([1.05, 1.02, 1.0])
    c = srgb(neutral(c))
    # 暗い所を少し締める
    return np.clip(c + (.10 if night else .16) * (c - .5) * c * (1 - c) * 2, 0, 1)


def back(path, t, night=False):
    c = load(path)[..., :3]
    ray = shafts(t)
    ray = np.clip(ray - .75 * ray.mean(), 0, None)
    c = c + ray[..., None] * np.array([.105, .20, .195])
    q = blur(np.clip(c - .55, 0, 3), 7) * .10 + blur(np.clip(c - .55, 0, 3), 26) * .10
    c = c + q
    y, x = np.mgrid[-1:1:H * 1j, -1:1:W * 1j]
    c = c * (1 - .30 * np.clip((x * .82) ** 2 + (y * .70) ** 2 - .35, 0, None))[..., None]
    return tone(c, night)


def layer(path, night=False, dim=1.0, vivid=1.0):
    """透ける絵。(色, 不透明度)"""
    p = load(path)
    a = np.clip(p[..., 3:], 0, 1)
    c = p[..., :3] / np.maximum(a, 1e-4) * dim
    l = (c @ np.array([.25, .60, .15], np.float32))[..., None]
    c = np.maximum(l + (c - l) * vivid, 0)
    return np.concatenate([tone(c, night), a], -1)
