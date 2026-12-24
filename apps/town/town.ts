// 街の状態と、ファイルの読み書き
export const GRASS = 0, WATER = 1, TREE = 2;
export const NONE = 0, ROAD = 1, HOME = 2, SHOP = 3, FACTORY = 4, COAL = 5, SOLAR = 6, PARK = 7, SCHOOL = 8, HOSPITAL = 9, FIRE = 10, WHEEL = 11, TOWER = 12, AVENUE = 13, SUBWAY = 14, STADIUM = 15, CASTLE = 16, SPACE = 17;

// 届いている施設（Fields.cover のビット）
export const BIT_PARK = 1, BIT_SCHOOL = 2, BIT_HOSPITAL = 4, BIT_FIRE = 8;

export interface Kind {
  id: string;
  size: number; // 1辺のマス数
  cost: number;
  upkeep: number; // 1か月の維持費
  rank: number; // 建てられるようになる街の規模
  use: number; // 使う電気
  supply: number; // 作る電気
  radius: number; // 届く範囲。地下鉄の駅なら、歩いて来る範囲
  cover: number; // 届けるもの
  room: number; // 受け持てる人数。0 なら限りがない
}

const kind = (id: string, cost: number, upkeep: number, more: Partial<Kind> = {}): Kind =>
  ({ id, size: 1, cost, upkeep, rank: 0, use: 0, supply: 0, radius: 0, cover: 0, room: 0, ...more });

export const KINDS: readonly Kind[] = [
  kind("none", 0, 0),
  kind("road", 10, 0.25),
  kind("home", 40, 0),
  kind("shop", 60, 0),
  kind("factory", 60, 0),
  kind("coal", 3000, 50, { size: 2, supply: 400 }),
  kind("solar", 6000, 40, { size: 2, supply: 250, rank: 3 }),
  kind("park", 100, 3, { radius: 4, cover: BIT_PARK }),
  kind("school", 1500, 60, { size: 2, use: 6, radius: 9, cover: BIT_SCHOOL, rank: 1, room: 700 }),
  kind("hospital", 3000, 130, { size: 2, use: 12, radius: 11, cover: BIT_HOSPITAL, rank: 2, room: 1300 }),
  kind("fire", 1000, 40, { use: 4, radius: 10, cover: BIT_FIRE, rank: 2 }),
  kind("wheel", 10000, 80, { size: 2, use: 20, radius: 8, cover: BIT_PARK, rank: 3 }),
  kind("tower", 30000, 150, { size: 2, use: 40, radius: 12, cover: BIT_PARK, rank: 4 }),
  kind("avenue", 40, 2, { rank: 1 }),
  kind("subway", 2500, 100, { use: 10, rank: 3, radius: 5 }),
  kind("stadium", 150000, 500, { size: 3, use: 60, radius: 14, cover: BIT_PARK, rank: 4 }),
  kind("castle", 400000, 800, { size: 3, use: 40, radius: 14, cover: BIT_PARK, rank: 5 }),
  kind("space", 1000000, 1500, { size: 3, use: 120, radius: 14, cover: BIT_PARK, rank: 5 }),
];
export const MONUMENTS = [STADIUM, CASTLE, SPACE];
export const BRIDGE_COST: Record<number, number> = { [ROAD]: 60, [AVENUE]: 200 };
export const TREE_COST = 5;

export const isRoad = (k: number): boolean => k === ROAD || k === AVENUE;
export const isLot = (k: number): boolean => k === HOME || k === SHOP || k === FACTORY;
export const MAX_LEVEL = 3;

// 街の規模。人口が超えると上がり、下がらない
export const RANKS = [
  { id: "hamlet", people: 0, prize: 0 },
  { id: "village", people: 100, prize: 1000 },
  { id: "town", people: 400, prize: 3000 },
  { id: "city", people: 1500, prize: 8000 },
  { id: "bigCity", people: 5000, prize: 20000 },
  { id: "metropolis", people: 15000, prize: 50000 },
] as const;

export interface Town {
  size: number;
  month: number; // 始めてからの月数
  step: number; // 月の中の進み
  money: number;
  tax: number; // %
  rank: number;
  random: number; // 乱数の状態
  task: string; // お題。自由に遊ぶ街なら ""
  stars: number; // お題でとった星。まだなら 0
  terrain: Uint8Array;
  kind: Uint8Array;
  level: Uint8Array;
  origin: Uint32Array; // 建物のいちばん奥のマス。何もないマスでは自分
}

export const STEPS = 10; // 1か月の進みの数
export const MAX_TAX = 20;
const MIN_SIZE = 8, MAX_SIZE = 128;
const SIZE = 64;

function empty(size: number): Town {
  const n = size * size;
  return {
    size, month: 0, step: 0, money: 20000, tax: 9, rank: 0, random: 1, task: "", stars: 0,
    terrain: new Uint8Array(n), kind: new Uint8Array(n), level: new Uint8Array(n), origin: Uint32Array.from({ length: n }, (_, i) => i),
  };
}

// 0 以上 1 未満（xorshift32）
export function random(town: Town): number {
  let r = town.random;
  r ^= r << 13;
  r ^= r >>> 17;
  r ^= r << 5;
  town.random = r >>> 0;
  return town.random / 2 ** 32;
}

// ---- 地形 ----
// 格子の点に置いた乱数の間を、なめらかにつないだもの
function noise(town: Town, cell: number): (x: number, y: number) => number {
  const n = Math.ceil(town.size / cell) + 2;
  const values = Float32Array.from({ length: n * n }, () => random(town));
  const ease = (t: number): number => t * t * (3 - 2 * t);
  return (x, y) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    const u = ease(x / cell - cx), v = ease(y / cell - cy);
    const at = (dx: number, dy: number): number => values[(cy + dy) * n + cx + dx];
    return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
  };
}

