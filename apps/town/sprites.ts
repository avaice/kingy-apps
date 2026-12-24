// マスと建物の絵。斜め上から見た形で、1 マスは 64×32（拡大率 1 のとき）
import { CASTLE, COAL, FACTORY, FIRE, HOME, HOSPITAL, KINDS, PARK, SCHOOL, SHOP, SOLAR, SPACE, STADIUM, SUBWAY, TOWER, WHEEL } from "./town.ts";

export const HALF_W = 32, HALF_H = 16;
export const TALLEST = 150; // いちばん高い建物の、地面からの高さ
const PAD = 2;

type C = CanvasRenderingContext2D;
export interface Sprite { image: HTMLCanvasElement | ImageBitmap; x: number; y: number } // x, y は、マスの奥の角から見た画像の左上（画素）

export const ZONE: Record<number, string> = { [HOME]: "#4caf50", [SHOP]: "#3f8fd8", [FACTORY]: "#e0a52e" };

// 明るさを変える。by は -1〜1
function shade(color: string, by: number): string {
  const n = parseInt(color.slice(1), 16);
  const part = (v: number): number => Math.round(by < 0 ? v * (1 + by) : v + (255 - v) * by);
  return `#${(part(n >> 16) << 16 | part(n >> 8 & 255) << 8 | part(n & 255)).toString(16).padStart(6, "0")}`;
}

// u は右下、v は左下へ進む向き（マス）、h は高さ（画素）
class Pen {
  c: C;
  constructor(c: C) { this.c = c; }

  at(u: number, v: number, h: number): [number, number] {
    return [(u - v) * HALF_W, (u + v) * HALF_H - h];
  }

  face(color: string, ...points: [u: number, v: number, h: number][]): void {
    const { c } = this;
    c.fillStyle = color;
    c.beginPath();
    points.forEach(([u, v, h], i) => {
      const [x, y] = this.at(u, v, h);
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    });
    c.closePath();
    c.fill();
  }

  floor(color: string, u0: number, v0: number, u1: number, v1: number, h = 0): void {
    this.face(color, [u0, v0, h], [u1, v0, h], [u1, v1, h], [u0, v1, h]);
  }

  // 左の面が明るく、右の面が暗い
  left(color: string, u0: number, u1: number, v: number, h0: number, h1: number): void {
    this.face(color, [u0, v, h0], [u1, v, h0], [u1, v, h1], [u0, v, h1]);
  }

  right(color: string, u: number, v0: number, v1: number, h0: number, h1: number): void {
    this.face(color, [u, v0, h0], [u, v1, h0], [u, v1, h1], [u, v0, h1]);
  }

  box(color: string, u0: number, v0: number, u1: number, v1: number, h0: number, h1: number, top = shade(color, 0.35)): void {
    this.left(color, u0, u1, v1, h0, h1);
    this.right(shade(color, -0.22), u1, v0, v1, h0, h1);
    this.floor(top, u0, v0, u1, v1, h1);
  }

  // 両側の面に並べた窓。light は明かりのついた窓の割合を決める種
  windows(color: string, u0: number, v0: number, u1: number, v1: number, h0: number, h1: number, cols: number, rows: number, seed = 0): void {
    const step = (h1 - h0) / rows;
    for (let r = 0; r < rows; r++) {
      const [a, b] = [h0 + step * (r + 0.25), h0 + step * (r + 0.8)];
      for (let i = 0; i < cols; i++) {
        const [p, q] = [(i + 0.22) / cols, (i + 0.78) / cols];
        const lit = (r * 7 + i * 5 + seed * 3) % 11 < 2;
        this.left(lit ? "#ffe9a8" : color, u0 + (u1 - u0) * p, u0 + (u1 - u0) * q, v1, a, b);
        this.right(shade(color, -0.25), u1, v0 + (v1 - v0) * p, v0 + (v1 - v0) * q, a, b);
      }
    }
  }

  // 棟が u の向きの切妻屋根
  gable(color: string, wall: string, u0: number, v0: number, u1: number, v1: number, h: number, rise: number): void {
    const m = (v0 + v1) / 2, o = 0.05;
    this.face(shade(color, 0.12), [u0 - o, v0 - o, h], [u1 + o, v0 - o, h], [u1 + o, m, h + rise], [u0 - o, m, h + rise]);
    this.face(shade(wall, -0.22), [u1, v0, h], [u1, v1, h], [u1, m, h + rise]);
    this.face(color, [u0 - o, v1 + o, h - 2], [u1 + o, v1 + o, h - 2], [u1 + o, m, h + rise], [u0 - o, m, h + rise]);
  }

  hip(color: string, u0: number, v0: number, u1: number, v1: number, h: number, rise: number): void {
    const o = 0.05, top: [number, number, number] = [(u0 + u1) / 2, (v0 + v1) / 2, h + rise];
    this.face(shade(color, 0.2), [u0 - o, v0 - o, h], [u1 + o, v0 - o, h], top);
    this.face(shade(color, 0.12), [u0 - o, v0 - o, h], [u0 - o, v1 + o, h], top);
    this.face(color, [u0 - o, v1 + o, h], [u1 + o, v1 + o, h], top);
    this.face(shade(color, -0.25), [u1 + o, v0 - o, h], [u1 + o, v1 + o, h], top);
  }

