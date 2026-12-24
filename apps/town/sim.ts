// 街が育つ仕組み
import {
  BIT_FIRE, BIT_HOSPITAL, BIT_PARK, BIT_SCHOOL, CASTLE, COAL, FACTORY, FIRE, footprint, HOME, isLot, isRoad, KINDS, MAX_LEVEL, neighbors, NONE, random, RANKS, SHOP, SPACE, STADIUM, STEPS, TOWER,
  type Town, TREE, WATER, WHEEL,
} from "./town.ts";
import { FAIR, type Mood, rate as rateTown } from "./mood.ts";
import { commute, crowd } from "./traffic.ts";

// レベルごとの、住む人と働く人、使う電気、公害
export const PEOPLE = [0, 8, 30, 90];
const JOBS: Record<number, number[]> = { [SHOP]: [0, 6, 20, 60], [FACTORY]: [0, 10, 28, 60] };
export const workers = (k: number, level: number): number => JOBS[k][level];
const POWER: Record<number, number[]> = { [HOME]: [0, 1, 3, 8], [SHOP]: [0, 2, 5, 12], [FACTORY]: [0, 4, 9, 16] };
// ひとつ上の level になるのに足す電気
export const powerFor = (k: number, level: number): number => POWER[k][level] - POWER[k][level - 1];
const SMOKE = [0, 9, 13, 16];
const COAL_SMOKE = 45, SMOKE_RADIUS = 6, PARK_CLEAN = 10, PARK_CLEAN_RADIUS = 3, TREE_CLEAN = 1.5;
export const REACH = 2; // 道路が届くマス数
const TAX_PER_HEAD = 0.035; // 1人から、税率 1% ごとに毎月入る額

const SIGHTS: Record<number, number> = { [WHEEL]: 60, [TOWER]: 200, [STADIUM]: 400, [CASTLE]: 600, [SPACE]: 800 }; // 呼ぶ客

// 住宅が各レベルになれる公害の上限（これ未満）
const CLEAN = [Infinity, 40, 25, 15];
// 各レベルになるのに必要な施設
const NEEDS: Record<number, number[]> = {
  [HOME]: [0, 0, BIT_PARK | BIT_SCHOOL, BIT_PARK | BIT_SCHOOL | BIT_HOSPITAL | BIT_FIRE],
  [SHOP]: [0, 0, BIT_PARK | BIT_FIRE, BIT_PARK | BIT_FIRE | BIT_HOSPITAL],
  [FACTORY]: [0, 0, BIT_FIRE, BIT_FIRE | BIT_SCHOOL],
};
export const FACILITIES: [bit: number, id: string][] = [[BIT_PARK, "park"], [BIT_SCHOOL, "school"], [BIT_HOSPITAL, "hospital"], [BIT_FIRE, "fire"]];

export type Trouble = "noRoad" | "noPower" | "smoke" | "unhappy" | null;
export type Event = { type: "rank"; rank: number } | { type: "fire"; kind: number; at: number } | { type: "strike"; lost: number };

export interface Budget { homes: number; jobs: number; roads: number; power: number; facilities: number; total: number }

interface Net { roads: number; supply: number; spare: number } // つながった道路ごとの電気

// 街の状態から計算できるもの
export class Fields {
  net: Int32Array; // 建物が使う、つながった道路の番号。遠ければ -1
  door: Int32Array; // 建物が出入りする、道路のマス。遠ければ -1
  nets: Net[] = [];
  powered: Uint8Array;
  cover: Uint8Array;
  smoke: Float32Array;
  school: Float32Array; // 学校と病院が足りている割合。1 以上なら足りている
  hospital: Float32Array;
  load: Float32Array; // 道路と駅を通る人
  time: Float32Array; // 住宅から仕事までの遠さ
  served: Float32Array; // 学校と病院の範囲に住む人
  mood: Mood = { approval: FAIR, rating: FAIR, high: 0, low: 0, gap: 0, gapLoss: 0, taxLoss: 0, pride: 0, best: -1, worst: -1, parts: [], voices: [], homes: new Float32Array(0), score: () => ({ commute: 0, shopping: 0, nature: 0, education: 0, health: 0, safety: 0 }) };
  people = 0;
  jobs: Record<number, number> = { [SHOP]: 0, [FACTORY]: 0 };
  sights = 0; // 名所が呼ぶ客
  demand: Record<number, number> = { [HOME]: 0, [SHOP]: 0, [FACTORY]: 0 }; // -1〜1

