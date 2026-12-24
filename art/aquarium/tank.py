"""水槽の中(砂・石・流木・水草・水面)を作る。長さの単位は金魚の体長。x: 右、y: 奥、z: 上"""
import bpy, math, numpy as np
import fish_model as fm, water
from scene_util import *

SURFACE = 2.42
SUN = (-.27, .12)  # 光が 1 下がる間に進む量
RNG = np.random.default_rng(12)


def ground(x, y):
    """砂の高さ。奥と両わきが高い"""
    return .16 * fm.smooth(-.6, 2.0, y) + .10 * fm.smooth(1.2, 2.8, np.abs(x + .1)) + .018 * np.sin(2.1 * x + .7) * np.cos(1.7 * y) + .010 * np.sin(5.3 * x + 3.1 * y)


def noise3(p, seed):
    """点ごとのなめらかな乱数 -1〜1"""
    r = np.random.default_rng(seed)
    g = r.random((17, 17, 17)) * 2 - 1
    q = np.mod(p, 16)
    i = q.astype(int)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = (f[:, 0] if a else 1 - f[:, 0]) * (f[:, 1] if b else 1 - f[:, 1]) * (f[:, 2] if c else 1 - f[:, 2])
                out = out + w * g[(i[:, 0] + a) % 16, (i[:, 1] + b) % 16, (i[:, 2] + c) % 16]
    return out


def fbm3(p, seed, n=5, ridge=False):
    out, amp, tot = 0, 1, 0
    for k in range(n):
        v = noise3(p * 2 ** k + 37.1 * k + 100, seed + k)
        out = out + amp * (1 - 2 * np.abs(v) if ridge else v)
        tot += amp
        amp *= .52
    return out / tot


# ---- 材質 ----
def coords(n, scale):
    return n("ShaderNodeMapping", ("Vector", n("ShaderNodeNewGeometry").outputs["Position"]), ("Scale", (scale,) * 3)).outputs[0]


def ramp(n, fac, stops):
    r = n("ShaderNodeValToRGB", (0, fac))
    e = r.color_ramp.elements
    for i, (p, c) in enumerate(stops):
        k = e[i] if i < 2 else e.new(p)
        k.position, k.color = p, (*c, 1)
    return r.outputs[0]


def sand_mat():
    m, n = material("sand")
    pos = n("ShaderNodeNewGeometry").outputs["Position"]
    v = n("ShaderNodeTexVoronoi", ("Vector", pos), ("Scale", 62.), feature="F1")
    big = n("ShaderNodeTexNoise", ("Vector", pos), ("Scale", 3.), ("Detail", 6.)).outputs[0]
    grain = n("ShaderNodeSeparateColor", (0, v.outputs["Color"])).outputs[0]
    c = ramp(n, grain, [(0, (.10, .066, .04)), (.25, (.26, .185, .12)), (.6, (.37, .29, .205)), (.86, (.48, .41, .32)), (1, (.65, .61, .54))])
    c2 = n("ShaderNodeMix", ("Factor", .35), data_type="RGBA", blend_type="MULTIPLY")
    m.node_tree.links.new(c, c2.inputs[6])
    m.node_tree.links.new(ramp(n, big, [(.3, (.55, .50, .42)), (.7, (1, 1, 1))]), c2.inputs[7])
    b = n("ShaderNodeBump", ("Strength", .85), ("Distance", .010), ("Height", v.outputs["Distance"]), invert=True)
    n("ShaderNodeOutputMaterial", ("Surface", n("ShaderNodeBsdfPrincipled", ("Base Color", c2.outputs[2]), ("Roughness", .75), ("Normal", b.outputs[0])).outputs[0]))
    return m


def pebble_mat():
    m, n = material("pebble")
    r = n("ShaderNodeAttribute", attribute_name="tint").outputs["Fac"]
    c = ramp(n, r, [(0, (.10, .085, .07)), (.3, (.33, .24, .16)), (.55, (.50, .42, .33)), (.8, (.22, .22, .22)), (1, (.72, .68, .60))])
    n("ShaderNodeOutputMaterial", ("Surface", n("ShaderNodeBsdfPrincipled", ("Base Color", c), ("Roughness", .5)).outputs[0]))
    return m


