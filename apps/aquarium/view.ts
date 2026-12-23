// 水槽の映像。3D で作った連番の絵を切り替える
import { fish, flat, flatten, HEIGHT, pellets, scale, SIZES, WIDTH } from "./fish.ts";

const LOOP = 24, LOOP_FPS = 8; // 背景と水草
// 大きさ 1 の絵。x, y: 絵の中の、体の中心(左向きのとき)。絵のファイルは、いちばん育った大きさで作ってある
const SWIM = { name: ["swim0", "swim1", "swim2", "swim3", "swim4"], x: 106, y: 81, w: 280, h: 156 };
const TURN = { name: ["near", "far"], x: 170, y: 81, w: 342, h: 156 };
const PHASES = 16; // 尾を 1 回振る間・向きを変える間のコマ数
const LEFT = 450, RIGHT = 110; // 手前の水草の高さ
const FLOOR = 410;
const LOAD_WAIT = 200;

interface Bubble { x: number; y: number; size: number; sway: number; node: HTMLElement }

const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
const url = (path: string): string => {
  const [file, size] = path.split("#");
  return `url(images/${file}.webp${size ? `#${size}` : ""})`;
};
const px = Math.round;

// ---- 絵の読み込み ----
// 1 画素の要素で見せておくと、描くときに待たされない
const kept = new Map<string, HTMLElement>();
const loaded = new Set<string>();
let queue: string[] = [];
let time = "";
let stage = -1;
let since = 0;
let loop = 0; // 続けて再生できる背景のコマ数

// 大きさごとに別の名前にすると、その大きさに縮めて読まれる
const sheet = (name: string, right: boolean): string => `${time}/${name}${right ? "r" : ""}#${stage}`;
const pose = ({ x, y, w, h }: typeof SWIM, right: boolean) => {
  const size = SIZES[stage], width = px(w * size);
  return { x: right ? width - px(x * size) : px(x * size), y: px(y * size), width, height: px(h * size) };
};

function want(paths: string[]): void {
  for (const [path, node] of kept) {
    if (paths.includes(path)) continue;
    node.remove();
    kept.delete(path);
    loaded.delete(path);
  }
  queue = paths.filter(path => !kept.has(path));
}

function load(now: number): void {
  if (queue.length === 0 && loaded.size === kept.size || now - since < LOAD_WAIT) return;
  since = now;
  for (const path of kept.keys()) loaded.add(path);
  const path = queue.shift();
  if (path) {
    const node = document.createElement("div");
    node.style.backgroundImage = url(path);
    if (path.includes("#")) {
      const { width, height } = pose(/near|far/.test(path) ? TURN : SWIM, false);
      node.style.backgroundSize = `${width}px ${height * PHASES}px`;
    }
    $("kept").append(node);
    kept.set(path, node);
  }
  while (loop < LOOP && loaded.has(`${time}/back${loop}`)) loop++;
}

function choose(night: boolean, nextStage: number): void {
  const next = night ? "night" : "day";
  if (next === time && nextStage === stage) return;
  if (next !== time) loop = 0;
  time = next;
  $("tank").className = time;
  stage = nextStage;
  const backs = Array.from({ length: LOOP }, (_, i) => `${time}/back${i}`);
  const [first, ...rest] = [SWIM.name[2], ...TURN.name, "swim1", "swim3", "swim0", "swim4"].flatMap(name => [sheet(name, false), sheet(name, true)]);
  want([backs[0], first, `${time}/left`, `${time}/right`, ...rest, ...backs.slice(1)]);
}

// ---- 背景 ----
let light = 0; // 1: 金魚を回転・拡大しない、2: 背景のコマの間も重ねない
let shown = -1;

function drawBack(now: number): void {
  if (loop === 0) return;
  const at = now / 1000 * LOOP_FPS;
  // そろうまでは、読めたところを行ったり来たりする
  const frame = (n: number): number => {
    if (loop === LOOP) return n % LOOP;
    const m = n % Math.max(1, 2 * loop - 2);
    return m < loop ? m : 2 * loop - 2 - m;
  };
  const half = light < 2 ? Math.floor(at * 2) : Math.floor(at) * 2;
  if (half === shown) return;
  shown = half;
  const now1 = frame(half >> 1), next = frame((half >> 1) + 1);
  $("back").style.backgroundImage = url(`${time}/back${now1}`);
  $("mix").style.display = half % 2 ? "block" : "none";
  if (half % 2) $("mix").style.backgroundImage = url(`${time}/back${next}`);
  for (const [id, height] of [["left", LEFT], ["right", RIGHT]] as const) {
    if (!loaded.has(`${time}/${id}`)) continue;
    $(id).style.backgroundImage = url(`${time}/${id}`);
    $(id).style.backgroundPosition = `0 ${-now1 * height}px`;
  }
}

// ---- 金魚 ----
function drawFish(): void {
  const { turn, right } = fish;
  const node = $("fish"), { style } = node;
  const spare = sheet(SWIM.name[2], right);
  if (!loaded.has(spare)) return;
  const turned = turn && sheet(TURN.name[turn.far ? 1 : 0], right);
  const swim = sheet(SWIM.name[Math.round(fish.away * 2) + 2], right);
  const turning = turned && loaded.has(turned);
  const { x, y, width, height } = pose(turning ? TURN : SWIM, right);
  const frame = Math.min(PHASES - 1, Math.floor((turning ? turn!.time : fish.phase) * PHASES));
  style.display = "block";
  style.width = `${width}px`;
  style.height = `${height}px`;
  style.left = `${-x}px`;
  style.top = `${-y}px`;
  style.backgroundImage = url(turning ? turned : loaded.has(swim) ? swim : spare);
  style.backgroundSize = `${width}px ${height * PHASES}px`;
  style.backgroundPosition = `0 ${-frame * height}px`;
  style.transformOrigin = `${x}px ${y}px`;
  const place = `translate(${px(fish.x)}px, ${px(fish.y)}px)`;
  // 拡大や回転をすると描くのが遅いので、遅いパソコンでは使わない
  style.transform = flat ? place : `${place} scale(${(scale(stage) / SIZES[stage]).toFixed(3)}) rotate(${(right ? fish.pitch : -fish.pitch).toFixed(3)}rad)`;

  const high = Math.max(0, Math.min(1, (FLOOR - fish.y) / FLOOR));
  const shadow = $("shadow").style;
  shadow.display = "block";
  shadow.opacity = (0.75 - 0.6 * high).toFixed(1);
  const wide = px(210 * scale(stage) * (1 + 0.3 * high) / 16) * 16; // 大きさを変えるたびに絵が作り直されるので、大まかに変える
  shadow.width = `${wide}px`;
  shadow.left = `${px(fish.x - high * 90 - wide / 2)}px`;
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

export function draw(now: number, dt: number, night: boolean, nextStage: number, murk: number): void {
  choose(night, nextStage);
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

export const ready = (): boolean => loop === LOOP && queue.length === 0;
export const area = { width: WIDTH, height: HEIGHT };