  constructor(n: number) {
    this.net = new Int32Array(n);
    this.door = new Int32Array(n);
    this.powered = new Uint8Array(n);
    this.cover = new Uint8Array(n);
    this.smoke = new Float32Array(n);
    this.school = new Float32Array(n);
    this.hospital = new Float32Array(n);
    this.load = new Float32Array(n);
    this.time = new Float32Array(n);
    this.served = new Float32Array(n);
  }
}

const usage = (town: Town, i: number): number => (isLot(town.kind[i]) ? POWER[town.kind[i]][town.level[i]] : KINDS[town.kind[i]].use);

// 中心から radius 以内のマス
export function within(size: number, at: number, n: number, radius: number, run: (i: number, distance: number) => void): void {
  const cx = at % size + (n - 1) / 2, cy = Math.floor(at / size) + (n - 1) / 2;
  for (let y = Math.max(0, Math.ceil(cy - radius)); y <= Math.min(size - 1, cy + radius); y++) {
    for (let x = Math.max(0, Math.ceil(cx - radius)); x <= Math.min(size - 1, cx + radius); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= radius) run(y * size + x, d);
    }
  }
}

function connect(town: Town, f: Fields): void {
  const { size, kind, origin, terrain } = town;
  const road = new Int32Array(kind.length).fill(-1), gate = new Int32Array(kind.length).fill(-1);
  f.nets = [];
  for (let start = 0; start < kind.length; start++) {
    if (!isRoad(kind[start]) || road[start] >= 0) continue;
    const id = f.nets.push({ roads: 0, supply: 0, spare: 0 }) - 1;
    const stack = [start];
    road[start] = id;
    while (stack.length > 0) {
      f.nets[id].roads++;
      for (const next of neighbors(size, stack.pop() as number)) {
        if (!isRoad(kind[next]) || road[next] >= 0) continue;
        road[next] = id;
        stack.push(next);
      }
    }
  }
  // 道路から REACH マスまでの建物が、その道路を使う。いくつかあれば、近いもの、長いものの順に選ぶ
  const roads: number[] = [];
  for (let i = 0; i < kind.length; i++) {
    if (!isRoad(kind[i])) continue;
    roads.push(i);
    gate[i] = i;
  }
  roads.sort((a, b) => f.nets[road[b]].roads - f.nets[road[a]].roads || road[a] - road[b] || a - b);
  let edge = roads;
  for (let step = 0; step < REACH; step++) {
    const next: number[] = [];
    for (const i of edge) {
      for (const n of neighbors(size, i)) {
        if (road[n] >= 0 || terrain[n] === WATER) continue;
        road[n] = road[i];
        gate[n] = gate[i];
        next.push(n);
      }
    }
    edge = next;
  }
  f.net.fill(-1);
  f.door.fill(-1);
  for (let i = 0; i < kind.length; i++) {
    if (kind[i] === NONE || isRoad(kind[i]) || origin[i] !== i) continue;
    for (const tile of footprint(size, i, KINDS[kind[i]].size) as number[]) {
      if (road[tile] >= 0 && (f.net[i] < 0 || f.nets[road[tile]].roads > f.nets[f.net[i]].roads)) {
        f.net[i] = road[tile];
        f.door[i] = gate[tile];
      }
    }
    if (f.net[i] >= 0) f.nets[f.net[i]].supply += KINDS[kind[i]].supply;
  }
  for (const net of f.nets) net.spare = net.supply;
}

function light(town: Town, f: Fields): void {
  f.powered.fill(0);
  // 足りないときは、施設を先にする
  for (const lots of [false, true]) {
    for (let i = 0; i < town.kind.length; i++) {
      const k = town.kind[i];
      if (f.net[i] < 0 || town.origin[i] !== i || isLot(k) !== lots) continue;
      const net = f.nets[f.net[i]], use = usage(town, i);
      if (net.supply === 0 || net.spare < use) continue;
      net.spare -= use;
      f.powered[i] = 1;
    }
  }
}

function spread(town: Town, f: Fields): void {
  const { size, kind, level, origin, terrain } = town;
  f.cover.fill(0);
  f.smoke.fill(0);
  f.served.fill(0);
  f.school.fill(0);
  f.hospital.fill(0);
  const smoke = (at: number, n: number, amount: number, radius: number): void =>
    within(size, at, n, radius, (i, d) => { f.smoke[i] += amount * (1 - d / (radius + 1)); });
  for (let i = 0; i < kind.length; i++) {
    const k = kind[i];
    if (k === NONE) {
      if (terrain[i] === TREE) smoke(i, 1, -TREE_CLEAN, 1);
      continue;
    }
    if (origin[i] !== i) continue;
    const { size: n, radius, cover, use, room } = KINDS[k];
    if (k === FACTORY && level[i] > 0) smoke(i, n, SMOKE[level[i]], SMOKE_RADIUS);
    if (k === COAL) smoke(i, n, COAL_SMOKE, SMOKE_RADIUS);
    if (cover === BIT_PARK) smoke(i, n, -PARK_CLEAN, PARK_CLEAN_RADIUS);
    if (cover !== 0 && (use === 0 || f.powered[i])) {
      let people = 0;
      within(size, i, n, radius, t => {
        f.cover[t] |= cover;
        if (kind[t] === HOME) people += PEOPLE[level[t]];
      });
      if (room === 0) continue;
      f.served[i] = people;
      const share = room / Math.max(room / 2, people), field = cover === BIT_SCHOOL ? f.school : f.hospital;
      within(size, i, n, radius, t => { field[t] += share; });
    }
  }
}

