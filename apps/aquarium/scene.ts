// 水槽の背景。長さは水槽の画素
import type { Room } from "./fish.ts";
import { type Rect, surface, tint, veil } from "./sprites.ts";

const SAND = 16;
const SWAYS = 12; // 水草がゆれるコマ数
const BUBBLES = 7;
const STALKS = [0.08, 0.11, 0.15, 0.84, 0.9, 0.94]; // 水草の位置（幅に対する割合）
const LEAF = 10; // 茎の位置から葉の先まで、ゆれも含めた幅

interface Colors { water: string[]; surface: string; sand: string; grains: string[]; stone: string[]; plant: string[]; bubble: string }
const DAY: Colors = {
  water: ["#a9def5", "#8fd2f0", "#74c3ea", "#5bb2e2", "#469fd6", "#388dc8"],
  surface: "#e4f6fd", sand: "#ead9a8", grains: ["#d4bd84", "#f7ecc9", "#c4a96e"], stone: ["#8d98a5", "#b3bdc8", "#69747f"], plant: ["#2f9a4c", "#1f7a3a"], bubble: "#e4f6fd",
};
const NIGHT: Colors = {
  water: ["#35639c", "#2d578e", "#264b80", "#1f4072", "#193664", "#142d57"],
  surface: "#6f9bcb", sand: "#857d78", grains: ["#6f6764", "#9c938b", "#5f5856"], stone: ["#4c5668", "#657085", "#384153"], plant: ["#1f6150", "#174a42"], bubble: "#7fa6d2",
};

export const room = (width: number, height: number): Room => ({ width, top: 4, floor: height - SAND + 3 });

// 同じ所にはいつも同じ値を返す
const noise = (x: number, y: number): number => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

function drawBack(width: number, height: number, colors: Colors): HTMLCanvasElement {
  const [canvas, c] = surface(width, height);
  const bottom = height - SAND;
  const band = bottom / colors.water.length;
  colors.water.forEach((color, i) => {
    const y = Math.round(i * band);
    c.fillStyle = color;
    c.fillRect(0, y, width, height - y);
    if (i === 0) return;
    // 色の境目は市松模様で混ぜる
    for (let row = 1; row <= 2; row++) for (let x = row === 1 ? y % 2 : 0; x < width; x += row === 1 ? 2 : 4) c.fillRect(x, y - row, 1, 1);
  });
  c.fillStyle = colors.surface;
  c.fillRect(0, 0, width, 2);
  for (let x = 0; x < width; x += 12) c.fillRect(x, 2, 6, 1);

  c.fillStyle = colors.sand;
  for (let x = 0; x < width; x++) {
    const y = bottom + Math.round(Math.sin(x * 0.05) * 1.5);
    c.fillRect(x, y, 1, height - y);
  }
  for (let y = bottom + 3; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const n = noise(x, y);
      if (n > 0.18) continue;
      c.fillStyle = colors.grains[Math.floor(n / 0.06)];
      c.fillRect(x, y, 1, 1);
    }
  }
  const stone = (cx: number, r: number): void => {
    for (let y = 0; y <= r; y++) {
      const half = Math.round(Math.sqrt(r * r - y * y) * 1.4);
      const line = bottom + 3 - y;
      c.fillStyle = colors.stone[0];
      c.fillRect(cx - half, line, half * 2, 1);
      c.fillStyle = colors.stone[1];
      if (y > r / 3) c.fillRect(cx - half + 1, line, Math.round(half * 0.7), 1);
      c.fillStyle = colors.stone[2];
      c.fillRect(cx + half - 2, line, 2, 1);
    }
  };
  stone(Math.round(width * 0.72), 9);
  stone(Math.round(width * 0.72) + 15, 5);
  return canvas;
}

function drawPlants(c: CanvasRenderingContext2D, width: number, height: number, colors: Colors, sway: number): void {
  const bottom = height - SAND + 3;
  STALKS.forEach((at, i) => {
    const tall = Math.round((height - SAND) * (0.35 + noise(i, 7) * 0.3));
    for (let y = 0; y < tall; y++) {
      const x = Math.round(width * at + Math.sin((sway / SWAYS + i * 0.3) * Math.PI * 2 + y * 0.12) * y / tall * 3);
      c.fillStyle = colors.plant[i % 2];
      c.fillRect(x, bottom - y, 2, 1);
      // 葉は左右交互に付ける
      if (y > 3 && y % 5 < 2) c.fillRect(Math.floor(y / 5) % 2 ? x + 2 : x - 3 - y % 5, bottom - y, 3 + y % 5, 1);
    }
  });
}

let key = "";
let back: HTMLCanvasElement;
let colors = DAY;
let murk = -1;
let sway = -1;
let images: ImageData[] = []; // 水草のゆれのコマごとの背景
let dirty: Rect[] = []; // 前のフレームで背景の上に描いた所

function drawImageData(width: number, height: number): ImageData {
  const [, c] = surface(width, height);
  c.drawImage(back, 0, 0);
  drawPlants(c, width, height, colors, sway);
  c.fillStyle = veil(murk);
  c.fillRect(0, 0, width, height);
  return c.getImageData(0, 0, width, height);
}

function drawBubbles(c: CanvasRenderingContext2D, width: number, height: number, time: number): Rect[] {
  c.fillStyle = tint(colors.bubble, murk);
  const depth = height - SAND - 6;
  return Array.from({ length: BUBBLES }, (_, i) => {
    const up = (time * 0.12 + i / BUBBLES) % 1;
    const size = 1 + Math.floor(up * 3);
    const rect = { x: Math.round(width * 0.72 + 15 + Math.sin(up * 20 + i) * 2), y: Math.round(2 + depth * (1 - up)), w: size, h: size };
    c.fillRect(rect.x, rect.y, size, size);
    return rect;
  });
}

// canvas の大きさを変えて中身が消えたときに呼ぶ
export function forget(): void {
  key = "";
}

// 遅いパソコンでも動くように、変わった所だけを描く。items は、背景の上に物を描いてその範囲を返す
export function drawScene(c: CanvasRenderingContext2D, hour: number, time: number, nextMurk: number, items: () => Rect[]): void {
  const { width, height } = c.canvas;
  const night = hour < 6 || hour >= 18;
  const now = `${width} ${height} ${night}`;
  const nextSway = Math.floor(time * 3) % SWAYS;
  const whole = { x: 0, y: 0, w: width, h: height };
  if (now !== key) {
    key = now;
    colors = night ? NIGHT : DAY;
    back = drawBack(width, height, colors);
    murk = -1;
  }
  if (nextMurk !== murk) {
    murk = nextMurk;
    images = [];
    dirty = [whole];
  } else if (nextSway !== sway) {
    const left = Math.ceil(width * STALKS[2]) + LEAF, right = Math.floor(width * STALKS[3]) - LEAF;
    dirty.push({ x: 0, y: 0, w: left, h: height }, { x: right, y: 0, w: width - right, h: height });
  }
  sway = nextSway;
  const image = images[sway] ??= drawImageData(width, height);
  for (const { x, y, w, h } of dirty) c.putImageData(image, 0, 0, x, y, w, h);
  dirty = [...drawBubbles(c, width, height, time), ...items()];
}
