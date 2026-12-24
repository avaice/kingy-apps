"""コメットの形・模様・動きを作る。長さは体長(口から尾の付け根まで)を 1 とする。x: 口から尾へ、y: 体の横、z: 上"""
import numpy as np

TAU = 2 * np.pi

# 体の輪郭。x ごとの、背・腹の高さと、横幅の半分
S = np.array([0, .012, .03, .06, .10, .15, .21, .28, .36, .44, .52, .60, .68, .76, .83, .89, .95, 1.0, 1.04])
TOP = np.array([.014, .030, .046, .065, .085, .113, .140, .163, .180, .187, .182, .165, .141, .115, .095, .084, .081, .083, .086])
BOT = np.array([-.016, -.031, -.050, -.076, -.104, -.133, -.158, -.178, -.192, -.196, -.190, -.174, -.149, -.118, -.093, -.080, -.077, -.079, -.082])
WID = np.array([.022, .032, .041, .052, .062, .072, .083, .091, .095, .094, .088, .078, .064, .049, .035, .024, .015, .008, .004])

EYE, EYE_R = np.array([.128, 0, .004]), .0405  # 目の中心の x と z、目の大きさ
HINGE = np.array([.062, -.030])  # あごの付け根の x と z
LIP = .060  # 口の動きが伝わる所まで


def spline(xs, ys, x):
    """自然な 3 次スプライン"""
    n = len(xs)
    h = np.diff(xs)
    a = np.zeros((n, n))
    b = np.zeros(n)
    a[0, 0] = a[-1, -1] = 1
    for i in range(1, n - 1):
        a[i, i - 1:i + 2] = h[i - 1], 2 * (h[i - 1] + h[i]), h[i]
        b[i] = 6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1])
    m = np.linalg.solve(a, b)
    x = np.clip(x, xs[0], xs[-1])
    i = np.clip(np.searchsorted(xs, x, side="right") - 1, 0, n - 2)
    t = x - xs[i]
    return ys[i] + t * ((ys[i + 1] - ys[i]) / h[i] - h[i] * (2 * m[i] + m[i + 1]) / 6) + t * t * m[i] / 2 + t ** 3 * (m[i + 1] - m[i]) / (6 * h[i])


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bell(x, w):
    return np.exp(-(x / w) ** 2)


def grid(ni, nj, wrap=False):
    """(ni, nj) の格子の面"""
    i, j = np.meshgrid(np.arange(ni - 1), np.arange(nj if wrap else nj - 1), indexing="ij")
    k = (j + 1) % nj
    return np.stack([i * nj + j, i * nj + k, (i + 1) * nj + k, (i + 1) * nj + j], -1).reshape(-1, 4)


def corners(u, v, wrap=False):
    """格子の面の角ごとの uv。u は行、v は列"""
    a, b = u[:-1], u[1:]
    c, d = (v, np.append(v[1:], 1)) if wrap else (v[:-1], v[1:])
    a, c = np.meshgrid(a, c, indexing="ij")
    b, d = np.meshgrid(b, d, indexing="ij")
    return np.stack([np.stack([a, c], -1), np.stack([a, d], -1), np.stack([b, d], -1), np.stack([b, c], -1)], -2).reshape(-1, 2)


# ---- 体 ----
def section(s):
    top, bot, wid = spline(S, TOP, s), spline(S, BOT, s), spline(S, WID, s)
    return top, bot, wid, bot + (top - bot) * .55


POWER = 2.25  # 断面の角ばり


def side(x, z):
    """体の表面の y"""
    top, bot, wid, mid = section(x)
    c = np.clip(np.where(z >= mid, (z - mid) / (top - mid), (mid - z) / (mid - bot)), 0, 1)
    return wid * (1 - c ** POWER) ** (1 / POWER)


def gill_front(z):
    """えらぶたの前のふち"""
    return .205 - .55 * (z + .045) ** 2 + .10 * (z + .045)


def gill_back(z):
    """えらぶたの後ろのふち"""
    return .312 - 3.3 * np.abs(z + .032) ** 2.05 - .035 * smooth(-.05, -.14, z)


def lips(ang, gape):
    """唇の先の輪。gape は口の開き 0〜1。開くと、唇が前へつき出て筒になり、下あごが下がる"""
    c, s = np.cos(ang), np.abs(np.sin(ang))
    x = (.026 - .012 * gape) * s ** 1.6 + .004 * smooth(0, -1, c)
    z = -.004 - .25 * x + c * (.0125 + .0090 * gape)
    y = np.sin(ang) * (.0225 + .0020 * gape)
    low = smooth(.35, -.35, c)
    x = x - .026 * gape
    z = z - .007 * gape
    a = .30 * gape * low
    dx, dz = x - HINGE[0], z - HINGE[1]
    return HINGE[0] + dx * np.cos(a) - dz * np.sin(a), y, HINGE[1] + dx * np.sin(a) + dz * np.cos(a)


NS, NA = 460, 240
_s = np.linspace(0, 1, NS) ** 1.45 * 1.04
_ang = np.linspace(0, TAU, NA, endpoint=False)
# 口の中へ巻き込む輪: (後ろへ入る量, 高さの倍率, 幅の倍率)
_roll = np.array([(.060, .9, .75), (.034, .7, .82), (.016, .30, .88), (.008, .10, .91), (.003, .20, .94), (-.0012, .52, .97), (-.0015, .80, .99)])


