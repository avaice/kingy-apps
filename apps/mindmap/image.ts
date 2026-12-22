// 図を PNG にする。大きな図でもメモリを使いすぎないように、少しずつ描いて圧縮する
import { bounds, draw, type Rect } from "./draw.ts";
import type { Box } from "./layout.ts";

const BAND = 256; // 一度に描く行数
const MARGIN = 16;
// Kingy が開ける PNG の大きさ
const MAX_SIDE = 16384;
const MAX_PIXELS = 10_000_000; // RGBA の PNG を読み込むには、ファイルの大きさと 1 画素 12 バイトの合計が要る。上限は 128 MB

async function compress(format: CompressionFormat, parts: Iterable<Uint8Array>): Promise<Uint8Array> {
  const { readable, writable } = new CompressionStream(format);
  const result = new Response(readable).arrayBuffer();
  const writer = writable.getWriter();
  for (const part of parts) await writer.write(part);
  await writer.close();
  return new Uint8Array(await result);
}

function uint32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

async function chunk(type: string, data: Uint8Array): Promise<Uint8Array[]> {
  const name = new TextEncoder().encode(type);
  // CRC-32 は、gzip の末尾に付くものを使う（JS で 1 バイトずつ計算するより速い）
  const gzip = await compress("gzip", [name, data]);
  return [uint32(data.length), name, data, gzip.slice(-8, -4).reverse()];
}

function areaOf(boxes: Map<number, Box>): Rect {
  const { x, y, w, h } = bounds(boxes.values());
  const [left, top] = [Math.floor(x) - MARGIN, Math.floor(y) - MARGIN];
  return { x: left, y: top, w: Math.ceil(x + w) + MARGIN - left, h: Math.ceil(y + h) + MARGIN - top };
}

// 上限に収まる倍率
const fit = ({ w, h }: Rect): number => Math.min(2, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));

export const opensInKingy = (boxes: Map<number, Box>): boolean => fit(areaOf(boxes)) >= 1;

export async function toPng(boxes: Map<number, Box>): Promise<ArrayBuffer> {
  const area = areaOf(boxes);
  const { x: left, y: top, w: across } = area;
  const scale = Math.max(1, fit(area)); // 文字が読めなくなるので、1 倍より小さくはしない
  const [width, height] = [Math.floor(across * scale), Math.floor(area.h * scale)];

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = BAND;
  const c = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  function* rows(): Iterable<Uint8Array> {
    const stride = 1 + width * 4; // 行の先頭の 1 バイトはフィルターの種類（0 はなし）
    for (let from = 0; from < height; from += BAND) {
      const lines = Math.min(BAND, height - from);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = "#ffffff";
      c.fillRect(0, 0, width, BAND);
      c.setTransform(scale, 0, 0, scale, -left * scale, -top * scale - from);
      draw(c, boxes, { x: left, y: top + from / scale, w: across, h: BAND / scale });
      const { data } = c.getImageData(0, 0, width, lines);
      const band = new Uint8Array(stride * lines);
      for (let i = 0; i < lines; i++) band.set(data.subarray(i * width * 4, (i + 1) * width * 4), i * stride + 1);
      yield band;
    }
  }
  return new Blob([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ...await chunk("IHDR", new Uint8Array([...uint32(width), ...uint32(height), 8, 6, 0, 0, 0])), // 8 bit の RGBA
    ...await chunk("IDAT", await compress("deflate", rows())),
    ...await chunk("IEND", new Uint8Array(0)),
  ]).arrayBuffer();
}
