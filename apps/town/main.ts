import { build, type Done, drags, plan, revert, type Tool } from "./build.ts";
import * as saves from "./saves.ts";
import { complaints } from "./mood.ts";
import { advance, budget, type Event as TownEvent, Fields, jammed, missing, PEOPLE, powerFor, ratingFor, REACH, refresh, trouble, workers } from "./sim.ts";
import {
  AVENUE, CASTLE, COAL, FACTORY, FIRE, generate, HOME, HOSPITAL, isLot, isRoad, KINDS, MAX_LEVEL, NONE, PARK, RANKS, ROAD, SCHOOL, SHOP, SOLAR, SPACE, STADIUM, SUBWAY, TOWER, type Town, TREE_COST, WATER, WHEEL,
} from "./town.ts";
import { crowd, roomOf } from "./traffic.ts";
import { $, ask, busy, closeMenu, type List, make, menu, menuKey, type MenuItem, message, os, showMenu, type Slider, t } from "./ui.ts";
import {
  achieve, banned, finish, type Goal, rankFor, reached, RECORD_IDS, startTask, taskOf, TASKS, valueOf,
} from "./tasks.ts";
import {
  drive, lookAt, lookFromMini, middle, moveBy, type Overlay, pointOf, type Point, redraw, redrawOver, redrawTiles, resize, reveal, SCALES, setZoom, show, tileAt, view, ZOOMS,
} from "./view.ts";

const UNDO_MAX = 100;
const SPEEDS = ["pause", "slow", "normal", "fast"] as const;
const STEP_TIME = [0, 500, 200, 70]; // 1 つ進むまでの時間（ミリ秒）
const TICK = 50, SAVE_EVERY = 30000, NEWS_TIME = 8000;

// 道具と、選ぶキー
const TOOLS: [tool: Tool, key: string][] = [
  ["look", "V"], ["clear", "X"], [ROAD, "R"], [AVENUE, "A"], [SUBWAY, "U"], [HOME, "H"], [SHOP, "C"], [FACTORY, "I"], [COAL, "P"], [SOLAR, "O"], [PARK, "K"], ["tree", "T"], [SCHOOL, "S"], [FIRE, "F"], [HOSPITAL, "M"], [WHEEL, "W"],
  [TOWER, "Y"], [STADIUM, "D"], [CASTLE, "Q"], [SPACE, "N"],
];
const OVERLAYS: [overlay: Exclude<Overlay, "">, key: string][] = [["traffic", "J"], ["mood", "G"], ["smoke", "L"]];
const idOf = (tool: Tool): string => (typeof tool === "number" ? KINDS[tool].id : tool);
const rankOf = (tool: Tool): number => (typeof tool === "number" ? rankFor(town, tool) : 0);
const forbidden = (tool: Tool): boolean => typeof tool === "number" && banned(town, tool);

// ---- 状態 ----
let town: Town;
let fields: Fields;
let path = "";
let tool: Tool = "look";
let speed = 1;
let done: Done[] = [];
let undone: Done[] = [];
let saved = 0; // 最後に保存した時刻
let saveFailed = false;

const number = (n: number): string => String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+$)/g, ",");
const dollars = (n: number): string => `${Math.round(n) < 0 ? "-" : ""}$${number(n)}`;
const signed = (n: number): string => `${n < 0 ? "" : "+"}${dollars(n)}`;
const locked = (kind: Tool): boolean => forbidden(kind) || rankOf(kind) > town.rank;

// ---- 表示 ----
function render(): void {
  $("f-people").textContent = number(fields.people);
  $("f-approval").textContent = fields.people > 0 ? `${Math.round(fields.mood.approval)}%` : "-";
  $("f-money").textContent = dollars(town.money);
  $("f-money").className = town.money < 0 ? "minus" : "";
  $("f-total").textContent = signed(budget(town, fields).total);
  $("s-date").textContent = t("date", { y: Math.floor(town.month / 12) + 1, m: town.month % 12 + 1 });
  $("s-name").textContent = saves.nameOf(path);
  $("s-rank").textContent = t(RANKS[town.rank].id);
  $("s-save").textContent = saveFailed ? t("saveFailed") : "";
  for (const [kind, id] of [[HOME, "d-home"], [SHOP, "d-shop"], [FACTORY, "d-factory"]] as const) {
    const want = Math.max(0, fields.demand[kind]);
    $(id).style.width = `${Math.round(want * 100)}%`;
  }
  SPEEDS.forEach((id, i) => $(id).classList.toggle("on", i === speed));
  $("undo").classList.toggle("off", done.length === 0);
  $("redo").classList.toggle("off", undone.length === 0);
  $("zoomIn").classList.toggle("off", view.zoom === ZOOMS[ZOOMS.length - 1]);
  $("zoomOut").classList.toggle("off", view.zoom === ZOOMS[0]);
  for (const [id] of OVERLAYS) $(id).classList.toggle("on", view.overlay === id);
  for (const [kind] of TOOLS) {
    const row = $(`t-${idOf(kind)}`);
    row.classList.toggle("on", kind === tool);
    row.classList.toggle("off", locked(kind));
    row.lastElementChild!.textContent = priceOf(kind);
  }
  showInfo();
  renderTask();
}