def body(gape=0.0, flare=0.0):
    """体の網目の点。背が angle 0 で、右まわり"""
    s, ang = _s, _ang
    top, bot, wid, mid = section(s)
    ca, sa = np.cos(ang), np.sin(ang)
    e = 2 / POWER
    cz, cy = np.sign(ca) * np.abs(ca) ** e, np.sign(sa) * np.abs(sa) ** e
    z = np.where(cz >= 0, mid[:, None] + (top - mid)[:, None] * cz, mid[:, None] + (mid - bot)[:, None] * cz)
    y = wid[:, None] * cy
    x = np.repeat(s[:, None], len(ang), 1)
    sg, flat = np.sign(y), np.abs(cy)
    # 目のくぼみと、まわりのふち
    d = np.hypot(x - EYE[0], z - EYE[2]) / EYE_R
    y += sg * flat * (.0060 * bell(d - 1.10, .16) - .012 * smooth(1.05, .80, d) + .0035 * bell(d, 1.7))
    # えらぶたの下のすきま
    f, b = gill_front(z), gill_back(z)
    tall = smooth(-.150, -.125, z) * smooth(.056, .036, z)
    y -= sg * flat * tall * .015 * smooth(f + .02, f + .05, x) * smooth(b + .004, b - .006, x)
    y += sg * flat * tall * .0025 * bell(x - b - .012, .012)
    # 鼻の穴
    n = np.hypot(x - .062, z - .026)
    y -= sg * .0060 * bell(n, .0055) * flat
    y += sg * .0030 * bell(np.hypot(x - .054, z - .026), .0050) * flat
    # えらを開くと、のどもふくらむ
    z -= .008 * flare * bell(x - .20, .07) * smooth(.2, -.8, cz)
    # 唇へつなぐ
    lx, ly, lz = lips(ang, gape)
    k = np.clip(1 - s / LIP, 0, 1)[:, None] ** (2.2 - .9 * gape)
    x0, y0, z0 = x[0].copy(), y[0].copy(), z[0].copy()
    x, y, z = x + (lx - x0) * k, y + (ly - y0) * k, z + (lz - z0) * k
    # 唇のふくらみと、そのすぐ後ろのくぼみ
    r = s[:, None]
    fat = .0030 * bell(r - .008, .008) - .0014 * bell(r - .026, .007)
    y += fat * sa * .9
    z += fat * np.sign(ca) * np.abs(ca) ** .6
    # 口の中
    cx, cz0 = lx.mean(), lz.mean()
    inner = [(lx + a, ly * c, cz0 + (lz - cz0 + .22 * (lx - cx)) * (b * (1 - g) + g * .86) - .22 * (lx - cx)) for (a, b, c), g in zip(_roll, gape * np.ones(len(_roll)))]
    x, y, z = (np.concatenate([np.stack([i[q] for i in inner]), w]) for q, w in enumerate((x, y, z)))
    return np.stack([x, y, z], -1).reshape(-1, 3)


U0 = .02  # 体の絵で、口の中に使う幅


def body_faces():
    n = len(_roll)
    u = np.concatenate([np.array([0, .1, .2, .35, .62, .80, .92]) * U0, U0 + _s]) / (U0 + 1.04)
    return grid(n + NS, NA, True), corners(u, _ang / TAU, True)


GILL = (70, 46)


def gill(sgn, flare=0.0):
    """えらぶた。前のふちを軸に開く"""
    a = np.linspace(0, 1, GILL[0])[:, None]
    b = np.linspace(0, 1, GILL[1])[None]
    z0 = .060 + (-.150 - .060) * a
    f, r = gill_front(z0), gill_back(z0)
    r = np.maximum(r, f + .012)
    x = f + (r - f) * b
    z = np.broadcast_to(z0, x.shape) + 0
    y = side(x, z)
    ends = np.clip(np.sin(np.pi * a), 0, 1) ** .5
    plate = bell(np.clip(np.abs(b - .47) - .24, 0, None), .10)
    # ふちへ向けて薄くなる、ゆるい丸み
    y = y + .0008 + ends * (.0050 * np.sin(np.pi * np.clip(b * .62, 0, 1)) + .0016 * plate)
    y = y - ends * .0045 * smooth(.90, 1.0, b)
    open_ = flare * ends * b ** 1.25
    y = y + open_ * .034
    x = x - open_ * .010
    return np.stack([x, sgn * y, z], -1).reshape(-1, 3)


def gill_faces(sgn):
    f = grid(*GILL)
    uv = corners(np.linspace(0, 1, GILL[0]), np.linspace(0, 1, GILL[1]))[:, ::-1]
    return (f, uv) if sgn < 0 else (f[:, ::-1], uv.reshape(-1, 4, 2)[:, ::-1].reshape(-1, 2))


