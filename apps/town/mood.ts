// 市民の評価と、地域の差
import { type Fields, PEOPLE, workers } from "./sim.ts";
import { FAR_JOB } from "./traffic.ts";
import { BIT_FIRE, BIT_PARK, FIRE, HOME, HOSPITAL, KINDS, MONUMENTS, SCHOOL, SHOP, type Town } from "./town.ts";

const PARTS = ["commute", "shopping", "nature", "education", "health", "safety"] as const;
export type Part = typeof PARTS[number];
const WEIGHTS: Record<Part, number> = { commute: 36, shopping: 12, nature: 16, education: 18, health: 16, safety: 10 };
// 建てられるようになるまでは、求められない
const RANK: Partial<Record<Part, number>> = { education: KINDS[SCHOOL].rank, health: KINDS[HOSPITAL].rank, safety: KINDS[FIRE].rank };
export const FAIR = 65; // これより高い支持率の街には、人が集まる
const PRIDE = 3; // 名所 1 種類ごとに上がる支持率
const TAX_HATE = 3; // 税率が 9% から 1% 上がるごとに下がる評価
const NEAR_JOB = 12; // 仕事までの遠さ。これより近ければ満点で、FAR_JOB なら 0
const SHOP_REACH = 6, SHOPS_WANTED = 0.12; // 買い物に行くマス数と、近くの住民 1 人あたりに要る店員
const CLEAN = 6, DIRTY = 35;
const BLOCK = 8; // 1 つの地域の、1 辺のマス数
const BLOCK_PEOPLE = 40; // これより少なければ、地域に数えない
const GAP_FREE = 12; // 評価の差がここまでなら、不満にならない

export interface Voice { part: Part; people: number; at: number } // at は、いちばん困っている家

export interface Mood {
  approval: number; // 支持率。評価の平均から、差への不満を引いたもの
  rating: number;
  high: number; // 評価の高い地域と低い地域に住む、4 分の 1 ずつの住民の評価
  low: number;
  gap: number;
  gapLoss: number; // 地域の差と税率で下がった評価
  taxLoss: number;
  pride: number; // 名所で上がった支持率
  best: number; // いちばん評価の高い地域と低い地域にある家。地域が 1 つなら -1
  worst: number;
  parts: { part: Part; score: number }[]; // 0〜1
  voices: Voice[];
  homes: Float32Array; // マスごとの評価
  score: (i: number) => Score; // 家ごとの点
}

const clamp = (v: number): number => Math.max(0, Math.min(1, v));

// 四角い範囲の合計を、すぐ出せるようにする
function sums(size: number, amount: (i: number) => number): (x: number, y: number, reach: number) => number {
  const n = size + 1, table = new Float64Array(n * n);
  for (let y = 0; y < size; y++) {
    for (let x = 0, line = 0; x < size; x++) {
      line += amount(y * size + x);
      table[(y + 1) * n + x + 1] = table[y * n + x + 1] + line;
    }
  }
  return (x, y, reach) => {
    const [x0, y0, x1, y1] = [Math.max(0, x - reach), Math.max(0, y - reach), Math.min(size, x + reach + 1), Math.min(size, y + reach + 1)];
    return table[y1 * n + x1] - table[y0 * n + x1] - table[y1 * n + x0] + table[y0 * n + x0];
  };
}

const expected = (town: Town): Part[] => PARTS.filter(part => town.rank >= (RANK[part] ?? 0));

// 家ごとの点（0〜1）
type Score = Record<Part, number>;

function judge(town: Town, f: Fields): (i: number) => Score {
  const { size, kind, level } = town;
  const shops = sums(size, i => (kind[i] === SHOP ? workers(SHOP, level[i]) : 0));
  const people = sums(size, i => (kind[i] === HOME ? PEOPLE[level[i]] : 0));
  return i => {
    const x = i % size, y = (i - x) / size;
    return {
      commute: clamp((FAR_JOB - f.time[i]) / (FAR_JOB - NEAR_JOB)),
      shopping: clamp(shops(x, y, SHOP_REACH) / Math.max(10, people(x, y, SHOP_REACH) * SHOPS_WANTED)),
      nature: clamp((DIRTY - f.smoke[i]) / (DIRTY - CLEAN)) * (f.cover[i] & BIT_PARK ? 1 : 0.6),
      education: clamp(f.school[i]),
      health: clamp(f.hospital[i]),
      safety: f.cover[i] & BIT_FIRE ? 1 : 0,
    };
  };
}

