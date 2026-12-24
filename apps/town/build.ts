// 建てる、取り壊す、元に戻す
import { AVENUE, BRIDGE_COST, footprint, GRASS, isLot, isRoad, KINDS, NONE, ROAD, type Town, TREE, TREE_COST, WATER } from "./town.ts";

export type Tool = "look" | "clear" | "tree" | number; // 数は建物の種類

export interface Plan {
  tool: Tool;
  good: number[]; // 変わるマス。大きな建物なら占めるマスすべて
  bad: number[]; // 建てられないマス
  cost: number;
  poor: boolean; // 資金が足りない
}

interface Tile { i: number; terrain: number; kind: number; level: number; origin: number }
export interface Done { tiles: Tile[]; cost: number }

const range = (a: number, b: number): number[] => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + Math.sign(b - a) * i);

// ドラッグした範囲のマス。道路は、長いほうへ先に伸ばした L 字
function area(town: Town, tool: Tool, from: number, to: number): number[] {
  const { size } = town;
  const [x0, y0, x1, y1] = [from % size, Math.floor(from / size), to % size, Math.floor(to / size)];
  if (typeof tool === "number" && isRoad(tool)) {
    const wide = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
    const path = wide
      ? [...range(x0, x1).map(x => y0 * size + x), ...range(y0, y1).slice(1).map(y => y * size + x1)]
      : [...range(y0, y1).map(y => y * size + x0), ...range(x0, x1).slice(1).map(x => y1 * size + x)];
    return path;
  }
  return range(y0, y1).flatMap(y => range(x0, x1).map(x => y * size + x));
}

// 空いた区画の上には、別のものを建てられる
const free = (town: Town, i: number): boolean => town.kind[i] === NONE || isLot(town.kind[i]) && town.level[i] === 0;

export const drags = (tool: Tool): boolean => tool === "clear" || tool === "tree" || isRoad(tool as number) || isLot(tool as number);

export function plan(town: Town, tool: Tool, from: number, to: number): Plan {
  const made: Plan = { tool, good: [], bad: [], cost: 0, poor: false };
  if (tool === "look") return made;
  if (typeof tool === "number" && !drags(tool)) {
    const { size, cost } = KINDS[tool];
    const tiles = footprint(town.size, to, size);
    if (tiles?.every(i => free(town, i) && town.terrain[i] !== WATER)) {
      made.good = tiles;
      made.cost = cost;
    } else made.bad = tiles ?? [to];
  } else if (tool === "clear") {
    const found = new Set<number>();
    for (const i of area(town, tool, from, to)) {
      if (town.kind[i] === NONE) {
        if (town.terrain[i] === TREE) found.add(i);
      } else for (const t of footprint(town.size, town.origin[i], KINDS[town.kind[i]].size) as number[]) found.add(t);
    }
    made.good = Array.from(found);
  } else {
    for (const i of area(town, tool, from, to)) {
      const water = town.terrain[i] === WATER;
      if (tool === "tree") {
        if (town.kind[i] !== NONE || water) made.bad.push(i);
        else if (town.terrain[i] === GRASS) {
          made.good.push(i);
          made.cost += TREE_COST;
        }
      } else if (town.kind[i] !== tool && !(tool === ROAD && town.kind[i] === AVENUE)) {
        const wider = tool === AVENUE && town.kind[i] === ROAD; // 道路は、そのまま大通りに広げられる
        if (!free(town, i) && !wider || water && !isRoad(tool)) made.bad.push(i);
        else {
          made.good.push(i);
          made.cost += water ? BRIDGE_COST[tool] : KINDS[tool].cost;
        }
      }
    }
  }
  made.poor = made.cost > 0 && made.cost > town.money;
  return made;
}

const tileOf = (town: Town, i: number): Tile => ({ i, terrain: town.terrain[i], kind: town.kind[i], level: town.level[i], origin: town.origin[i] });

export function build(town: Town, { tool, good, cost, poor }: Plan): Done | null {
  if (good.length === 0 || poor) return null;
  const tiles = good.map(i => tileOf(town, i));
  const big = typeof tool === "number" && !drags(tool);
  for (const i of good) {
    if (town.terrain[i] !== WATER) town.terrain[i] = tool === "tree" ? TREE : GRASS;
    town.kind[i] = typeof tool === "number" ? tool : NONE;
    town.level[i] = 0;
    town.origin[i] = big ? good[0] : i;
  }
  town.money -= cost;
  return { tiles, cost };
}

// 建てる前の様子に戻し、戻したことを取り消すための記録を返す。
// 種類が変わるのは建てたときだけなので、新しい順に戻せばいつでも戻せる
export function revert(town: Town, { tiles, cost }: Done): Done {
  const now = tiles.map(({ i }) => tileOf(town, i));
  for (const { i, terrain, kind, level, origin } of tiles) {
    town.terrain[i] = terrain;
    town.kind[i] = kind;
    town.level[i] = level;
    town.origin[i] = origin;
  }
  town.money += cost;
  return { tiles: now, cost: -cost };
}