  oval(color: string, u: number, v: number, h: number, rx: number, ry: number): void {
    const [x, y] = this.at(u, v, h);
    this.c.fillStyle = color;
    this.c.beginPath();
    this.c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    this.c.fill();
  }

  // 円い柱。煙突やタンク
  tube(color: string, u: number, v: number, r: number, h0: number, h1: number, top = shade(color, 0.3)): void {
    const { c } = this, [x, y] = this.at(u, v, h0), y1 = y - (h1 - h0);
    const g = c.createLinearGradient(x - r, 0, x + r, 0);
    g.addColorStop(0, shade(color, 0.15));
    g.addColorStop(1, shade(color, -0.3));
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(x, y, r, r / 2, 0, 0, Math.PI);
    c.lineTo(x - r, y1);
    c.lineTo(x + r, y1);
    c.closePath();
    c.fill();
    this.oval(top, u, v, h1, r, r / 2);
  }

  line(color: string, width: number, ...points: [u: number, v: number, h: number][]): void {
    const { c } = this;
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    points.forEach(([u, v, h], i) => {
      const [x, y] = this.at(u, v, h);
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    });
    c.stroke();
  }

  tree(u: number, v: number, size: number, pine = false): void {
    this.oval("rgba(20,50,20,0.22)", u + 0.04, v, 0, 7 * size, 3.5 * size);
    this.line("#7a5a3a", 2 * size, [u, v, 0], [u, v, 6 * size]);
    if (pine) {
      const [x, y] = this.at(u, v, 0), { c } = this;
      for (const [base, half, top] of [[4, 7, 16], [10, 5.5, 23]]) {
        for (const [side, color] of [[-1, "#4f9a55"], [1, "#3a7d45"]] as [number, string][]) {
          c.fillStyle = color;
          c.beginPath();
          c.moveTo(x, y - top * size);
          c.lineTo(x + side * half * size, y - base * size);
          c.lineTo(x, y - (base - 2) * size);
          c.closePath();
          c.fill();
        }
      }
    } else {
      this.oval("#458c48", u, v, 12 * size, 7.5 * size, 7.5 * size);
      this.oval("#62ab5c", u, v, 14 * size, 5.2 * size, 5 * size);
    }
  }
}

const LAWN = "#93c47d", PAVE = "#d5d3cb", CONCRETE = "#c3c2bc", GLASS = "#5f88a8";

function lot(p: Pen, color: string, n = 1): void {
  p.floor(color, 0.04, 0.04, n - 0.04, n - 0.04);
}

// ---- 地面 ----
// マスの境目にすき間が出ないように、少し大きく塗る
function ground(p: Pen, color: string): void {
  p.floor(color, -0.02, -0.02, 1.02, 1.02);
}

function road(p: Pen, links: number, bridge: boolean, wide: boolean): void {
  if (bridge) {
    ground(p, "#6fb1dc");
    p.left("#8b8f94", 0, 1, 1, -5, 0);
    p.right("#74787d", 1, 0, 1, -5, 0);
  }
  ground(p, "#c9c8c2");
  const [a, b] = wide ? [0.04, 0.96] : [0.12, 0.88], tar = wide ? "#5a5f67" : "#6b7078";
  p.floor(tar, a, a, b, b);
  // links は、奥右・右・手前・奥左の順のビット（neighbors と同じ並び）
  if (links & 1) p.floor(tar, a, -0.02, b, a + 0.02);
  if (links & 2) p.floor(tar, b - 0.02, a, 1.02, b);
  if (links & 4) p.floor(tar, a, b - 0.02, b, 1.02);
  if (links & 8) p.floor(tar, -0.02, a, a + 0.02, b);
  const across = (links & 5) === 0, along = (links & 10) === 0;
  if (wide) {
    if (across !== along) {
      for (const t of [0.46, 0.51]) p.floor("#f0c24a", ...(across ? [0, t, 1, t + 0.03] : [t, 0, t + 0.03, 1]) as [number, number, number, number]);
      for (const s of [0.24, 0.73]) for (const t of [0.12, 0.62]) p.floor("#e8e6da", ...(across ? [t, s, t + 0.26, s + 0.03] : [s, t, s + 0.03, t + 0.26]) as [number, number, number, number]);
    }
  } else for (const t of [0.12, 0.62]) {
    if (across) p.floor("#e8e6da", t, 0.475, t + 0.26, 0.525);
    else if (along) p.floor("#e8e6da", 0.475, t, 0.525, t + 0.26);
  }
  if (bridge) {
    if (!(links & 4)) p.line("#f0f0ec", 1.5, [0, 0.97, 4], [1, 0.97, 4]);
    if (!(links & 2)) p.line("#f0f0ec", 1.5, [0.97, 0, 4], [0.97, 1, 4]);
  }
}

// ---- 建物 ----
const WALLS = ["#f0e6d2", "#e8d5c0", "#dfe6e8", "#f2ede4"];
const ROOFS = ["#c2543e", "#4d7ea8", "#7a6a5c", "#4f8a6a"];

