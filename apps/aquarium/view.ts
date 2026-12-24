// 水槽の映像。3D で作った連番の絵を切り替える
import { fish, flat, flatten, HEIGHT, pellets, scale, SIZES, WIDTH } from "./fish.ts";
import { FULL, SHEETS } from "./sheets.ts";

declare const kingy: { memory(): { used: number; total: number } }; // KiB

const LOOP = 24, LOOP_FPS = 8; // 背景と水草
const FRONT = [["leaf", 112, 18], ["blade", 52, 336], ["corner", 112, 94], ["right", 80, 62]] as const; // 手前の水草の、名前と 1 コマの大きさ
const FLOOR = 410;
const LOAD_WAIT = 200; // 絵を置いてから、使えるようになるまで
const FIRST = 3; // 描き始めるのに要る絵の数。昼と夜を切り替えるときは、手前の水草も要る
const QUIET = 300; // 操作のあと、webview が絵を読まない時間
const SPARE = 16 * 1024; // 絵のほかに空けておくメモリ (KiB)
const DECODE = 7; // webview が絵を読む間に使うメモリ (1 画素あたりのバイト)
// 画像メモリに収まるいちばん下のものを使う。sheets は大事な順
const PLANS: Plan[] = [
  { every: 4, sheets: [] },
  { every: 4, sheets: ["near"] },
  { every: 4, sheets: ["near", "idle"] },
  { every: 3, sheets: ["near", "idle"] },
  { every: 3, sheets: ["near", "idle", "bite"] },
  { every: 2, sheets: ["near", "idle", "bite"] },
  { every: 2, sheets: ["near", "idle", "bite", "far"] },
  { every: 2, sheets: ["near", "idle", "bite", "far", "swim1", "swim3"] },
  { every: 2, sheets: ["near", "idle", "bite", "far", "swim1", "swim3", "swim0", "swim4"] },
  { every: 1, sheets: ["near", "idle", "bite", "far", "swim1", "swim3", "swim0", "swim4"] },
];

interface Bubble { x: number; y: number; size: number; sway: number; node: HTMLElement }
interface Picture { path: string; width: number; height: number; pixels: number } // pixels: 縮める前の画素の数
interface Scene { time: string; stage: number } // 昼か夜か、金魚の大きさ
interface Plan { every: number; sheets: string[] } // 背景を何コマおきに読むか、読む金魚の絵

const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
const url = (path: string): string => {
  const [file, size] = path.split("#");
  return `url(images/${file}.webp${size ? `#${size}` : ""})`;
};
const px = Math.round;

// ---- 絵の読み込み ----
// 1 画素の要素で見せておくと、描くときに待たされない
const kept = new Map<string, Picture & { node: HTMLElement }>();
const loaded = new Set<string>();
let queue: Picture[] = [];
let scene: Scene = { time: "", stage: -1 }; // 描いている絵
let coming = scene; // 読んでいる絵
let since = 0;
let short = false; // 空きメモリが足りず、続きを読めずにいる
let switched = false; // 昼と夜か大きさが変わった。外した前の絵は、まだ webview のメモリに残っていることがある
let dialogs = 0; // 開いているダイアログの数
let every = 1; // 背景を何コマおきに再生するか
let loop = 0; // 続けて再生できる背景のコマ数

const backName = (n: number, { time } = scene): string => `${time}/back${n}`;
// 大きさごとに別の名前にすると、その大きさに縮めて読まれる
const sheetName = (name: string, right: boolean, { time, stage } = scene): string => `${time}/${name}${right ? "r" : ""}#${stage}`;
const sheetSize = (name: string, { stage } = scene) => {
  const { width, height } = SHEETS[name], size = SIZES[stage] / FULL;
  return { width: px(width * size), height: px(height * size) };
};

// 絵に使える空きメモリ
function spare(): number {
  const { used, total } = kingy.memory();
  return (total - used - SPARE) * 1024;
}
const room = Math.min(kingy.memory().total * 1024 / 10, spare()); // webview が画像に使う量は、全メモリの 1/10 まで
const bytes = (pictures: Picture[]): number => pictures.reduce((sum, { width, height }) => sum + width * height * 4, 0);

// 順に読むのに要る空き
const need = (pictures: Picture[]): number => Math.max(...pictures.map(({ pixels }, i) => bytes(pictures.slice(0, i)) + pixels * DECODE));

// 要る絵。前にあるものから読む
function list({ every, sheets }: Plan, scene: Scene): Picture[] {
  const both = (name: string): Picture[] => [false, true].map(right => ({ path: sheetName(name, right, scene), ...sheetSize(name, scene), pixels: SHEETS[name].width * SHEETS[name].height }));
  const backs = Array.from({ length: LOOP / every }, (_, n) => ({ path: backName(n * every, scene), width: WIDTH, height: HEIGHT, pixels: WIDTH * HEIGHT }));
  return [
    backs[0], ...both("swim2"),
    ...FRONT.map(([name, width, height]) => ({ path: `${scene.time}/${name}`, width, height: height * LOOP, pixels: width * height * LOOP })),
    ...sheets.slice(0, 2).flatMap(both), ...backs.slice(1), ...sheets.slice(2).flatMap(both),
  ];
}

