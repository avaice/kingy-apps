// 金魚と水の状態。時間がたつと、おなかが減り、水が汚れる

declare const kingy: {
  readFile(path: string): string | null;
  writeFile(path: string, text: string): boolean;
  createDir(path: string): boolean;
  size(path: string): number | null;
};

export interface Tank {
  name: string;
  born: number; // 飼い始めた時刻
  emptyAt: number; // おなかが空になる時刻
  dirtyAt: number; // 水が汚れきる時刻
  eaten: number; // これまでに食べた粒
}

const DAY = 24 * 60 * 60 * 1000;
const PELLET = DAY / 10; // 1 粒でおなかがもつ時間
const CLEAN = 7 * DAY; // 替えた水が汚れきるまで
const LEFTOVER = CLEAN / 50; // 食べ残し 1 粒で早まる時間
const GROWN = [20, 70]; // 次の大きさになるまでに食べる粒

const DIR = "appdata/aquarium";
const FILE = `${DIR}/tank.json`;

export const create = (now: number): Tank => ({ name: "Kingy", born: now, emptyAt: now + DAY / 2, dirtyAt: now + CLEAN, eaten: 0 });

const ratio = (left: number, whole: number): number => Math.max(0, Math.min(1, left / whole));
export const fullness = (tank: Tank, now: number): number => ratio(tank.emptyAt - now, DAY);
export const clean = (tank: Tank, now: number): number => ratio(tank.dirtyAt - now, CLEAN);
export const hungry = (tank: Tank, now: number): boolean => tank.emptyAt - now <= DAY - PELLET;
export const weak = (tank: Tank, now: number): boolean => tank.emptyAt - now < PELLET || tank.dirtyAt <= now;
export const eat = (tank: Tank, now: number): Tank => ({ ...tank, emptyAt: Math.max(tank.emptyAt, now) + PELLET, eaten: tank.eaten + 1 });
export const leave = (tank: Tank): Tank => ({ ...tank, dirtyAt: tank.dirtyAt - LEFTOVER });
export const changeWater = (tank: Tank, now: number): Tank => ({ ...tank, dirtyAt: now + CLEAN });
export const stage = (tank: Tank): number => GROWN.filter(n => tank.eaten >= n).length;

export function dayOf(tank: Tank, now: number): number {
  const midnight = (time: number): number => {
    const d = new Date(time);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.max(1, (midnight(now) - midnight(tank.born)) / DAY + 1);
}

// まだ飼っていなければ null、読めなければ例外
export function load(now: number): Tank | null {
  const text = kingy.readFile(FILE);
  if (text === null && kingy.size(FILE) === null) return null;
  const { name, born, emptyAt, dirtyAt, eaten } = JSON.parse(text ?? "") as Tank;
  if (typeof name !== "string" || ![born, emptyAt, dirtyAt, eaten].every(Number.isFinite)) throw new Error("broken tank");
  // 進んでいた時計が直されても、おなかと水が減らないままにならないようにする
  return { name, born, emptyAt: Math.min(emptyAt, now + DAY), dirtyAt: Math.min(dirtyAt, now + CLEAN), eaten };
}

export function save(tank: Tank): boolean {
  kingy.createDir("appdata");
  kingy.createDir(DIR);
  return kingy.writeFile(FILE, JSON.stringify(tank));
}
