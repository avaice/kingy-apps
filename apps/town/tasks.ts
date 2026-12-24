// お題のある地図と、達成の記録
import { DEBT, DIVIDED, JAM } from "./maps.ts";
import type { Fields } from "./sim.ts";
import { COAL, generate, KINDS, parse, RANKS, SOLAR, SPACE, type Town } from "./town.ts";

export type Goal = "people" | "approval" | "commute" | "gap" | "money";

export interface Task {
  id: string;
  goals: [goal: Goal, value: number][]; // gap だけは、その値以下にする
  years: [three: number, two: number]; // この年数までに達成すると、星 3 つと 2 つ
  banned?: number[]; // 建てられないもの
  early?: number[]; // 初めから建てられるもの
  built?: boolean; // 出来上がった街から始めるか
  make: () => Town;
}

function ready(map: string[], people: number, money: number): Town {
  let rank = 0;
  while (rank + 1 < RANKS.length && RANKS[rank + 1].people <= people) rank++;
  return parse(JSON.stringify({ format: 1, month: 0, step: 0, money, tax: 9, rank, random: 1, map })) as Town;
}

export const TASKS: readonly Task[] = [
  { id: "island", goals: [["people", 5000]], years: [6, 9], make: () => generate(21, 64, true) },
  { id: "clean", goals: [["people", 5000], ["approval", 80]], years: [7, 11], banned: [COAL], early: [SOLAR], make: () => ({ ...generate(8), money: 30000 }) },
  { id: "small", goals: [["people", 5000]], years: [8, 12], make: () => generate(5, 32) },
  { id: "jam", goals: [["commute", 85], ["people", 8000]], years: [4, 7], built: true, make: () => ready(JAM, 7000, 30000) },
  { id: "divided", goals: [["gap", 15], ["people", 8000]], years: [4, 7], built: true, make: () => ready(DIVIDED, 8000, 20000) },
  { id: "debt", goals: [["money", 20000], ["approval", 60]], years: [8, 12], built: true, make: () => ready(DEBT, 1300, -5000) },
];

export const taskOf = (town: Town): Task | undefined => TASKS.find(task => task.id === town.task);

export function startTask(task: Task): Town {
  return { ...task.make(), task: task.id };
}

export const banned = (town: Town, k: number): boolean => taskOf(town)?.banned?.includes(k) ?? false;
export const rankFor = (town: Town, k: number): number => (taskOf(town)?.early?.includes(k) ? 0 : KINDS[k].rank);

const commuteOf = (f: Fields): number => (f.mood.parts.find(({ part }) => part === "commute")?.score ?? 0) * 100;

export function valueOf(town: Town, f: Fields, goal: Goal): number {
  if (goal === "people") return f.people;
  if (goal === "money") return town.money;
  return goal === "commute" ? commuteOf(f) : f.mood[goal];
}

export const reached = (town: Town, f: Fields, [goal, value]: [Goal, number]): boolean => {
  const now = Math.round(valueOf(town, f, goal));
  return goal === "gap" ? now <= value : now >= value;
};

export const starsFor = (task: Task, month: number): number => (month < task.years[0] * 12 ? 3 : month < task.years[1] * 12 ? 2 : 1);

// 初めて達成した月なら、とった星
export function finish(town: Town, f: Fields): number {
  const task = taskOf(town);
  if (!task || town.stars > 0 || !task.goals.every(goal => reached(town, f, goal))) return 0;
  town.stars = starsFor(task, town.month);
  keep(STARS, { ...stars(), [task.id]: Math.max(town.stars, stars()[task.id] ?? 0) });
  return town.stars;
}

// ---- 記録。どの街でとったものも、まとめて残す ----
const STARS = "stars", RECORDS = "records";

function kept(key: string): Record<string, number> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return typeof data === "object" && data !== null ? data as Record<string, number> : {};
  } catch {
    return {};
  }
}

const keep = (key: string, data: Record<string, number>): void => localStorage.setItem(key, JSON.stringify(data));

export const stars = (): Record<string, number> => kept(STARS);
export const records = (): Record<string, number> => kept(RECORDS);

const BIG = 5000;
const TESTS: Record<string, (town: Town, f: Fields) => boolean> = {
  isCity: town => town.rank >= 3 && !taskOf(town)?.built,
  isMetropolis: town => town.rank >= 5,
  crowded30k: (_, f) => f.people >= 30000,
  onlySolar: (town, f) => f.people >= 1500 && !town.kind.includes(COAL),
  loved: (_, f) => f.people >= BIG && f.mood.approval >= 90,
  equal: (_, f) => f.people >= BIG && f.mood.gap <= 12,
  smooth: (_, f) => f.people >= BIG && commuteOf(f) >= 90,
  rich: town => town.money >= 1e6,
  launched: (town, f) => town.kind.some((k, i) => k === SPACE && f.powered[i] === 1),
  allStars: () => TASKS.every(({ id }) => stars()[id] === 3),
};
export const RECORD_IDS = Object.keys(TESTS);

// 新しく達成したもの
export function achieve(town: Town, f: Fields): string[] {
  const had = records();
  const fresh = RECORD_IDS.filter(id => !had[id] && TESTS[id](town, f));
  if (fresh.length > 0) keep(RECORDS, { ...had, ...Object.fromEntries(fresh.map(id => [id, 1])) });
  return fresh;
}
