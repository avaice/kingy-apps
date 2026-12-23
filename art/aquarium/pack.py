"""EXR から、アプリの絵(WebP)を作る。 python3 pack.py <EXR の場所> <出力先> [back|front|fish...]"""
import os, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image

FULL = .86                        # いちばん育った金魚の大きさ
SWIM, TURN = (74, 24, 354, 180), (10, 24, 352, 180)  # 金魚の絵を切り出す範囲
LEFT, RIGHT = (0, 0, 112, 450), (600, 340, 720, 450)  # 手前の水草の範囲
TIMES = ("day", "night")


def save(im, path, quality):
    im.save(path, "WEBP", quality=quality, method=6, alpha_quality=70)
    return os.path.getsize(path)


def picture(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8), "RGBA" if a.shape[-1] == 4 else "RGB")


def shrink(im, size):
    """透ける所の色がにじまないように、不透明度を掛けてから縮める"""
    return im if im.size == size else im.convert("RGBa").resize(size, Image.LANCZOS).convert("RGBA")


def strip(frames, path, quality):
    """縦に並べる"""
    w, h = frames[0].size
    out = Image.new(frames[0].mode, (w, h * len(frames)))
    for i, f in enumerate(frames):
        out.paste(f, (0, i * h))
    return save(out, path, quality)


def job(args):
    import grade
    src, dst, kind, time, name = args
    night = time == "night"
    if kind == "back":
        return save(picture(grade.back(f"{src}/back_{name:02}.exr", name / 24, night)), f"{dst}/{time}/back{name}.webp", 80)
    if kind == "front":
        all = [picture(grade.layer(f"{src}/front_{k:02}.exr", night)) for k in range(24)]
        return sum(strip([f.crop(box) for f in all], f"{dst}/{time}/{side}.webp", 78) for side, box in (("left", LEFT), ("right", RIGHT)))
    box = SWIM if name.startswith("swim") else TURN
    all = [picture(grade.layer(f"{src}/{name}_{k:02}.exr", night, .85, 1.12)).crop(box) for k in range(16)]
    size = tuple(round((b - a) * FULL) for a, b in zip(box[:2], box[2:]))
    all = [shrink(f, size) for f in all]
    return strip(all, f"{dst}/{time}/{name}.webp", 80) + strip([f.transpose(Image.FLIP_LEFT_RIGHT) for f in all], f"{dst}/{time}/{name}r.webp", 80)


if __name__ == "__main__":
    src, dst, *kinds = sys.argv[1:]
    names = {"back": range(24), "front": ("",), "fish": [f"swim{i}" for i in range(5)] + ["near", "far"]}
    jobs = [(src, dst, k, t, n) for t in TIMES for k in kinds or names for n in names[k]]
    for t in TIMES:
        os.makedirs(f"{dst}/{t}", exist_ok=True)
    with Pool(4) as p:
        sizes = p.map(job, jobs, 1)
    for k in names:
        print(k, sum(s for s, j in zip(sizes, jobs) if j[2] == k) // 1024, "KB")