# ---- 模様 ----
def noise(shape, cells, seed):
    """なめらかな乱数 0〜1。縦の端はつながる"""
    r = np.random.default_rng(seed)
    g = r.random((cells[0] + 1, cells[1] + 2))
    g[-1] = g[0]
    y = np.linspace(0, cells[0], shape[0], endpoint=False)
    x = np.linspace(0, cells[1], shape[1], endpoint=False)
    yi, xi = y.astype(int), x.astype(int)
    fy, fx = y - yi, x - xi
    fy, fx = (fy * fy * (3 - 2 * fy))[:, None], (fx * fx * (3 - 2 * fx))[None]
    a, b = g[yi][:, xi], g[yi][:, xi + 1]
    c, d = g[yi + 1][:, xi], g[yi + 1][:, xi + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def fbm(shape, cells, seed, n=4):
    total, amp, out = 0, 1, 0
    for k in range(n):
        out = out + amp * noise(shape, (cells[0] << k, cells[1] << k), seed + k)
        total += amp
        amp *= .5
    return out / total


def mix(p, q, t):
    return p + (np.asarray(q) - p) * np.asarray(t)[..., None]


def cloud(x, y, seed, n=3):
    """どの点でも求められる、なめらかな乱数 0〜1。1 が乱数の 1 ますの大きさ"""
    r = np.random.default_rng(seed).random((n, 64, 64))
    out, amp, total = 0, 1, 0
    for k in range(n):
        p, q = x * 2 ** k + 7.3 * k, y * 2 ** k + 3.1 * k
        i, j = np.floor(p).astype(int), np.floor(q).astype(int)
        f, g = p - i, q - j
        f, g = f * f * (3 - 2 * f), g * g * (3 - 2 * g)
        t = lambda a, b: r[k][(i + a) % 64, (j + b) % 64]
        out = out + amp * ((t(0, 0) * (1 - f) + t(1, 0) * f) * (1 - g) + (t(0, 1) * (1 - f) + t(1, 1) * f) * g)
        total += amp
        amp *= .55
    return out / total


def segments(x, z, points, closed=False):
    """折れ線までの距離と、線の上の位置 0〜1。closed なら内側を負にする"""
    p = np.array(points, float)
    # 角を丸める
    t = np.linspace(0, len(p) - (0 if closed else 1), len(p) * 6, endpoint=not closed)
    if closed:
        k = np.floor(t).astype(int)
        f = (t - k)[:, None]
        a, b, c, d = (p[(k + o) % len(p)] for o in (-1, 0, 1, 2))
        p = .5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f ** 2 + (3 * b - a - 3 * c + d) * f ** 3)
        p = np.concatenate([p, p[:1]])
    else:
        u = np.arange(len(p))
        p = np.stack([spline(u, p[:, k], t) for k in (0, 1)], -1)
    best, at, inside = np.full(x.shape, 9.), np.zeros(x.shape), np.zeros(x.shape, bool)
    for k in range(len(p) - 1):
        (ax, az), (bx, bz) = p[k], p[k + 1]
        ex, ez = bx - ax, bz - az
        w = np.clip(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez + 1e-12), 0, 1)
        d = np.hypot(x - ax - w * ex, z - az - w * ez)
        near = d < best
        best, at = np.where(near, d, best), np.where(near, (k + w) / (len(p) - 1), at)
        if closed:
            inside ^= ((az > z) != (bz > z)) & (x < ex * (z - az) / (ez + 1e-12) + ax)
    return (np.where(inside, -best, best) if closed else best), at


# 赤い色素の濃い順。GOLD と SILVER は、うろこの下の光る層
RED, SCARLET, ORANGE, AMBER = (.42, .012, .001), (.62, .036, .002), (.76, .115, .006), (.90, .33, .040)
GOLD, CREAM, SILVER = (1., .55, .12), (.86, .52, .28), (.86, .78, .68)
PLATE = [(.213, .026), (.232, .046), (.258, .052), (.279, .034), (.291, -.004), (.294, -.044), (.281, -.082), (.255, -.113), (.229, -.130), (.215, -.112), (.211, -.066), (.210, -.018)]
GROOVE = [(.176, .052), (.186, .022), (.190, -.020), (.187, -.062), (.172, -.096), (.140, -.114), (.100, -.100)]


def tint(x, z):
    """うろこと顔の細かい所を除いた、体の地の色と、光る層の濃さ"""
    top, bot, _, _ = section(np.clip(x, 0, 1.04))
    n, m = cloud(x * 7, z * 9, 11), cloud(x * 40, z * 40, 12)
    h = (z - bot) / (top - bot) + (n - .5) * .22 + (m - .5) * .06  # 0: 腹、1: 背
    c = mix(np.broadcast_to(np.array(SCARLET), h.shape + (3,)), ORANGE, smooth(.78, .42, h))
    c = mix(c, RED, smooth(.66, .95, h) * .85)
    low = smooth(.36, .10, h + .22 * smooth(.45, .85, x))
    c = mix(c, AMBER, low * .75)
    c = mix(c, CREAM, smooth(.22, .04, h + .30 * smooth(.45, .80, x)) * .75)
    g = .06 + .30 * smooth(.98, .55, h) * smooth(.0, .30, h) + .22 * low
    # 尾の付け根は赤い
    end = smooth(.86, .97, x)
    c = mix(c, SCARLET, end * .8)
    return c, np.clip(g * (1 - .8 * end), 0, 1), h