function home(p: Pen, level: number, seed: number): void {
  const wall = WALLS[seed % 4], roof = ROOFS[(seed >> 1) % 4];
  lot(p, LAWN);
  if (level === 1) {
    p.floor(PAVE, 0.42, 0.7, 0.54, 0.96);
    p.tree(0.16, 0.24, 0.6);
    p.box(wall, 0.24, 0.24, 0.74, 0.7, 0, 13);
    p.left("#8a5a3c", 0.44, 0.54, 0.7, 0, 8);
    p.left(GLASS, 0.3, 0.39, 0.7, 5, 10);
    p.left(GLASS, 0.6, 0.69, 0.7, 5, 10);
    p.right(shade(GLASS, -0.25), 0.74, 0.4, 0.54, 5, 10);
    if (seed & 1) p.gable(roof, wall, 0.24, 0.24, 0.74, 0.7, 13, 11);
    else p.hip(roof, 0.24, 0.24, 0.74, 0.7, 13, 12);
    p.tree(0.86, 0.82, 0.55);
  } else if (level === 2) {
    p.floor(PAVE, 0.1, 0.8, 0.9, 0.94);
    p.box(wall, 0.16, 0.2, 0.84, 0.78, 0, 36);
    p.windows(GLASS, 0.16, 0.2, 0.84, 0.78, 3, 36, 4, 4, seed);
    p.box(roof, 0.13, 0.17, 0.87, 0.81, 36, 39);
    p.box(CONCRETE, 0.36, 0.34, 0.56, 0.52, 39, 45);
    p.tree(0.1, 0.9, 0.5);
    p.tree(0.92, 0.9, 0.5);
  } else {
    const tall = 74 + seed % 3 * 9;
    lot(p, PAVE);
    p.box(shade(wall, -0.12), 0.1, 0.1, 0.9, 0.9, 0, 9);
    p.box(wall, 0.18, 0.18, 0.82, 0.82, 9, tall);
    p.windows(GLASS, 0.18, 0.18, 0.82, 0.82, 11, tall, 4, 8 + seed % 3, seed);
    p.box(roof, 0.16, 0.16, 0.84, 0.84, tall, tall + 3);
    p.box(CONCRETE, 0.34, 0.34, 0.62, 0.62, tall + 3, tall + 11);
    p.tree(0.08, 0.94, 0.45);
  }
}

function shop(p: Pen, level: number, seed: number): void {
  const sign = ["#d9534f", "#2f8f83", "#e08a2e", "#5c6fc4"][seed % 4];
  lot(p, PAVE);
  if (level === 1) {
    p.box("#efe9de", 0.14, 0.14, 0.84, 0.76, 0, 17);
    p.left(GLASS, 0.18, 0.8, 0.76, 1, 9);
    p.right(shade(GLASS, -0.25), 0.84, 0.2, 0.7, 1, 9);
    for (let i = 0; i < 6; i++) { // ひさし
      const [a, b] = [0.14 + i * 0.7 / 6, 0.14 + (i + 1) * 0.7 / 6];
      p.face(i % 2 ? "#ffffff" : sign, [a, 0.76, 13], [b, 0.76, 13], [b, 0.92, 9], [a, 0.92, 9]);
    }
    p.box(sign, 0.3, 0.7, 0.68, 0.76, 17, 23);
  } else if (level === 2) {
    p.box("#dfe3e6", 0.1, 0.12, 0.88, 0.84, 0, 40);
    for (let i = 0; i < 4; i++) {
      p.left(GLASS, 0.14, 0.84, 0.84, 3 + i * 9.4, 9 + i * 9.4);
      p.right(shade(GLASS, -0.25), 0.88, 0.16, 0.8, 3 + i * 9.4, 9 + i * 9.4);
    }
    p.box(sign, 0.62, 0.76, 0.78, 0.86, 10, 38);
    p.box(CONCRETE, 0.24, 0.26, 0.5, 0.5, 40, 46);
  } else {
    const tall = 96 + seed % 4 * 8, glass = ["#5d9cc4", "#5aa6a4", "#7f94c8", "#6c8ba4"][seed % 4];
    p.box("#c9ced2", 0.08, 0.08, 0.92, 0.92, 0, 10);
    p.box(glass, 0.17, 0.17, 0.83, 0.83, 10, tall);
    for (let h = 16; h < tall; h += 6) {
      p.line(shade(glass, 0.35), 0.8, [0.17, 0.83, h], [0.83, 0.83, h]);
      p.line(shade(glass, -0.05), 0.8, [0.83, 0.83, h], [0.83, 0.17, h]);
    }
    p.face("rgba(255,255,255,0.22)", [0.24, 0.83, 10], [0.4, 0.83, 10], [0.62, 0.83, tall], [0.46, 0.83, tall]);
    p.box(shade(glass, -0.1), 0.28, 0.28, 0.72, 0.72, tall, tall + 10);
    p.line("#8a9096", 1.4, [0.5, 0.5, tall + 10], [0.5, 0.5, tall + 24]);
  }
}