function priceOf(kind: Tool): string {
  if (kind === "look" || kind === "clear") return "";
  if (forbidden(kind)) return t("banned");
  if (locked(kind)) return t("needPeople", { n: number(RANKS[rankOf(kind)].people) });
  const cost = kind === "tree" ? TREE_COST : KINDS[kind].cost;
  return cost >= 1e6 ? `$${cost / 1e6}M` : dollars(cost);
}

// 選んでいるマスの様子
function describe(at: number): string {
  if (at < 0) return "";
  const i = town.origin[at], k = town.kind[i];
  if (k === NONE) return t(["grass", "water", "tree"][town.terrain[i]]);
  if (isRoad(k)) {
    const load = t("load", { n: number(fields.load[i]), max: number(roomOf(town, i)) });
    return [t(town.terrain[i] === WATER ? "bridge" : KINDS[k].id), load, ...(crowd(town, fields, i) > 1 ? [t("crowded")] : [])].join("   ");
  }
  const parts = [t(KINDS[k].id)];
  const level = town.level[i];
  if (isLot(k)) {
    parts.push(t("level", { n: level, max: MAX_LEVEL }));
    if (k === HOME && level > 0) parts.push(t("living", { n: PEOPLE[level] }), t("rated", { n: Math.round(fields.mood.homes[i]) }));
    else if (level > 0) parts.push(t("working", { n: workers(k, level) }));
  }
  if (KINDS[k].room > 0) parts.push(t("served", { n: number(fields.served[i]), max: number(KINDS[k].room) }));
  if (k === SUBWAY) parts.push(t("load", { n: number(fields.load[i]), max: number(roomOf(town, i)) }));
  const why = trouble(town, fields, i);
  const net = fields.nets[fields.net[i]];
  if (KINDS[k].supply > 0 && net) parts.push(t("electric", { used: number(net.supply - net.spare), all: number(net.supply) }));
  if (why && k !== PARK) parts.push(t(why === "smoke" ? "isSmoky" : why === "noPower" && net?.supply === 0 ? "noPlug" : why, { n: REACH }));
  else if (isLot(k) && level < MAX_LEVEL) {
    const need = missing(town, fields, i).map(id => t(id)), rating = level > 0 ? ratingFor(town, fields, i) : 0;
    if (rating > 0) need.push(t("rated", { n: rating }));
    if (need.length > 0) parts.push(t("need", { list: need.join(t("comma")) }));
    else if (k !== HOME && level === MAX_LEVEL - 1 && jammed(town, fields, i)) parts.push(t("jammed"));
    else if (fields.demand[k] <= 0) parts.push(t("noDemand"));
    else if (net.spare < powerFor(k, level + 1)) parts.push(t("noPower"));
  }
  return parts.join("   ");
}

// 選んでいる住宅の不満。長くなるので、ステータスバーではなく街の上に出す
function showUpset(): void {
  const i = view.cursor < 0 ? -1 : town.origin[view.cursor];
  const list = i >= 0 && town.kind[i] === HOME && town.level[i] > 0 ? complaints(town, fields, i) : [];
  $("upset").className = list.length > 0 ? "open" : "";
  $("upset").textContent = t("upset", { list: list.map(part => t(part)).join(t("comma")) });
}

function showInfo(): void {
  $("s-info").textContent = info();
  showUpset();
}

function info(): string {
  const made = view.plan;
  if (made && made.tool !== "look" && (made.good.length > 0 || made.bad.length > 0)) {
    const name = t(idOf(made.tool));
    if (made.tool === "clear") return `${name}   ${drag !== null || anchor >= 0 ? t("tiles", { n: made.good.length }) : describe(view.cursor)}`;
    if (made.poor) return `${name}   ${dollars(made.cost)}   ${t("poor")}`;
    if (made.good.length > 0) return `${name}   ${drags(made.tool) ? `${t("tiles", { n: made.good.length })}   ` : ""}${dollars(made.cost)}`;
    if (!drags(made.tool) || town.kind[made.bad[0]] === NONE) return `${name}   ${t("blocked")}`;
  }
  return describe(view.cursor);
}

