"""金魚の形・模様・動きを作る。長さは体長(口から尾の付け根まで)を 1 とする。x: 口から尾へ、y: 体の横、z: 上"""
import numpy as np

S = np.array([0, .012, .03, .06, .10, .16, .24, .33, .43, .53, .63, .73, .83, .92, 1.0, 1.04])
TOP = np.array([.000, .020, .040, .066, .094, .128, .163, .186, .191, .178, .152, .121, .094, .080, .084, .086])
BOT = np.array([-.012, -.030, -.047, -.068, -.092, -.123, -.160, -.190, -.203, -.194, -.163, -.119, -.084, -.068, -.070, -.071])
WID = np.array([.004, .022, .036, .053, .071, .089, .104, .110, .107, .096, .078, .057, .036, .019, .006, .003])
# 和金よりも丸みのある、体高の高い形にする
_g = np.exp(-((S - .42) / .33) ** 2)
TOP, BOT, WID = TOP * (1.06 + .24 * _g), BOT * (1.08 + .26 * _g), WID * (1.18 + .16 * _g)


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


EYE = np.array([.122, 0, .036])  # 目の中心の x と z
EYE_R = .041


def body(ns=420, na=220):
    """体の網目。angle は背が 0、右まわりに 2π"""
    # 頭のほうを細かくする
    s = np.linspace(0, 1, ns) ** 1.35 * 1.04
    ang = np.linspace(0, 2 * np.pi, na, endpoint=False)
    top, bot, wid = spline(S, TOP, s), spline(S, BOT, s), np.maximum(spline(S, WID, s), .002)
    mid = bot + (top - bot) * .54
    ca, sa = np.cos(ang), np.sin(ang)
    e = 2 / 2.15
    cz = np.sign(ca) * np.abs(ca) ** e
    cy = np.sign(sa) * np.abs(sa) ** e
    z = np.where(cz >= 0, mid[:, None] + (top - mid)[:, None] * cz, mid[:, None] + (mid - bot)[:, None] * cz)
    y = wid[:, None] * cy
    x = np.repeat(s[:, None], na, 1)
    side = np.abs(cy)
    # 目のまわりのふくらみ
    d = np.hypot(x - EYE[0], z - EYE[2])
    y += np.sign(y) * .010 * np.exp(-(d / .040) ** 2) * side
    # えらぶた: 後ろのふちで段になる
    gx = .262 - .55 * (z + .02) ** 2 - .035 * smooth(-.02, -.16, z)
    g = x - gx
    y += np.sign(y) * (.0065 * np.exp(-np.clip(-g, 0, None) / .035) * (g < 0) - .0045 * np.exp(-(g / .006) ** 2)) * side * smooth(.15, .10, np.abs(z + .02))
    # 前のえらぶたの浅い溝
    p = x - (.185 - .5 * (z + .03) ** 2)
    y -= np.sign(y) * .0022 * np.exp(-(p / .006) ** 2) * side * smooth(.10, .05, np.abs(z + .045))
    # 口: 少し上向きの切れ込みと、唇のふくらみ
    mz = -.006 - .55 * x
    lip = np.exp(-(x / .020) ** 2)
    m = np.exp(-((z - mz) / .0042) ** 2) * smooth(.050, .030, x)
    sx = 1 + .20 * lip
    y = y * sx * (1 - .55 * m) + 0
    z = z + lip * .006 * np.sign(z - mz) * (1 - m)
    x = x + m * .010 * lip
    # 鼻の穴
    for sgn in (1, -1):
        dn = np.hypot(x - .055, z - .036)
        y -= sgn * .006 * np.exp(-(dn / .0065) ** 2) * (np.sign(y) == sgn)
    v = np.stack([x, y, z], -1).reshape(-1, 3)
    i, j = np.meshgrid(np.arange(ns - 1), np.arange(na), indexing="ij")
    k = (j + 1) % na
    f = np.stack([i * na + j, i * na + k, (i + 1) * na + k, (i + 1) * na + j], -1).reshape(-1, 4)
    uv = np.stack([np.stack([s[i] / 1.04, j / na], -1), np.stack([s[i] / 1.04, (j + 1) / na], -1),
                   np.stack([s[i + 1] / 1.04, (j + 1) / na], -1), np.stack([s[i + 1] / 1.04, j / na], -1)], -2).reshape(-1, 2)
    return v, f, uv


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