function factory(p: Pen, level: number, seed: number): void {
  const wall = ["#b9a48c", "#a8adb0", "#b58f7c", "#a3ab98"][seed % 4];
  lot(p, CONCRETE);
  const saw = (u0: number, u1: number, v0: number, v1: number, h: number, n: number): void => {
    p.box(wall, u0, v0, u1, v1, 0, h);
    for (let i = 0; i < n; i++) {
      const [a, b] = [u0 + (u1 - u0) * i / n, u0 + (u1 - u0) * (i + 1) / n];
      p.face("#8d959b", [a, v0, h + 8], [b, v0, h], [b, v1, h], [a, v1, h + 8]);
      p.face(wall, [a, v1, h], [b, v1, h], [a, v1, h + 8]);
    }
  };
  if (level === 1) {
    p.tube("#9c8478", 0.3, 0.2, 3, 0, 36);
    saw(0.12, 0.86, 0.26, 0.78, 13, 2);
    p.left("#6d747a", 0.2, 0.42, 0.78, 0, 9);
    p.left(GLASS, 0.52, 0.8, 0.78, 5, 9);
  } else if (level === 2) {
    p.tube("#a8776a", 0.24, 0.16, 3.6, 0, 52);
    p.tube("#a8776a", 0.44, 0.16, 3.6, 0, 46);
    saw(0.08, 0.9, 0.26, 0.84, 20, 3);
    p.left("#6d747a", 0.14, 0.36, 0.84, 0, 12);
    p.left(GLASS, 0.44, 0.84, 0.84, 5, 9);
    p.left(GLASS, 0.44, 0.84, 0.84, 13, 17);
    p.right(shade(GLASS, -0.25), 0.9, 0.34, 0.76, 9, 15);
  } else {
    p.box("#e3e6e8", 0.08, 0.08, 0.9, 0.62, 0, 34);
    p.windows(GLASS, 0.08, 0.08, 0.9, 0.62, 4, 34, 5, 3, seed);
    p.box("#4f8fae", 0.08, 0.08, 0.9, 0.62, 34, 37);
    p.tube("#d8dcde", 0.24, 0.8, 8, 0, 24);
    p.tube("#d8dcde", 0.54, 0.8, 8, 0, 24);
    p.line("#7f8a92", 2, [0.24, 0.8, 26], [0.54, 0.8, 26], [0.54, 0.6, 26]);
    p.box(wall, 0.72, 0.7, 0.92, 0.92, 0, 12);
  }
}

function smokePuff(p: Pen, u: number, v: number, h: number): void {
  p.oval("rgba(225,225,225,0.75)", u, v, h + 4, 5, 4);
  p.oval("rgba(232,232,232,0.6)", u + 0.09, v - 0.09, h + 11, 7, 5.5);
}