function pick(scene: Scene): Plan {
  return PLANS.reduce((best, plan) => (bytes(list(plan, scene)) <= room ? plan : best));
}

function want(pictures: Picture[], drop: boolean): void {
  for (const [path, { node }] of kept) {
    if (!drop || pictures.some(picture => picture.path === path)) continue;
    node.remove();
    kept.delete(path);
    loaded.delete(path);
  }
  queue = pictures.filter(({ path }) => !kept.has(path));
}

function count(): void {
  every = pick(scene).every;
  loop = 0;
  while (loop < LOOP / every && loaded.has(backName(loop * every))) loop++;
}

// 操作している間は絵が読まれないので、読めたとみなすのを遅らせる
export function touch(): void {
  since = Math.max(since, performance.now() + QUIET);
}

// ダイアログへの入力は分からないので、開いている間は絵を読まない
export async function during<T>(dialog: Promise<T>): Promise<T> {
  dialogs++;
  const answer = await dialog;
  dialogs--;
  touch();
  return answer;
}

function load(now: number): void {
  if (dialogs > 0 || queue.length === 0 && loaded.size === kept.size || now - since < LOAD_WAIT) return;
  since = now;
  for (const path of kept.keys()) loaded.add(path);
  const next = queue[0];
  // 空きが足りないときに置くと、webview は絵を読まず、あとで空いても読み直さない
  short = next !== undefined && next.pixels * DECODE > spare();
  if (next && !short) {
    queue.shift();
    const node = document.createElement("div");
    node.style.backgroundImage = url(next.path);
    node.style.backgroundSize = `${next.width}px ${next.height}px`;
    $("kept").append(node);
    kept.set(next.path, { ...next, node });
  }
  count();
}

function choose(night: boolean, stage: number): void {
  const time = night ? "night" : "day";
  const changed = time !== coming.time || stage !== coming.stage;
  if (!changed && scene === coming) return;
  const pictures = list(pick({ time, stage }), { time, stage });
  const first = pictures.slice(0, scene.time ? FIRST + FRONT.length : FIRST);
  if (changed) {
    switched = scene.time !== "";
    coming = { time, stage };
    want(first, false);
  }
  // 最初に要る絵が読めるまでは、前の絵で描く
  if (scene.time && !first.every(({ path }) => loaded.has(path))) return;
  scene = coming;
  $("tank").className = time;
  want(pictures, true);
  count();
}

// ---- 背景 ----
let light = 0; // 1: 金魚を回転・拡大しない、2: 背景のコマの間も重ねない
let shown = "";

function drawBack(now: number): void {
  if (loop === 0) return;
  const at = now / 1000 * LOOP_FPS;
  const all = LOOP / every;
  // そろうまでは、読めたところを行ったり来たりする
  const frame = (n: number): number => {
    if (loop === all) return n % all * every;
    const m = n % Math.max(1, 2 * loop - 2);
    return (m < loop ? m : 2 * loop - 2 - m) * every;
  };
  const step = Math.floor(at / every);
  const parts = light < 2 ? every : Math.ceil(every / 2), part = Math.floor(at / every * parts) % parts; // コマの間は、次のコマを薄く重ねる
  const plants = loop === all ? Math.floor(at) % LOOP : frame(step);
  const key = `${scene.time} ${frame(step)} ${part} ${plants}`;
  if (key === shown) return;
  shown = key;
  $("back").style.backgroundImage = url(backName(frame(step)));
  $("mix").style.display = part > 0 ? "block" : "none";
  $("mix").style.opacity = (part / parts).toFixed(2);
  if (part > 0) $("mix").style.backgroundImage = url(backName(frame(step + 1)));
  for (const [id, , height] of FRONT) {
    if (!loaded.has(`${scene.time}/${id}`)) continue;
    $(id).style.backgroundImage = url(`${scene.time}/${id}`);
    $(id).style.backgroundPosition = `0 ${-plants * height}px`;
  }
}