def face(x, z):
    """頭の色、光る層の濃さ、凹凸(長さ)。骨の板、溝、ほおの金色、目のふち"""
    c, g, h = tint(x, z)
    n, m, f = cloud(x * 16, z * 16, 21), cloud(x * 60, z * 60, 22), cloud(x * 150, z * 150, 23, 2)
    bump = (m - .5) * .0010 + (f - .5) * .0007
    ex, ez = x - EYE[0], z - EYE[2]
    d, t = np.hypot(ex, ez) / EYE_R, np.arctan2(ez, ex)
    # 頭の上は濃い赤のまだら。鼻先は朱
    c = c * (1 + (m - .5) * .34 + (f - .5) * .30)[..., None]
    c = mix(c, RED, smooth(.45, .75, n) * smooth(.45, .75, h) * .45)
    c = mix(c, (.80, .13, .012), smooth(.08, .02, x) * smooth(-.045, -.01, z) * .6)
    # あごの下からほおにかけては、銀色から金色へ
    low = smooth(-.010, -.062, z + .30 * (x - .13) * smooth(.13, .05, x) + (n - .5) * .030) * smooth(.030, .085, x)
    c = mix(c, (.88, .44, .16), low * .85)
    c = mix(c, (.95, .87, .77), smooth(-.040, -.085, z + (n - .5) * .040) * smooth(.04, .10, x) * .88)
    g = np.maximum(g * .4, low * np.clip(.30 + .95 * n, 0, .92))
    bump += low * ((n - .5) * .0050 + (m - .5) * .0022)  # しわのある銀紙のように光る
    # 目の下と後ろの骨。細かくざらついて光る
    arc = smooth(1.12, 1.25, d) * smooth(2.05, 1.65, d + .3 * (n - .5)) * smooth(.45, -.05, np.sin(t + .45)) * smooth(-.99, -.80, np.cos(t))
    speck = smooth(.36, .72, .55 * m + .45 * f)
    c = mix(c, (1., .50, .10), arc * (.35 + .5 * speck))
    g = np.maximum(g, arc * (.30 + .65 * speck))
    bump += arc * .0012
    # 前のえらぶたの溝: 溝は暗い赤、前のふちは光る
    p, w = segments(x, z, GROOVE)
    front = np.interp(z, [-.114, -.096, -.062, -.020, .022, .052], [.140, .172, .187, .190, .186, .176]) - x
    ends = smooth(0, .12, w) * smooth(1, .80, w)
    c = mix(c, (.95, .46, .13), bell(front - .013, .008) * ends * .55 * (.5 + m))
    g = np.maximum(g, bell(front - .013, .008) * ends * .55 * (.4 + m))
    c = mix(c, (.32, .016, .003), bell(p, .0050 + .0035 * n) * ends * (.25 + .60 * cloud(x * 22, z * 22, 24, 2)))
    g = g * (1 - .9 * bell(p, .0075) * ends)
    bump += ends * (.0022 * bell(front - .012, .009) - .0030 * bell(p, .0045))
    # 溝とえらぶたの板の間は赤い
    q, _ = segments(x, z, PLATE, True)
    q = q + (n - .5) * .010
    back = smooth(.192, .204, x + .15 * np.clip(-.06 - z, 0, None))
    c = mix(c, (.50, .030, .003), back * smooth(.050, .020, z) * smooth(-.150, -.105, z) * .75)
    c = mix(c, CREAM, back * smooth(-.105, -.150, z) * .6)
    # えらぶたの板: 上は金、下は銀、まん中は下のえらが赤黒くすける。骨のすじが、前の上の角から広がる
    on = smooth(.004, -.005, q)
    ang = np.arctan2(z - .040, x - .206)
    streak = cloud(ang * 13 + 40, np.hypot(x - .206, z - .040) * 9, 31, 2)
    fine = cloud(ang * 34 + 90, np.hypot(x - .206, z - .040) * 22, 32, 2)
    bright = smooth(.40, .68, .62 * cloud(x * 13, z * 11, 33, 2) + .50 * bell(np.hypot((x - .244) / .9, z - .008), .050) + .22 * smooth(-.05, -.11, z))
    gold = mix(np.broadcast_to(np.array((.74, .115, .010)), c.shape), (1., .50, .080), bright)
    gold = mix(gold, (.92, .70, .46), smooth(-.045, -.11, z) * (.35 + .5 * n))
    gold = mix(gold, (.42, .030, .005), bell(np.hypot((x - .266) / .7, z + .045), .034) * .60)
    blot = smooth(.50, .72, .6 * m + .4 * n)
    gold = mix(gold, (.70, .10, .010), blot * .35)
    c = mix(c, gold * (.62 + .66 * streak)[..., None], on * (.70 + .25 * m))
    shine = np.clip(bright * (.50 + 1.1 * (streak - .35) + .6 * (fine - .5)) + .10 - .25 * blot, 0, .95)
    g = g * (1 - on) + on * shine
    bump += on * (.0016 + .0022 * (streak - .5) + .0012 * (fine - .5) + .0030 * (n - .5))
    edge = bell(q - .001, .0045)
    c = mix(c, (.38, .020, .003), edge * smooth(-.13, -.06, z) * (.15 + .65 * n))
    g *= 1 - .8 * edge
    bump -= edge * .0014
    # 後ろのふちの膜
    rim = smooth(.226, .246, x) * smooth(.064, .046, z) * smooth(.008, .014, q)
    c = mix(c, mix(np.broadcast_to(np.array((.70, .055, .004)), c.shape), (.90, .40, .17), smooth(-.05, -.11, z)), rim * .85)
    g *= 1 - .75 * rim
    # 口の角から下がる溝と、下あごの線
    p, w = segments(x, z, [(.030, -.020), (.046, -.036), (.058, -.056), (.076, -.070)])
    c = mix(c, (.40, .030, .008), bell(p, .0035) * smooth(1, .5, w) * .6)
    bump -= .0016 * bell(p, .0035) * smooth(1, .6, w)
    # 目のまわりの皮: 内側は暗い溝、外側はだいだい色のふち
    c = mix(c, (.78, .12, .012), bell(d - 1.20, .10) * .55)
    g *= 1 - .7 * bell(d - 1.15, .12)
    c = mix(c, (.20, .016, .005), smooth(1.09, .98, d) * .85)
    g *= smooth(1.0, 1.10, d)
    # 鼻の穴
    k = np.hypot((x - .062) / 1.2, z - .026)
    c = mix(c, (.10, .010, .004), bell(k, .0050) * .85)
    c = mix(c, (.80, .20, .06), bell(np.hypot(x - .054, z - .026), .0050) * .5)
    return np.clip(c, 0, 1), np.clip(g, 0, 1), bump


ROWS = 18  # 片側のうろこの、背から腹までの列


def scales(x, a):
    """うろこ。a は 0: 背〜1: 腹。(うろこの中の前後 0〜1、後ろのふち、前のうろこの影、うろこごとの乱数 3 つ、縦のずれ)"""
    rows = a * ROWS
    # 尾へ向けて、少しずつ小さくなる
    xs = np.linspace(.2, 1.04, 400)
    size = np.interp(xs, [.2, .36, .5, .75, .9, 1.04], [.0265, .0290, .0282, .0232, .0190, .0172])
    count = np.cumsum(1 / size) * (xs[1] - xs[0])
    col = np.interp(x, xs, count - np.interp(.31, xs, count))
    R = 1.0
    shape = x.shape
    best, far, dyb = np.full(shape, 1e9), np.zeros(shape), np.zeros(shape)
    rr_, cc_ = np.zeros(shape, int), np.zeros(shape, int)
    c0, r0 = np.floor(col), np.floor(rows)
    near = np.full(shape, 9.)
    cand = []
    for dr in (-1, 0, 1, 2):
        rr = r0 + dr
        shift = np.where(rr % 2 == 0, 0, .5)
        for dc in (-2, -1, 0, 1, 2):
            cc = c0 + dc
            dx, dy = col - (cc + shift), (rows - rr) * .98
            d = np.sqrt((dx * .95) ** 2 + dy ** 2)
            order = cc + shift
            cand.append((d, order))
            take = (d < R) & (order < best)
            best = np.where(take, order, best)
            far = np.where(take, d, far)
            dyb = np.where(take, dy, dyb)
            rr_, cc_ = np.where(take, rr, rr_).astype(int), np.where(take, cc, cc_).astype(int)
    for d, order in cand:
        near = np.where((order < best) & (d >= R), np.minimum(near, d - R), near)
    t = np.random.default_rng(5).random((3, 64, 128))
    rnd = [k[rr_ % 64, cc_ % 128] for k in t]
    along = near / (near + (R - far) + 1e-6)  # 0: 前のうろこのふち、1: 自分のふち
    return along, far, near, rnd, dyb, rows, col