const DRAW: Record<number, (p: Pen) => void> = {
  [COAL](p) {
    lot(p, CONCRETE, 2);
    p.tube("#c9b8a8", 0.42, 0.4, 7, 0, 88);
    p.tube("#c0564a", 0.42, 0.4, 7, 72, 80, "#c0564a");
    smokePuff(p, 0.42, 0.4, 90);
    p.tube("#c9b8a8", 0.95, 0.36, 7, 0, 80);
    p.tube("#c0564a", 0.95, 0.36, 7, 64, 72, "#c0564a");
    smokePuff(p, 0.95, 0.36, 82);
    p.box("#a9b0b5", 0.2, 0.72, 1.5, 1.5, 0, 38);
    p.windows("#5b6f7c", 0.2, 0.72, 1.5, 1.5, 18, 36, 7, 1);
    p.left("#6d747a", 0.35, 0.75, 1.5, 0, 14);
    p.box("#8d979e", 0.4, 0.86, 1.3, 1.3, 38, 46);
    p.oval("#3a3d42", 1.68, 1.5, 3, 11, 6); // 石炭
    p.oval("#50545a", 1.66, 1.48, 6, 6, 3.5);
  },
  [SOLAR](p) {
    lot(p, LAWN, 2);
    for (const v of [0.14, 0.6, 1.06, 1.52]) {
      for (const u of [0.14, 1.04]) {
        p.line("#8a9096", 1.5, [u + 0.4, v + 0.16, 0], [u + 0.4, v + 0.16, 6]);
        p.face("#2f5f9e", [u, v, 13], [u + 0.8, v, 13], [u + 0.8, v + 0.34, 3], [u, v + 0.34, 3]);
        for (let i = 0; i <= 4; i++) p.line("#a8c8ea", 0.8, [u + i * 0.2, v, 13], [u + i * 0.2, v + 0.34, 3]);
        p.line("#a8c8ea", 0.8, [u, v + 0.17, 8], [u + 0.8, v + 0.17, 8]);
      }
    }
  },
  [PARK](p) {
    lot(p, "#84bd6c");
    p.floor("#e4d6ae", 0.44, 0.04, 0.58, 0.96);
    p.floor("#e4d6ae", 0.04, 0.44, 0.96, 0.58);
    p.oval("#b9b7ae", 0.51, 0.51, 1, 12, 6);
    p.oval("#74bbe6", 0.51, 0.51, 2, 9.5, 4.6);
    p.line("#d8f0ff", 1.6, [0.51, 0.51, 2], [0.51, 0.51, 9]);
    p.tree(0.2, 0.2, 0.85);
    p.tree(0.82, 0.22, 0.75, true);
    p.tree(0.2, 0.82, 0.75, true);
    p.tree(0.8, 0.8, 0.85);
  },
  [SCHOOL](p) {
    lot(p, "#d8c39a", 2);
    p.box("#efe3cc", 0.14, 0.14, 1.86, 0.72, 0, 32);
    p.windows(GLASS, 0.14, 0.14, 1.86, 0.72, 3, 32, 10, 3);
    p.box("#b9684e", 0.1, 0.1, 1.9, 0.76, 32, 35);
    p.box("#efe3cc", 0.82, 0.3, 1.2, 0.86, 0, 46);
    p.box("#b9684e", 0.79, 0.27, 1.23, 0.89, 46, 49);
    p.oval("#ffffff", 1.01, 0.86, 39, 4.5, 5);
    p.line("#333333", 1, [1.01, 0.86, 42], [1.01, 0.86, 39], [1.07, 0.86, 39]);
    p.left("#7c5a40", 0.92, 1.1, 0.86, 0, 10);
    const { c } = p, [x, y] = p.at(1.02, 1.42, 0); // 校庭
    c.strokeStyle = "#fbf6e8";
    c.lineWidth = 1.5;
    c.beginPath();
    c.ellipse(x, y, 32, 12, 0, 0, Math.PI * 2);
    c.stroke();
    p.tree(0.14, 1.0, 0.7);
    p.tree(0.14, 1.4, 0.7);
    p.tree(0.16, 1.82, 0.7);
  },
  [HOSPITAL](p) {
    lot(p, PAVE, 2);
    p.floor(LAWN, 0.1, 1.56, 1.9, 1.9);
    p.box("#f4f6f7", 0.16, 0.16, 1.84, 1.0, 0, 58);
    p.windows(GLASS, 0.16, 0.16, 1.84, 1.0, 14, 58, 9, 5);
    p.box("#e4e8ea", 0.5, 0.9, 1.4, 1.4, 0, 15);
    p.left(GLASS, 0.6, 1.3, 1.4, 1, 10);
    p.oval("#4d8f6b", 1.4, 0.56, 58, 20, 10); // ヘリポート
    p.oval("#5fa67e", 1.4, 0.56, 58, 16, 8);
    p.box("#f4f6f7", 0.36, 0.34, 0.86, 0.84, 58, 74);
    p.left("#d8392c", 0.57, 0.65, 0.84, 60, 72);
    p.left("#d8392c", 0.49, 0.73, 0.84, 64, 68);
    for (const u of [0.24, 0.6, 1.4, 1.76]) p.tree(u, 1.72, 0.65);
  },
  [FIRE](p) {
    lot(p, PAVE);
    p.box("#d8574a", 0.58, 0.12, 0.8, 0.34, 0, 44);
    p.box("#f3f0ea", 0.55, 0.09, 0.83, 0.37, 44, 48);
    p.box("#d8574a", 0.1, 0.2, 0.88, 0.76, 0, 22);
    p.left("#eef1f2", 0.16, 0.46, 0.76, 0, 13);
    p.left("#eef1f2", 0.53, 0.83, 0.76, 0, 13);
    for (const h of [4, 8]) p.line("#b9c0c4", 0.8, [0.16, 0.76, h], [0.46, 0.76, h]);
    for (const h of [4, 8]) p.line("#b9c0c4", 0.8, [0.53, 0.76, h], [0.83, 0.76, h]);
    p.left("#f3f0ea", 0.1, 0.88, 0.76, 15, 18);
  },
  [SUBWAY](p) {
    lot(p, PAVE);
    p.floor("#4b525a", 0.2, 0.3, 0.8, 0.72); // 地下への階段
    for (const u of [0.3, 0.4, 0.5, 0.6]) p.line("#8d959d", 1, [u, 0.32, 0], [u, 0.7, 0]);
    p.box("#e4e8ea", 0.14, 0.24, 0.8, 0.3, 0, 9);
    p.box("#e4e8ea", 0.14, 0.3, 0.2, 0.78, 0, 9);
    p.box("#e4e8ea", 0.14, 0.72, 0.8, 0.78, 0, 9);
    p.line("#7d8790", 2, [0.86, 0.86, 0], [0.86, 0.86, 22]);
    p.oval("#2f6fb8", 0.86, 0.86, 24, 7, 7);
    const { c } = p, [x, y] = p.at(0.86, 0.86, 24);
    c.strokeStyle = "#ffffff";
    c.lineWidth = 1.6;
    c.beginPath();
    for (const [dx, dy] of [[-3, 3], [-3, -3], [0, 1], [3, -3], [3, 3]]) c.lineTo(x + dx, y + dy);
    c.stroke();
    p.tree(0.14, 0.92, 0.5);
  },
  [STADIUM](p) {
    lot(p, PAVE, 3);
    const { c } = p, [x, y] = p.at(1.5, 1.5, 0);
    const ring = (color: string, h: number, rx: number, ry: number): void => p.oval(color, 1.5, 1.5, h, rx, ry);
    const g = c.createLinearGradient(x - 84, 0, x + 84, 0);
    g.addColorStop(0, "#f2f4f5");
    g.addColorStop(1, "#a9b1b8");
    c.fillStyle = g;
    c.beginPath(); // 外の壁
    c.ellipse(x, y, 76, 38, 0, 0, Math.PI);
    c.lineTo(x - 84, y - 30);
    c.lineTo(x + 84, y - 30);
    c.closePath();
    c.fill();
    c.strokeStyle = "#7d8790";
    c.lineWidth = 1.2;
    c.beginPath();
    for (let i = 1; i < 16; i++) {
      const a = i * Math.PI / 16;
      c.moveTo(x + Math.cos(a) * 76, y + Math.sin(a) * 38);
      c.lineTo(x + Math.cos(a) * 84, y - 30 + Math.sin(a) * 42);
    }
    c.stroke();
    ring("#ffffff", 30, 84, 42);
    ring("#c9d0d6", 30, 78, 38);
    ring("#3f7fc4", 28, 70, 33); // 客席
    ring("#e0574a", 23, 60, 27);
    ring("#5fae57", 17, 49, 21);
    c.strokeStyle = "#ffffff";
    c.lineWidth = 1.2;
    c.beginPath();
    c.ellipse(x, y - 17, 40, 16, 0, 0, Math.PI * 2);
    c.moveTo(x - 20, y - 31);
    c.lineTo(x + 20, y - 3);
    c.stroke();
    for (const [u, v] of [[0.3, 2.7], [2.7, 0.3], [2.75, 2.75]]) p.tree(u, v, 0.8);
  },
  [CASTLE](p) {
    lot(p, "#93b87d", 3);
    for (const [u, v] of [[0.3, 2.2], [0.35, 2.7], [2.2, 0.3], [2.7, 0.35], [2.75, 1.2], [1.2, 2.75]]) p.tree(u, v, 0.85, u > 2.4);
    p.box("#9a978e", 0.45, 0.45, 2.55, 2.55, 0, 18, "#c9c6bb"); // 石垣
    for (const h of [6, 12]) {
      p.line("#7d7a72", 0.8, [0.45, 2.55, h], [2.55, 2.55, h]);
      p.line("#65625b", 0.8, [2.55, 2.55, h], [2.55, 0.45, h]);
    }
    const tile = "#4a5a68", wall = "#f4f2ea";
    for (const [inset, h, rows] of [[0.7, 18, 7], [0.92, 48, 5], [1.12, 76, 3]]) {
      const [a, b] = [inset, 3 - inset];
      p.box(wall, a, a, b, b, h, h + 20);
      p.windows("#5b5148", a, a, b, b, h + 5, h + 17, rows, 1, 5);
      p.hip(tile, a - 0.12, a - 0.12, b + 0.12, b + 0.12, h + 20, h > 70 ? 24 : 16);
    }
    p.line("#e8b93c", 3, [1.5, 1.5, 118], [1.5, 1.5, 126]);
    p.left("#6b4a32", 1.3, 1.7, 2.55, 0, 13);
  },
  [SPACE](p) {
    lot(p, CONCRETE, 3);
    p.box("#eef1f3", 0.2, 0.2, 1.2, 1.3, 0, 58); // 組み立て棟
    p.left("#3f7fc4", 0.3, 0.55, 1.3, 6, 52);
    p.left("#c5ccd2", 0.65, 1.1, 1.3, 0, 48);
    p.box("#dfe4e7", 0.2, 1.7, 1.0, 2.7, 0, 16);
    p.windows(GLASS, 0.2, 1.7, 1.0, 2.7, 3, 15, 6, 1);
    p.oval("#f7f8f9", 0.6, 2.1, 22, 11, 9);
    p.floor("#8e9296", 1.45, 1.2, 2.85, 2.6);
    p.floor("#e8c84a", 1.55, 1.3, 2.75, 2.5);
    p.floor("#8e9296", 1.6, 1.35, 2.7, 2.45);
    p.box("#c9503f", 1.72, 1.5, 1.92, 1.7, 0, 116); // 発射塔
    for (let h = 14; h < 116; h += 17) p.line("#7d2d22", 1, [1.72, 1.7, h], [1.92, 1.7, h + 14], [1.92, 1.5, h]);
    p.line("#c9503f", 3, [1.9, 1.6, 92], [2.2, 1.9, 92]);
    for (const [u, v] of [[2.05, 2.1], [2.4, 1.75]]) p.tube("#f0f2f3", u, v, 5, 4, 62, "#e0703a");
    p.tube("#f7f8f9", 2.22, 1.92, 9, 4, 100);
    p.tube("#3a4048", 2.22, 1.92, 9.2, 66, 72);
    const { c } = p, [x, y] = p.at(2.22, 1.92, 100);
    for (const [side, color] of [[-1, "#ffffff"], [1, "#b9c0c6"]] as [number, string][]) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(x, y - 30);
      c.quadraticCurveTo(x + side * 9, y - 16, x + side * 9, y);
      c.lineTo(x, y + 4);
      c.closePath();
      c.fill();
    }
  },
  [WHEEL](p) {
    lot(p, "#cfe0b8", 2);
    p.floor("#e8d9c0", 0.3, 0.86, 1.94, 1.14);
    const { c } = p, [x, y] = p.at(0.9, 0.9, 62), r = 50, colors = ["#e05a4e", "#f0b23c", "#58b06a", "#4a90d8"];
    p.line("#9aa3aa", 4, [0.55, 1.25, 0], [0.9, 0.9, 62], [1.25, 0.55, 0]);
    c.strokeStyle = "#f7f8f9";
    c.lineWidth = 1.2;
    c.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    c.stroke();
    for (const [radius, width, color] of [[r, 3.5, "#7d8790"], [r, 1.6, "#ffffff"], [r * 0.6, 1.4, "#c3cad0"]] as [number, number, string][]) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      c.ellipse(x, y, radius, radius, 0, 0, Math.PI * 2);
      c.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      c.fillStyle = colors[i % 4];
      c.beginPath();
      c.ellipse(x + Math.cos(a) * r, y + Math.sin(a) * r + 4, 5, 5, 0, 0, Math.PI * 2);
      c.fill();
    }
    p.oval("#e05a4e", 0.9, 0.9, 62, 5, 5);
    p.box("#f3efe6", 0.8, 1.5, 1.2, 1.76, 0, 10);
    p.hip("#e05a4e", 0.8, 1.5, 1.2, 1.76, 10, 8);
    p.tree(0.18, 1.7, 0.7);
    p.tree(1.72, 0.2, 0.7);
    p.tree(1.72, 1.7, 0.7);
  },
  [TOWER](p) {
    lot(p, LAWN, 2);
    p.floor(PAVE, 0.4, 0.4, 1.6, 1.6);
    const red = "#d9503c", white = "#f4f4f2";
    // 上ほど細い、4 本脚の塔
    const half = (h: number): number => 0.5 * (1 - h / 128) ** 1.7 + 0.03;
    for (let h = 0; h < 118; h += 10) {
      const a = half(h), b = half(h + 10), color = Math.floor(h / 20) % 2 ? white : red, dark = shade(color === red ? red : "#f4f4f2", -0.25);
      const m = 1;
      if (h >= 20) {
        p.face(color, [m - a, m + a, h], [m + a, m + a, h], [m + b, m + b, h + 10], [m - b, m + b, h + 10]);
        p.face(dark, [m + a, m - a, h], [m + a, m + a, h], [m + b, m + b, h + 10], [m + b, m - b, h + 10]);
        p.line(shade(color, -0.35), 0.8, [m - a, m + a, h], [m + b, m + b, h + 10]);
        p.line(shade(color, -0.45), 0.8, [m + a, m + a, h], [m + b, m - b, h + 10]);
      } else {
        for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.line(v < 0 && u < 0 ? shade(color, -0.35) : color, 5, [m + u * a, m + v * a, h], [m + u * b, m + v * b, h + 10]);
      }
    }
    const deck = half(60) + 0.08;
    p.box("#e9ecee", 1 - deck, 1 - deck, 1 + deck, 1 + deck, 60, 70);
    p.left(GLASS, 1 - deck, 1 + deck, 1 + deck, 63, 68);
    p.right(shade(GLASS, -0.25), 1 + deck, 1 - deck, 1 + deck, 63, 68);
    p.line(red, 2.4, [1, 1, 118], [1, 1, 144]);
    for (const [u, v] of [[0.2, 1.8], [1.8, 0.2], [1.8, 1.8]]) p.tree(u, v, 0.75);
  },
};