function total(town: Town, parts: Part[], score: Score): number {
  let sum = 0, all = 0;
  for (const part of parts) {
    sum += score[part] * WEIGHTS[part];
    all += WEIGHTS[part];
  }
  return Math.max(0, Math.min(100, sum / all * 100 - (town.tax - 9) * TAX_HATE));
}

// 1 軒の、点の低い順の不満
export function complaints(town: Town, f: Fields, i: number): Part[] {
  const score = f.mood.score(i);
  return expected(town).filter(part => score[part] < 0.5).sort((a, b) => score[a] - score[b]);
}

interface Block { people: number; sum: number; home: number }

export function rate(town: Town, f: Fields): Mood {
  const { size, kind, level } = town;
  const parts = expected(town), look = judge(town, f);
  const homes = new Float32Array(kind.length);
  const sumsOf = parts.map(() => 0), upset = parts.map(() => 0);
  const worst = parts.map(() => ({ at: -1, lack: 0 }));
  const blocks = new Map<number, Block>();
  let people = 0, sum = 0;
  for (let i = 0; i < kind.length; i++) {
    if (kind[i] !== HOME) continue;
    const score = look(i), here = PEOPLE[level[i]], mark = total(town, parts, score);
    homes[i] = mark;
    if (here === 0) continue;
    people += here;
    sum += mark * here;
    for (let p = 0; p < parts.length; p++) {
      const s = score[parts[p]];
      sumsOf[p] += s * here;
      if (s >= 0.5) continue;
      upset[p] += here;
      if ((1 - s) * here > worst[p].lack) worst[p] = { at: i, lack: (1 - s) * here };
    }
    const x = i % size, id = Math.floor((i - x) / size / BLOCK) * size + Math.floor(x / BLOCK);
    const block = blocks.get(id);
    if (block) {
      block.people += here;
      block.sum += mark * here;
    } else blocks.set(id, { people: here, sum: mark * here, home: i });
  }
  const rating = people > 0 ? sum / people : FAIR;
  const ranked = Array.from(blocks.values()).filter(b => b.people >= BLOCK_PEOPLE).sort((a, b) => a.sum / a.people - b.sum / b.people);
  const some = ranked.length > 1;
  const low = some ? quarter(ranked) : rating, high = some ? quarter(ranked.slice().reverse()) : rating;
  const gap = high - low, gapLoss = Math.max(0, gap - GAP_FREE) * 0.5;
  const pride = PRIDE * MONUMENTS.filter(k => kind.some((other, i) => other === k && f.powered[i])).length;
  return {
    approval: Math.max(0, Math.min(100, rating - gapLoss + pride)),
    rating, high, low, gap, gapLoss, taxLoss: (town.tax - 9) * TAX_HATE, pride, homes, score: look,
    best: some ? ranked[ranked.length - 1].home : -1,
    worst: some ? ranked[0].home : -1,
    parts: parts.map((part, p) => ({ part, score: people > 0 ? sumsOf[p] / people : 0 })),
    voices: parts.map((part, p) => ({ part, people: upset[p], at: worst[p].at })).filter(v => v.people > 0).sort((a, b) => b.people - a.people),
  };
}

// 並びの初めから、住民の 4 分の 1 の評価の平均
function quarter(blocks: Block[]): number {
  const all = blocks.reduce((n, b) => n + b.people, 0) / 4;
  let left = all, sum = 0;
  for (const { people, sum: s } of blocks) {
    const n = Math.min(left, people);
    sum += s / people * n;
    left -= n;
    if (left <= 0) break;
  }
  return sum / all;
}