def rock_mat():
    m, n = material("rock")
    pos = n("ShaderNodeNewGeometry")
    w = n("ShaderNodeTexNoise", ("Vector", pos.outputs["Position"]), ("Scale", 4.), ("Detail", 12.), ("Roughness", .68))
    vein = n("ShaderNodeTexNoise", ("Vector", pos.outputs["Position"]), ("Scale", 2.3), ("Detail", 8.), ("Distortion", 1.6))
    c = ramp(n, w.outputs[0], [(.28, (.045, .044, .042)), (.45, (.13, .128, .120)), (.6, (.24, .235, .220)), (.75, (.40, .39, .36))])
    line = ramp(n, vein.outputs[0], [(.485, (0, 0, 0)), (.50, (1, 1, 1)), (.515, (0, 0, 0))])
    mix = n("ShaderNodeMix", data_type="RGBA")
    L = m.node_tree.links
    L.new(n("ShaderNodeMath", (0, line), (1, .30), operation="MULTIPLY").outputs[0], mix.inputs[0])
    L.new(c, mix.inputs[6])
    mix.inputs[7].default_value = (.55, .54, .50, 1)
    # 上を向いた所には、うっすらとこけ
    z = n("ShaderNodeSeparateXYZ", (0, pos.outputs["Normal"])).outputs[2]
    moss = n("ShaderNodeMath", (0, z), (1, w.outputs[0]), operation="MULTIPLY").outputs[0]
    mx = n("ShaderNodeMix", data_type="RGBA")
    L.new(ramp(n, moss, [(.36, (0, 0, 0)), (.56, (1, 1, 1))]), mx.inputs[0])
    L.new(mix.outputs[2], mx.inputs[6])
    mx.inputs[7].default_value = (.055, .115, .018, 1)
    fine = n("ShaderNodeTexNoise", ("Vector", pos.outputs["Position"]), ("Scale", 26.), ("Detail", 9.), ("Roughness", .75))
    b = n("ShaderNodeBump", ("Strength", .8), ("Distance", .03), ("Height", w.outputs[0]))
    b = n("ShaderNodeBump", ("Strength", .75), ("Distance", .012), ("Height", fine.outputs[0]), ("Normal", b.outputs[0]))
    n("ShaderNodeOutputMaterial", ("Surface", n("ShaderNodeBsdfPrincipled", ("Base Color", mx.outputs[2]), ("Roughness", .62), ("Normal", b.outputs[0])).outputs[0]))
    return m


def wood_mat():
    m, n = material("wood")
    uv = n("ShaderNodeUVMap").outputs[0]
    k = n("ShaderNodeMapping", ("Vector", uv), ("Scale", (7., 1.6, 1.))).outputs[0]
    w = n("ShaderNodeTexNoise", ("Vector", k), ("Scale", 4.), ("Detail", 10.), ("Roughness", .7)).outputs[0]
    c = ramp(n, w, [(.28, (.018, .009, .005)), (.5, (.10, .048, .022)), (.72, (.26, .145, .070))])
    b = n("ShaderNodeBump", ("Strength", .9), ("Distance", .03), ("Height", w))
    n("ShaderNodeOutputMaterial", ("Surface", n("ShaderNodeBsdfPrincipled", ("Base Color", c), ("Roughness", .55), ("Normal", b.outputs[0])).outputs[0]))
    return m


def leaf_mat(name, dark, light, new, veins=0.0, trans=.45, rough=.35):
    """tint が大きいほど明るく、葉先は new の色に近づく"""
    m, n = material(name)
    L = m.node_tree.links
    t = n("ShaderNodeAttribute", attribute_name="tint").outputs["Fac"]
    uv = n("ShaderNodeSeparateXYZ", (0, n("ShaderNodeUVMap").outputs[0]))
    c = ramp(n, t, [(0, dark), (1, light)])
    mx = n("ShaderNodeMix", data_type="RGBA")
    L.new(n("ShaderNodeMapRange", (0, n("ShaderNodeAttribute", attribute_name="high").outputs["Fac"]), ("From Min", .35), ("From Max", 1.)).outputs[0], mx.inputs[0])
    L.new(c, mx.inputs[6])
    mx.inputs[7].default_value = (*new, 1)
    base = mx.outputs[2]
    # 中央の葉脈
    mid = n("ShaderNodeMath", (0, n("ShaderNodeMath", (0, uv.outputs[0]), (1, .5), operation="SUBTRACT").outputs[0]), operation="ABSOLUTE").outputs[0]
    vein = ramp(n, mid, [(.02, (1.5, 1.5, 1.2)), (.10, (1, 1, 1))])
    mu = n("ShaderNodeMix", ("Factor", 1.), data_type="RGBA", blend_type="MULTIPLY")
    L.new(base, mu.inputs[6])
    L.new(vein, mu.inputs[7])
    nz = n("ShaderNodeTexNoise", ("Vector", n("ShaderNodeNewGeometry").outputs["Position"]), ("Scale", 14.), ("Detail", 4.)).outputs[0]
    m2 = n("ShaderNodeMix", ("Factor", .7), data_type="RGBA", blend_type="MULTIPLY")
    L.new(mu.outputs[2], m2.inputs[6])
    L.new(ramp(n, nz, [(.3, (.55, .55, .45)), (.65, (1.1, 1.1, 1.1))]), m2.inputs[7])
    col = m2.outputs[2]
    wave = n("ShaderNodeTexWave", ("Vector", n("ShaderNodeUVMap").outputs[0]), ("Scale", 6.), ("Distortion", 1.)).outputs[1]
    b = n("ShaderNodeBump", ("Strength", .12 + veins), ("Distance", .01), ("Height", wave)).outputs[0]
    p = n("ShaderNodeBsdfPrincipled", ("Base Color", col), ("Roughness", rough), ("Normal", b))
    tr = n("ShaderNodeBsdfTranslucent", ("Color", col))
    s = n("ShaderNodeMixShader", ("Fac", trans))
    L.new(p.outputs[0], s.inputs[1])
    L.new(tr.outputs[0], s.inputs[2])
    n("ShaderNodeOutputMaterial", ("Surface", s.outputs[0]))
    return m


