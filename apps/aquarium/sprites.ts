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
const WAVES = 8; // 泳ぐ動きのコマ数

export interface Sprite { width: number; height: number; mouth: number; frames: HTMLCanvasElement[][] }

export function surface(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext("2d") as CanvasRenderingContext2D];
}

// 尾に近い列ほど大きく上下にずらす
function frame(shape: string[], wave: number, right: boolean): HTMLCanvasElement {
  const width = shape[0].length;
  const [canvas, c] = surface(width, shape.length + 2 * SWAY);
  for (let x = 0; x < width; x++) {
    const far = x / width;
    const dy = SWAY + Math.round(Math.sin((wave / WAVES - far * 0.6) * Math.PI * 2) * far * far * SWAY);
    shape.forEach((row, y) => {
      if (row[x] === ".") return;
      c.fillStyle = COLORS[row[x]];
      c.fillRect(right ? width - 1 - x : x, y + dy, 1, 1);
    });
  }
  return canvas;
}

export const SWAY = 2;
const made: Sprite[] = [];

// frames は [左向き, 右向き] のコマ。上下に SWAY の余白がある
export function sprite(stage: number): Sprite {
  const shape = SHAPES[stage];
  return made[stage] ??= {
    width: shape[0].length,
    height: shape.length,
    mouth: MOUTH[stage],
    frames: [false, true].map(right => Array.from({ length: WAVES }, (_, wave) => frame(shape, wave, right))),
  };
}