// ---- 金魚 ----
function drawFish(): void {
  const { turn, right, move } = fish;
  const swims = [`swim${Math.round(fish.away * 2) + 2}`, "swim2"];
  const name = (turn ? [turn.far ? "far" : "near", "near", ...swims] : move === "swim" ? swims : [move, "swim2"]).find(name => loaded.has(sheetName(name, right)));
  if (!name) return;
  const { cells } = SHEETS[name], size = SIZES[scene.stage] / FULL;
  const [x, y, wide, high, start, top] = cells[Math.min(cells.length - 1, Math.floor((turn?.time ?? fish.phase) * cells.length))].map(n => n * size);
  const sheet = sheetSize(name);
  const from = right ? sheet.width - x - wide : x, left = right ? -start - wide : start; // 右向きの絵は、左向きの絵を裏返したもの
  const x0 = Math.floor(left), y0 = Math.floor(top);
  const { style } = $("fish");
  style.display = "block";
  style.width = `${Math.ceil(left + wide) - x0}px`;
  style.height = `${Math.ceil(top + high) - y0}px`;
  style.left = `${x0}px`;
  style.top = `${y0}px`;
  style.backgroundImage = url(sheetName(name, right));
  style.backgroundSize = `${sheet.width}px ${sheet.height}px`;
  style.backgroundPosition = `${px(left - from) - x0}px ${px(top - y) - y0}px`; // 差が整数になるように並べてある
  style.transformOrigin = `${-x0}px ${-y0}px`;
  const place = `translate(${px(fish.x)}px, ${px(fish.y)}px)`;
  // 拡大や回転をすると描くのが遅いので、遅いパソコンでは使わない
  style.transform = flat ? place : `${place} scale(${(scale(scene.stage) / SIZES[scene.stage]).toFixed(3)}) rotate(${(right ? fish.pitch : -fish.pitch).toFixed(3)}rad)`;

  const up = Math.max(0, Math.min(1, (FLOOR - fish.y) / FLOOR));
  const shadow = $("shadow").style;
  shadow.display = "block";
  shadow.opacity = (0.75 - 0.6 * up).toFixed(1);
  const long = px(210 * scale(scene.stage) * (1 + 0.3 * up) / 16) * 16; // 大きさを変えるたびに絵が作り直されるので、大まかに変える
  shadow.width = `${long}px`;
  shadow.left = `${px(fish.x - up * 90 - long / 2)}px`;
}

// ---- えさと泡 ----
const grains: HTMLElement[] = [];
const bubbles: Bubble[] = [];
let puff = 3; // 次に泡が出るまで

function drawPellets(): void {
  while (grains.length < pellets.length) {
    const node = document.createElement("i");
    node.className = "grain";
    $("things").append(node);
    grains.push(node);
  }
  grains.forEach((node, i) => {
    const p = pellets[i];
    node.style.display = p ? "block" : "none";
    if (!p) return;
    node.style.left = `${px(p.x) - 4}px`;
    node.style.top = `${px(p.y) - 4}px`;
  });
}

export function bubble(x: number, y: number, count: number, spread = 6): void {
  for (let i = 0; i < count; i++) {
    const size = 5 + 2 * Math.floor(Math.random() * 4);
    const node = document.createElement("i");
    node.className = "bubble";
    node.style.width = node.style.height = `${size}px`;
    node.style.backgroundImage = url(`bubble${size}`);
    $("things").append(node);
    bubbles.push({ x: x + (Math.random() * 2 - 1) * spread, y: y + i * 13 + Math.random() * 8, size, sway: Math.random() * 6, node });
  }
}

function drawBubbles(dt: number): void {
  puff -= dt;
  if (puff <= 0) {
    puff = 4 + Math.random() * 8;
    bubble(545, 268, 3 + Math.floor(Math.random() * 4));
  }
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    b.y -= (52 + b.size * 4) * dt;
    b.sway += dt * 5;
    if (b.y < 26) {
      b.node.remove();
      bubbles.splice(i, 1);
      continue;
    }
    b.node.style.left = `${px(b.x + Math.sin(b.sway) * 3)}px`;
    b.node.style.top = `${px(b.y)}px`;
  }
}

// ---- 全体 ----
let murkShown = -1;
let started = false;

export function draw(now: number, dt: number, night: boolean, stage: number, murk: number): void {
  choose(night, stage);
  load(now);
  if (!started && ready()) {
    started = true;
    flatten(false);
  }
  drawBack(now);
  drawFish();
  drawPellets();
  drawBubbles(dt);
  if (murk !== murkShown) {
    murkShown = murk;
    $("murk").style.display = murk > 0 ? "block" : "none";
    $("murk").style.opacity = (murk * 0.62).toFixed(3);
  }
}

// 描くのが重いパソコンのために、描き方を 1 段軽くする
export function lighten(): void {
  light = Math.min(2, light + 1);
  flatten(true);
}

export const ready = (): boolean => (queue.length === 0 || short) && loaded.size === kept.size;
// 前の絵がメモリをふさいでいて続きを読めず、開き直せば読める
export const stuck = (): boolean => short && switched && dialogs === 0
  && need(list(PLANS[0], coming).slice(0, FIRST)) <= spare() + bytes([...kept.values()]);
export const seen = (): boolean => $("fish").style.display === "block";
export const area = { width: WIDTH, height: HEIGHT };