# ---- 水草 ----
class Leaves:
    """1 種類の葉をまとめた網目。sway は phase(0〜1)で周期的にゆらす"""
    def __init__(self, name, mat, nu, nv):
        self.name, self.mat, self.nu, self.nv = name, mat, nu, nv
        self.spine, self.wide, self.tint, self.high, self.move = [], [], [], [], []

    def add(self, spine, across, tint, high, lag, soft):
        """spine: (nv, 3) 葉の中心線、across: (nv, 3) 半分の幅の向き、high: 株の中での高さ 0〜1、lag: ゆれの遅れ、soft: ゆれの大きさ (nv,)"""
        self.spine.append(spine)
        self.wide.append(across)
        self.tint.append(tint)
        self.high.append(high)
        self.move.append((lag, soft))

    def points(self, t):
        s, w = np.array(self.spine), np.array(self.wide)
        lag = np.array([m[0] for m in self.move])[:, None]
        soft = np.array([m[1] for m in self.move])
        q = 2 * np.pi
        z = s[..., 2]
        s = s.copy()
        s[..., 0] += soft * (np.sin(q * (t - lag - .16 * z)) + .35 * np.sin(q * (2 * t - 1.7 * lag - .31 * z)))
        s[..., 1] += soft * .6 * np.cos(q * (t - lag - .20 * z))
        s[..., 2] -= np.abs(soft) * .10 * np.sin(q * (t - lag)) ** 2
        u = np.linspace(-1, 1, self.nu)
        p = s[:, :, None] + w[:, :, None] * u[None, None, :, None]
        # 葉は中央が少しくぼむ
        d = np.linalg.norm(w, axis=-1)
        p[..., 2] += (d[..., None] * .35) * (np.abs(u)[None, None] ** 2)
        return p.reshape(-1, 3)

    def build(self):
        k, nu, nv = len(self.spine), self.nu, self.nv
        i, j = np.meshgrid(np.arange(nv - 1), np.arange(nu - 1), indexing="ij")
        f = np.stack([i * nu + j, i * nu + j + 1, (i + 1) * nu + j + 1, (i + 1) * nu + j], -1).reshape(-1, 4)
        uv1 = np.stack([np.stack([(j + a) / (nu - 1), (i + b) / (nv - 1)], -1) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))], -2).reshape(-1, 2)
        faces = (f[None] + (np.arange(k) * nu * nv)[:, None, None]).reshape(-1, 4)
        self.o = mesh(self.name, self.points(0), faces, np.tile(uv1, (k, 1)), mat=self.mat)
        for name, v in (("tint", self.tint), ("high", self.high)):
            v = np.array(v, np.float32)
            v = np.repeat(v, nu * nv) if v.ndim == 1 else np.repeat(v.reshape(-1), nu)
            self.o.data.attributes.new(name, "FLOAT", "POINT").data.foreach_set("value", v)
        return self.o

    def sway(self, t):
        move(self.o, self.points(t))


def ribbon(L, x, y, h, w, r, lean=(0, 0), curl=0.0, base=None):
    """水面でなびく、長い帯の葉"""
    nv = L.nv
    v = np.linspace(0, 1, nv)
    g = ground(x, y) if base is None else base
    a = r.uniform(0, 2 * np.pi)
    dx = lean[0] * v ** 1.6 + curl * .12 * np.sin(v * 5 + a)
    dy = lean[1] * v ** 1.6 + curl * .08 * np.cos(v * 4 + a)
    z = g + h * v
    top = SURFACE - .05
    over = np.clip(z - top, 0, None)
    z = np.minimum(z, top) - .06 * over
    side = np.sign(lean[0]) or 1
    dx = dx + side * over * .85
    spine = np.stack([x + dx, y + dy, z], -1)
    b = r.uniform(0, np.pi)
    twist = b + v * r.uniform(-2.2, 2.2)
    width = w * np.minimum(1, v * 9 + .35) * np.sqrt(np.clip((1 - v) * 7, 0, 1))
    across = np.stack([np.cos(twist) * width, np.sin(twist) * width, 0 * v], -1)
    L.add(spine, across, r.uniform(0, 1), .15 + .8 * v, .12 * x + .1 * y + r.uniform(-.05, .05), .075 * np.clip(z - g, 0, None) ** 1.4 * .55)