type News = [title: string, text: string];
let newsTimer = 0;
let passing = false; // 見せているのが、火事やストライキか
let lastTrouble: News | null = null;
const waiting: News[] = [];

// 達成したことは、順にすべて見せる
function news(title: string, text = ""): void {
  if (newsTimer === 0 || passing) showNews([title, text], false);
  else waiting.push([title, text]);
}

// 火事やストライキは続けて起きるので、最後の 1 つだけ見せる
function troubleNews(title: string, text = ""): void {
  if (newsTimer === 0 || passing) showNews([title, text], true);
  else lastTrouble = [title, text];
}

function clearNews(): void {
  clearTimeout(newsTimer);
  newsTimer = 0;
  waiting.length = 0;
  lastTrouble = null;
  $("news").className = "";
}

function showNews([title, text]: News, isTrouble: boolean): void {
  const box = $("news");
  clearTimeout(newsTimer);
  passing = isTrouble;
  box.replaceChildren(make("b", "", title), ...(text === "" ? [] : [make("div", "", text)]));
  box.className = "open";
  newsTimer = window.setTimeout(() => {
    newsTimer = 0;
    const next = waiting.shift(), trouble = lastTrouble;
    if (next) return showNews(next, false);
    lastTrouble = null;
    if (trouble) showNews(trouble, true);
    else box.className = "";
  }, waiting.length > 0 ? NEWS_TIME / 2 : NEWS_TIME);
}

function report(event: TownEvent): void {
  if (event.type === "fire") return troubleNews(t("burned", { kind: t(KINDS[event.kind].id) }));
  if (event.type === "strike") return troubleNews(t("strike"), t("strikeLost", { cost: dollars(event.lost) }));
  const { id, prize } = RANKS[event.rank];
  const opened = TOOLS.filter(([kind]) => rankOf(kind) === event.rank && !forbidden(kind)).map(([kind]) => t(idOf(kind)));
  news(t("ranked", { rank: t(id), prize: dollars(prize) }), opened.length > 0 ? t("unlocked", { list: opened.join(t("comma")) }) : "");
}

// ---- お題と記録 ----
const starsOf = (n: number): string => "★".repeat(n) + "☆".repeat(3 - n);
const goalText = (goal: Goal, value: number): string => t(`goal-${goal}`, { n: goal === "money" ? dollars(value) : number(value) });

function renderTask(): void {
  const task = taskOf(town), box = $("task");
  box.className = task ? "open" : "";
  if (!task) return;
  const year = Math.floor(town.month / 12) + 1, left = task.years.findIndex(until => year <= until);
  const limit = town.stars > 0 ? starsOf(town.stars) : left < 0 ? starsOf(1) : `${starsOf(3 - left)} ${t("untilYear", { n: task.years[left] })}`;
  box.replaceChildren(make("b", "", t(`task-${task.id}`)), ...task.goals.map(goal => {
    const row = make("div", reached(town, fields, goal) ? "goal done" : "goal"), now = valueOf(town, fields, goal[0]);
    row.append(make("span", "", goalText(...goal)), make("small", "", goal[0] === "money" ? dollars(now) : number(now)));
    return row;
  }), make("div", "limit", limit));
}

function judge(): void {
  const got = finish(town, fields);
  if (got > 0) news(t("taskDone", { name: t(`task-${town.task}`) }), starsOf(got));
  for (const id of achieve(town, fields)) news(t("recorded", { name: t(`record-${id}`) }));
  saves.saveAwards();
}

function openRecords(): void {
  const had = saves.loadAwards().records;
  $("records-rows").replaceChildren(...RECORD_IDS.map(id => make("div", had[id] ? "record done" : "record", t(`record-${id}`))));
  openDialog("records", () => {});
}

// ---- 時間 ----
let last = performance.now(), rest = 0;

function tick(): void {
  const now = performance.now(), ms = Math.min(250, now - last); // 止まっていた間の分は進めない
  last = now;
  if (busy.count || menu.owner !== "") return;
  if (speed > 0) {
    rest += ms;
    const changed: number[] = [], events: TownEvent[] = [], month = town.month;
    let moved = false;
    for (; rest >= STEP_TIME[speed]; rest -= STEP_TIME[speed]) {
      events.push(...advance(town, fields, changed));
      moved = true;
    }
    // 月が変わると、停電などの印がどこでも変わりうる
    if (town.month !== month) {
      changed.push(...signsChanged());
      judge();
      if (view.overlay !== "") redrawOver();
    }
    if (changed.length > 0) redrawTiles(changed);
    if (moved) {
      // 置けるかどうかは、資金と空いた区画で変わる
      const made = view.plan;
      if (made && made.tool !== "look" && (changed.length > 0 || town.month !== month)) replan();
      render();
    }
    events.forEach(report);
    drive(ms);
  }
  if (now - saved >= SAVE_EVERY) save();
}