def skin(w=3072, h=2048):
    """体の色・凹凸・光沢の絵。横が x、縦が angle"""
    u = (np.arange(w) + .5) / w * 1.04
    ang = (np.arange(h) + .5) / h * 2 * np.pi
    top, bot, wid = spline(S, TOP, u), spline(S, BOT, u), spline(S, WID, u)
    half = np.pi * (3 * (wid + (top - bot) / 2) - np.sqrt((3 * wid + (top - bot) / 2) * (wid + 3 * (top - bot) / 2))) / 2  # 片側の周の長さ
    up = np.cos(ang)[:, None]  # 1: 背、-1: 腹
    a = np.where(ang < np.pi, ang, 2 * np.pi - ang)[:, None] / np.pi  # 0: 背、1: 腹
    x = np.broadcast_to(u[None], (h, w))
    mid = bot + (top - bot) * .54
    z = np.where(up >= 0, mid + (top - mid) * up, mid + (mid - bot) * up)
    # うろこ。列の数を一定にして、体が細くなると、うろこも小さくする
    ROWS = 15
    rows = a * ROWS
    size = half / ROWS  # うろこの間隔
    # x 方向は、間隔に合わせて数える
    du = np.gradient(u)
    col = np.cumsum(du / np.maximum(size * .92, .006))
    col -= np.interp(.25, u, col)
    best = np.full((h, w), 1e9)
    height = np.zeros((h, w))
    rim = np.zeros((h, w))
    tone = np.zeros((h, w))
    r = np.random.default_rng(5)
    table = r.random((64, 128))
    c0 = np.floor(col)[None]
    r0 = np.floor(rows)
    R = .98
    for dr in (-1, 0, 1, 2):
        rr = r0 + dr
        shift = np.where(rr % 2 == 0, 0, .5)
        for dc in (-1, 0, 1, 2):
            cc = c0 + dc - 1
            dx = col[None] - (cc + shift)
            dy = (rows - rr) * 1.06
            d = np.sqrt((dx * .92) ** 2 + dy ** 2 * 1.02)
            order = cc + shift  # 前のうろこが上に重なる
            take = (d < R) & (order < best) & (dx > -.35)
            best = np.where(take, order, best)
            height = np.where(take, .35 + .65 * np.clip(dx + .2, 0, 1.2) - 1.6 * np.clip(d - .86, 0, 1), height)
            rim = np.where(take, smooth(.70, .97, d), rim)
            tone = np.where(take, table[(rr.astype(int)) % 64, (cc.astype(int)) % 128], tone)
    gx = .262 - .55 * (z + .02) ** 2 - .035 * smooth(-.02, -.16, z)
    scaled = smooth(0, .02, x - gx) * smooth(.99, .93, x)
    # 頭の上はうろこがない
    scaled *= 1 - smooth(.30, .22, x) * smooth(.55, .8, up)
    n1, n2 = fbm((h, w), (6, 8), 11), fbm((h, w), (24, 40), 21)
    # 色: 背は濃い赤、横は朱、腹は金から白へ
    def lerp(p, q, t):
        return p + (q - p) * t[..., None]
    back, side, flank, belly = (np.array(c) for c in ((.62, .035, .004), (.86, .105, .006), (.98, .27, .025), (1., .72, .42)))
    t = a + (n1 - .5) * .14
    color = lerp(back[None, None], side, smooth(.05, .34, t))
    color = lerp(color, flank, smooth(.34, .66, t))
    color = lerp(color, belly, smooth(.66, .92, t) * (.9 - .35 * smooth(.6, .9, x)))
    # ほおは金色
    cheek = np.exp(-(((x - .19) / .06) ** 2 + ((z + .045) / .05) ** 2))
    color = lerp(color, np.array((1., .50, .13)), cheek * .55)
    # 口もとは淡い
    color = lerp(color, np.array((1., .55, .33)), smooth(.045, .0, x) * .6)
    color *= (1 - scaled * rim * .46)[..., None]
    color *= (1 + scaled * (tone - .5) * .16 + (n2 - .5) * .12)[..., None]
    # うろこの中心は明るく光る
    shine = scaled * (1 - rim) * (.55 + .45 * tone)
    color = lerp(color, np.array((1., .58, .22)), shine * .42 * smooth(.12, .5, a))
    # 側線
    line = np.exp(-((rows - 7.0) / .10) ** 2) * scaled * smooth(.42, .30, np.abs(col[None] % 1 - .5))
    color *= (1 - .35 * line)[..., None]
    color = lerp(color, np.array((.90, .13, .01)), smooth(.93, .99, x))
    bump = height * scaled + (1 - scaled) * (.55 + (n2 - .5) * .10)
    gold = .14 + .34 * shine + .30 * cheek * (1 - scaled)
    rough = .34 - .10 * shine + .10 * (n2 - .5)
    # 尾の付け根は、ひれのすじに沿って透けていく
    end = .985 - .045 * np.abs(up) + .030 * (fbm((h, w), (90, 2), 41, 2) - .5)
    alpha = smooth(.020, -.020, x - end)
    return np.clip(color, 0, 1), bump, np.clip(gold, 0, 1), np.clip(rough, .05, 1), alpha