def stem_plant(L, S, x, y, h, r, leaf=.10, width=.022, gap=.050, whorl=3, lean=None):
    """細い茎に、葉が輪になって付く"""
    lean = lean if lean is not None else r.normal(0, .10, 2)
    lag, tint = .12 * x + .1 * y + r.uniform(-.06, .06), r.uniform(0, 1)
    g = ground(x, y)
    curve = r.normal(0, .05, 2)
    at = lambda v: np.stack([x + lean[0] * v ** 1.5 + curve[0] * np.sin(v * 4), y + lean[1] * v ** 1.5 + curve[1] * np.sin(v * 3), g + h * v], -1)
    soft = lambda z: .055 * np.clip(z - g, 0, None) ** 1.4
    v = np.linspace(0, 1, S.nv)
    p = at(v)
    S.add(p, np.stack([0 * v + .008, 0 * v, 0 * v], -1), tint, .15 + .8 * v, lag, soft(p[:, 2]))
    n = int(h / gap)
    for i in range(1, n + 1):
        k = i / n
        c = at(np.array([k]))[0]
        a0 = i * 1.1 + r.uniform(-.2, .2)
        size = leaf * (.75 + .35 * np.sin(np.pi * min(1, k * 1.05))) * r.uniform(.85, 1.15) * (1 if k < .93 else .6)
        rise = .25 + 1.0 * max(0, k - .82) / .18
        for j in range(whorl):
            a = a0 + 2 * np.pi * j / whorl
            d = np.array([np.cos(a), np.sin(a), 0])
            q = np.linspace(0, 1, L.nv)
            sp = c + d * (size * q)[:, None] * np.cos(min(rise, 1.2)) + np.array([0, 0, 1.]) * (size * (np.sin(min(rise, 1.2)) * q - .55 * q ** 2 * (1 - max(0, k - .8) * 4)))[:, None]
            w = width * np.sin(np.pi * np.clip(q * .93 + .07, 0, 1)) ** .8
            L.add(sp, np.stack([-d[1] * w, d[0] * w, 0 * w], -1), np.clip(tint + r.normal(0, .15), 0, 1), k, lag, np.full(L.nv, soft(c[2])))


def rosette(L, S, x, y, n, size, r, z=None, wide=.36, up=.9):
    """根元から広がる、柄のある広い葉"""
    g = ground(x, y) if z is None else z
    lag = .12 * x + r.uniform(-.1, .1)
    for i in range(n):
        a = i * 2.4 + r.uniform(-.3, .3)
        d = np.array([np.cos(a), np.sin(a), 0])
        s = size * r.uniform(.7, 1.15)
        tilt = up * r.uniform(.65, 1.25)
        v = np.linspace(0, 1, S.nv)
        stalk = np.array([x, y, g]) + d * (s * .55 * v ** 1.3)[:, None] * np.cos(tilt) + np.array([0, 0, 1.]) * (s * .75 * v * np.sin(tilt))[:, None]
        tint = r.uniform(0, 1)
        soft = .10 * (stalk[:, 2] - g) * size
        S.add(stalk, np.stack([-d[1] * .009 + 0 * v, d[0] * .009 + 0 * v, 0 * v], -1), tint, .2 + 0 * v, lag, soft)
        q = np.linspace(0, 1, L.nv)
        lt = tilt * .75
        sp = stalk[-1] + d * (s * q * np.cos(lt))[:, None] + np.array([0, 0, 1.]) * (s * (np.sin(lt) * q - .62 * q ** 2))[:, None]
        w = s * wide * .5 * np.sin(np.pi * np.clip(q, 0, 1) ** .72) ** .75
        L.add(sp, np.stack([-d[1] * w, d[0] * w, .05 * s * np.sin(q * 14) * (w > 0)], -1), tint, .3 + .5 * q, lag, soft[-1] + .05 * s * q)


def tuft(L, x, y, h, r, w=.007, z=None):
    v = np.linspace(0, 1, L.nv)
    a = r.uniform(0, 2 * np.pi)
    b = r.uniform(.1, .7) * h
    g = ground(x, y) if z is None else z
    sp = np.stack([x + np.cos(a) * b * v ** 2, y + np.sin(a) * b * v ** 2, g - .01 + h * v], -1)
    ww = w * (1 - v ** 2 * .9)
    L.add(sp, np.stack([-np.sin(a) * ww, np.cos(a) * ww, 0 * v], -1), r.uniform(0, 1), .2 + .7 * v, .12 * x + r.uniform(-.05, .05), .10 * h * v ** 1.5 * 1.2)


