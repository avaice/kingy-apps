import { drop, pellets, step, type Point } from "./fish.ts";
import { changeWater, clean, create, dayOf, eat, fullness, hungry, leave, load, save, stage, type Tank, weak } from "./tank.ts";
import { area, bubble, draw as drawView, during, lighten, ready, seen, stuck, touch } from "./view.ts";

interface Progress extends HTMLElement { value: number }
interface Choice { label: string; value: string }

declare const kingy: {
  t(key: string, vars?: Record<string, string | number>): string;
  exit(): void;
  dialog(options: { title?: string; text?: string; icon?: string; buttons: Choice[]; cancel?: number; field?: string }): Promise<{ button: string; text: string }>;
};

const BAR = 38;
const FRAME = 1000 / 16;
const HEAVY = [36, 50]; // 描いてから次に呼ばれるまでの平均が、これより長ければ、描き方を 1 段ずつ軽くする
const SETTLE = 8, MEASURE = 24; // 平均を取る前に捨てるコマ数と、平均を取るコマ数
const HITCH = 200, STREAK = 3; // 一時的に重いだけでは軽くしないように、長い間隔は HITCH までで数え、重い平均が STREAK 回続くのを待つ
const REFRESH = 60 * 1000;
const MURKS = 20; // 濁りの段階の数
const HANDFUL = 3; // ボタンで落とす粒

const { t } = kingy;
const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

document.title = t("title");
$("full-label").textContent = t("full");
$("water-label").textContent = t("water");
for (const id of ["rename", "change", "feed"]) $(id).textContent = t(id);

// ---- 状態 ----
let tank: Tank;
let unsaved = false; // 最後の保存に失敗した

function render(): void {
  const now = Date.now();
  $("name").textContent = $("name").title = tank.name;
  $("day").textContent = t("day", { n: dayOf(tank, now) });
  ($("full") as Progress).value = Math.round(fullness(tank, now) * 100);
  ($("clean") as Progress).value = Math.round(clean(tank, now) * 100);
}

// 同じ水槽を 2 つのウィンドウで開いていても食い違わないように、毎回ファイルから読む
function refresh(): void {
  if (unsaved) return; // 手元の状態のほうが新しい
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
  if (!ok && !unsaved) void during(kingy.dialog({ title: t("title"), text: t("saveFailed"), icon: "warning", buttons: [{ label: t("ok"), value: "" }] }));
  unsaved = !ok;
}

// ---- 操作 ----
let pointer: Point | null = null;

function feed(): void {
  for (let i = 0; i < HANDFUL; i++) drop((0.2 + Math.random() * 0.6) * area.width);
}

async function rename(): Promise<void> {
  const { button, text } = await during(kingy.dialog({
    title: t("renameTitle"), text: t("name"), field: tank.name,
    buttons: [{ label: t("ok"), value: "ok" }, { label: t("cancel"), value: "" }],
  }));
  const name = text.trim();
  if (button === "ok" && name !== "") change(tank => ({ ...tank, name }));
}

function refill(): void {
  change(changeWater);
  for (let i = 0; i < 4; i++) bubble((0.15 + Math.random() * 0.7) * area.width, area.height * 0.75, 4, 20);
}

const inTank = (e: MouseEvent): Point => ({ x: e.clientX, y: e.clientY });

function listen(): void {
  for (const type of ["mousedown", "mouseup", "click", "keydown"]) document.addEventListener(type, touch);
  $("feed").addEventListener("click", feed);
  $("change").addEventListener("click", refill);
  $("rename").addEventListener("click", () => void rename());
  $("tank").addEventListener("mousedown", (e: MouseEvent) => {
    if (e.button === 0) drop(inTank(e).x);
  });
  $("tank").addEventListener("mousemove", (e: MouseEvent) => {
    pointer = inTank(e);
    if (e.buttons !== 0) touch();
  });
  $("tank").addEventListener("mouseleave", () => { pointer = null; });
}

// ---- 描画 ----
let last = 0;
let refreshed = 0;
let murk = 0; // 見えている濁り。水を替えると少しずつ澄む
let called = 0;
let drawn = false; // 前の呼び出しで描いた
let frames = 0, spent = 0;
let lightened = 0;
let streak = STREAK - 1; // 開いてすぐは、1 回で決める

function measure(time: number): void {
  if (++frames > SETTLE) spent += Math.min(time, HITCH);
  const heavy = spent > HEAVY[lightened] * MEASURE;
  if (!heavy && frames < SETTLE + MEASURE) return;
  streak = heavy ? streak + 1 : 0;
  if (streak === STREAK) {
    lighten();
    lightened++;
    streak = 0;
  }
  frames = spent = 0;
}

function draw(now: number): void {
  requestAnimationFrame(draw);
  if (drawn && ready()) measure(now - called);
  called = now;
  drawn = now - last >= FRAME;
  if (!drawn) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (now - refreshed >= REFRESH) {
    refreshed = now;
    refresh();
    render();
  }

  const size = stage(tank), time = Date.now(), hour = new Date().getHours();
  const { eaten, melted } = step(dt, size, seen() && hungry(tank, time), weak(tank, time), pointer);
  if (eaten > 0) change(eat);
  for (let i = 0; i < melted; i++) change(leave);

  murk += Math.max(-dt / 2, Math.min(dt / 2, 1 - clean(tank, time) - murk));
  drawView(now, dt, hour < 6 || hour >= 18, size, Math.round(murk * MURKS) / MURKS);
  // 前の絵は、開き直すと捨てられる
  if (stuck() && pellets.length === 0 && !unsaved) location.reload();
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
  listen();
  refreshed = last = performance.now();
  requestAnimationFrame(draw);
}

window.resizeTo(area.width + window.outerWidth - window.innerWidth, area.height + BAR + window.outerHeight - window.innerHeight);
void start();
