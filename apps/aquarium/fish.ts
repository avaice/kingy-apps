// 金魚の泳ぎとえさ。長さは水槽の画素、時間は秒

export interface Point { x: number; y: number }
export interface Pellet extends Point { floor: number; rest: number; sway: number } // floor: 落ちる所の高さ、rest: 砂に落ちてからの時間
export type Move = "swim" | "idle" | "bite"; // 泳ぐ、その場にとどまる、えさを吸い込む
interface Turn { far: boolean; time: number } // far: 奥を向いて回る、time: 0〜1

export const WIDTH = 720, HEIGHT = 450;
export const SIZES = [0.516, 0.688, 0.86]; // 育ち具合ごとの大きさ。絵がきれいに縮むように、3 : 4 : 5 にする
const SURFACE = 24, FLOOR = 404;
const LIPS = 109; // 体の中心から口まで
const BODY = { left: 130, top: 78, bottom: 66 }; // 体の中心から、壁・水面・砂までにあける幅
const TAIL = 94; // 体の中心から、尾の下の端まで
const SINK = 20;
const MELT = 20; // 砂に落ちたえさが溶けるまで
const PELLETS_MAX = 20;
const CRUISE = 48, SLOW = 16, CHASE = 130;
const NEAR = 14; // 目ざす所に着いたとみなす距離
const STILL = 14; // その場にとどまっているとみなす速さ
const HOVER = 0.42, BITE = 1.5; // とどまる動きと、えさを吸い込む動きの、1 秒に進む割合
const SUCK = 0.12, GULP = 0.36; // 吸い込む動きの中で、えさを引き寄せ始めるときと、えさが口に入るとき

export const pellets: Pellet[] = [];
// 向きは right、回っている間は turn。away: -1(奥へ向かう)〜1(手前へ向かう)、near: 0(奥)〜1(手前)、phase: 動きの一周 0〜1、pitch: 下を向いた角度
export const fish = { x: WIDTH / 2, y: 200, right: false, turn: null as Turn | null, move: "swim" as Move, away: 0, near: 1, phase: 0, pitch: 0 };

const speed = { x: 0, y: 0 };
let goal: Point | null = null;
let depth = 0.5; // 目ざす奥行き
let rest = 0; // 次に泳ぎ出すまで
let chased: Pellet | null = null;

const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, n));
const between = (min: number, max: number): number => min + Math.random() * (max - min);

export let flat = true; // 傾きと奥行きをなくす
export function flatten(on: boolean): void {
  flat = on;
  fish.near = 1;
  if (on) fish.pitch = 0;
}

export const scale = (stage: number): number => SIZES[stage] * (flat ? 1 : 0.86 + 0.14 * fish.near);

export function drop(x: number): boolean {
  if (pellets.length >= PELLETS_MAX) return false;
  pellets.push({ x: clamp(x, 30, WIDTH - 30), y: SURFACE, floor: FLOOR + between(0, 16), rest: 0, sway: between(0, 6) });
  return true;
}

function sink(dt: number): number {
  for (const p of pellets) {
    if (p.y < p.floor) {
      p.y = Math.min(p.floor, p.y + SINK * dt);
      p.sway += dt * 1.8;
      p.x = clamp(p.x + Math.sin(p.sway) * 5 * dt, 20, WIDTH - 20);
    } else p.rest += dt;
  }
  const melted = pellets.filter(p => p.rest >= MELT);
  for (const p of melted) pellets.splice(pellets.indexOf(p), 1);
  return melted.length;
}

// 体の中心から見た口の位置
const mouth = (size: number, right: boolean): Point => ({ x: (right ? 1 : -1) * Math.cos(fish.pitch) * LIPS * size, y: Math.sin(fish.pitch) * LIPS * size });

// 体を傾けないときは、尾が水槽の下にはみ出さない高さまでしか下りない
const lowest = (size: number): number => (flat ? HEIGHT - TAIL * size : FLOOR + 10);

// 泳いで行く所と、そのとき下を向く角度
function aim(size: number, right: boolean): { to: Point | null; pitch: number } {
  if (!chased) return { to: goal, pitch: 0 };
  // 砂の上のえさは、逆立ちするように食べる
  const pitch = flat ? 0 : clamp((chased.y - FLOOR + 70 * size) / (70 * size), 0, 1) * 0.65;
  const lips = mouth(size, right);
  return { to: { x: chased.x - lips.x, y: Math.min(chased.y - lips.y, lowest(size)) }, pitch };
}

// えさを吸い込める所までの距離
function gap(size: number): number {
  const { to } = aim(size, fish.right);
  return chased && to ? Math.hypot(to.x - fish.x, to.y - fish.y) : Infinity;
}