# ---- ひれ ----
def fan(root, tip, nu, nv, bend=0.0, out=None):
    """根元の線 root(u) から先の線 tip(u) へ張った膜。bend は後ろへのそり"""
    u = np.linspace(0, 1, nu)
    v = np.linspace(0, 1, nv)
    a, b = root(u), tip(u)
    d = b - a
    n = np.stack([d[:, 2], d[:, 1] * 0, -d[:, 0]], -1)
    p = a[:, None] + d[:, None] * v[None, :, None] + n[:, None] * (np.broadcast_to(bend, nu)[:, None] * 4 * v * (1 - v))[..., None]
    if out is not None:
        p = p + out(u[:, None], v[None])
    i, j = np.meshgrid(np.arange(nu - 1), np.arange(nv - 1), indexing="ij")
    f = np.stack([i * nv + j, i * nv + j + 1, (i + 1) * nv + j + 1, (i + 1) * nv + j], -1).reshape(-1, 4)
    uv = np.stack([np.stack([u[i], v[j]], -1), np.stack([u[i], v[j + 1]], -1), np.stack([u[i + 1], v[j + 1]], -1), np.stack([u[i + 1], v[j]], -1)], -2).reshape(-1, 2)
    return p.reshape(-1, 3), f, uv


def curve(points):
    p = np.array(points, float)
    t = np.linspace(0, 1, len(p))
    return lambda u: np.stack([spline(t, p[:, k], u) for k in range(3)], -1)


def fins(phase=0.0, flare=1.0):
    """(名前, 点, 面, uv, すじの数)。phase は 0〜1 で一周する"""
    w = 2 * np.pi
    out = []
    # 背びれ
    top = lambda x: np.interp(x, S, TOP) - .014
    dx = np.linspace(.335, .765, 9)
    root = curve([(x, 0, top(x)) for x in dx])
    dorsal_h = [.130, .215, .240, .232, .212, .188, .162, .138, .110]
    sweep = [.075, .120, .150, .165, .175, .185, .19, .19, .18]
    tip = curve([(x + s, 0, top(x) + h * (.9 + .1 * flare)) for x, h, s in zip(dx, dorsal_h, sweep)])
    out.append(("dorsal", *fan(root, tip, 130, 26, -.05, lambda u, v: np.stack(np.broadcast_arrays(0 * u * v, .020 * v ** 1.5 * np.sin(w * (1.2 * u - phase)) * (.3 + u), 0 * u * v), -1)), 19))
    # 尾びれ: 上下に分かれ、長く流れる
    k = np.linspace(0, 1, 11)
    zr = np.interp(k, [0, 1], [.076, -.062])
    root = curve([(.935 + .035 * np.sin(np.pi * t), 0, z) for t, z in zip(k, zr)])
    tips = [(1.47, .365), (1.62, .400), (1.72, .368), (1.69, .270), (1.56, .165), (1.42, .072), (1.355, -.004), (1.40, -.082), (1.53, -.172), (1.65, -.272), (1.685, -.362), (1.59, -.392), (1.44, -.352)]
    tip = curve([(x, 0, z) for x, z in tips])
    fold = lambda u, v: np.stack(np.broadcast_arrays(0 * u * v, v ** 1.4 * (.045 * np.sin(w * (1.6 * u - phase)) + .026 * np.sin(w * (3.1 * u + .7 * v - phase + .3))), .026 * v ** 2 * np.sin(w * (phase + u))), -1)
    out.append(("tail", *fan(root, tip, 220, 60, -.062 * np.cos(np.pi * np.linspace(0, 1, 220)), fold), 30))
    bot = lambda x: np.interp(x, S, BOT) + .012
    # しりびれ
    ax = np.linspace(.735, .835, 5)
    root = curve([(x, 0, bot(x)) for x in ax])
    tip = curve([(.835, 0, -.300), (.885, 0, -.312), (.925, 0, -.290), (.945, 0, -.240), (.955, 0, -.165)])
    out.append(("anal", *fan(root, tip, 50, 24, .04, lambda u, v: np.stack(np.broadcast_arrays(0 * u * v, .022 * v ** 1.5 * np.sin(w * (u - phase + .2)), 0 * u * v), -1)), 8))
    for sgn in (1, -1):
        # 腹びれ
        px = np.linspace(.455, .520, 5)
        root = curve([(x, sgn * .030, bot(x) + .006) for x in px])
        beat = .015 * np.sin(w * phase + 1)
        tip = curve([(.550, sgn * (.115 + beat), -.415), (.620, sgn * (.130 + beat), -.425), (.680, sgn * (.125 + beat), -.392), (.710, sgn * (.105 + beat), -.345), (.700, sgn * (.075 + beat), -.295)])
        out.append((f"pelvic{sgn}", *fan(root, tip, 60, 24, .05, lambda u, v, g=sgn: np.stack(np.broadcast_arrays(0 * u * v, g * .012 * v * np.sin(w * (u * 1.3 - phase)), 0 * u * v), -1)), 9))
        # 胸びれ: 根元を軸に、前後にゆれる
        root = curve([(.283, sgn * .108, -.100), (.290, sgn * .108, -.114), (.294, sgn * .104, -.129), (.296, sgn * .098, -.142)])
        b = np.sin(w * phase + (0 if sgn > 0 else .5))
        o = .105 + .030 * b
        tip = curve([(.490, sgn * (.120 + o * .55), -.120 + .02 * b), (.515, sgn * (.120 + o * .9), -.190 + .012 * b), (.475, sgn * (.110 + o), -.250), (.405, sgn * (.100 + o * .8), -.262)])
        out.append((f"pectoral{sgn}", *fan(root, tip, 80, 28, .05, lambda u, v, g=sgn: np.stack(np.broadcast_arrays(0 * u * v, g * .014 * v ** 1.5 * np.sin(w * (1.2 * u - phase)), 0 * u * v), -1)), 12))
    return out