def rock(name, at, size, seed, mat, squash=(1, 1, 1), rot=0.0):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=7, radius=1)
    o = bpy.context.object
    o.name = name
    me = o.data
    p = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", p)
    p = p.reshape(-1, 3).astype(float)
    n = p.copy()
    k = 1 + .34 * fbm3(p * .9, seed, 3) + .30 * fbm3(p * 1.5, seed + 9, 5, True) + .07 * fbm3(p * 5, seed + 20, 4, True) + .022 * fbm3(p * 17, seed + 30, 3, True)
    p = n * k[:, None]
    # 平らに割れた面
    r = np.random.default_rng(seed)
    for _ in range(9):
        d = r.normal(0, 1, 3)
        d /= np.linalg.norm(d)
        q = p @ d
        lim = r.uniform(.72, .95)
        p -= np.outer(np.clip(q - lim, 0, None) * .82, d)
    p *= np.array(squash) * size
    c, s = math.cos(rot), math.sin(rot)
    p = np.stack([p[:, 0] * c - p[:, 1] * s, p[:, 0] * s + p[:, 1] * c, p[:, 2]], -1)
    x, y = at
    p += (x, y, ground(x, y) + size * squash[2] * .42)
    me.vertices.foreach_set("co", p.astype(np.float32).ravel())
    me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
    me.materials.append(mat)
    me.update()
    return p


def branch(points, radii, seed, mat, ns=260, na=48):
    c = fm.rows3(points)
    t = np.linspace(0, 1, ns)
    p = c(t)
    rad = fm.spline(np.linspace(0, 1, len(radii)), np.array(radii, float), t)
    d = np.gradient(p, axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None]
    ref = np.array([0, 1., .2])
    a = np.cross(d, ref)
    a /= np.linalg.norm(a, axis=1)[:, None]
    b = np.cross(d, a)
    ang = np.linspace(0, 2 * np.pi, na, endpoint=False)
    dirs = a[:, None] * np.cos(ang)[None, :, None] + b[:, None] * np.sin(ang)[None, :, None]
    base = (p[:, None] + dirs * rad[:, None, None]).reshape(-1, 3)
    k = 1 + .32 * fbm3(base * np.array([2.2, 2.2, 2.2]), seed, 4).reshape(ns, na) + .14 * np.sin(ang * 5 + t[:, None] * 9 + seed)
    v = (p[:, None] + dirs * (rad[:, None] * k)[..., None]).reshape(-1, 3)
    i, j = np.meshgrid(np.arange(ns - 1), np.arange(na), indexing="ij")
    q = (j + 1) % na
    f = np.stack([i * na + j, i * na + q, (i + 1) * na + q, (i + 1) * na + j], -1).reshape(-1, 4)
    ln = t * np.linalg.norm(np.diff(p, axis=0), axis=1).sum()
    uv = np.stack([np.stack([j / na, ln[i]], -1), np.stack([(j + 1) / na, ln[i]], -1), np.stack([(j + 1) / na, ln[i + 1]], -1), np.stack([j / na, ln[i + 1]], -1)], -2).reshape(-1, 2)
    mesh("wood", v, f, uv, mat=mat)
    return v, np.repeat(d, na, 0), dirs.reshape(-1, 3)


def pebbles(n, r):
    """砂の上の小石"""
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1)
    o = bpy.context.object
    me = o.data
    p = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", p)
    p = p.reshape(-1, 3)
    f = np.empty(len(me.polygons) * 3, np.int32)
    me.polygons.foreach_get("vertices", f)
    f = f.reshape(-1, 3)
    bpy.data.objects.remove(o)
    vs, fs, tint = [], [], []
    for i in range(n):
        x, y = r.uniform(-3.2, 3.2), r.uniform(-1.2, 2)
        size = np.clip(r.lognormal(-4.35, .55), .006, .055)
        q = p * (1 + .25 * noise3(p * 1.3 + i * 3.7, 77)[:, None]) * size * np.array([r.uniform(.8, 1.3), r.uniform(.8, 1.3), r.uniform(.5, .8)])
        a = r.uniform(0, 6.3)
        q = np.stack([q[:, 0] * np.cos(a) - q[:, 1] * np.sin(a), q[:, 0] * np.sin(a) + q[:, 1] * np.cos(a), q[:, 2]], -1)
        vs.append(q + (x, y, ground(x, y) + size * .2))
        fs.append(f + i * len(p))
        tint.append(np.full(len(p), r.random()))
    o = mesh("pebbles", np.concatenate(vs), np.concatenate(fs), mat=pebble_mat())
    o.data.attributes.new("tint", "FLOAT", "POINT").data.foreach_set("value", np.concatenate(tint).astype(np.float32))