export function generate(seed: number, size = SIZE, island = false): Town {
  const town = empty(size);
  town.random = (seed >>> 0) || 1;
  for (let i = 0; i < 8; i++) random(town); // 小さな種でも散らばるように、初めの値を捨てる
  const [lake, bend, wood, grain] = [noise(town, 14), noise(town, 12), noise(town, 9), noise(town, 3)];
  const flip = random(town) < 0.5;
  const from = size * (0.2 + 0.6 * random(town));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [along, across] = flip ? [y, x] : [x, y];
      const river = Math.abs(across - from - (bend(along, 0) - 0.5) * size * 0.45) < 1.6 + bend(along, 12);
      const sea = Math.hypot(x - size / 2, y - size / 2) / size > 0.2 + bend(x, y) * 0.16;
      const water = island ? sea : river || lake(x, y) > 0.86;
      town.terrain[y * size + x] = water ? WATER : wood(x, y) * 0.7 + grain(x, y) * 0.3 > 0.6 ? TREE : GRASS;
    }
  }
  return town;
}

// ---- マス ----
// 建物が占めるマス。はみ出すなら null
export function footprint(size: number, at: number, n: number): number[] | null {
  const x = at % size, y = (at - x) / size;
  if (x + n > size || y + n > size) return null;
  const tiles: number[] = [];
  for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) tiles.push(at + dy * size + dx);
  return tiles;
}

export function neighbors(size: number, i: number): number[] {
  const x = i % size, out: number[] = [];
  if (i >= size) out.push(i - size);
  if (x < size - 1) out.push(i + 1);
  if (i < size * (size - 1)) out.push(i + size);
  if (x > 0) out.push(i - 1);
  return out;
}

// ---- ファイル ----
// 地図は 1 マス 1 文字。人が読めて、直せる
const LAND = ".~^"; // 草、水、木
const LOTS: Record<number, string> = { [HOME]: "0123", [SHOP]: "4567", [FACTORY]: "89AB" };
const BUILDINGS: Record<number, string> = { [COAL]: "C", [SOLAR]: "S", [PARK]: "p", [SCHOOL]: "E", [HOSPITAL]: "H", [FIRE]: "F", [WHEEL]: "W", [TOWER]: "T", [SUBWAY]: "U", [STADIUM]: "D", [CASTLE]: "L", [SPACE]: "R" };
const ROADS: Record<number, string> = { [ROAD]: "=#", [AVENUE]: "+%" }; // 陸、橋
const REST = "_"; // 大きな建物の、奥以外のマス

const CODES = new Map<string, [terrain: number, kind: number, level: number]>([
  ...Array.from(LAND).map((c, t): [string, [number, number, number]] => [c, [t, NONE, 0]]),
  ...Object.entries(ROADS).flatMap(([k, codes]) => [GRASS, WATER].map((terrain, i): [string, [number, number, number]] => [codes[i], [terrain, Number(k), 0]])),
  ...Object.entries(LOTS).flatMap(([k, codes]) => Array.from(codes).map((c, level): [string, [number, number, number]] => [c, [GRASS, Number(k), level]])),
  ...Object.entries(BUILDINGS).map(([k, c]): [string, [number, number, number]] => [c, [GRASS, Number(k), 0]]),
]);

function code(town: Town, i: number): string {
  const k = town.kind[i];
  if (k === NONE) return LAND[town.terrain[i]];
  if (isRoad(k)) return ROADS[k][town.terrain[i] === WATER ? 1 : 0];
  if (town.origin[i] !== i) return REST;
  return isLot(k) ? LOTS[k][town.level[i]] : BUILDINGS[k];
}

export function serialize(town: Town): string {
  const { size, month, step, money, tax, rank, task, stars } = town;
  const rows = Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => code(town, y * size + x)).join(""));
  return `${JSON.stringify({ format: 1, month, step, money, tax, rank, random: town.random, ...(task === "" ? {} : { task, stars }), map: rows }, null, 1)}\n`;
}

// 読めなければ null
export function parse(text: string): Town | null {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const rows: unknown = data?.map;
  if (data?.format !== 1 || !Array.isArray(rows)) return null;
  const size = rows.length;
  if (size < MIN_SIZE || size > MAX_SIZE || !rows.every(row => typeof row === "string" && row.length === size)) return null;
  const whole = (v: unknown, min: number, max: number): boolean => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
  const { month, step, money, tax, rank, task = "", stars = 0 } = data;
  if (!whole(month, 0, 1e9) || !whole(step, 0, STEPS - 1) || !Number.isFinite(money) || !whole(tax, 0, MAX_TAX)
    || !whole(rank, 0, RANKS.length - 1) || !whole(data.random, 1, 2 ** 32 - 1)
    || typeof task !== "string" || !whole(stars, 0, 3)) return null;
  const town = { ...empty(size), month, step, money, tax, rank, random: data.random as number, task, stars };
  const chars = rows.join("");
  const taken = new Uint8Array(size * size);
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === REST) {
      if (!taken[i]) return null;
      continue;
    }
    const found = CODES.get(chars[i]);
    if (!found) return null;
    const [terrain, k, level] = found;
    const tiles = footprint(size, i, KINDS[k].size);
    if (!tiles || tiles.some(t => taken[t] || t !== i && chars[t] !== REST)) return null;
    for (const t of tiles) {
      taken[t] = 1;
      town.terrain[t] = terrain;
      town.kind[t] = k;
      town.level[t] = level;
      town.origin[t] = i;
    }
  }
  return town;
}