def ray_map(rays, seed, w=1024, h=512):
    """ひれの絵: すじの濃さ、膜の不透明さ、凹凸。横が u、縦が v(根元が下)"""
    u = (np.arange(w) + .5) / w
    v = (np.arange(h) + .5)[:, None] / h
    n = fbm((h, w), (4, 10), seed)
    k = u * rays + (n - .5) * .25 * v
    c = k % 1 - .5  # すじからの距離
    split = smooth(.35, .95, v) * .24  # 先のほうで 2 本に分かれる
    d = np.minimum(np.abs(c - split), np.abs(c + split))
    thick = .125 * (1 - .55 * v)
    ray = np.exp(-(d / thick) ** 2)
    joints = .5 + .5 * np.cos(2 * np.pi * v * 46 + 2 * n)
    r = np.random.default_rng(seed)
    cut = np.interp(u * rays, np.arange(rays + 1), r.random(rays + 1))
    edge = 1 - .030 * cut - .022 * np.clip(np.abs(c) * 2, 0, 1) ** 2 * (.5 + n) - .05 * n
    solid = smooth(0, .05, edge - v)
    film = .74 - .42 * v ** .9 + .20 * (n - .5)
    alpha = solid * np.clip(film + ray * .55 * (1 - .45 * v), 0, 1)
    return ray, alpha, ray * (.7 + .3 * joints), np.broadcast_to(v, (h, w)), n


# ---- 動き ----
def swim(p, phase, amp=1.0, turn=0.0):
    """背骨を横にくねらせる。turn は体の曲がり(ラジアン)"""
    x = np.linspace(-.1, 1.8, 400)
    w = 2 * np.pi
    a = amp * (.010 + .016 * np.clip(x - .1, 0, None) + .078 * np.clip(x - .2, 0, None) ** 2)
    a = np.where(x > 1.05, amp * (.010 + .016 * .95 + .078 * .85 ** 2 + .10 * (x - 1.05)), a)
    side = a * np.sin(w * (x / 1.25 - phase))
    head = np.gradient(side, x) + turn * smooth(.15, 1.3, x) * 1.0
    dx = np.gradient(x)
    px = np.cumsum(np.cos(head) * dx)
    py = np.cumsum(np.sin(head) * dx)
    k = np.searchsorted(x, .38)
    # 体の中ほどを原点に保つ
    px, py = px - px[k] + .38, py - py[k] + side[k]
    q = p.copy()
    hx = np.interp(p[:, 0], x, head)
    q[:, 0] = np.interp(p[:, 0], x, px) - np.sin(hx) * p[:, 1]
    q[:, 1] = np.interp(p[:, 0], x, py) + np.cos(hx) * p[:, 1]
    return q
