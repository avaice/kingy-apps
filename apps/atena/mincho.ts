// 明朝体の字を、輪郭から描く。データの並びは tools/atena_font.py にある
const UNIT = 1000; // 字の大きさ 1 の座標

let data = new Uint8Array(0);
let at = 0; // 読んでいる所
const places = new Map<number, number>(); // 字のコード → 送り幅の位置
let loading: Promise<void> | null = null;

function number(): number {
  let value = 0;
  for (let shift = 0; ; shift += 7) {
    const byte = data[at++];
    value |= (byte & 127) << shift;
    if (byte < 128) return value;
  }
}
const signed = (): number => {
  const value = number();
  return value & 1 ? -(value + 1) / 2 : value / 2;
};

async function read(): Promise<void> {
  const packed = (await import("./minchodata.js")).default;
  const bytes = Uint8Array.fromBase64(packed);
  data = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  for (at = 0; at < data.length;) {
    const code = number(), length = number();
    places.set(code, at);
    at += length;
  }
}

// ほかの関数の前に待つ
export const loadMincho = (): Promise<void> => loading ??= read();

// 送り幅（字の大きさに対する比）。この書体にない字なら null
export function widthOf(char: string): number | null {
  const place = places.get(char.codePointAt(0) as number);
  if (place === undefined) return null;
  at = place;
  return number() / UNIT;
}

// left とベースラインを原点にして塗る
export function fillChar(c: CanvasRenderingContext2D, char: string, size: number, left: number, base: number): void {
  at = places.get(char.codePointAt(0) as number) as number;
  number();
  const counts = Array.from({ length: number() }, number);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const flags = at;
  at += Math.ceil(total / 8);
  const axis = (from: number, scale: number): number[] => {
    let value = 0;
    return Array.from({ length: total }, () => from + (value += signed()) * scale);
  };
  const xs = axis(left, size / UNIT), ys = axis(base, -size / UNIT);
  const on = (i: number): boolean => (data[flags + (i >> 3)] >> (i & 7) & 1) === 1;
  c.beginPath();
  let first = 0;
  for (const count of counts) {
    const index = (i: number): number => first + (i + count) % count;
    // 線の上にない点が続くところは、中点を通る（TrueType の 2 次曲線）
    const middle = (i: number, k: number): [number, number] => [(xs[i] + xs[k]) / 2, (ys[i] + ys[k]) / 2];
    const start = on(first) ? first : -1;
    c.moveTo(...(start >= 0 ? [xs[first], ys[first]] : middle(index(-1), first)) as [number, number]);
    for (let n = start >= 0 ? 1 : 0; n < count + (start >= 0 ? 1 : 0); n++) {
      const i = index(n), next = index(n + 1);
      if (on(i)) c.lineTo(xs[i], ys[i]);
      else {
        const [x, y] = on(next) ? [xs[next], ys[next]] : middle(i, next);
        c.quadraticCurveTo(xs[i], ys[i], x, y);
      }
    }
    c.closePath();
    first += count;
  }
  c.fill();
}