THICK = .0040  # 絵の凹凸 1 の高さ


def skin(w=3072, h=2048):
    """体の色・凹凸・光る層・粗さ・不透明さの絵。横が x、縦が angle"""
    u = (np.arange(w) + .5) / w * (U0 + 1.04) - U0
    ang = (np.arange(h) + .5) / h * TAU
    x = np.broadcast_to(np.clip(u, 0, None)[None], (h, w))
    top, bot, _, mid = section(np.clip(u, 0, None))
    ca = np.cos(ang)[:, None]
    cz = np.sign(ca) * np.abs(ca) ** (2 / POWER)
    z = np.where(cz >= 0, mid + (top - mid) * cz, mid + (mid - bot) * cz)
    a = np.where(ang < np.pi, ang, TAU - ang)[:, None] / np.pi + 0 * x
    color, silver, hh = tint(x, z)
    wide = int(np.searchsorted(u, .42))
    fc, fg, fb = face(x[:, :wide], z[:, :wide])
    n2, n3, n4 = cloud(x * 60, z * 60, 41), cloud(x * 14, z * 14, 42), cloud(x * 6, z * 8, 43)
    along, far, near, (r1, r2, r3), dy, rows, col = scales(x, a)
    behind = smooth(-.004, .010, x - gill_back(np.clip(z, -.16, .08)))
    nape = smooth(.215, .280, x - .10 * (1 - np.clip(a / .30, 0, 1)) + .05 * (n3 - .5))
    low = smooth(.27, .33, a)
    start = nape * (1 - low) + behind * low
    on = start * smooth(.985, .945, x)
    # 顔から体へ
    k = start[:, :wide]
    color, silver, face_b = color.copy(), silver.copy(), np.zeros((h, w))
    color[:, :wide] = mix(fc, color[:, :wide], k)
    silver[:, :wide] = fg * (1 - k) + silver[:, :wide] * k
    face_b[:, :wide] = fb * (1 - k)
    # えらのすぐ後ろの、つるりとした帯
    band = smooth(.030, .010, x - gill_back(np.clip(z, -.16, .08))) * behind * smooth(.07, .04, z)
    color = mix(color, mix(np.broadcast_to(np.array((.74, .075, .006)), color.shape), (.90, .56, .32), smooth(-.02, -.10, z)), band * .7)
    # 1 枚ごとに、前は影、後ろ半分は光る層がすけ、ふちは細く明るい
    shade = np.exp(-near / .13)
    edge = smooth(.78, .92, far) * smooth(1.02, .95, far)
    flank = smooth(.98, .62, hh) * smooth(-.02, .16, hh)
    plate = smooth(.05, .60, along) * smooth(1.02, .86, far)
    patch = smooth(.36, .66, n3 + .12 * (n4 - .5))  # 光る所は、かたまって現れる
    lit = plate * np.clip(.08 + (.25 + .95 * r1) * (.22 + .95 * patch), 0, 1.2) * (.16 + .84 * flank)
    glint = on * smooth(.66, .90, .62 * r1 + .52 * patch) * smooth(.25, .60, along) * smooth(1.02, .88, far) * flank  # とくに強く光るうろこ
    clear = .30 + .70 * smooth(.32, .62, n4)  # 模様のはっきりした所と、ぼんやりした所
    color = mix(color, color * np.array((.62, .40, .34)), on * shade * .42 * clear)
    color = mix(color, GOLD, on * np.clip(lit * .42, 0, .7))
    color = mix(color, (1., .60, .20), on * edge * (.05 + .30 * r2) * clear)
    color = color * (1 + on * (r3 - .5) * .34 + (n2 - .5) * .24 + (n3 - .5) * .35)[..., None]
    color = mix(color, (1., .54, .14), glint * .80)
    silver = silver * (1 - on * .85) + on * np.clip(lit * .70 + .30 * edge * r2 * clear + .05, 0, .8) * (1 - .8 * smooth(.88, .97, x))
    silver = np.maximum(silver, glint * .92)
    # 側線
    line = bell(rows - 9.0, .10) * bell(col % 1 - .5, .22) * on * smooth(.99, .9, x)
    color = mix(color, (.30, .014, .002), line * .45)
    # えらの中は暗い赤
    slit = smooth(0, .010, x - gill_front(z) - .022) * smooth(.001, -.010, x - gill_back(z)) * smooth(-.148, -.128, z) * smooth(.052, .036, z)
    color = mix(color, (.10, .005, .003), slit * .95)
    silver *= 1 - slit
    # 唇は明るく、口の中は暗い
    lip = bell(x - .004, .010) * (u > -.004)
    color = mix(color, (.84, .22, .08), lip * .55)
    inside = smooth(-.002, -.010, u)[None] + 0 * x
    color = mix(color, (.06, .007, .005), inside)
    silver *= 1 - np.maximum(inside, lip * .8)
    tilt = (r3 - .5) * 1.4 * (along - .5) + (r2 - .5) * 2.2 * dy
    bump = on * (.40 + .26 * smooth(0, .7, along) - .10 * smooth(.8, 1., along) + tilt + (n2 - .5) * .16) + (1 - on) * (.55 + face_b / THICK)
    rough = .38 + .12 * (n2 - .5) + .08 * (r3 - .5) * on - .15 * glint
    rough[:, :wide] -= .12 * fg * (1 - k)
    end = .990 - .030 * np.abs(cz) + .050 * (fbm((h, w), (120, 2), 41, 2) - .5)
    alpha = smooth(.030, -.030, x - end)
    return np.clip(color, 0, 1), bump, np.clip(silver, 0, 1), np.clip(rough, .05, 1), alpha


