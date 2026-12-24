"""金魚を作る。build() のあと pose() で動かす"""
import bpy, numpy as np
import fish_model as fm
from scene_util import *

MIDDLE = .62  # 絵の中心に置く所の x


def textures(n):
    """絵を貼るノードを作る"""
    def tex(name, a, data=True):
        return n("ShaderNodeTexImage", image=image(name, a, data), extension="EXTEND").outputs[0]
    return tex


def coat_mat(name, maps, depth):
    """体とえらぶた。銀の下地に、赤い色素が重なる"""
    m, n = material(name)
    c, b, g, r, a = maps
    tex = textures(n)
    bump = n("ShaderNodeBump", ("Strength", 1.), ("Distance", depth), ("Height", tex(name + "b", b))).outputs[0]
    p = n("ShaderNodeBsdfPrincipled", ("Base Color", tex(name + "c", c, False)), ("Metallic", tex(name + "g", g)), ("Roughness", tex(name + "r", r)), ("Normal", bump),
          ("Subsurface Weight", .10), ("Subsurface Radius", (1., .22, .06)), ("Subsurface Scale", .018), ("Specular IOR Level", .14),
          ("Alpha", tex(name + "a", a)))  # 水の中では、表面のつやはほとんど出ない
    n("ShaderNodeOutputMaterial", ("Surface", p.outputs[0]))
    return m


LOOKS = {  # 根元、中ほど、先の色
    "dorsal": ((.62, .030, .002), (.80, .085, .005), (1., .46, .18)), "tail": ((.62, .032, .002), (.82, .105, .007), (1., .74, .52)),
    "anal": ((.70, .060, .005), (.86, .15, .015), (1., .62, .36)), "pelvic": ((.70, .060, .005), (.86, .15, .015), (1., .62, .36)), "pectoral": ((.74, .070, .006), (.88, .18, .025), (1., .62, .36))}


def fin_mat(kind):
    m, n = material(kind)
    ray, alpha, bump, fade, lead = fm.ray_map(kind)
    base, mid, end = LOOKS[kind]
    c = fm.mix(fm.mix(np.broadcast_to(np.array(base), fade.shape + (3,)), mid, fm.smooth(.04, .45, fade)), end, fm.smooth(.52, .92, fade))
    c = fm.mix(c, c * np.array((.86, .55, .40)), ray * .50 * (1 - .7 * fade))  # すじは、膜より濃い
    c = fm.mix(c, base, lead * .45 * (1 - fade))
    tex = textures(n)
    color = tex(kind + "c", c, False)
    bp = n("ShaderNodeBump", ("Strength", .8), ("Distance", .0016), ("Height", tex(kind + "b", bump))).outputs[0]
    p = n("ShaderNodeBsdfPrincipled", ("Base Color", color), ("Roughness", .36), ("Normal", bp), ("Specular IOR Level", .35))
    tr = n("ShaderNodeBsdfTranslucent", ("Color", color), ("Normal", bp))
    both = n("ShaderNodeMixShader", ("Fac", .55))
    out = n("ShaderNodeMixShader", ("Fac", tex(kind + "a", alpha)))
    link = m.node_tree.links.new
    link(p.outputs[0], both.inputs[1])
    link(tr.outputs[0], both.inputs[2])
    link(n("ShaderNodeBsdfTransparent").outputs[0], out.inputs[1])
    link(both.outputs[0], out.inputs[2])
    n("ShaderNodeOutputMaterial", ("Surface", out.outputs[0]))
    return m