let shown = ""; // 1 マス 1 文字の、描いてある印
function signs(): string {
  let out = "";
  for (let i = 0; i < town.kind.length; i++) {
    const k = town.kind[i];
    out += k !== NONE && !isRoad(k) && k !== PARK && town.origin[i] === i ? trouble(town, fields, i)?.[2] ?? "." : ".";
  }
  return out;
}

function signsChanged(): number[] {
  const now = signs(), tiles: number[] = [];
  for (let i = 0; i < now.length; i++) if (now[i] !== shown[i]) tiles.push(i);
  shown = now;
  return tiles;
}

function setSpeed(next: number): void {
  speed = next;
  rest = 0;
  render();
}

let resume = 1; // 一時停止を解いたときの速さ
function togglePause(): void {
  if (speed > 0) {
    resume = speed;
    setSpeed(0);
  } else setSpeed(resume);
}

// ---- 建設 ----
let drag: { from: number; at: Point; pan: boolean; button: number } | null = null; // 押している所
let anchor = -1; // キーで範囲を選び始めたマス

// 置く所を調べ直す
function replan(): void {
  const { cursor } = view;
  const from = drag && !drag.pan ? drag.from : anchor;
  view.plan = cursor < 0 && from < 0 ? null : plan(town, tool, drags(tool) && from >= 0 ? from : cursor, cursor);
  redrawOver();
}

function point(cursor: number): void {
  if (cursor === view.cursor) return;
  view.cursor = cursor;
  replan();
  showInfo();
}

function changedByHand(): void {
  refresh(town, fields);
  shown = signs();
  redraw();
  replan();
  render();
}

function place(): void {
  const made = view.plan && build(town, view.plan);
  anchor = -1;
  if (!made) {
    replan();
    return render();
  }
  done.push(made);
  if (done.length > UNDO_MAX) done.shift();
  undone = [];
  changedByHand();
  if (!drags(tool)) view.plan = null; // 建てたばかりの所を、建てられない所として見せない
  render();
}

function restore(from: Done[], to: Done[]): void {
  const made = from.pop();
  if (!made) return;
  to.push(revert(town, made));
  changedByHand();
}

const undo = (): void => restore(done, undone);
const redo = (): void => restore(undone, done);

function pick(next: Tool): void {
  if (locked(next)) return;
  tool = next;
  anchor = -1;
  $("over").style.cursor = next === "look" ? "default" : "crosshair";
  replan();
  render();
}

// ---- 街の出し入れ ----
function start(next: Town, file: string): void {
  town = next;
  path = file;
  fields = new Fields(town.kind.length);
  refresh(town, fields);
  done = [];
  undone = [];
  drag = null;
  anchor = -1;
  rest = 0;
  saved = performance.now();
  saveFailed = false;
  clearNews();
  show(town, fields);
  shown = signs();
  if (locked(tool)) tool = "look";
  localStorage.setItem("last", path);
  pick(tool);
}

function save(): boolean {
  saved = performance.now();
  const to = saves.save(town, path);
  if (to === null) {
    saveFailed = true;
    render();
    return false;
  }
  const shownFailed = saveFailed;
  saveFailed = false;
  if (to !== path) localStorage.setItem("last", to);
  if (to !== path || shownFailed) {
    path = to;
    render();
  }
  return true;
}

// いまの街を離れてよければ true
async function settle(text = t("askLeave"), yes = t("leaveButton")): Promise<boolean> {
  return save() || await message(text, [{ label: yes, value: "yes" }, { label: t("cancel"), value: "" }]) === "yes";
}

async function askName(title: string, name: string): Promise<string | null> {
  for (let text = name; ;) {
    const answer = await ask(title, t("nameText"), text);
    if (answer === null) return null;
    text = answer.trim();
    if (saves.validName(text)) return text;
    await message(t("badName"));
  }
}

const seed = (): number => Math.floor(Math.random() * 2 ** 32);

const maps = $("new-list") as List; // 初めの行は自由な街、続きはお題

function renderMaps(): void {
  const task = TASKS[maps.selected - 1], rows: HTMLElement[] = [];
  if (task) {
    if (task.id === "small") rows.push(make("div", "", t("quarter")));
    rows.push(...task.goals.map(goal => make("div", "", goalText(...goal))));
    if (task.banned) rows.push(make("div", "", t("bannedKinds", { list: task.banned.map(k => t(KINDS[k].id)).join(t("comma")) })));
    rows.push(...task.years.map((n, i) => make("div", "limit", `${starsOf(3 - i)} ${t("untilYear", { n })}`)));
  }
  $("new-text").replaceChildren(...rows);
}