def gill_skin(w=512, h=1024):
    """えらぶたの絵。横が前から後ろ、縦が上から下"""
    a = ((np.arange(h) + .5) / h)[:, None]
    b = ((np.arange(w) + .5) / w)[None]
    z = .060 - .210 * a + 0 * b
    f, r = gill_front(z), np.maximum(gill_back(z), gill_front(z) + .012)
    x = f + (r - f) * b
    color, silver, bump = face(x, z)
    m = cloud(x * 60, z * 60, 41)
    # ふちは、光がすける薄い膜
    thin = smooth(.93, 1.0, b)
    color = mix(color, (.86, .16, .03), thin * .5)
    silver *= 1 - thin
    ends = smooth(0, .05, a) * smooth(1, .94, a)
    alpha = smooth(0, .12, b) * smooth(1.0, .985, b) * ends
    return color, .55 + bump / THICK, silver, np.clip(.36 - .12 * silver + .12 * (m - .5) + .08 * thin, .05, 1), alpha


# ---- ひれ ----
def rays(root, angle, length, nu, nv, plane=None):
    """根元 root(u) から、向き angle(u, v)(度。0 が後ろ、90 が上)へ、長さ length(u) だけ伸びるすじを並べた膜"""
    u, v = np.linspace(0, 1, nu)[:, None], np.linspace(0, 1, nv)[None]
    t = np.radians(angle(u, v)) * np.ones((nu, nv))
    step = length(u) / (nv - 1)
    dx, dz = np.cos(t) * step, np.sin(t) * step
    q = np.zeros((nu, nv, 3))
    q[:, 1:, 0], q[:, 1:, 2] = np.cumsum((dx[:, 1:] + dx[:, :-1]) / 2, 1), np.cumsum((dz[:, 1:] + dz[:, :-1]) / 2, 1)
    if plane is not None:
        q = q @ plane.T
    return q + root(u[:, 0])[:, None], u, v


def table(us, vs):
    us, vs = np.array(us, float), np.array(vs, float)
    return lambda u: spline(us, vs, u)


def rows3(points):
    p = np.array(points, float)
    t = np.linspace(0, 1, len(p))
    return lambda u: np.stack([spline(t, p[:, k], u) for k in range(3)], -1)


def basis(back, up):
    """ひれの面。back: すじの伸びる向き、up: 面の中でそれに直角な向き"""
    b = np.array(back, float)
    b /= np.linalg.norm(b)
    k = np.array(up, float)
    k -= b * (k @ b)
    k /= np.linalg.norm(k)
    return np.stack([b, np.cross(k, b), k], 1)


SIZE = {"dorsal": (150, 34), "tail": (280, 80), "anal": (60, 30), "pelvic1": (70, 32), "pelvic-1": (70, 32), "pectoral1": (80, 32), "pectoral-1": (80, 32)}
COUNT = {"dorsal": 20, "tail": 32, "anal": 9, "pelvic": 10, "pectoral": 15}

_dorsal = table([0, .04, .08, .13, .20, .32, .48, .66, .84, 1], [.05, .125, .200, .238, .228, .186, .146, .122, .108, .090])
_tail = table([0, .03, .07, .11, .16, .22, .29, .36, .43, .5, .57, .64, .71, .78, .84, .89, .93, .97, 1], [.47, .66, .765, .760, .69, .580, .455, .355, .282, .255, .282, .365, .480, .615, .730, .810, .815, .70, .49])
_anal = table([0, .10, .22, .42, .7, 1], [.10, .200, .222, .170, .115, .080])
_pelvic = table([0, .10, .22, .42, .65, .85, 1], [.200, .275, .280, .235, .175, .125, .090])
_pectoral = table([0, .10, .24, .48, .75, 1], [.170, .240, .240, .190, .130, .080])