const clamp = (v: number): number => Math.max(-1, Math.min(1, v));

function want(town: Town, f: Fields): void {
  const { people, jobs, sights } = f;
  const shops = jobs[SHOP], factories = jobs[FACTORY];
  const tax = (town.tax - 9) * 0.07; // 税率が高いと、来る会社が減る
  // 人口の半分が働く。目標との差が大きいほど、需要が大きい
  const gap = (target: number, now: number): number => (target - now) / (20 + now * 0.12);
  const call = clamp((f.mood.approval - FAIR) / 25); // 評判のよい街ほど、人が来る
  f.demand[HOME] = clamp(gap((shops + factories) * 2.1 + 50, people) + (call < 0 ? call : call * 0.3));
  f.demand[SHOP] = clamp(gap(people * 0.22 + sights, shops) - tax);
  f.demand[FACTORY] = clamp(gap(people * 0.29 + 25, factories) - tax);
}

function count(town: Town, f: Fields): void {
  f.people = 0;
  f.sights = 0;
  f.jobs[SHOP] = f.jobs[FACTORY] = 0;
  for (let i = 0; i < town.kind.length; i++) {
    const k = town.kind[i], level = town.level[i];
    if (k === HOME) f.people += PEOPLE[level];
    else if (k === SHOP || k === FACTORY) f.jobs[k] += JOBS[k][level];
    else if (town.origin[i] === i && f.powered[i]) f.sights += SIGHTS[k] ?? 0;
  }
}

export function refresh(town: Town, f: Fields): void {
  connect(town, f);
  light(town, f);
  spread(town, f);
  count(town, f);
  commute(town, f);
  f.mood = rateTown(town, f);
  want(town, f);
}

const UNHAPPY = 30, JAM = 1; // 不満の印を出す評価と、店や工場の前の道路が混んでいるとみる割合
const HAPPY = [0, 0, 50, 70], SLACK = 10; // 住宅が各レベルになれる評価。いまのレベルは、少し下がっても保つ
export const jammed = (town: Town, f: Fields, i: number): boolean => f.door[i] >= 0 && crowd(town, f, f.door[i]) > JAM;

// いまの環境でなれる、いちばん上のレベル
function limit(town: Town, f: Fields, i: number): number {
  const k = town.kind[i];
  let level = 0;
  while (level < MAX_LEVEL && (NEEDS[k][level + 1] & ~f.cover[i]) === 0 && (k !== HOME || f.smoke[i] < CLEAN[level + 1] && f.mood.homes[i] >= HAPPY[level + 1] - (level < town.level[i] ? SLACK : 0))) level++;
  return k !== HOME && jammed(town, f, i) ? Math.min(level, MAX_LEVEL - 1) : level;
}

// 次のレベルに足りない評価。足りていれば 0
export const ratingFor = (town: Town, f: Fields, i: number): number => {
  const need = town.kind[i] === HOME ? HAPPY[town.level[i] + 1] ?? 0 : 0;
  return f.mood.homes[i] < need ? need : 0;
};

// 次のレベルに足りない施設
export function missing(town: Town, f: Fields, i: number): string[] {
  const need = (NEEDS[town.kind[i]][town.level[i] + 1] ?? 0) & ~f.cover[i];
  return FACILITIES.filter(([bit]) => need & bit).map(([, id]) => id);
}

// 建物が働いていない、または育たない理由
export function trouble(town: Town, f: Fields, i: number): Trouble {
  const k = town.kind[i];
  if (f.net[i] < 0) return "noRoad";
  if (KINDS[k].supply === 0 && (isLot(k) || KINDS[k].use > 0) && !f.powered[i]) return "noPower";
  if (isLot(k) && town.level[i] === 0 && f.nets[f.net[i]].spare < powerFor(k, 1)) return "noPower"; // 建つ分の電気がない
  if (k === HOME && town.level[i] < MAX_LEVEL && f.smoke[i] >= CLEAN[town.level[i] + 1]) return "smoke";
  if (k === HOME && town.level[i] > 0 && f.mood.homes[i] < UNHAPPY) return "unhappy";
  return null;
}

