// 宛名面を canvas に描く
import { fillChar, loadMincho, widthOf } from "./mincho.ts";
import { FORMS, FROM_ZIP_FRAMES, HEIGHT, WIDTH, ZIP_FRAMES, type Glyph } from "./layout.ts";

const BASELINE = 0.38; // 字の枠の中心から、ベースラインまで（字の大きさに対する比）
const font = (size: number): string => `400 ${size}px sans-serif`;
const MARK = "#f0a090"; // はがきに印刷されている枠

let mincho = false;
let wanted = false; // 最後に選んだもの
export const isMincho = (): boolean => mincho;

const context = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;

const ruler = context(document.createElement("canvas"));
const widths = new Map<string, number>();
export function measure(text: string): number {
  let width = widths.get(text);
  if (width === undefined) {
    ruler.font = font(100);
    const gothic = (part: string): number => ruler.measureText(part).width / 100;
    width = mincho ? Array.from(text).reduce((sum, char) => sum + (widthOf(char) ?? gothic(char)), 0) : gothic(text);
    widths.set(text, width);
  }
  return width;
}

// 書体を変える
export async function setFace(next: boolean): Promise<void> {
  wanted = next;
  if (next) await loadMincho();
  if (next !== wanted || next === mincho) return;
  mincho = next;
  widths.clear();
}

// 字の枠の中心を原点にして塗る。明朝体にない字は、ゴシック体にする
export function fillGlyph(c: CanvasRenderingContext2D, text: string, size: number): void {
  c.font = font(size);
  c.textAlign = "center";
  if (!mincho) return c.fillText(text, 0, size * BASELINE);
  let left = (-measure(text) * size) / 2;
  for (const char of Array.from(text)) {
    const width = measure(char) * size;
    if (widthOf(char) === null) c.fillText(char, left + width / 2, size * BASELINE);
    else fillChar(c, char, size, left, size * BASELINE);
    left += width;
  }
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
  for (const g of glyphs) {
    const [a, b, cc, d] = FORMS[g.form];
    c.setTransform(a, b, cc, d, g.x * unit, g.y * unit);
    fillGlyph(c, g.text, g.size * unit);
  }
}