def fins(pose):
    """ひれの点。pose の erect: 背びれの立ち、spread: 尾の開き、row1・row-1: 胸びれの開き、phase: 波"""
    ph, out = pose["phase"], {}
    wave = pose["wave"]
    e = pose["erect"]
    back = lambda u: np.stack([.478 + .365 * u, 0 * u, np.interp(.478 + .365 * u, S, TOP) - .010], -1)
    lean = lambda u, v: (18 + 48 * e) * (1 - u) + (10 + 27 * e) * u - (16 - 6 * e) * v + 8 * wave * v * np.sin(TAU * (1.2 * u + .3 * v - ph))
    p, u, v = rays(back, lean, _dorsal, *SIZE["dorsal"])
    p[..., 1] += wave * v ** 1.6 * (.032 * np.sin(TAU * (1.05 * u + .35 * v - ph)) * (.35 + u) + .014 * np.sin(TAU * (2.2 * u + .5 * v - 2 * ph + .2)))
    p[..., 1] += .0045 * v ** .8 * np.sin(TAU * 7 * u)
    out["dorsal"] = p
    k = pose["spread"]
    root = lambda u: np.stack([.945 + .028 * np.sin(np.pi * u), 0 * u, .074 - .146 * u], -1)
    def fan(u, v):
        # すじは初めに広がり、先でゆるく後ろへ曲がる。下の葉は少し垂れる
        w = 1 - 2 * u
        open_ = (41 * np.sign(w) * np.abs(w) ** .9) * k
        return open_ * (1.08 - .62 * v ** 1.1) - 7 * v * v * np.where(w < 0, -w, .7 * w)
    p, u, v = rays(root, fan, _tail, *SIZE["tail"])
    # 長いすじほど、遅れてなびく
    long = (_tail(u[:, 0]) / .80)[:, None] * v
    p[..., 1] += wave * long ** 1.7 * (.085 * np.sin(TAU * (.62 * long + .06 * u - ph) + .6) + .022 * np.sin(TAU * (2.6 * u + 1.1 * long - ph)))
    p[..., 2] += wave * .046 * long ** 1.8 * np.sin(TAU * (ph - .45 * long + .28 * smooth(.3, .7, u)))  # 先は上下にもゆれる
    p[..., 1] += .026 * long ** 1.1 * np.sin(TAU * 3 * u + 1) * (.7 + .3 * np.sin(TAU * ph))
    p[..., 1] += .0075 * v ** .8 * (1 - .4 * v) * np.sin(TAU * (9 * u + .25 * np.sin(5 * u)))  # 細かいひだ
    out["tail"] = p
    base = lambda u: np.stack([.755 + .095 * u, 0 * u, np.interp(.755 + .095 * u, S, BOT) + .010], -1)
    p, u, v = rays(base, lambda u, v: -(62 - 30 * u) * (.75 + .25 * e) + 20 * v * (1 - .4 * u) + 8 * wave * v * np.sin(TAU * (.9 * u + .3 * v - ph + .3)), _anal, *SIZE["anal"])
    p[..., 1] += wave * v ** 1.6 * .026 * np.sin(TAU * (.8 * u + .4 * v - ph + .1))
    out["anal"] = p
    for g in (1, -1):
        # 腹びれ: 体の下で、少し外へ開く
        b = pose["paddle"] * .10 * np.sin(TAU * (ph + (.0 if g > 0 else .12)))
        o = .42 + b
        plane = basis((np.cos(.42), g * o * .55, -np.sin(.42)), (.45, g * .25, .8))
        root = rows3([(.462, g * .034, -.166), (.476, g * .031, -.171), (.492, g * .026, -.174)])
        p, u, v = rays(root, lambda u, v: -(17 - 40 * u) + 9 * v * (1 - 1.6 * u) + 7 * wave * v * np.sin(TAU * (.7 * u + .3 * v - ph + .55)), _pelvic, *SIZE[f"pelvic{g}"], plane)
        p[..., 1] += g * v ** 1.6 * .016 * np.sin(TAU * (.8 * u + .5 * v - ph))
        out[f"pelvic{g}"] = p
        # 胸びれ: えらのすぐ後ろ。前後にこぐ
        r, twist = pose[f"row{g}"], pose[f"twist{g}"]
        t = .14 + 1.05 * r
        plane = basis((np.cos(t), g * np.sin(t), -.30 - .75 * r), (.25 * np.sin(twist), -g * .55 * np.sin(twist), 1))
        root = rows3([(.306, g * (.074), -.098), (.309, g * .072, -.110), (.309, g * .067, -.122), (.305, g * .061, -.132)])
        p, u, v = rays(root, lambda u, v: (20 - 50 * u) * (.55 + .45 * r) + 6 * v, _pectoral, *SIZE[f"pectoral{g}"], plane)
        lag = pose[f"lag{g}"]
        p[..., 1] += g * v ** 2 * (-.045 * lag) + g * v ** 1.6 * .006 * np.sin(TAU * (1.3 * u - 2 * ph))
        p[..., 0] += v ** 2 * .020 * np.abs(lag)
        out[f"pectoral{g}"] = p
    return {name: p.reshape(-1, 3) for name, p in out.items()}


def fin_faces(name):
    nu, nv = SIZE[name]
    return grid(nu, nv), corners(np.linspace(0, 1, nu), np.linspace(0, 1, nv))


def ray_map(kind, w=1536, h=768):
    """ひれの絵: すじの濃さ、不透明さ、凹凸、色の移り変わり 0〜1。横が u、縦が v(根元が下)"""
    seed = 3 + list(COUNT).index(kind)
    count = COUNT[kind]
    u, v = (np.arange(w) + .5) / w, (np.arange(h) + .5)[:, None] / h
    n, fine = fbm((h, w), (4, 9), seed), fbm((h, w), (10, 60), seed + 20, 3)
    k = u * count + (n - .5) * .22 * v
    i = np.floor(k)
    c = k - i - .5
    r = np.random.default_rng(seed).random((5, count + 2))
    pick = lambda q: r[q][np.clip(i.astype(int), 0, count)]
    # 先へ行くほど 2 本、4 本に分かれる
    one = smooth(.22 + .16 * pick(0), .75, v) * .26
    two = smooth(.52 + .14 * pick(1), .98, v) * .115
    d = np.abs(np.abs(c) - one)
    d = np.abs(d - two)
    thick = .125 * (1 - .60 * v) + .022
    ray = bell(d, thick)
    joint = .5 + .5 * np.cos(TAU * v * 58 + 3 * n)
    # ふちは、すじの間が少し欠けて、ところどころ裂ける
    edge = 1 - .016 * n - .010 * pick(2) - .012 * np.clip(np.abs(c) * 2, 0, 1) ** 2 - .09 * bell(np.abs(c) - .5, .05) * (pick(3) > .86)
    solid = smooth(0, .035, edge - v)
    film = {"dorsal": (.60, .12), "tail": (.68, .10), "anal": (.62, .14), "pelvic": (.62, .14), "pectoral": (.60, .16)}[kind]
    film = film[0] + (film[1] - film[0]) * smooth(.10, .92, v) + .10 * (n - .5)
    lead = smooth(1.6 / count, .3 / count, u)  # 前のふちの太いすじ
    if kind == "tail":
        lead = np.maximum(lead, smooth(1.6 / count, .3 / count, 1 - u)) * .8
    clear = 0 * v
    if kind == "tail":
        # 濃い赤は付け根だけ。薄いオレンジを経て、すじごとに違う所で透明になる
        length = _tail(u)
        d = v * length
        orange = smooth(.02, .17, d + .08 * (n - .5))
        patch = cloud(u * count / 3.2, .8 * v, seed + 60, 5)
        clear = smooth(-.075, .075, d - np.minimum(.31, .72 * length) - .05 * lead + .30 * (patch - .5) + .07 * (pick(4) - .5) + .10 * (n - .5))
        film = .68 - .14 * orange - .37 * clear + .10 * (n - .5)
    strong = np.clip(ray * (.86 - .20 * v) * (1 - .52 * clear) + lead * .45 * (1 - .5 * v), 0, 1)
    alpha = solid * np.clip(film + (1 - film) * strong, 0, 1)
    group = cloud(u * count / 2.6 + 0 * v, v * .9 + 3 * n, seed + 40, 3)
    alpha = solid * np.clip(alpha * (.62 + .76 * group), 0, .97)
    fade = np.clip(v + .30 * (n - .5) + .10 * (fine - .5) + .34 * (group - .5) * smooth(.1, .5, v), 0, 1)
    if kind == "tail":
        fade = .45 * orange + .47 * clear
    return ray, alpha, ray * (.65 + .35 * joint) + .2 * fine, fade, lead + 0 * v


