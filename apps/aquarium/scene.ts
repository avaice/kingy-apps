// 水槽の背景。長さは水槽の画素
import type { Room } from "./fish.ts";
import { surface } from "./sprites.ts";

const SAND = 16;
const SWAYS = 12; // 水草がゆれるコマ数
const BUBBLES = 7;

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

function drawPlants(width: number, height: number, colors: Colors, sway: number): HTMLCanvasElement {
  const [canvas, c] = surface(width, height);
  const bottom = height - SAND + 3;
  const stalks = [0.08, 0.11, 0.15, 0.84, 0.9, 0.94];
  stalks.forEach((at, i) => {
    const tall = Math.round((height - SAND) * (0.35 + noise(i, 7) * 0.3));
    for (let y = 0; y < tall; y++) {
      const x = Math.round(width * at + Math.sin((sway / SWAYS + i * 0.3) * Math.PI * 2 + y * 0.12) * y / tall * 3);
      c.fillStyle = colors.plant[i % 2];
      c.fillRect(x, bottom - y, 2, 1);
      // 葉は左右交互に付ける
      if (y > 3 && y % 5 < 2) c.fillRect(Math.floor(y / 5) % 2 ? x + 2 : x - 3 - y % 5, bottom - y, 3 + y % 5, 1);
    }
  });
  return canvas;
}

let key = "";
let back: HTMLCanvasElement;
let plants: HTMLCanvasElement[] = [];
let colors = DAY;

export function drawScene(c: CanvasRenderingContext2D, width: number, height: number, hour: number, time: number): void {
  const night = hour < 6 || hour >= 18;
  const now = `${width} ${height} ${night}`;
  if (now !== key) {
    key = now;
    colors = night ? NIGHT : DAY;
    back = drawBack(width, height, colors);
    plants = [];
  }
  const sway = Math.floor(time * 3) % SWAYS;
  c.drawImage(back, 0, 0);
  c.drawImage(plants[sway] ??= drawPlants(width, height, colors, sway), 0, 0);

  c.fillStyle = colors.bubble;
  const depth = height - SAND - 6;
  for (let i = 0; i < BUBBLES; i++) {
    const up = (time * 0.12 + i / BUBBLES) % 1;
    const size = 1 + Math.floor(up * 3);
    c.fillRect(Math.round(width * 0.72 + 15 + Math.sin(up * 20 + i) * 2), Math.round(2 + depth * (1 - up)), size, size);
  }
}