function newTown(): void {
  const got = saves.loadAwards().stars;
  maps.replaceChildren(make("k-item", "", t("free")), ...TASKS.map(({ id }) => make("k-item", "", `${starsOf(got[id] ?? 0)} ${t(`task-${id}`)}`)));
  maps.selected = 0;
  renderMaps();
  openDialog("new", async () => {
    const task = TASKS[maps.selected - 1];
    const name = await askName(t("newTitle"), saves.nameOf(saves.freshPath(t(task ? `task-${task.id}` : "newName"))));
    if (name === null || !(await settle())) return;
    start(task ? startTask(task) : generate(seed()), saves.freshPath(name));
    save();
  });
  maps.focus();
}

async function renameTown(): Promise<void> {
  const name = await askName(t("renameTitle"), saves.nameOf(path));
  if (name === null || name === saves.nameOf(path)) return;
  const to = saves.rename(town, path, name);
  if (to === null) return void await message(t("renameFailed"));
  if (to === "exists") return void await message(t("exists", { name }));
  path = to;
  localStorage.setItem("last", path);
  render();
}

async function exit(): Promise<void> {
  if (!(await settle(t("askExit"), t("exitButton")))) return;
  leaving = true;
  os.exit();
}
let leaving = false;

// ---- ダイアログ ----
let closeDialog: ((ok: boolean) => void) | null = null;

function openDialog(id: string, decide: () => void | Promise<void>): void {
  closeMenu();
  busy.count++;
  $(`${id}-veil`).className = "veil open";
  closeDialog = ok => {
    $(`${id}-veil`).className = "veil";
    closeDialog = null;
    (document.activeElement as HTMLElement | null)?.blur();
    busy.count--;
    if (ok) void decide();
  };
}

const slider = $("tax") as Slider;

function renderBudget(): void {
  const tax = Number(slider.value), b = budget(town, fields, tax);
  $("tax-value").textContent = `${tax}%`;
  const rows = [["homes", b.homes], ["jobs", b.jobs], ["roads", -b.roads], ["power", -b.power], ["facilities", -b.facilities], ["total", b.total]] as const;
  $("budget-rows").replaceChildren(...rows.map(([id, value]) => {
    const row = make("div", "sum");
    row.append(make("span", "", t(id)), make("b", value < 0 ? "minus" : "", dollars(value)));
    return row;
  }));
}

function openBudget(): void {
  slider.value = town.tax;
  renderBudget();
  openDialog("budget", () => {
    town.tax = Number(slider.value);
    changedByHand();
  });
  slider.focus();
}

// ---- 市民の評価 ----
function moodRow(label: string, score: number, note: string, at: number, overlay: Overlay): HTMLElement {
  const row = make("div", "mood"), bar = make("div", "bar"), fill = make("i", "");
  fill.style.width = `${Math.round(score)}%`;
  fill.style.background = SCALES.mood.filter(([from]) => score >= from).pop()![1];
  bar.append(fill);
  row.append(make("span", "", label), bar, make("b", "", String(Math.round(score))), make("small", "", note));
  if (at >= 0) {
    const go = make("k-button", "", t("go"));
    go.addEventListener("click", () => {
      closeDialog?.(false);
      visit(at, overlay);
    });
    row.append(go);
  }
  return row;
}

function visit(at: number, overlay: Overlay): void {
  pick("look");
  view.overlay = overlay;
  lookAt(at);
  legend();
  view.cursor = at;
  replan();
  render();
}

function openMood(): void {
  const { approval, parts, voices, high, low, best, worst, gapLoss, taxLoss, pride } = fields.mood;
  const rows = parts.map(({ part, score }) => {
    const voice = voices.find(v => v.part === part);
    return moodRow(t(part), score * 100, voice ? t("upsetPeople", { n: number(voice.people) }) : "", voice?.at ?? -1, part === "commute" ? "traffic" : part === "nature" ? "smoke" : "mood");
  });
  $("mood-approval").replaceChildren(make("span", "", t("approval")), make("b", "", fields.people > 0 ? `${Math.round(approval)}%` : "-"),
    ...[["gapEffect", gapLoss], ["taxEffect", taxLoss], ["prideEffect", -pride]].filter(([, loss]) => Math.round(loss as number) !== 0).map(([id, loss]) => make("small", "", t(id as string, { n: `${(loss as number) > 0 ? "-" : "+"}${number(loss as number)}` }))));
  $("mood-rows").replaceChildren(...(fields.people > 0 ? rows : []));
  $("mood-areas").replaceChildren(...(best >= 0 ? [moodRow(t("bestArea"), high, "", best, "mood"), moodRow(t("worstArea"), low, "", worst, "mood")] : []));
  openDialog("mood", () => {});
}