class Tank:
    def __init__(self, front=False):
        """front なら、金魚の手前に来る水草だけを作る"""
        r = np.random.default_rng(4)
        self.plants = []
        green = ((.012, .050, .006), (.055, .165, .016), (.16, .30, .035))
        long = Leaves("vallis", leaf_mat("vallis", *green, trans=.5), 3, 34)
        stalk = Leaves("stalk", leaf_mat("stalk", (.05, .07, .012), (.10, .13, .03), (.20, .12, .05), trans=.2), 2, 10)
        broad = Leaves("broad", leaf_mat("broad", (.010, .042, .008), (.030, .105, .014), (.050, .150, .020), .35, .28, .28), 7, 12)
        if front:
            for i in range(9):
                x = -2.02 + r.uniform(-.20, .16)
                ribbon(long, x, -.95 + r.uniform(-.12, .12), r.uniform(1.6, 3.1), r.uniform(.026, .036), r, (r.uniform(-.25, .30), r.uniform(-.1, .1)), .6)
            for x, y, n, s in ((-1.72, -1.02, 9, .40), (-2.15, -.90, 9, .46), (1.95, -1.05, 10, .34), (2.22, -.95, 9, .40)):
                rosette(broad, stalk, x, y, n, s, r)
            self.plants = [long, stalk, broad]
            for p in self.plants:
                p.build()
            return

        g = np.linspace(-1, 1, 420)
        gx, gy = np.meshgrid(g * 4, g * 2.1 + .75)
        k = 420
        z = ground(gx, gy) + .006 * fm.fbm((k, k), (60, 100), 8)
        i, j = np.meshgrid(np.arange(k - 1), np.arange(k - 1), indexing="ij")
        f = np.stack([i * k + j, i * k + j + 1, (i + 1) * k + j + 1, (i + 1) * k + j], -1).reshape(-1, 4)
        mesh("sand", np.stack([gx, gy, z], -1).reshape(-1, 3), f, mat=sand_mat())
        pebbles(1500, r)
        rm = rock_mat()
        rocks = [rock("r1", (.98, .72), .50, 3, rm, (1.05, .8, 1.10), .3), rock("r2", (1.58, .42), .33, 8, rm, (1.2, .8, .85), -.4), rock("r3", (.42, .52), .25, 15, rm, (1.25, .9, .70), .8),
                 rock("r4", (-1.42, .95), .30, 23, rm, (1.1, .8, .95), .1), rock("r5", (1.22, .02), .13, 31, rm, (1.3, 1, .7), 1.0), rock("r6", (.05, .33), .10, 37, rm, (1.3, 1, .7), .2), rock("r7", (-1.08, .55), .13, 41, rm, (1.2, 1, .75), 2.0)]
        wm = wood_mat()
        woods = [branch([(2.0, .9, .05), (1.45, .95, .75), (.85, 1.0, 1.18), (.15, .95, 1.42), (-.42, .80, 1.50)], (.17, .125, .085, .050, .012), 2, wm),
                 branch([(1.10, .97, 1.02), (.95, .75, 1.35), (.62, .55, 1.62), (.42, .42, 1.95)], (.07, .052, .032, .008), 6, wm, 160, 32),
                 branch([(.45, .97, 1.33), (.12, 1.15, 1.10), (-.22, 1.2, .98)], (.045, .030, .006), 7, wm, 120, 28),
                 branch([(1.62, .92, .55), (1.95, .6, .9), (2.15, .42, 1.35)], (.08, .045, .010), 9, wm, 140, 28)]
        # 奥の長い葉
        for i in range(150):
            left = i % 5 < 3
            x = r.uniform(-2.9, -1.25) if left else r.uniform(1.75, 3.0)
            y = r.uniform(1.0, 1.85)
            ribbon(long, x, y, r.uniform(1.5, 3.2), r.uniform(.022, .036), r, (r.uniform(-.2, .35) * (1 if left else -1), r.uniform(-.15, .1)), 1.0)
        for i in range(34):
            ribbon(long, r.uniform(-1.2, 1.7), r.uniform(1.5, 1.95), r.uniform(.9, 2.0), r.uniform(.018, .028), r, (r.uniform(-.3, .3), 0), 1.0)
        # 茎のある水草: 左の手前は明るい緑、右は赤
        fresh = Leaves("rotala", leaf_mat("rotala", (.045, .130, .012), (.105, .26, .022), (.34, .50, .060), trans=.5), 3, 7)
        for i in range(150):
            stem_plant(fresh, stalk, -1.95 + r.normal(0, .30), .55 + r.normal(0, .20), r.uniform(.55, 1.25), r, .095, .018)
        red = Leaves("ludwigia", leaf_mat("ludwigia", (.05, .055, .012), (.16, .045, .018), (.52, .055, .040), trans=.5), 5, 8)
        for i in range(110):
            stem_plant(red, stalk, 2.12 + r.normal(0, .24), .62 + r.normal(0, .20), r.uniform(.50, 1.30), r, .12, .034, .062, 2)
        for i in range(80):
            stem_plant(fresh, stalk, -.72 + r.normal(0, .22), 1.45 + r.normal(0, .15), r.uniform(.45, .95), r, .085, .016)
        # 石と流木のきわの広い葉
        for x, y, n, s in ((.62, .20, 9, .25), (1.42, .10, 8, .22), (-1.25, .42, 10, .27), (.12, .82, 9, .30), (-1.62, .15, 9, .24)):
            rosette(broad, stalk, x, y, n, s, r)
        for (v, _, d), n in ((woods[0], 7), (woods[1], 2)):
            up = np.where(d[:, 2] > .6)[0]
            for i in r.choice(up, n, replace=False):
                rosette(broad, stalk, v[i, 0], v[i, 1], 6, .15, r, v[i, 2] - .01)
        # 前景の短い草
        hair = Leaves("hair", leaf_mat("hair", (.030, .095, .010), (.080, .20, .018), (.22, .36, .045), trans=.4), 2, 5)
        spots = [(-1.45, .02, .40, .20, 900), (-.62, .75, .40, .22, 800), (.75, -.05, .34, .16, 700), (1.95, .02, .42, .20, 900), (.1, 1.15, .6, .2, 500), (-2.35, -.2, .3, .3, 600)]
        for cx, cy, sx, sy, n in spots:
            for i in range(n * 3):
                tuft(hair, cx + r.normal(0, sx) * .8, cy + r.normal(0, sy) * .8, r.uniform(.05, .17) * (1.15 if r.random() < .3 else .8), r, .0052)
        # 流木と石のこけ
        moss = Leaves("moss", leaf_mat("moss", (.018, .060, .008), (.050, .140, .012), (.11, .21, .025), trans=.35), 2, 4)
        for (v, _, d), n in zip(woods, (2600, 900, 500, 500)):
            ok = np.where(d[:, 2] + .5 * noise3(v * 3, 5) > .45)[0]
            for i in r.choice(ok, n):
                tuft(moss, v[i, 0], v[i, 1], r.uniform(.02, .065), r, .006, v[i, 2])
        for v, n in zip(rocks[:3], (1500, 700, 500)):
            hi = np.where(noise3(v * 4, 6) + (v[:, 2] - v[:, 2].mean()) / np.ptp(v[:, 2]) * 2.2 > .75)[0]
            for i in r.choice(hi, n):
                tuft(moss, v[i, 0], v[i, 1], r.uniform(.015, .05), r, .006, v[i, 2])
        self.plants = [long, stalk, broad, fresh, red, hair, moss]
        for p in self.plants:
            p.build()

    def pose(self, t):
        for p in self.plants:
            p.sway(t)