const LOT_DRAW: Record<number, (p: Pen, level: number, seed: number) => void> = { [HOME]: home, [SHOP]: shop, [FACTORY]: factory };

// ---- 画像 ----
const caches = new Map<number, Map<string, Sprite>>(); // 大きさごとの絵
let cache = new Map<string, Sprite>();
let scale = 1; // 拡大率と画面の倍率

// 変わったら true
export function setScale(next: number): boolean {
  if (next === scale) return false;
  caches.set(scale, cache);
  scale = next;
  cache = caches.get(scale) ?? new Map();
  return true;
}

function sprite(key: string, n: number, tall: number, draw: (p: Pen) => void): Sprite {
  const found = cache.get(key);
  if (found) return found;
  const image = document.createElement("canvas");
  const left = Math.round((n * HALF_W + PAD) * scale), top = Math.round((tall + PAD) * scale);
  image.width = left * 2;
  image.height = top + Math.ceil((n * HALF_H * 2 + PAD + 5) * scale);
  const c = image.getContext("2d") as C;
  c.setTransform(scale, 0, 0, scale, left, top);
  draw(new Pen(c));
  const made: Sprite = { image, x: -left, y: -top };
  // canvas のまま描くと、描くたびに中身が写されて遅い
  void createImageBitmap(image).then(bitmap => { made.image = bitmap; });
  cache.set(key, made);
  return made;
}