const townList = $("open-list") as List;
let found: string[] = [];

function fillList(select: number): void {
  found = saves.list();
  townList.replaceChildren(...found.map(file => make("k-item", "", saves.nameOf(file))));
  townList.selected = Math.min(select, found.length - 1);
  renderList();
}

function renderList(): void {
  const file = found[townList.selected];
  $("open-ok").toggleAttribute("disabled", file === undefined);
  $("open-delete").toggleAttribute("disabled", file === undefined || file === path); // 開いている街は消せない
}

function openTown(): void {
  save();
  fillList(0);
  townList.selected = Math.max(0, found.indexOf(path));
  renderList();
  openDialog("open", async () => {
    const file = found[townList.selected];
    if (file === undefined || file === path || !(await settle())) return;
    const next = saves.load(file);
    if (!next) return void await message(t("loadFailed"));
    start(next, file);
  });
  townList.focus();
}

async function deleteTown(): Promise<void> {
  const at = townList.selected, file = found[at];
  if (file === undefined || file === path) return;
  const answer = await message(t("askDelete", { name: saves.nameOf(file) }), [{ label: t("deleteButton"), value: "yes" }, { label: t("cancel"), value: "" }]);
  if (answer === "yes" && !saves.remove(file)) await message(t("deleteFailed"));
  fillList(at);
  townList.focus();
}

$("budget-cap").textContent = t("budgetTitle");
$("tax-label").textContent = t("tax");
$("open-cap").textContent = t("openTitle");
$("open-ok").textContent = t("openButton");
$("open-delete").textContent = t("deleteButton");
$("budget-ok").textContent = t("ok");
$("mood-cap").textContent = t("citizensTitle");
$("mood-ok").textContent = t("close");
$("records-cap").textContent = t("recordsTitle");
$("records-ok").textContent = t("close");
$("new-cap").textContent = t("newTitle");
$("new-ok").textContent = t("ok");
for (const id of ["budget", "open", "mood", "records", "new"]) {
  $(`${id}-x`).addEventListener("click", () => closeDialog?.(false));
  $(`${id}-ok`).addEventListener("click", () => {
    if (!$(`${id}-ok`).hasAttribute("disabled")) closeDialog?.(true);
  });
}
for (const id of ["budget", "open", "new"]) {
  $(`${id}-cancel`).textContent = t("cancel");
  $(`${id}-cancel`).addEventListener("click", () => closeDialog?.(false));
}
slider.addEventListener("input", renderBudget);
townList.addEventListener("change", renderList);
maps.addEventListener("change", renderMaps);
maps.addEventListener("open", () => closeDialog?.(true));
townList.addEventListener("open", () => closeDialog?.(true));
$("open-delete").addEventListener("click", () => {
  if (!$("open-delete").hasAttribute("disabled")) void deleteTown();
});

// ---- メニューとツールバー ----
function zoomBy(by: number, p?: Point): void {
  const next = ZOOMS[ZOOMS.indexOf(view.zoom) + by];
  if (next === undefined) return;
  setZoom(next, p);
  render();
}

// 重ねた色の見方
function legend(): void {
  const { overlay } = view, box = $("legend");
  box.className = overlay === "" ? "" : "open";
  if (overlay === "") return;
  const [from, to] = overlay === "mood" ? ["low", "high"] : ["few", "many"];
  box.replaceChildren(make("b", "", t(`${overlay}Name`)), make("span", "", t(from)), ...SCALES[overlay].map(([, color]) => {
    const chip = make("i", "");
    chip.style.background = color;
    return chip;
  }), make("span", "", t(to)));
}

function toggleOverlay(id: Overlay): void {
  view.overlay = view.overlay === id ? "" : id;
  legend();
  redrawOver();
  render();
}

function showTown(): void {
  const cursor = view.cursor;
  show(town, fields);
  view.cursor = cursor;
  replan();
}