def eye_mat():
    """正面から見た、瞳・銀のふち・虹彩"""
    m, n = material("eye")
    w = 512
    g = (np.arange(w) + .5) / w * 2 - 1
    x, z = np.meshgrid(g, g)
    r, t = np.hypot(x, z), np.arctan2(z, x)
    noise = fm.fbm((w, w), (24, 24), 9)
    streak = .5 + .5 * np.sin(t * 60 + 9 * noise)
    speck = fm.fbm((w, w), (70, 70), 19, 2)
    pupil = fm.smooth(.555, .530, np.hypot(x + .02, z))
    ring = fm.smooth(.54, .56, r) * fm.smooth(.69, .60, r + .10 * (noise - .5)) * (.55 + .45 * fm.smooth(.5, -.6, z + .5 * x))
    iris = np.array((.62, .22, .035)) * (.35 + .9 * noise + .35 * streak * speck)[..., None]
    iris = fm.mix(iris, (.74, .50, .26), fm.smooth(.1, -.7, z) * .45 * (.4 + speck))  # 下は明るい
    iris = fm.mix(iris, (.10, .022, .006), fm.smooth(.35, .9, z + .5 * (noise - .5)) * .75)  # 上は暗い
    c = fm.mix(iris, (.88, .78, .62), ring * (.60 + .40 * noise))
    dark = fm.smooth(.82, 1.0, r)
    c = fm.mix(c, (.060, .010, .005), dark * .85)
    c = fm.mix(c, (.0010, .0010, .0014), pupil)
    metal = np.clip((1 - pupil) * (1 - dark) * (.35 + .6 * ring + .3 * speck), 0, 1)
    spark = 1.6 * fm.smooth(.15, .07, np.hypot(x + .17, z - .27))  # 水面の光の映り込み
    tex = textures(n)
    p = n("ShaderNodeBsdfPrincipled", ("Emission Color", tex("eyes", spark)), ("Emission Strength", 1.), ("Base Color", tex("eyec", c, False)), ("Metallic", tex("eyem", metal)), ("Roughness", .32), ("Specular IOR Level", .05), ("Coat Weight", 1.), ("Coat Roughness", .02), ("Coat IOR", 1.10))
    n("ShaderNodeOutputMaterial", ("Surface", p.outputs[0]))
    return m


def eyeball(sgn, look=0.0, nr=40, na=72):
    """look は目の動き。1 で少し後ろを見る"""
    r = np.sin(np.linspace(0, np.pi / 2, nr))
    a = np.linspace(0, fm.TAU, na, endpoint=False)
    x, z = r[:, None] * np.cos(a), r[:, None] * np.sin(a)
    y = np.sqrt(np.clip(1 - r ** 2, 0, 1))[:, None] * np.ones(na) * .58
    b = np.radians(9) * look
    x, y = x * np.cos(b) + y * np.sin(b), y * np.cos(b) - x * np.sin(b)
    R, c = fm.EYE_R, fm.EYE
    deep = float(fm.side(c[0], c[2])) - .0125
    # 顔の面に沿って、少し前を向く
    out = deep + y * R + (x * R) * .30
    return np.stack([c[0] + x * R, sgn * out, c[2] + z * R], -1).reshape(-1, 3)


def eye_faces(sgn, nr=40, na=72):
    r = np.sin(np.linspace(0, np.pi / 2, nr))
    a = np.linspace(0, fm.TAU, na, endpoint=False)
    uv = np.stack([.5 + .5 * r[:, None] * np.cos(a), .5 + .5 * r[:, None] * np.sin(a)], -1).reshape(-1, 2)
    f = fm.grid(nr, na, True)
    if sgn > 0:
        f = f[:, ::-1]
    return f, uv[f].reshape(-1, 2)


class Fish:
    def __init__(self):
        self.root = bpy.data.objects.new("fish", None)
        bpy.context.collection.objects.link(self.root)
        self.objects = {}
        q = fm.pose("swim", 0)
        parts = self.parts(q)
        self.add("body", parts, fm.body_faces(), coat_mat("skin", fm.skin(), fm.THICK))
        gm, em = coat_mat("gill", fm.gill_skin(), fm.THICK), eye_mat()
        for s in (1, -1):
            self.add(f"gill{s}", parts, fm.gill_faces(s), gm)
            self.add(f"eye{s}", parts, eye_faces(s), em)
        fins = {kind: fin_mat(kind) for kind in fm.COUNT}
        for name in fm.SIZE:
            self.add(name, parts, fm.fin_faces(name), fins[name.rstrip("-1")])

    @staticmethod
    def parts(q):
        out = {"body": fm.body(q["gape"], q["flare"])}
        for s in (1, -1):
            out[f"gill{s}"] = fm.gill(s, q["flare"])
            out[f"eye{s}"] = eyeball(s, q["look"])
        return out | fm.fins(q)

    def add(self, name, parts, faces, mat):
        o = mesh(name, parts[name], *faces, mat=mat)
        o.parent = self.root
        self.objects[name] = o

    def pose(self, kind, t, turn=0.0):
        q = fm.pose(kind, t, turn)
        for name, p in self.parts(q).items():
            p = fm.swim(p, q["phase"], q["amp"], q["turn"])
            p[:, 0] -= MIDDLE
            move(self.objects[name], p)