const HEIGHTS: Record<number, number> = { [HOME]: 108, [SHOP]: 146, [FACTORY]: 56, [COAL]: 108, [SOLAR]: 16, [PARK]: 24, [SCHOOL]: 52, [HOSPITAL]: 78, [FIRE]: 52, [WHEEL]: 118, [TOWER]: 148, [SUBWAY]: 32, [STADIUM]: 62, [CASTLE]: 132, [SPACE]: 146 };
const LEVEL_HEIGHTS: Record<number, number[]> = { [HOME]: [0, 32, 50, 108], [SHOP]: [0, 28, 50, 146], [FACTORY]: [0, 40, 56, 40] };

export const building = (k: number, level: number, seed: number): Sprite =>
  sprite(`${k},${level},${LOT_DRAW[k] ? seed % 12 : 0}`, KINDS[k].size, LEVEL_HEIGHTS[k]?.[level] ?? HEIGHTS[k], p => (LOT_DRAW[k] ? LOT_DRAW[k](p, level, seed % 12) : DRAW[k](p)));

export const roadTile = (links: number, bridge: boolean, wide: boolean): Sprite => sprite(`r${links},${bridge},${wide}`, 1, 5, p => road(p, links, bridge, wide));
export const grassTile = (seed: number): Sprite => sprite(`g${seed % 3}`, 1, 0, p => ground(p, ["#a3cf8b", "#a0cc88", "#a6d18e"][seed % 3]));
export const waterTile = (seed: number, shore: number): Sprite => sprite(`w${seed % 3},${shore}`, 1, 0, p => {
  ground(p, "#6fb1dc");
  // 岸の影
  if (shore & 1) p.floor("#5a9bc8", -0.02, -0.02, 1.02, 0.14);
  if (shore & 8) p.floor("#5a9bc8", -0.02, -0.02, 0.14, 1.02);
  if (seed % 3 === 0) p.line("#9acbea", 1, [0.35, 0.5, 0], [0.6, 0.35, 0]);
});
export const trees = (seed: number): Sprite => sprite(`t${seed % 4}`, 1, 30, p => {
  p.tree(0.32, 0.3, 0.95, seed % 2 === 0);
  p.tree(0.76, 0.42, 0.85, seed % 4 > 1);
  p.tree(0.44, 0.78, 0.95, seed % 4 !== 1);
});
export const emptyLot = (k: number): Sprite => sprite(`z${k}`, 1, 0, p => {
  p.c.globalAlpha = 0.45;
  p.floor(ZONE[k], 0.06, 0.06, 0.94, 0.94);
  p.c.globalAlpha = 1;
  p.line(shade(ZONE[k], -0.2), 1.2, [0.06, 0.06, 0], [0.94, 0.06, 0], [0.94, 0.94, 0], [0.06, 0.94, 0], [0.06, 0.06, 0]);
});