const MENUS: Record<string, () => MenuItem[]> = {
  game: () => [
    { label: t("new"), key: "Ctrl+N", run: newTown },
    { label: t("open"), key: "Ctrl+O", run: openTown },
    { label: t("rename"), key: "F2", run: () => void renameTown() },
    "-",
    { label: t("budget"), key: "B", run: openBudget },
    { label: t("citizens"), key: "E", run: openMood },
    { label: t("records"), run: openRecords },
    "-",
    ...SPEEDS.map((id, i): MenuItem => ({ label: t(id), key: i === 0 ? "Space" : String(i), on: speed === i, run: () => (i === 0 ? togglePause() : setSpeed(i)) })),
    "-",
    { label: t("exit"), run: () => void exit() },
  ],
  buildMenu: () => [
    { label: t("undo"), key: "Ctrl+Z", off: done.length === 0, run: undo },
    { label: t("redo"), key: "Ctrl+Y", off: undone.length === 0, run: redo },
    "-",
    ...TOOLS.map(([kind, key]): MenuItem => ({ label: t(idOf(kind)), key, on: kind === tool, off: locked(kind), run: () => pick(kind) })),
  ],
  view: () => [
    { label: t("zoomIn"), key: "Ctrl++", off: view.zoom === ZOOMS[ZOOMS.length - 1], run: () => zoomBy(1) },
    { label: t("zoomOut"), key: "Ctrl+-", off: view.zoom === ZOOMS[0], run: () => zoomBy(-1) },
    { label: t("showTown"), key: "Home", run: showTown },
    "-",
    ...OVERLAYS.map(([id, key]): MenuItem => ({ label: t(id), key, on: view.overlay === id, run: () => toggleOverlay(id) })),
  ],
};

for (const [id, items] of Object.entries(MENUS)) {
  const button = make("div", "menu", t(id));
  const drop = (): void => {
    const { left, bottom } = button.getBoundingClientRect();
    showMenu(left, bottom, items(), id);
    button.classList.add("open");
  };
  button.addEventListener("mousedown", (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy.count) return;
    if (menu.owner === id) closeMenu();
    else drop();
  });
  button.addEventListener("mouseover", () => {
    if (menu.owner !== "" && menu.owner !== id && !busy.count) drop();
  });
  $("menubar").append(button);
}

function icon(id: string): HTMLElement {
  const image = make("img", "") as HTMLImageElement;
  image.src = `icons/${id}.svg`;
  image.width = image.height = 16;
  image.alt = "";
  return image;
}

function button(id: string, run: () => void): HTMLElement {
  const e = make("div", "tool");
  e.id = id;
  e.title = t(id).replace("...", "");
  e.append(icon(id));
  e.addEventListener("click", () => {
    if (!busy.count && !e.classList.contains("off")) run();
  });
  return e;
}

function figure(id: string, label: string): HTMLElement {
  const e = make("div", "figure"), value = make("b", "");
  e.title = label;
  value.id = id;
  e.append(make("span", "", label), value);
  return e;
}

const money = figure("f-money", t("money"));
money.classList.add("money");
const total = make("small", "");
total.id = "f-total";
total.title = t("monthly");
money.append(total);
$("toolbar").append(
  ...SPEEDS.map((id, i) => button(id, () => (i === 0 ? togglePause() : setSpeed(i)))), make("i", "sep"),
  button("undo", undo), button("redo", redo), button("budget", openBudget), button("citizens", openMood), make("i", "sep"),
  ...OVERLAYS.map(([id]) => button(id, () => toggleOverlay(id))), make("i", "sep"),
  button("zoomOut", () => zoomBy(-1)), button("zoomIn", () => zoomBy(1)),
  make("div", "fill"), figure("f-people", t("people")), figure("f-approval", t("approval")), money,
);

$("tools").append(...TOOLS.map(([kind, key]) => {
  const row = make("div", "row");
  row.id = `t-${idOf(kind)}`;
  row.title = `${t(idOf(kind))} (${key})`;
  row.append(icon(idOf(kind)), make("span", "", t(idOf(kind))), make("small", ""));
  row.addEventListener("click", () => {
    if (!busy.count) pick(kind);
  });
  return row;
}));
$("d-label").textContent = t("demand");

// ---- マウス ----
const surface = $("over");
surface.addEventListener("mousedown", (e: MouseEvent) => {
  e.preventDefault();
  if (busy.count || menu.owner !== "") return;
  if (drag) {
    // 引いている途中で右ボタンを押したら、やめる
    if (!drag.pan && e.button === 2) {
      drag = null;
      replan();
      render();
    }
    return;
  }
  anchor = -1;
  const at = pointOf(e), from = tileAt(at);
  point(from);
  const pan = tool === "look" || e.button !== 0;
  if (!pan && from < 0) return;
  drag = { from, at, pan, button: e.button };
  replan();
  render();
});

surface.addEventListener("contextmenu", (e: Event) => e.preventDefault());

document.addEventListener("mousemove", (e: MouseEvent) => {
  if (busy.count) return;
  if (drag && e.buttons === 0) { // ウィンドウの外でボタンを離した
    drag = null;
    replan();
    render();
  }
  const at = pointOf(e);
  if (drag?.pan) {
    moveBy(drag.at.x - at.x, drag.at.y - at.y);
    drag.at = at;
    return;
  }
  const on = e.target === surface;
  // 街の外に出たら、最後にいたマスまでにする
  if (drag) {
    const next = tileAt(at);
    if (next >= 0) point(next);
  } else if (on) {
    if (anchor < 0) point(tileAt(at));
  } else if (anchor < 0 && $("side").contains(e.target as Node)) point(-1);
});

