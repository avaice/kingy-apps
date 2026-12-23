// 金魚の泳ぎとえさ。長さは水槽の画素、時間は秒
import { frame, type Rect, sprite, SWAY, tint, WAVES } from "./sprites.ts";

export interface Point { x: number; y: number }
export interface Room { width: number; top: number; floor: number } // 水面と砂の高さ
interface Pellet extends Point { rest: number } // rest: 砂に落ちてからの時間

const SINK = 7;
const MELT = 20; // 砂に落ちたえさが溶けるまで
const PELLETS_MAX = 20;
const REACH = 2.5;
const CRUISE = 12, SLOW = 5, CHASE = 34;

export const pellets: Pellet[] = [];
export const fish = { x: 0, y: 0, right: false, turn: 1, wave: 0, speed: 0 }; // turn: 向きを変え終わると 1

let goal: Point | null = null;
let rest = 0; // 次に泳ぎ出すまで
let chased: Pellet | null = null;

const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(Math.max(min, max), n));

export function drop(x: number, room: Room): boolean {
  if (pellets.length >= PELLETS_MAX) return false;
  pellets.push({ x: clamp(x, 2, room.width - 3), y: room.top, rest: 0 });
  return true;
}

export function place(room: Room): void {
  fish.x = room.width / 2;
  fish.y = (room.top + room.floor) / 2;
}

function face(right: boolean): void {
  if (fish.right === right) return;
  fish.right = right;
  fish.turn = 0;
}

// 1 コマ進める。食べた粒と、溶けた粒の数を返す
export function step(dt: number, room: Room, stage: number, hungry: boolean, weak: boolean, pointer: Point | null): { eaten: number; melted: number } {
  const { width, height, mouth } = sprite(stage);
  const half = width / 2, lip = mouth - height / 2;
  const result = { eaten: 0, melted: 0 };

  for (const p of pellets) {
    if (p.y < room.floor) p.y = Math.min(room.floor, p.y + SINK * dt);
    else {
      p.y = room.floor; // ウィンドウを縮めたときも砂の上に置く
      p.rest += dt;
    }
    p.x = Math.min(p.x, room.width - 3);
  }
  for (let i = pellets.length - 1; i >= 0; i--) {
    if (pellets[i].rest < MELT) continue;
    pellets.splice(i, 1);
    result.melted++;
  }

  if (!hungry) chased = null;
  else if (chased === null || !pellets.includes(chased)) {
    const far = (p: Pellet): number => Math.hypot(p.x - fish.x, p.y - fish.y);
    chased = pellets.reduce<Pellet | null>((best, p) => (best && far(best) <= far(p) ? best : p), null);
    if (chased) {
      // 壁ぎわのえさは、壁のほうを向かないと口が届かない
      const { x } = chased;
      face(x < width ? false : x > room.width - width ? true : x > fish.x);
      goal = null;
      rest = 0;
    }
  }

  const low = { x: half, y: room.top + height / 2 }, high = { x: room.width - half, y: room.floor - height / 2 };
  let to = goal;
  if (chased) {
    to = { x: chased.x + (fish.right ? -half : half), y: Math.max(low.y, chased.y - lip) };
  } else if (goal === null) {
    rest -= dt;
    if (rest <= 0) {
      const near = pointer && !weak && Math.random() < 0.5 ? pointer : null;
      const x = near ? near.x : low.x + Math.random() * (high.x - low.x);
      const y = near ? near.y : weak ? high.y : low.y + Math.random() * (high.y - low.y);
      goal = to = { x: clamp(x, low.x, high.x), y: clamp(y, low.y, high.y) };
      if (Math.abs(goal.x - fish.x) > 2) face(goal.x > fish.x);
    }
  } else goal.x = clamp(goal.x, low.x, high.x);

  const before = fish.y;
  const [dx, dy] = to ? [to.x - fish.x, to.y - fish.y] : [0, 0];
  const distance = Math.hypot(dx, dy);
  const top = chased ? CHASE : weak ? SLOW : CRUISE;
  const wanted = Math.min(top, chased ? distance * 4 + SINK : distance * 2); // 沈むえさに追いつけるように、近くでも SINK より速く泳ぐ
  fish.speed += clamp(wanted - fish.speed, -40 * dt, 40 * dt);
  const move = Math.min(distance, fish.speed * dt);
  if (distance > 0) {
    fish.x += dx / distance * move;
    fish.y += dy / distance * move;
  }
  fish.x = clamp(fish.x, low.x, high.x);
  // えさを追って下がった所からは、泳いで上がる
  fish.y = clamp(fish.y, low.y, Math.min(room.floor - lip, chased ? Infinity : Math.max(high.y, before)));
  fish.turn = Math.min(1, fish.turn + dt * 4);
  fish.wave += dt * (weak ? 3 : 5 + fish.speed * 0.3);

  if (chased) {
    const lips = { x: fish.x + (fish.right ? half : -half), y: fish.y + lip };
    if (Math.hypot(chased.x - lips.x, chased.y - lips.y) < REACH) {
      pellets.splice(pellets.indexOf(chased), 1);
      chased = null;
      result.eaten = 1;
    }
  } else if (goal && distance < 1) {
    goal = null;
    rest = 1 + Math.random() * 3;
  }
  return result;
}

export function drawFish(c: CanvasRenderingContext2D, stage: number, murk: number): Rect {
  const { width, height } = sprite(stage);
  const turning = fish.turn < 0.5;
  const image = frame(stage, Math.floor(fish.wave) % WAVES, fish.right !== turning, murk);
  // 向きを変える間は、横に縮めて振り向いたように見せる
  const wide = Math.max(4, Math.round(width * Math.abs(fish.turn * 2 - 1)));
  const rect = { x: Math.round(fish.x - wide / 2), y: Math.round(fish.y - height / 2) - SWAY, w: wide, h: height + 2 * SWAY };
  c.drawImage(image, rect.x, rect.y, rect.w, rect.h);
  return rect;
}

export function drawPellets(c: CanvasRenderingContext2D, murk: number): Rect[] {
  c.fillStyle = tint("#7a3d12", murk);
  return pellets.map(({ x, y }) => {
    const rect = { x: Math.round(x) - 1, y: Math.round(y) - 1, w: 2, h: 2 };
    c.fillRect(rect.x, rect.y, rect.w, rect.h);
    return rect;
  });
}