// 困っている建物の印。中心を原点に描く
export const sign = (trouble: "noRoad" | "noPower" | "smoke" | "unhappy"): Sprite => sprite(`!${trouble}`, 1, 12, ({ c }) => {
  c.fillStyle = trouble === "noPower" ? "#ffd83a" : trouble === "noRoad" ? "#f4f4f2" : trouble === "unhappy" ? "#f2826e" : "#c9b6d8";
  c.strokeStyle = "#3a3d42";
  c.lineWidth = 1.2;
  c.beginPath();
  c.ellipse(0, 0, 9, 9, 0, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.fillStyle = c.strokeStyle = "#3a3d42";
  c.beginPath();
  if (trouble === "noPower") {
    for (const [x, y] of [[1.5, -6.5], [-4, 1], [-0.5, 1], [-1.5, 6.5], [4, -1.5], [0.5, -1.5]]) c.lineTo(x, y);
    c.fill();
  } else if (trouble === "noRoad") {
    c.lineWidth = 1.4;
    for (const [x0, x1] of [[-2, -4.5], [2, 4.5]]) {
      c.moveTo(x0, -5);
      c.lineTo(x1, 5);
    }
    for (const y of [-4, 0, 3.5]) {
      c.moveTo(0, y);
      c.lineTo(0, y + 1.8);
    }
    c.stroke();
  } else if (trouble === "unhappy") {
    for (const x of [-3, 3]) {
      c.moveTo(x + 1.2, -2);
      c.ellipse(x, -2, 1.2, 1.2, 0, 0, Math.PI * 2);
    }
    c.fill();
    c.lineWidth = 1.4;
    c.beginPath();
    c.ellipse(0, 5, 3.4, 2.8, 0, Math.PI, Math.PI * 2);
    c.stroke();
  } else {
    for (const [x, y, r] of [[-2.5, 1.5, 3], [2.5, 1.5, 3], [0, -1.5, 3.6]]) {
      c.moveTo(x + r, y);
      c.ellipse(x, y, r, r, 0, 0, Math.PI * 2);
    }
    c.fill();
  }
});

const CARS = ["#e05a4e", "#4a90d8", "#f4f4f2", "#f0b23c", "#5c6670", "#58b06a"];
// wide なら u の向きに進む車
export const car = (color: number, wide: boolean): Sprite => sprite(`c${color % CARS.length},${wide}`, 1, 10, p => {
  const [a, b] = wide ? [0.12, 0.065] : [0.065, 0.12];
  p.box(CARS[color % CARS.length], -a, -b, a, b, 1, 5);
  const [e, f] = wide ? [0.065, 0.055] : [0.055, 0.065];
  p.box("#3f4a55", -e, -f, e, f, 5, 8, CARS[color % CARS.length]);
});
