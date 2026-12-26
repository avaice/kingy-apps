// 宛名面を canvas に描く
import { FORMS, FROM_ZIP_FRAMES, HEIGHT, WIDTH, ZIP_FRAMES, type Glyph } from "./layout.ts";

export const BASELINE = 0.38; // 字の枠の中心から、ベースラインまで（字の大きさに対する比）
export const font = (size: number): string => `400 ${size}px sans-serif`;
const MARK = "#f0a090"; // はがきに印刷されている枠

const context = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;

const ruler = context(document.createElement("canvas"));
const widths = new Map<string, number>();
export function measure(text: string): number {
  let width = widths.get(text);
  if (width === undefined) {
    ruler.font = font(100);
    width = ruler.measureText(text).width / 100;
    widths.set(text, width);
  }
  return width;
}

// width は CSS の px
export function drawCard(canvas: HTMLCanvasElement, glyphs: Glyph[], width: number): void {
  const ratio = window.devicePixelRatio;
  const height = (width * HEIGHT) / WIDTH;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const unit = canvas.width / WIDTH;
  const c = context(canvas);
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.strokeStyle = MARK;
  c.lineWidth = Math.max(1, Math.round(ratio));
  const box = ([x, y, w, h]: number[]): void => c.strokeRect(Math.round(x * unit) + 0.5, Math.round(y * unit) + 0.5, Math.round(w * unit), Math.round(h * unit));
  for (const frame of [...ZIP_FRAMES, ...FROM_ZIP_FRAMES]) box(frame);
  c.fillStyle = "#222222";
  c.textAlign = "center";
  for (const g of glyphs) {
    const [a, b, cc, d] = FORMS[g.form];
    const size = g.size * unit;
    c.setTransform(a, b, cc, d, g.x * unit, g.y * unit);
    c.font = font(size);
    c.fillText(g.text, 0, size * BASELINE);
  }
}