// 1 コマ進める。食べた粒と、溶けた粒の数を返す
export function step(dt: number, stage: number, hungry: boolean, weak: boolean, pointer: Point | null): { eaten: number; melted: number } {
  const result = { eaten: 0, melted: sink(dt) };
  const size = scale(stage);
  const low = { x: BODY.left * size, y: SURFACE + BODY.top * size }, high = { x: WIDTH - BODY.left * size, y: FLOOR - BODY.bottom * size };

  if (!hungry) chased = null;
  else if (chased === null || !pellets.includes(chased)) {
    const far = (p: Pellet): number => Math.hypot(p.x - fish.x, p.y - fish.y);
    chased = pellets.reduce<Pellet | null>((best, p) => (best && far(best) <= far(p) ? best : p), null);
    if (chased) goal = null;
  }
  if (!chased && !goal) {
    rest -= dt;
    if (rest <= 0) {
      const near = pointer && !weak && Math.random() < 0.5 ? pointer : null;
      const x = near ? near.x : between(low.x, high.x), y = near ? near.y : weak ? high.y : between(low.y, high.y);
      goal = { x: clamp(x, low.x, high.x), y: clamp(y, low.y, high.y) };
      depth = Math.random();
    }
  }

  // 向き。壁ぎわのえさは、壁のほうを向かないと口が届かない
  const reach = (LIPS + BODY.left) * size;
  let right = fish.right;
  if (chased) right = chased.x < reach ? false : chased.x > WIDTH - reach ? true : Math.abs(chased.x - fish.x) > 30 * size ? chased.x > fish.x : right;
  else if (goal && Math.abs(goal.x - fish.x) > NEAR) right = goal.x > fish.x;
  const turning = right !== fish.right;
  const beat = weak ? 0.5 : 0.65 + Math.hypot(speed.x, speed.y) / 70;
  const close = gap(size) < 10 + 14 * size;
  if (fish.turn) {
    fish.turn.time += dt / (chased ? 0.6 : 0.95);
    if (fish.turn.time >= 1) {
      fish.turn = null;
      fish.right = !fish.right;
      fish.phase = 0;
      fish.move = "swim";
    }
  } else {
    // 一周してから次の動きに移ると、つなぎ目が見えない
    let pace = beat;
    if (fish.move === "bite") pace = BITE;
    else if (fish.move === "idle") pace = goal || chased ? 1.2 : HOVER;
    else if (turning || close) pace = Math.max(beat, 2.5);
    fish.phase += dt * pace;
    if (fish.phase >= 1) {
      fish.phase %= 1;
      const still = !goal && !chased && Math.hypot(speed.x, speed.y) < STILL && Math.abs(fish.away) < 0.25;
      fish.move = close && !turning ? "bite" : still ? "idle" : "swim";
      if (turning) fish.turn = { far: Math.random() < 0.4, time: 0 };
    }
  }

  const { to, pitch } = aim(size, right);
  const [dx, dy] = to ? [to.x - fish.x, to.y - fish.y] : [0, 0];
  const distance = Math.hypot(dx, dy);
  const top = chased ? CHASE : weak ? SLOW : CRUISE;
  const wanted = Math.min(top, distance * (chased ? 4 : 1.2));
  const vx = distance > 0 ? dx / distance * wanted : 0;
  const bob = fish.move === "idle" ? 5 * Math.sin(2 * Math.PI * fish.phase) : 0; // とどまっている間も、少し浮き沈みする
  const vy = (distance > 0 ? dy / distance * wanted : bob) + (chased && chased.y < chased.floor ? SINK : 0); // 沈むえさに追いつけるようにする
  // 後ろへは泳がない。回っている間は、向いているほうへゆっくり進む
  const ahead = fish.turn ? Math.cos(Math.PI * fish.turn.time) : 1;
  const facing = (fish.right ? 1 : -1) * ahead;
  const forward = vx * facing > 0 || (chased && !turning) ? vx * Math.abs(ahead) : 0;
  const ease = 1 - Math.exp(-dt * (chased ? 7 : 1.8));
  speed.x += (forward - speed.x) * ease;
  speed.y += (vy - speed.y) * ease;
  fish.x = clamp(fish.x + speed.x * dt, Math.min(low.x, fish.x), Math.max(high.x, fish.x));
  fish.y = clamp(fish.y + speed.y * dt, SURFACE + 20, Math.max(lowest(size), fish.y));

  const tilt = pitch > 0 && distance < 90 ? pitch : clamp(Math.atan2(speed.y, Math.abs(speed.x) + 30) * 0.7, -0.4, 0.4);
  if (!flat) fish.pitch += (tilt - fish.pitch) * (1 - Math.exp(-dt * 5));
  const drift = to ? clamp((depth - fish.near) * 4, -1, 1) : 0;
  fish.away += (drift - fish.away) * (1 - Math.exp(-dt * 1.5));
  fish.near = clamp(fish.near + fish.away * Math.abs(speed.x) / CRUISE * 0.16 * dt, 0, 1);

  if (chased && !fish.turn) {
    if (fish.move === "bite" && fish.phase >= SUCK && gap(size) < 16 + 20 * size) {
      if (fish.phase < GULP) {
        const lips = mouth(size, fish.right), pull = 1 - Math.exp(-dt * 25);
        chased.x += (fish.x + lips.x - chased.x) * pull;
        chased.y += (fish.y + lips.y - chased.y) * pull;
      } else {
        pellets.splice(pellets.indexOf(chased), 1);
        chased = null;
        result.eaten = 1;
      }
    }
  } else if (goal && Math.abs(dx) < NEAR && Math.abs(dy) < NEAR) {
    goal = null;
    rest = between(2, 7);
  }
  return result;
}