// レベルを変える。月の途中でも、電気と需要がすぐ変わる
function setLevel(town: Town, f: Fields, i: number, level: number): void {
  const k = town.kind[i], before = town.level[i];
  if (f.powered[i]) f.nets[f.net[i]].spare -= POWER[k][level] - POWER[k][before];
  town.level[i] = level;
  if (k === HOME) f.people += PEOPLE[level] - PEOPLE[before];
  else f.jobs[k] += JOBS[k][level] - JOBS[k][before];
  want(town, f);
}

// レベルが変わったら true
function live(town: Town, f: Fields, i: number): boolean {
  const k = town.kind[i], level = town.level[i];
  const chance = random(town);
  if (f.net[i] < 0 || !f.powered[i]) {
    if (level === 0 || chance >= 0.25) return false;
    setLevel(town, f, i, level - 1);
    return true;
  }
  const max = limit(town, f, i), demand = f.demand[k];
  if (level > max) {
    if (chance >= 0.12) return false;
    setLevel(town, f, i, level - 1);
    return true;
  }
  if (demand > 0 && level < max) {
    if (f.nets[f.net[i]].spare < powerFor(k, level + 1) || chance >= (level === 0 ? 0.15 + 0.6 * demand : 0.04 + 0.22 * demand)) return false;
    setLevel(town, f, i, level + 1);
    return true;
  }
  if (demand < -0.15 && level > 0 && chance < -demand * 0.12) {
    setLevel(town, f, i, level - 1);
    return true;
  }
  return false;
}

export function budget(town: Town, f: Fields, tax = town.tax): Budget {
  const rate = tax * TAX_PER_HEAD, rating = tax === town.tax ? f.mood.rating : rateTown({ ...town, tax }, f).rating;
  const b = { homes: f.people * rate * (0.3 + rating / 100), // 評価の高い地域ほど、税金が多く入る
    jobs: (f.jobs[SHOP] + f.jobs[FACTORY]) * rate, roads: 0, power: 0, facilities: 0, total: 0 };
  for (let i = 0; i < town.kind.length; i++) {
    const k = town.kind[i];
    if (k === NONE || town.origin[i] !== i) continue;
    const { upkeep, supply } = KINDS[k];
    if (isRoad(k)) b.roads += upkeep;
    else if (supply > 0) b.power += upkeep;
    else b.facilities += upkeep;
  }
  for (const key of ["homes", "jobs", "roads", "power", "facilities"] as const) b[key] = Math.round(b[key]);
  b.total = b.homes + b.jobs - b.roads - b.power - b.facilities;
  return b;
}

const STRIKE_GAP = 30; // 地域の評価の差がこれを超えると、ストライキが起きうる
const FIRE_CHANCE = 0.0008; // 消防署が届かない建物 1 つが、1 か月に焼ける割合

// 時間を 1 つ進める。変わったマスを changed に足す
export function advance(town: Town, f: Fields, changed: number[]): Event[] {
  const events: Event[] = [];
  // マスを順番に回し、1 か月で全部を見る
  for (let i = town.step; i < town.kind.length; i += STEPS) {
    if (isLot(town.kind[i]) && live(town, f, i)) changed.push(i);
  }
  if (++town.step === STEPS) {
    town.step = 0;
    town.month++;
    town.money += budget(town, f).total;
    // 消防署を建てられるようになってから、火事が起きる
    if (town.rank >= KINDS[FIRE].rank) {
      const risky: number[] = [];
      for (let i = 0; i < town.kind.length; i++) if (isLot(town.kind[i]) && town.level[i] > 0 && !(f.cover[i] & BIT_FIRE)) risky.push(i);
      if (random(town) < risky.length * FIRE_CHANCE) {
        const at = risky[Math.floor(random(town) * risky.length)];
        town.level[at] = 0;
        changed.push(at);
        events.push({ type: "fire", kind: town.kind[at], at });
      }
    }
    // 差が大きいと、会社の税金が 1 か月入らない
    if (town.rank >= KINDS[FIRE].rank && random(town) < (f.mood.gap - STRIKE_GAP) / 100) {
      const lost = budget(town, f).jobs;
      town.money -= lost;
      events.push({ type: "strike", lost });
    }
    refresh(town, f);
  }
  while (town.rank + 1 < RANKS.length && f.people >= RANKS[town.rank + 1].people) {
    town.money += RANKS[++town.rank].prize;
    events.push({ type: "rank", rank: town.rank });
  }
  return events;
}