# ---- 動き ----
def swim(p, phase, amp=1.0, turn=0.0):
    """背骨を横にくねらせる。turn は体の曲がり(ラジアン)"""
    x = np.linspace(-.1, 2.0, 420)
    a = amp * (.012 - .010 * smooth(0, .25, x) + .070 * np.clip(x - .22, 0, None) ** 1.7 + .012)
    a = np.where(x > 1.0, np.interp(1.0, x, a) + amp * .10 * (x - 1.0), a)
    side_ = a * np.sin(TAU * (x / 1.15 - phase))
    head = np.arctan(np.gradient(side_, x)) + turn * smooth(.15, 1.25, x)
    dx = np.gradient(x)
    px, py = np.cumsum(np.cos(head) * dx), np.cumsum(np.sin(head) * dx)
    k = np.searchsorted(x, .38)
    # 体の中ほどを原点に保つ
    px, py = px - px[k] + .38, py - py[k] + side_[k]
    q = p.copy()
    hx = np.interp(p[:, 0], x, head)
    q[:, 0] = np.interp(p[:, 0], x, px) - np.sin(hx) * p[:, 1]
    q[:, 1] = np.interp(p[:, 0], x, py) + np.cos(hx) * p[:, 1]
    return q


def breath(t):
    """息をする口とえらの開き。口が閉じるころに、えらが開く"""
    t = t % 1
    mouth = smooth(.0, .22, t) * smooth(.52, .30, t)
    gills = smooth(.26, .50, t) * smooth(.92, .60, t)
    return mouth, gills


def pose(kind, t, turn=0.0):
    """t: 0〜1 で一周。swim: 泳ぐ、idle: その場にとどまる、bite: えさを吸い込む、turn: 向きを変える"""
    q = {"phase": t, "amp": 1.0, "turn": turn, "wave": 1.0, "erect": .28, "spread": .98, "paddle": .6, "look": 0.0}
    row, twist, lag = {1: .10, -1: .10}, {1: 0., -1: 0.}, {1: 0., -1: 0.}
    m, g = breath(t)
    q["gape"], q["flare"] = .85 * m, .05 + g
    if kind == "swim":
        q["erect"] += .14 * np.sin(TAU * t)
        q["spread"] -= .10 * np.sin(TAU * t) ** 2
        for s in row:
            row[s] += .07 * (1 - np.cos(TAU * t))
    else:
        rest = np.sin(np.pi * t) ** .8
        q["amp"] = 1 - {"idle": .74, "bite": .55, "turn": .20}[kind] * rest
        q["wave"] = 1 - {"idle": .40, "bite": .30, "turn": .05}[kind] * rest
    if kind == "idle":
        m, g = breath(2 * t)
        q["gape"], q["flare"] = m, .05 + 1.2 * g
        up = np.sin(np.pi * t) ** 2  # 背びれを一度立てて、もどす
        q["erect"] = .28 + .80 * up
        q["spread"] -= .16 * np.sin(TAU * t) ** 2
        q["paddle"] = 1.0
        q["look"] = np.sin(np.pi * t) ** 2 * np.sin(TAU * t)
        for s in row:
            w = TAU * (2 * t + (.0 if s > 0 else .42))
            k = np.sin(np.pi * t) ** .7
            row[s] += k * (.52 - .48 * np.cos(w))
            twist[s] = k * np.sin(w)
            lag[s] = k * np.sin(w)
    elif kind == "bite":
        q["gape"] = np.interp(t, [0, .14, .30, .46, .60, .74, .88, 1], [.0, .65, 1.0, .35, .0, .38, .05, 0])
        q["flare"] = np.interp(t, [0, .25, .42, .62, .80, 1], [.05, .03, 1.0, .80, .45, .05])
        q["erect"] = .28 + .70 * np.sin(np.pi * t) ** 2
        for s in row:
            row[s] += .55 * np.sin(np.pi * t) ** 2
            lag[s] = -.6 * np.sin(TAU * t)
    elif kind == "turn":
        q["flare"] *= .5
        up = np.sin(np.pi * t)
        q["erect"] = .28 + .80 * up
        q["spread"] += .06 * up
        for s in row:
            row[s] += (.75 if s * turn > 0 else .35) * up ** 1.2
            lag[s] = -.7 * np.sin(TAU * t)
    for s in row:
        q[f"row{s}"], q[f"twist{s}"], q[f"lag{s}"] = row[s], twist[s], lag[s]
    return q
