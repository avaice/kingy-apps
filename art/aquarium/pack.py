"""EXR から、アプリの絵(WebP)を作る。 python3 pack.py <EXR の場所> <出力先> [back|front|fish...]"""
import os, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image

FULL = .86                        # いちばん育った金魚の大きさ
PHASES = 16
SWIM, TURN = (74, 24, 354, 180), (10, 24, 352, 180)  # 金魚の絵を切り出す範囲
CENTER = (180, 105)               # 体の中心
GAP = 4                           # 横に並べたコマの間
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
    box = SWIM if name.startswith("swim") else TURN
    size = tuple(round((b - a) * FULL) for a, b in zip(box[:2], box[2:]))
    return [shrink(picture(grade.layer(f"{src}/{name}_{k:02}.exr", night, .85, 1.12)).crop(box), size) for k in range(PHASES)]


def extent(args):
    """コマごとの、絵のある範囲"""
    return [f.getchannel("A").point(lambda a: 255 * (a > 3)).getbbox() for f in fish(*args)]


def lay(boxes, columns):
    """並べ方。(絵の幅, コマごとの左上)。2 列なら、広いコマと狭いコマを組にする"""
    high = boxes[0][3] - boxes[0][1]
    if columns == 1:
        return boxes[0][2] - boxes[0][0], [(0, k * high) for k in range(PHASES)]
    wide = [x1 - x0 for x0, _, x1, _ in boxes]
    order = sorted(range(PHASES), key=lambda k: -wide[k])
    pairs = [(order[i], order[-1 - i]) for i in range(PHASES // 2)]
    width = max(wide[a] + wide[b] for a, b in pairs) + GAP
    spots = [None] * PHASES
    for row, (a, b) in enumerate(pairs):
        spots[a], spots[b] = (0, row * high), (width - wide[b], row * high)
    return width, spots


def plan(extents):
    """金魚の絵ごとの (コマの範囲, 絵の幅, 左上)。高さはすべて同じにする"""
    top = min(b[1] for e in extents.values() for b in e)
    bottom = max(b[3] for e in extents.values() for b in e)
    swims = [b for name, e in extents.items() if name.startswith("swim") for b in e]
    body = (min(b[0] for b in swims), top, max(b[2] for b in swims), bottom)
    plans = {"swim": [body] * PHASES} | {name: [(b[0], top, b[2], bottom) for b in extents[name]] for name in ("near", "far")}
    return {name: (boxes, *lay(boxes, 1 if name == "swim" else 2)) for name, boxes in plans.items()}


def table(plans, path):
    """アプリが読む、コマの場所の表"""
    top = next(iter(plans.values()))[0][0]
    lines = ["// art/aquarium/pack.py が作る", f"export const FULL = {FULL}; // 絵を作った大きさ", f"export const PHASES = {PHASES};",
             f"export const ROW = {top[3] - top[1]}, TOP = {top[1] - round((CENTER[1] - SWIM[1]) * FULL)}; // コマの高さと、体の中心から上端まで",
             "// 左向きのコマごとの [絵の中の x、絵の中の行、幅、体の中心から左端まで]", "export const SHEETS = {"]
    for name, (boxes, width, spots) in plans.items():
        cx = round((CENTER[0] - (SWIM if name == "swim" else TURN)[0]) * FULL)
        high = boxes[0][3] - boxes[0][1]
        rows = max(y for _, y in spots) // high + 1
        if rows == PHASES:
            cells = f"Array.from({{ length: PHASES }}, (_, row) => [0, row, {width}, {boxes[0][0] - cx}])"
        else:
            cells = "[" + ", ".join(f"[{x}, {y // high}, {b[2] - b[0]}, {b[0] - cx}]" for b, (x, y) in zip(boxes, spots)) + "]"
        lines.append(f"  {name}: {{ width: {width}, rows: {rows}, cells: {cells} }},")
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
    boxes, width, spots = plans["swim" if name.startswith("swim") else name]
    high = boxes[0][3] - boxes[0][1]
    size = (width, max(y for _, y in spots) + high)
    left = f"{dst}/{time}/{name}.webp"
    all = fish(src, name, night)
    total = sheet(all, boxes, spots, size, left, 80)
    w = all[0].width
    return total + sheet([f.transpose(Image.FLIP_LEFT_RIGHT) for f in all], [(w - b[2], b[1], w - b[0], b[3]) for b in boxes],
                         [(width - x - (b[2] - b[0]), y) for b, (x, y) in zip(boxes, spots)], size, left.replace(".webp", "r.webp"), 80)


if __name__ == "__main__":
    src, dst, *kinds = sys.argv[1:]
    names = {"back": range(24), "front": ("",), "fish": [f"swim{i}" for i in range(5)] + ["near", "far"]}
    for t in TIMES:
        os.makedirs(f"{dst}/{t}", exist_ok=True)
    with Pool(4) as p:
        plans = None
        if "fish" in (kinds or names):
            plans = plan(dict(zip(names["fish"], p.map(extent, [(src, n) for n in names["fish"]], 1))))
            table(plans, f"{dst}/../sheets.ts")
        jobs = [(src, dst, k, t, n, plans) for t in TIMES for k in kinds or names for n in names[k]]
        sizes = p.map(job, jobs, 1)
    for k in kinds or names:
        print(k, sum(s for s, j in zip(sizes, jobs) if j[2] == k) // 1024, "KB")