class Light:
    """水面から差す光と、水の色"""
    def __init__(self, volume=True, surface=True, fish=False):
        s = bpy.context.scene
        w = s.world = bpy.data.worlds.new("w")
        w.use_nodes = True
        n = Nodes(w.node_tree)
        water_ = (.10, .30, .34, 1)
        if fish:
            # うろこの銀に映る、明るい水面と、手前の部屋の明かりと、砂からの照り返し
            up = n("ShaderNodeSeparateXYZ", (0, n("ShaderNodeTexCoord").outputs["Generated"])).outputs[2]
            shiny = ramp(n, n("ShaderNodeMapRange", (0, up), ("From Min", -1.), ("From Max", 1.)).outputs[0],
                         [(0, (6.5, 5.8, 4.7)), (.32, (9.5, 9.0, 8.0)), (.45, (4.5, 4.5, 4.2)), (.55, (6.5, 6.7, 6.4)), (.66, (12., 12.6, 12.)), (.80, (16., 17., 16.)), (1, (9., 10., 9.5))])
            pick = n("ShaderNodeMix", ("Factor", n("ShaderNodeLightPath").outputs["Is Glossy Ray"]), data_type="RGBA")
            pick.inputs[6].default_value = (*water_[:3], 1)
            w.node_tree.links.new(shiny, pick.inputs[7])
            water_ = pick.outputs[2]
        n("ShaderNodeOutputWorld", ("Surface", n("ShaderNodeBackground", ("Color", water_), ("Strength", .22)).outputs[0]))
        # 模様の付いた光: 模様の板を通して、上から平行な光を当てる
        l = bpy.data.lights.new("sun", "SUN")
        l.energy, l.angle, l.color = 42, math.radians(1.3), (1, .96, .88)
        o = bpy.data.objects.new("sun", l)
        bpy.context.collection.objects.link(o)
        o.location = (0, 0, 5)
        look(o, (0 if fish else SUN[0] * 5, SUN[1] * 5, 0))  # 金魚の絵は左右を反転して使うので、光を左右対称にする
        m, n = material("gobo")
        self.img = image("caustic", np.ones((512, 512)), True)
        uv = n("ShaderNodeMapping", ("Vector", n("ShaderNodeNewGeometry").outputs["Position"]), ("Scale", (1 / water.TILE,) * 3)).outputs[0]
        tex = n("ShaderNodeTexImage", ("Vector", uv), image=self.img, extension="REPEAT")
        n("ShaderNodeOutputMaterial", ("Surface", n("ShaderNodeBsdfTransparent", ("Color", tex.outputs[0])).outputs[0]))
        q = np.array([[-30, -30, 3.2], [30, -30, 3.2], [30, 30, 3.2], [-30, 30, 3.2]], float)
        gobo = mesh("gobo", q, np.array([[0, 1, 2, 3]]), smooth=False, mat=m)
        gobo.visible_camera = gobo.visible_diffuse = gobo.visible_glossy = gobo.visible_transmission = False

        def area(at, to, size, power, color):
            l = bpy.data.lights.new("a", "AREA")
            l.shape, l.size, l.size_y, l.energy, l.color = "RECTANGLE", *size, power, color
            o = bpy.data.objects.new("a", l)
            bpy.context.collection.objects.link(o)
            o.location = at
            look(o, to)
            o.visible_camera = o.visible_glossy = False
        area((0, .4, 3.0), (0, .4, 0), (6, 2.6), 150, (.86, 1, .98))
        area((0, -5, 2.2), (0, 0, .8), (5, 2.5), 110, (.88, .97, 1))
        if fish:
            # うろこを光らせる、前と奥からの光
            area((0, -4.5, 2.7), (0, 0, 1.2), (3.6, .8), 105, (1, .97, .92))
            area((0, -4.0, .5), (0, 0, 1.2), (3., .8), 26, (.85, .97, 1))
            area((0, 3.2, 2.2), (0, 0, 1.2), (3, .8), 160, (.80, 1, 1))
        if volume:
            # 遠くほど水の色にかすむ
            m, n = material("water")
            v = n("ShaderNodeVolumePrincipled")
            ab = n("ShaderNodeVolumeAbsorption", ("Color", (.46, .88, .93, 1)), ("Density", .17))
            em = n("ShaderNodeEmission", ("Color", (.040, .150, .185, 1)), ("Strength", .13))
            ad = n("ShaderNodeAddShader")
            m.node_tree.links.new(ab.outputs[0], ad.inputs[0])
            m.node_tree.links.new(em.outputs[0], ad.inputs[1])
            m.node_tree.nodes.remove(v)
            n("ShaderNodeOutputMaterial", ("Volume", ad.outputs[0]))
            bpy.ops.mesh.primitive_cube_add(size=1, location=(0, .45, 1.0))
            c = bpy.context.object
            c.scale = (7.8, 3.6, 3.6)
            c.data.materials.append(m)
            c.visible_shadow = False
            # 奥の壁
            m, n = material("back")
            z = n("ShaderNodeSeparateXYZ", (0, n("ShaderNodeNewGeometry").outputs["Position"])).outputs[2]
            col = ramp(n, n("ShaderNodeMapRange", (0, z), ("From Min", 0.), ("From Max", 2.6)).outputs[0], [(0, (.012, .050, .070)), (.45, (.035, .150, .200)), (1, (.17, .47, .56))])
            n("ShaderNodeOutputMaterial", ("Surface", n("ShaderNodeEmission", ("Color", col), ("Strength", .75)).outputs[0]))
            q = np.array([[-6, 2.15, -1], [6, 2.15, -1], [6, 2.15, 4], [-6, 2.15, 4]], float)
            mesh("back", q, np.array([[0, 1, 2, 3]]), smooth=False, mat=m).visible_shadow = False
        self.top = None
        if surface:
            m, n = material("surface")
            g = n("ShaderNodeBsdfGlossy", ("Color", (.80, .95, .96, 1)), ("Roughness", .015))
            n("ShaderNodeOutputMaterial", ("Surface", g.outputs[0]))
            k = 360
            a = np.linspace(-1, 1, k)
            self.gx, self.gy = np.meshgrid(a * 3.8, a * 1.75 + .42)
            i, j = np.meshgrid(np.arange(k - 1), np.arange(k - 1), indexing="ij")
            f = np.stack([i * k + j, (i + 1) * k + j, (i + 1) * k + j + 1, i * k + j + 1], -1).reshape(-1, 4)
            self.top = mesh("surface", np.zeros((k * k, 3)), f, mat=m)
            self.top.visible_shadow = self.top.visible_diffuse = False

    def pose(self, t):
        c = water.caustic(t, over=3)
        self.pattern = c
        px = np.ones((512, 512, 4), np.float32)
        px[..., :3] = np.clip((.2 + .8 * c) / 9, 0, 1)[..., None]
        self.img.pixels.foreach_set(px.ravel())
        self.img.update()
        if self.top:
            h, *_ = water.height(self.gx, self.gy, t)
            move(self.top, np.stack([self.gx, self.gy, SURFACE + h * 1.5], -1).reshape(-1, 3))


def camera(w, h):
    s = bpy.context.scene
    cam = bpy.data.cameras.new("c")
    o = bpy.data.objects.new("c", cam)
    bpy.context.collection.objects.link(o)
    o.location = (0, -7.2, 1.72)
    cam.sensor_width = 36
    cam.lens = 36 * 7.2 / 4.35  # 金魚の泳ぐ所(y = 0)で、横幅が 4.35
    look(o, (0, 0, 1.17))
    cam.dof.use_dof = True
    cam.dof.focus_distance = 7.45
    cam.dof.aperture_fstop = 1.1
    s.camera = o
    return o
