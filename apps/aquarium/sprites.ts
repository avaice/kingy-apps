// 金魚の絵。Kingy のロゴの金魚と、それを小さくしたもの。左を向いている
// k: 輪郭、g: 影、r: 体
const SHAPES = [
  [
    "...................k",
    ".................kkk",
    "...............kkrrk",
    "......kk......krrrk.",
    ".....krg......krrrk.",
    "....krrrk....krrrk..",
    ".kkkrrrrrkk..krrk...",
    "krrrkrrrgrrkkrrrrk..",
    "krrkrkrrgrgrrrrrrrk.",
    ".krrrrrrgrrrrrkrrrrk",
    "kkrrrrrrrrrrkk.krrrk",
    "..kkrkkkrrrk....krk.",
    "....k...krk......kkk",
    "....k...krk........k",
    ".........kkk........",
  ],
  [
    "............................kk",
    "..........................kkrk",
    "........................kkrrrk",
    ".......................krrrrrk",
    "..........kkk.........krrrrrk.",
    ".........krrg........krrrrrrk.",
    "........krrrg........krrrrrrk.",
    ".......krrrrrk......krrrrrkk..",
    "......krrrrrrk......krrrrk....",
    "..kkkkrrrrrrrrkk...krrrrrk....",
    "kkrrrrrrrrrrrrrrkkkrrrrrrrk...",
    "krrrrkrrrgrrgrrrrrrrrrrrrrk...",
    "kkrrkrkrrgrrgrrgrrrrrrrrrrrk..",
    "..krrrrrrgrrgrrgrrrrrrrrrrrrk.",
    "kkrrrrrrrgrrrrrrrrrrkkkrrrrrrk",
    "kkkrrrrrrrrrrrrrrrkk...krrrrkk",
    "...kkrrrkkkrrrrrrk......krrk..",
    ".....krg...krrrrrk.......krrk.",
    ".....krg....krrrk.........kkrk",
    ".....kk.....krrrk...........kk",
    "......k......krrk.............",
    "..............kkkk............",
  ],
  [
    "...........................................kk",
    ".........................................kkkk",
    ".......................................kkkrrk",
    ".....................................kkrrrrrk",
    "...................................kkkrrrrrkk",
    ".................kk...............kkrrrrrrrk.",
    "...............kkrg..............kkrrrrrrrrk.",
    "..............kkrrg.............kkrrrrrrrrkk.",
    ".............kkrrrg.............krrrrrrrrrk..",
    "............kkrrrrg............kkrrrrrrrrrk..",
    "...........kkrrrrrg............krrrrrrrrrgk..",
    "..........kkrrrrrrggg.........kkrrrrrrrggg...",
    "..........krrrrrrrrrg.........krrrrrrrgg.....",
    ".....kkkkkkrrrrrrrrrkkk......kkrrrrrrgg......",
    "..kkkrrrrrrrrrrrrrrrrrkkk...kkrrrrrrrg.......",
    ".kkrrrkkrrrrrrrrrrrrrrrrkkkkkrrrrrrrrrggg....",
    "krrrrkrrkrrrrgrrrrrrrrrrrrrrrrrrrrrrrrrrg....",
    "krrrrkrrkrrrrgrrgrrrrrrrrrrrrrrrrrrrrrrrk....",
    "krrrrrrrrrrrrgrrgrrgrrrrrrrrrrrrrrrrrrrrrk...",
    "kkkrrrrrrrrrrgrrgrrgrrgrrrrrrrrrrrrrrrrrrrk..",
    "...krrrrrrgrrgrrgrrgrrgrrrrrrrrrrrrrrrkrrrrk.",
    ".kkrrrrrrrgrrgrrgrrgrrgrrrrrrrkkkkkrrrkkrrrrk",
    "kkrrrrrrrrgrrgrrrrrrrrrrrrrrrkk...kkrrrkkkrrk",
    ".kkkkrrrrrgrrrrrrrrrrrrrrrrkkk.....kkrrrkkkkk",
    "....kkrrrrrrrrrrrrrrrrrkkkgk........kkrrrk...",
    ".....kkkkrrgkkkkkkrrrrrrrgg..........kkrrkk..",
    "........krrg.....krrrrrrrg............kkrrkk.",
    "........krgg.....krrrrrrrg.............kkrrk.",
    "........krg.......krrrrrrg...............kkkk",
    "........krg.......kkrrrrrg.................kk",
    "........kk.........kkrrrrg...................",
    ".........k.........ggggrrg...................",
    "......................ggggg..................",
  ],
];
const COLORS: Record<string, string> = { k: "#000000", g: "#555555", r: "#ff5555" };
const MOUTH = [10, 13, 20]; // 口の行
const MURK = [92, 122, 38]; // 濁りの色
const THICK = 0.6; // 汚れきった水の濁りの濃さ

export const WAVES = 8; // 泳ぐ動きのコマ数
export const SWAY = 2; // 尾が上下に動く幅。コマの上下にこの余白がある

export interface Rect { x: number; y: number; w: number; h: number }

export function surface(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext("2d") as CanvasRenderingContext2D];
}

// murk だけ濁った水を通して見た色
export const veil = (murk: number): string => `rgba(${MURK.join(", ")}, ${murk * THICK})`;
export function tint(color: string, murk: number): string {
  const mixed = MURK.map((m, i) => {
    const own = parseInt(color.slice(1 + i * 2, 3 + i * 2), 16);
    return Math.round(own + (m - own) * murk * THICK);
  });
  return `rgb(${mixed.join(", ")})`;
}

export function sprite(stage: number): { width: number; height: number; mouth: number } {
  return { width: SHAPES[stage][0].length, height: SHAPES[stage].length, mouth: MOUTH[stage] };
}

// 尾に近い列ほど大きく上下にずらす
function drawFrame(stage: number, wave: number, right: boolean, murk: number): HTMLCanvasElement {
  const { width, height } = sprite(stage);
  const [canvas, c] = surface(width, height + 2 * SWAY);
  const colors = Object.fromEntries(Object.entries(COLORS).map(([key, color]) => [key, tint(color, murk)]));
  for (let x = 0; x < width; x++) {
    const far = x / width;
    const dy = SWAY + Math.round(Math.sin((wave / WAVES - far * 0.6) * Math.PI * 2) * far * far * SWAY);
    SHAPES[stage].forEach((row, y) => {
      if (row[x] === ".") return;
      c.fillStyle = colors[row[x]];
      c.fillRect(right ? width - 1 - x : x, y + dy, 1, 1);
    });
  }
  return canvas;
}

let look = ""; // 作ってあるコマの大きさと濁り
let frames: HTMLCanvasElement[] = [];

export function frame(stage: number, wave: number, right: boolean, murk: number): HTMLCanvasElement {
  const now = `${stage} ${murk}`;
  if (now !== look) {
    look = now;
    frames = [];
  }
  return frames[wave + (right ? WAVES : 0)] ??= drawFrame(stage, wave, right, murk);
}
