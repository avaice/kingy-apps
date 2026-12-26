"""はがき宛名の明朝体（apps/atena/minchodata.js）を作る。fonttools が必要
python3 tools/atena_font.py <NotoSerifJP_500Medium.ttf>

元のフォントは npm の @expo-google-fonts/noto-serif-jp にある Noto Serif JP（SIL Open Font License 1.1）。
Kingy の canvas はアプリのフォントで描けないので、輪郭だけを取り出す。読むのは apps/atena/mincho.ts
出力は、字ごとの次の並びを gzip と base64 にしたもの。数は 7 ビットずつの可変長で、* は符号つき
  字のコード、この後のバイト数、送り幅、輪郭の数、輪郭ごとの点の数、点が線の上にあるか（1 ビットずつ）、x の差*、y の差*"""
import base64
import gzip
import sys
from pathlib import Path

from fontTools.ttLib import TTFont

OUT = Path(__file__).resolve().parent.parent / "apps/atena/minchodata.js"


def number(out, value):
    while value > 127:
        out.append(value & 127 | 128)
        value >>= 7
    out.append(value)


def main():
    font = TTFont(sys.argv[1])
    glyf, widths, chars = font["glyf"], font["hmtx"], font.getBestCmap()
    out = bytearray()
    for code, name in sorted(chars.items()):
        points, ends, flags = glyf[name].getCoordinates(glyf)
        whole, out = out, bytearray()
        number(out, widths[name][0])
        number(out, len(ends))
        last = -1
        for end in ends:
            number(out, end - last)
            last = end
        for at in range(0, len(points), 8):
            out.append(sum((flag & 1) << bit for bit, flag in enumerate(flags[at:at + 8])))
        for axis in (0, 1):
            before = 0
            for point in points:
                step, before = point[axis] - before, point[axis]
                number(out, step * 2 if step >= 0 else -step * 2 - 1)
        number(whole, code)
        number(whole, len(out))
        whole += out
        out = whole
    packed = base64.b64encode(gzip.compress(bytes(out), 9, mtime=0)).decode()
    OUT.write_text(f'export default "{packed}";\n', encoding="utf-8")
    print(f"{OUT}: {len(chars)} 字、{len(out)} バイト、書いた大きさ {OUT.stat().st_size} バイト")


main()
