"""金魚を作る。build() のあと pose() で動かす"""
import bpy, numpy as np
import fish_model as fm
from scene_util import *


def skin_mat():
    m, n = material("skin")
    c, b, g, r, a = fm.skin()
    tex = lambda name, a, data=True: n("ShaderNodeTexImage", image=image(name, a, data), extension="EXTEND")
    bump = n("ShaderNodeBump", ("Strength", .7), ("Distance", .008), ("Height", tex("bump", b).outputs[0]))
    p = n("ShaderNodeBsdfPrincipled", ("Base Color", tex("color", c, False).outputs[0]), ("Metallic", tex("gold", g).outputs[0]),
          ("Roughness", tex("rough", r).outputs[0]), ("Normal", bump.outputs[0]),
          ("Subsurface Weight", .22), ("Subsurface Radius", (1., .25, .08)), ("Subsurface Scale", .03),
          ("Alpha", tex("alpha", a).outputs[0]), ("Coat Weight", .35), ("Coat Roughness", .16), ("Specular IOR Level", .6))
    n("ShaderNodeOutputMaterial", ("Surface", p.outputs[0]))
    return m


def fin_mat(name, rays, seed, base, end):
    m, n = material(name)
    ray, alpha, bump, v, nz = fm.ray_map(rays, seed)
    t = fm.smooth(.0, .95, v + .25 * (nz - .5))[..., None]
    col = np.array(base) * (1 - t) + np.array(end) * t
    col = col * (1 - .38 * ray[..., None] * (1 - .5 * t))
    ci, ai, bi = image(name + "c", col), image(name + "a", alpha, True), image(name + "b", bump, True)
    tc, ta, tb = (n("ShaderNodeTexImage", image=i, extension="EXTEND").outputs[0] for i in (ci, ai, bi))
    bp = n("ShaderNodeBump", ("Strength", .5), ("Distance", .004), ("Height", tb)).outputs[0]
    p = n("ShaderNodeBsdfPrincipled", ("Base Color", tc), ("Roughness", .32), ("Normal", bp), ("Metallic", .12), ("Coat Weight", .3), ("Coat Roughness", .2))
    tr = n("ShaderNodeBsdfTranslucent", ("Color", tc), ("Normal", bp))
    mix = n("ShaderNodeMixShader", ("Fac", .62))
    m.node_tree.links.new(p.outputs[0], mix.inputs[1])
    m.node_tree.links.new(tr.outputs[0], mix.inputs[2])
    clear = n("ShaderNodeBsdfTransparent")
    out = n("ShaderNodeMixShader", ("Fac", ta))
    m.node_tree.links.new(clear.outputs[0], out.inputs[1])
    m.node_tree.links.new(mix.outputs[0], out.inputs[2])
    n("ShaderNodeOutputMaterial", ("Surface", out.outputs[0]))
    return m


def eye_mat():
    """横を向いた軸からの角度で、瞳・虹彩・ふちを塗り分ける"""
    m, n = material("eye")
    h, w = 256, 512
    r = (np.arange(h)[:, None] + .5) / h  # 0: 真横
    a = (np.arange(w)[None] + .5) / w
    streak = fm.fbm((h, w), (2, 60), 9)
    pupil = fm.smooth(.215, .200, r)
    ring = np.exp(-((r - .222) / .012) ** 2)
    iris = np.array((.80, .33, .04)) * (.45 + .9 * streak[..., None])
    outer = np.array((.30, .035, .01))
    c = iris * (1 - fm.smooth(.27, .36, r))[..., None] + outer * fm.smooth(.27, .36, r)[..., None]
    c = c + np.array((1., .75, .3)) * ring[..., None] * .5
    c = c * (1 - pupil[..., None]) + np.array((.002, .002, .003)) * pupil[..., None]
    metal = (1 - pupil) * (1 - fm.smooth(.27, .36, r)) * .75
    tex = lambda name, x, d: n("ShaderNodeTexImage", image=image(name, x, d), extension="EXTEND").outputs[0]
    p = n("ShaderNodeBsdfPrincipled", ("Base Color", tex("eyec", np.broadcast_to(c, (h, w, 3)), False)), ("Metallic", tex("eyem", np.broadcast_to(metal, (h, w)), True)),
          ("Roughness", .35), ("Coat Weight", 1.), ("Coat Roughness", .02), ("Coat IOR", 1.7))
    n("ShaderNodeOutputMaterial", ("Surface", p.outputs[0]))
    return m


def eyeball(sgn, nr=48, na=64):
    t = np.linspace(0, np.pi, nr)
    a = np.linspace(0, 2 * np.pi, na, endpoint=False)
    R = fm.EYE_R
    y = np.cos(t)[:, None] * R * .72
    x = np.sin(t)[:, None] * np.cos(a)[None] * R
    z = np.sin(t)[:, None] * np.sin(a)[None] * R
    c = fm.EYE
    wid = np.interp(c[0], fm.S, fm.WID)
    v = np.stack([c[0] + x, sgn * (wid - .014 + np.broadcast_to(y, x.shape)), c[2] + z], -1).reshape(-1, 3)
    i, j = np.meshgrid(np.arange(nr - 1), np.arange(na), indexing="ij")
    k = (j + 1) % na
    f = np.stack([i * na + j, i * na + k, (i + 1) * na + k, (i + 1) * na + j], -1).reshape(-1, 4)
    q = lambda i, j: np.stack([j / na, i / (nr - 1)], -1)
    uv = np.stack([q(i, j), q(i, j + 1), q(i + 1, j + 1), q(i + 1, j)], -2).reshape(-1, 2)
    return v, f if sgn < 0 else f[:, ::-1], uv if sgn < 0 else uv.reshape(-1, 4, 2)[:, ::-1].reshape(-1, 2)


class Fish:
    def __init__(self):
        self.root = bpy.data.objects.new("fish", None)
        bpy.context.collection.objects.link(self.root)
        self.rest, self.objects = {}, {}
        v, f, uv = fm.body()
        self.add("body", v, f, uv, skin_mat())
        em = eye_mat()
        for s in (1, -1):
            self.add(f"eye{s}", *eyeball(s), em)
        red, orange, pale = (.88, .06, .004), (1., .22, .015), (1., .56, .24)
        looks = {"dorsal": (red, orange, 1), "tail": ((.92, .10, .006), pale, 2), "anal": (orange, pale, 3), "pelvic": (orange, pale, 4), "pectoral": ((1., .34, .06), pale, 5)}
        for name, p, f, uv, rays in fm.fins():
            base, end, seed = looks[name.rstrip("-1")]
            self.add(name, p, f, uv, fin_mat(name, rays, seed, base, end))

    def add(self, name, v, f, uv, mat):
        o = mesh(name, v, f, uv, mat=mat)
        o.parent = self.root
        self.rest[name], self.objects[name] = v, o

    def pose(self, phase, amp=1.0, turn=0.0, flare=1.0):
        parts = dict(self.rest)
        for name, p, *_ in fm.fins(phase, flare):
            parts[name] = p
        for name, p in parts.items():
            q = fm.swim(p, phase, amp, turn)
            q[:, 0] -= .62  # 体の中ほどを原点に
            move(self.objects[name], q)