document.addEventListener("mouseup", (e: MouseEvent) => {
  if (!drag || drag.button !== e.button) return;
  const { pan } = drag;
  if (!pan && !busy.count) {
    replan();
    drag = null;
    return place();
  }
  drag = null;
  replan();
});

surface.addEventListener("wheel", (e: WheelEvent) => {
  e.preventDefault();
  if (!busy.count && !drag) zoomBy(e.deltaY < 0 ? 1 : -1, pointOf(e));
}, { passive: false });

let seeking = false;
$("mini").addEventListener("mousedown", (e: MouseEvent) => {
  if (busy.count || e.button !== 0) return;
  e.preventDefault();
  seeking = true;
  lookFromMini(e);
});
document.addEventListener("mousemove", (e: MouseEvent) => {
  if (seeking) lookFromMini(e);
});
document.addEventListener("mouseup", () => { seeking = false; });

// ---- キー ----
// 矢印は画面で見た向き。Shift を押していれば範囲を広げる
const ARROWS: Record<string, [u: number, v: number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

function walk(name: string, extend: boolean): void {
  const { size } = town;
  if (view.cursor < 0) return point(Math.max(0, middle()));
  if (extend && anchor < 0 && drags(tool)) anchor = view.cursor;
  if (!extend) anchor = -1;
  const [u, v] = ARROWS[name];
  const x = view.cursor % size + u, y = Math.floor(view.cursor / size) + v;
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  point(y * size + x);
  reveal(view.cursor);
}

const CTRL: Record<string, () => void> = {
  n: newTown, o: openTown, z: undo, y: redo, "+": () => zoomBy(1), "=": () => zoomBy(1), ";": () => zoomBy(1), "-": () => zoomBy(-1),
};
const KEYS: Record<string, () => void> = {
  " ": togglePause, 1: () => setSpeed(1), 2: () => setSpeed(2), 3: () => setSpeed(3), b: openBudget, e: openMood, F2: () => void renameTown(), Home: showTown,
  ...Object.fromEntries(OVERLAYS.map(([id, name]) => [name.toLowerCase(), () => toggleOverlay(id)])),
  ...Object.fromEntries(TOOLS.map(([kind, name]) => [name.toLowerCase(), () => pick(kind)])),
};

function key(e: KeyboardEvent): boolean {
  if (e.altKey) return false;
  const name = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.ctrlKey) {
    if (name === "z" && e.shiftKey && !drag) {
      redo();
      return true;
    }
    if (!Object.hasOwn(CTRL, name) || drag) return false;
    CTRL[name]();
    return true;
  }
  if (name === "Escape") {
    if (drag || anchor >= 0) {
      drag = null;
      anchor = -1;
      replan();
      render();
    } else pick("look");
    return true;
  }
  if (drag) return false;
  if (Object.hasOwn(ARROWS, name)) walk(name, e.shiftKey);
  else if (name === "Enter") place();
  else if (Object.hasOwn(KEYS, name)) KEYS[name]();
  else return false;
  return true;
}

document.addEventListener("keydown", (e: KeyboardEvent) => {
  if (closeDialog && busy.count === 1) {
    if (e.key === "Escape") closeDialog(false);
    else if (e.key === "Enter" && (e.target as Element).tagName !== "K-BUTTON" && e.target !== townList && e.target !== maps) closeDialog(true);
    return;
  }
  if (busy.count) return;
  if (menu.owner !== "") {
    if (menuKey(e.key)) e.preventDefault();
    return;
  }
  if (key(e)) e.preventDefault();
});

// 閉じるボタン。保存できなければ聞く
window.addEventListener("beforeunload", (e: Event) => {
  if (leaving || save()) return;
  e.preventDefault();
  if (!busy.count) void exit();
});
window.addEventListener("resize", resize);

// ---- 起動 ----
function first(): void {
  const last = localStorage.getItem("last");
  for (const file of [...(last === null ? [] : [last]), ...saves.list()]) {
    const next = saves.load(file);
    if (next) return start(next, file);
  }
  start(generate(seed()), saves.freshPath(t("newName")));
}

document.title = t("title");
if (os.argument === null) first();
else {
  const next = saves.load(os.argument);
  if (next) start(next, os.argument);
  else {
    first();
    void message(t("loadFailed"));
  }
}
resize();
setInterval(tick, TICK);
