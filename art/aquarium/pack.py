"""EXR から、アプリの絵(WebP)を作る。 python3 pack.py <EXR の場所> <出力先> [back|front|fish...]"""
import os, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image

FULL = .86                        # いちばん育った金魚の大きさ
FINE = 2                          # render.py が金魚を大きく描いている倍率
COUNT = {"bite": 8}                # 金魚の絵のコマ数。ほかは 16
FISH = ("swim0", "swim1", "swim2", "swim3", "swim4", "idle", "bite", "near", "far")
DIM, VIVID = (.50, .64), .92      # 金魚の明るさ(昼、夜)と鮮やかさ
GAP = 4                           # 並べたコマの間
UNIT = 5                          # 5 分の 3、5 分の 4 に縮めても、コマの位置が画素に合うようにする
FRONT = {"leaf": (0, 2, 112, 20), "blade": (0, 20, 52, 356), "corner": (0, 356, 112, 450), "right": (640, 372, 720, 434)}  # 手前の水草の範囲
TIMES = ("day", "night")


def save(im, path, quality):
    im.save(path, "WEBP", quality=quality, method=6, alpha_quality=70)
    return os.path.getsize(path)


def picture(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8), "RGBA" if a.shape[-1] == 4 else "RGB")


def shrink(im, size):
    """透ける所の色がにじまないように、不透明度を掛けてから縮める"""
    return im if im.size == size else im.convert("RGBa").resize(size, Image.LANCZOS).convert("RGBA")


def sheet(frames, boxes, spots, size, path, quality):
    """各コマの boxes の範囲を、spots の所に並べる"""
    out = Image.new("RGBA", size)
    for f, box, spot in zip(frames, boxes, spots):
        out.paste(f.crop(box), spot)
    return save(out, path, quality)


def fish(src, name, night=False):
    import grade
    all = [picture(grade.layer(f"{src}/{name}_{k:02}.exr", night, DIM[night], VIVID)) for k in range(COUNT.get(name, 16))]
    return [shrink(f, tuple(round(v * FULL / FINE) for v in f.size)) for f in all]


def extent(args):
    """絵の大きさと、コマごとの絵のある範囲"""
    all = fish(*args)
    return all[0].size, [f.getchannel("A").point(lambda a: 255 * (a > 3)).getbbox() for f in all]


def lay(boxes, center, columns):
    """並べ方。(絵の大きさ, コマごとの左上)。2 列なら、広いコマと狭いコマを組にする"""
    n = len(boxes)
    rows = [[k] for k in range(n)]
    if columns == 2:
        order = sorted(range(n), key=lambda k: boxes[k][0] - boxes[k][2])
        rows = [[order[i], order[-1 - i]] for i in range(n // 2)]
    fit = lambda at, start: at + (start - at) % UNIT
    spots, width, y = [None] * n, 0, 0
    for row in rows:
        x, bottom = 0, 0
        for k in row:
            x0, y0, x1, y1 = boxes[k]
            spots[k] = fit(x, x0 - center[0]), fit(y, y0 - center[1])
            x, bottom = spots[k][0] + x1 - x0 + GAP, max(bottom, spots[k][1] + y1 - y0 + GAP)
        width, y = max(width, x - GAP), bottom
    return (fit(width, 0), fit(y - GAP, 0)), spots


def plan(found):
    """金魚の絵ごとの (コマの範囲, 絵の大きさ, コマごとの左上)"""
    plans = {}
    for name, (size, boxes) in found.items():
        plans[name] = (boxes, *lay(boxes, center(size), 2 if name in ("near", "far") else 1))
    return plans


def center(size):
    return size[0] // 2, size[1] // 2


def table(plans, middle, path):
    """アプリが読む、コマの場所の表"""
    lines = ["// art/aquarium/pack.py が作る", f"export const FULL = {FULL}; // 絵を作った大きさ",
             "// 左向きのコマごとの [絵の中の左、上、幅、高さ、体の中心から左端、上端まで]", "export const SHEETS: Record<string, { width: number; height: number; cells: number[][] }> = {"]
    for name, (boxes, (width, height), spots) in plans.items():
        cells = ", ".join(f"[{x}, {y}, {x1 - x0}, {y1 - y0}, {x0 - middle[0]}, {y0 - middle[1]}]" for (x0, y0, x1, y1), (x, y) in zip(boxes, spots))
        lines.append(f"  {name}: {{ width: {width}, height: {height}, cells: [{cells}] }},")
    open(path, "w").write("\n".join(lines + ["};", ""]))


def job(args):
    import grade
    src, dst, kind, time, name, plans = args
    night = time == "night"
    if kind == "back":
        return save(picture(grade.back(f"{src}/back_{name:02}.exr", name / 24, night)), f"{dst}/{time}/back{name}.webp", 80)
    if kind == "front":
        all = [picture(grade.layer(f"{src}/front_{k:02}.exr", night)) for k in range(24)]
        total = 0
        for part, box in FRONT.items():
            w, h = box[2] - box[0], box[3] - box[1]
            total += sheet(all, [box] * 24, [(0, k * h) for k in range(24)], (w, h * 24), f"{dst}/{time}/{part}.webp", 78)
        return total
    boxes, size, spots = plans[name]
    left = f"{dst}/{time}/{name}.webp"
    all = fish(src, name, night)
    total = sheet(all, boxes, spots, size, left, 80)
    w = all[0].width
    return total + sheet([f.transpose(Image.FLIP_LEFT_RIGHT) for f in all], [(w - x1, y0, w - x0, y1) for x0, y0, x1, y1 in boxes],
                         [(size[0] - x - (b[2] - b[0]), y) for b, (x, y) in zip(boxes, spots)], size, left.replace(".webp", "r.webp"), 80)


if __name__ == "__main__":
    src, dst, *kinds = sys.argv[1:]
    names = {"back": range(24), "front": ("",), "fish": FISH}
    for t in TIMES:
        os.makedirs(f"{dst}/{t}", exist_ok=True)
    with Pool(4) as p:
        plans = None
        if "fish" in (kinds or names):
            found = dict(zip(FISH, p.map(extent, [(src, n) for n in FISH], 1)))
            plans = plan(found)
            table(plans, center(found["idle"][0]), f"{dst}/../sheets.ts")
        jobs = [(src, dst, k, t, n, plans) for t in TIMES for k in kinds or names for n in names[k]]
        sizes = p.map(job, jobs, 1)
    for k in kinds or names:
        print(k, sum(s for s, j in zip(sizes, jobs) if j[2] == k) // 1024, "KB")
