import { drawFish, drop, pellets, place, step, type Point } from "./fish.ts";
import { drawScene, room } from "./scene.ts";
import { changeWater, clean, create, dayOf, eat, fullness, hungry, leave, load, save, stage, type Tank, weak } from "./tank.ts";

interface Progress extends HTMLElement { value: number }
interface Choice { label: string; value: string }

declare const kingy: {
  t(key: string, vars?: Record<string, string | number>): string;
  exit(): void;
  dialog(options: { title?: string; text?: string; icon?: string; buttons: Choice[]; cancel?: number; field?: string }): Promise<{ button: string; text: string }>;
};

const PIXEL = 3; // 水槽の 1 画素の大きさ
const FRAME = 1000 / 15;
const REFRESH = 60 * 1000;
const HANDFUL = 3; // ボタンで落とす粒

const { t } = kingy;
const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
const canvas = $("water") as HTMLCanvasElement;
const c = canvas.getContext("2d") as CanvasRenderingContext2D;

document.title = t("title");
$("full-label").textContent = t("full");
$("water-label").textContent = t("water");
for (const id of ["rename", "change", "feed"]) $(id).textContent = t(id);

// ---- 状態 ----
let tank: Tank;
let warned = false; // 保存できないことを知らせた

function render(): void {
  const now = Date.now();
  $("name").textContent = $("name").title = tank.name;
  $("day").textContent = t("day", { n: dayOf(tank, now) });
  ($("full") as Progress).value = Math.round(fullness(tank, now) * 100);
  ($("clean") as Progress).value = Math.round(clean(tank, now) * 100);
}

// 同じ水槽を 2 つのウィンドウで開いていても食い違わないように、毎回ファイルから読む
function refresh(): void {
  try {
    tank = load(Date.now()) ?? tank;
  } catch {
    // 起動したあとに読めなくなったら、手元の状態を使う
  }
}

function change(edit: (tank: Tank, now: number) => Tank): void {
  refresh();
  tank = edit(tank, Date.now());
  render();
  const ok = save(tank);
  if (!ok && !warned) void kingy.dialog({ title: t("title"), text: t("saveFailed"), icon: "warning", buttons: [{ label: t("ok"), value: "" }] });
  warned = !ok;
}

// ---- 操作 ----
let pointer: Point | null = null;
const space = () => room(canvas.width, canvas.height);

function feed(): void {
  for (let i = 0; i < HANDFUL; i++) drop((0.2 + Math.random() * 0.6) * canvas.width, space());
}

async function rename(): Promise<void> {
  const { button, text } = await kingy.dialog({
    title: t("renameTitle"), text: t("name"), field: tank.name,
    buttons: [{ label: t("ok"), value: "ok" }, { label: t("cancel"), value: "" }],
  });
  const name = text.trim();
  if (button === "ok" && name !== "") change(tank => ({ ...tank, name }));
}

const inTank = (e: MouseEvent): Point => ({ x: e.clientX / PIXEL, y: e.clientY / PIXEL });

function listen(): void {
  $("feed").addEventListener("click", feed);
  $("change").addEventListener("click", () => change(changeWater));
  $("rename").addEventListener("click", () => void rename());
  $("tank").addEventListener("mousedown", (e: MouseEvent) => {
    if (e.button === 0) drop(inTank(e).x, space());
  });
  $("tank").addEventListener("mousemove", (e: MouseEvent) => { pointer = inTank(e); });
  $("tank").addEventListener("mouseleave", () => { pointer = null; });
}

// ---- 描画 ----
function resize(): void {
  const width = Math.max(1, Math.ceil($("tank").clientWidth / PIXEL)), height = Math.max(1, Math.ceil($("tank").clientHeight / PIXEL));
  if (canvas.width === width && canvas.height === height) return;
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = `${width * PIXEL}px`;
  canvas.style.height = `${height * PIXEL}px`;
}

let last = 0;
let refreshed = 0;
let murk = 0; // 見えている濁り。水を替えると少しずつ澄む

function draw(now: number): void {
  requestAnimationFrame(draw);
  if (now - last < FRAME) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (now - refreshed >= REFRESH) {
    refreshed = now;
    refresh();
    render();
  }

  const size = stage(tank), time = Date.now();
  const { eaten, melted } = step(dt, space(), size, hungry(tank, time), weak(tank, time), pointer);
  if (eaten > 0) change(eat);
  for (let i = 0; i < melted; i++) change(leave);

  const { width, height } = canvas;
  drawScene(c, width, height, new Date().getHours(), now / 1000);
  c.fillStyle = "#7a3d12";
  for (const { x, y } of pellets) c.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
  drawFish(c, size);
  murk += Math.max(-dt / 2, Math.min(dt / 2, 1 - clean(tank, time) - murk));
  if (murk > 0) {
    c.fillStyle = `rgba(92, 122, 38, ${murk * 0.6})`;
    c.fillRect(0, 0, width, height);
  }
}

// ---- 起動 ----
async function start(): Promise<void> {
  let stored: Tank | null = null;
  try {
    stored = load(Date.now());
  } catch {
    const { button } = await kingy.dialog({
      title: t("title"), text: t("loadFailed"), icon: "warning",
      buttons: [{ label: t("exit"), value: "exit" }, { label: t("restart"), value: "restart" }],
      cancel: 0,
    });
    if (button !== "restart") return kingy.exit();
  }
  tank = stored ?? create(Date.now());
  if (stored) render();
  else change(tank => tank);
  murk = 1 - clean(tank, Date.now());
  resize();
  place(space());
  window.addEventListener("resize", resize);
  listen();
  refreshed = last = performance.now();
  requestAnimationFrame(draw);
}

void start();
