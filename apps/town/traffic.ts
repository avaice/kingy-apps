// 通勤と、道路の混み具合
import { type Fields, PEOPLE, within, workers } from "./sim.ts";
import { AVENUE, FACTORY, HOME, isRoad, KINDS, neighbors, ROAD, SHOP, SUBWAY, type Town } from "./town.ts";

// 1 マスを楽に通れる人数と、通るのにかかる時間
const ROOM: Record<number, number> = { [ROAD]: 150, [AVENUE]: 600, [SUBWAY]: 600 };
const PACE: Record<number, number> = { [ROAD]: 1, [AVENUE]: 0.6, [SUBWAY]: 1 };
const RIDE = 3; // 地下鉄に乗る、または降りるのにかかる時間。駅どうしの遠さでは変わらない
const WALK = 1.3; // 歩いて 1 マス進む時間
export const FAR_JOB = 40; // これより遠い仕事と、行けない仕事は、同じだけ嫌われる
const TURNS = [FACTORY, SHOP, FACTORY, SHOP, FACTORY, SHOP]; // 住民を分けて送り出す順と行き先。後の人ほど、混んだ道と埋まった仕事を避ける

export const crowd = (town: Town, f: Fields, i: number): number => f.load[i] / ROOM[town.kind[i]];
export const roomOf = (town: Town, i: number): number => ROOM[town.kind[i]];
// 混んだ所は、空いているときの何倍かかるか
const slow = (rate: number): number => 1 + 2 * Math.min(2.5, rate) ** 2;

export const delay = (town: Town, f: Fields, i: number): number => slow(crowd(town, f, i));

// 近い順に取り出せる入れ物
class Queue {
  nodes: number[] = [];
  keys: number[] = [];

  push(node: number, key: number): void {
    const { nodes, keys } = this;
    let at = nodes.length;
    while (at > 0) {
      const up = at - 1 >> 1;
      if (keys[up] <= key) break;
      nodes[at] = nodes[up];
      keys[at] = keys[up];
      at = up;
    }
    nodes[at] = node;
    keys[at] = key;
  }

  pop(): number {
    const { nodes, keys } = this;
    const first = nodes[0], node = nodes.pop() as number, key = keys.pop() as number;
    const n = nodes.length;
    if (n === 0) return first;
    let at = 0;
    for (;;) {
      let down = at * 2 + 1;
      if (down >= n) break;
      if (down + 1 < n && keys[down + 1] < keys[down]) down++;
      if (keys[down] >= key) break;
      nodes[at] = nodes[down];
      keys[at] = keys[down];
      at = down;
    }
    nodes[at] = node;
    keys[at] = key;
    return first;
  }
}

// 仕事のある所から逆にたどって、どの家からもいちばん早く着く道を求める
export function commute(town: Town, f: Fields): void {
  const { size, kind, level } = town, n = kind.length, hub = n; // hub は地下鉄の路線。駅は、降りる側をマスの番号、乗る側を hub より後の番号で表す
  f.load.fill(0);
  f.time.fill(0);
  const homes: number[] = [], left: Record<number, Map<number, number>> = { [SHOP]: new Map(), [FACTORY]: new Map() }; // 道路のマスごとの、空いている仕事
  const near = new Map<number, [to: number, time: number][]>(); // 道路のマスからは歩いて来る人が降りた駅、駅の乗る側からは歩いて来られる道路
  const stations: number[] = [];
  for (let i = 0; i < n; i++) if (kind[i] === SUBWAY && f.door[i] >= 0 && f.powered[i]) stations.push(i);
  const gate = (at: number): number => hub + 1 + at, nodes = gate(stations.length);
  for (let i = 0; i < n; i++) {
    const k = kind[i], door = f.door[i];
    if (k === HOME) homes.push(i);
    else if ((k === SHOP || k === FACTORY) && door >= 0 && level[i] > 0) {
      left[k].set(door, (left[k].get(door) ?? 0) + workers(k, level[i]));
    }
  }
  // 駅が 1 つでは、どこへも行けない
  if (stations.length > 1) {
    stations.forEach((i, at) => {
      const roads: [number, number][] = [];
      within(size, i, 1, KINDS[SUBWAY].radius, (t, d) => {
        if (!isRoad(kind[t])) return;
        roads.push([t, d * WALK]);
        near.set(t, [...near.get(t) ?? [], [i, d * WALK]]);
      });
      near.set(gate(at), roads);
    });
  }
  const paths = new Map<number, number[]>();
  const roadsBy = (i: number): number[] => {
    let found = paths.get(i);
    if (!found) paths.set(i, found = neighbors(size, i).filter(t => isRoad(kind[t])));
    return found;
  };
  const cost = new Float32Array(n), time = new Float32Array(nodes), flow = new Float32Array(nodes), via = new Int32Array(nodes), done = new Uint8Array(nodes);
  const all = f.jobs[SHOP] + f.jobs[FACTORY];
  let sent = 0;
  for (const k of TURNS) {
    const share = all === 0 ? 1 / TURNS.length : f.jobs[k] / all / (TURNS.length / 2);
    if (share === 0) continue;
    // いまの調子で最後まで増えたとみて、混み具合を見積もる
    for (let i = 0; i < n; i++) if (ROOM[kind[i]]) cost[i] = PACE[kind[i]] * slow(sent === 0 ? 0 : f.load[i] / sent / ROOM[kind[i]]);
    time.fill(Infinity);
    flow.fill(0);
    done.fill(0);
    const queue = new Queue(), order: number[] = [];
    const reach = (to: number, from: number, at: number): void => {
      if (at >= time[to]) return;
      time[to] = at;
      via[to] = from;
      queue.push(to, at);
    };
    for (const [i, jobs] of left[k]) if (jobs > 0) reach(i, -1, cost[i]);
    while (queue.nodes.length > 0) {
      const i = queue.pop(), at = time[i];
      if (done[i]) continue;
      done[i] = 1;
      order.push(i);
      if (i === hub) {
        stations.forEach((s, k) => reach(gate(k), hub, at + RIDE * cost[s]));
        continue;
      }
      if (i < n && kind[i] === SUBWAY) {
        reach(hub, i, at + RIDE * cost[i]);
        continue;
      }
      if (i < n) for (const t of roadsBy(i)) reach(t, i, at + cost[t]);
      const walks = near.get(i);
      if (walks) for (const [t, d] of walks) reach(t, i, at + d);
    }
    for (const i of homes) {
      const door = f.door[i];
      f.time[i] += (door < 0 ? FAR_JOB : Math.min(FAR_JOB, time[door])) * share;
      if (door >= 0 && done[door]) flow[door] += PEOPLE[level[i]] / 2 * share;
    }
    for (const i of order.reverse()) {
      if (i !== hub) f.load[i < n ? i : stations[i - gate(0)]] += flow[i];
      if (via[i] >= 0) flow[via[i]] += flow[i];
      else left[k].set(i, (left[k].get(i) as number) - flow[i]);
    }
    sent += share;
  }
}
