import { baseName, cancelFile, chooseFile, choosing } from "./files.ts";
import { opensInKingy, toPng } from "./image.ts";
import { CENTER, layout, lighterSide, NORMAL, sizeOf, type Box } from "./layout.ts";
import { type MindMap, parse, serialize } from "./mm.ts";
import { all, change, clean, copy, count, fromOutline, insert, lineage, remove, setFolded, topic, toOutline, type Side, type Topic } from "./tree.ts";
import { $, ask, busy, closeMenu, hold, make, menu, menuKey, message, os, showMenu, t, type MenuItem } from "./ui.ts";
import { boxAt, center, knobAt, type Point, pointOf, queue, resize, reveal, scrollBy, setBoxes, setZoom, toMap, toScreen, view, ZOOMS } from "./view.ts";

const COLORS = ["", "#ffd3cc", "#ffe0b8", "#fff2a8", "#d3f0c8", "#cfe9ff", "#e3d8fa", "#e0e3e8"];
const UNDO_MAX = 200;

// ---- 状態 ----
interface Step { root: Topic; selected: number }

const blank = (): MindMap => ({ root: topic(t("center")), attributes: "", rest: "" });

let map = blank();
let root = map.root;
let selected = root.id;
let saved = root; // 最後に保存したときの木
let path: string | null = null; // 開いているファイル。無題なら null
let undone: Step[] = [];
let done: Step[] = [];

const current = (): Box => view.boxes.get(selected) as Box;
const name = (): string => (path === null ? t("untitled") : baseName(path));
const dirty = (): boolean => root !== saved;

function render(): void {
  $("s-name").textContent = dirty() ? `${name()} *` : name();
  $("s-count").textContent = t("count", { n: count(root) });
  $("undo").classList.toggle("off", done.length === 0);
  $("redo").classList.toggle("off", undone.length === 0);
  $("sibling").classList.toggle("off", selected === root.id);
  $("delete").classList.toggle("off", selected === root.id);
  const { color } = current().topic;
  for (const e of Array.from(document.querySelectorAll(".swatch")) as HTMLElement[]) e.classList.toggle("on", e.dataset.color === color);
  $("zoom").textContent = `${view.zoom * 100}%`;
  view.marks.selected = selected;
  queue();
}

// 木を替える。選ぶトピックが折りたたまれていたら、見えている親を選ぶ
function show(next: Topic, id: number): void {
  root = next;
  const boxes = layout(root);
  selected = (lineage(root, id).find(topic => boxes.has(topic.id)) ?? root).id;
  view.marks = {};
  setBoxes(boxes);
  reveal(current());
  render();
}

function apply(next: Topic, id = selected, before: Step = { root, selected }): void {
  if (next === before.root) return;
  done.push(before);
  if (done.length > UNDO_MAX) done.shift();
  undone = [];
  show(next, id);
}

function restore(from: Step[], to: Step[]): void {
  const step = from.pop();
  if (!step) return;
  to.push({ root, selected });
  show(step.root, step.selected);
}

const undo = (): void => restore(done, undone);
const redo = (): void => restore(undone, done);

function select(id: number): void {
  selected = id;
  reveal(current());
  render();
}

function open(next: MindMap, file: string | null): void {
  layout(next.root); // 並べられないものは、今の図を替える前に失敗させる
  map = next;
  path = file;
  saved = next.root;
  done = [];
  undone = [];
  show(next.root, next.root.id);
  center();
}

// ---- 文字の編集 ----
// 編集していないときも、キーと日本語入力を受け取れるように、入力欄にフォーカスを置く
const area = $("editor") as HTMLTextAreaElement;
let editing: { id: number; before: Step | null } | null = null; // before は、足したばかりのトピックを足す前

function placeEditor(): void {
  if (editing === null) return;
  const box = view.boxes.get(editing.id) as Box;
  const { zoom } = view;
  const style = box.parent ? NORMAL : CENTER;
  const need = sizeOf(area.value, style);
  // 折り返しがずれないように、少し広くする
  const width = Math.max(box.w, need.w + 8);
  const left = box.side === "right" ? box.x : box.side === "left" ? box.x + box.w - width : box.x + (box.w - width) / 2;
  const { x, y } = toScreen({ x: left, y: box.y });
  area.style.cssText = `left:${Math.round(x)}px;top:${Math.round(y)}px;width:${Math.ceil(width * zoom)}px;height:${Math.ceil(need.h * zoom)}px;`
    + `padding:${style.padY * zoom - 2}px ${style.padX * zoom - 2}px;font-size:${style.size * zoom}px;line-height:${style.line * zoom}px;${box.parent ? "" : "font-weight:600;"}`;
  if (area.scrollHeight > area.clientHeight) area.style.height = `${area.scrollHeight + 4}px`;
}

function begin(text: string, before: Step | null = null): void {
  editing = { id: selected, before };
  reveal(current());
  view.marks.hidden = selected;
  area.value = text;
  placeEditor();
  area.focus();
  area.setSelectionRange(text.length, text.length);
  queue();
}

function close(): void {
  editing = null;
  area.value = "";
  area.style.cssText = "";
  view.marks.hidden = undefined;
  queue();
}

function cancel(): void {
  if (editing === null) return;
  const { before } = editing;
  close();
  if (before) show(before.root, before.selected);
}

// 編集を決める。足したばかりのトピックが空なら、足すのをやめて false を返す
function commit(): boolean {
  if (editing === null) return true;
  const { id, before } = editing;
  const text = clean(area.value).trim();
  if (before && text === "") {
    cancel();
    return false;
  }
  close();
  if (text !== (view.boxes.get(id) as Box).topic.text) apply(change(root, id, topic => ({ ...topic, text, rich: "" })), id, before ?? undefined);
  return true;
}

function edit(): void {
  if (editing === null) begin(current().topic.text);
}

// ---- トピックの操作 ----
function add(parent: Topic, index: number, side: Side): void {
  const before = { root, selected };
  const made = topic("", { side });
  show(insert(root, parent.id, index, [made]), made.id);
  begin("", before);
}

function addChild(): void {
  const { topic: parent, side } = current();
  add(parent, parent.children.length, side ?? lighterSide(root));
}

function addSibling(after = 1): void {
  const { topic: at, parent, side } = current();
  if (parent) add(parent.topic, parent.topic.children.indexOf(at) + after, side as Side);
}

// 同じ親の、同じ側にあるトピック
const siblings = ({ parent, side }: Box): readonly Topic[] => parent?.topic.children.filter(c => parent.parent || c.side === side) ?? [];

function removeSelected(): void {
  const box = current();
  if (!box.parent) return;
  const near = siblings(box), at = near.indexOf(box.topic);
  apply(remove(root, selected), (near[at + 1] ?? near[at - 1] ?? box.parent.topic).id);
}

function moveBy(by: number): void {
  const box = current();
  const near = siblings(box), other = near[near.indexOf(box.topic) + by];
  if (!box.parent || !other) return;
  const { topic: parent } = box.parent;
  const [i, j] = [parent.children.indexOf(box.topic), parent.children.indexOf(other)];
  apply(change(root, parent.id, p => ({ ...p, children: p.children.with(i, other).with(j, box.topic) })));
}

function toggle(id = selected): void {
  const { topic: at, parent } = view.boxes.get(id) as Box;
  if (parent && at.children.length > 0) apply(change(root, id, topic => ({ ...topic, folded: !topic.folded })));
}

function paint(color: string): void {
  if (current().topic.color !== color) apply(change(root, selected, topic => ({ ...topic, color })));
}

// 矢印キーで隣のトピックへ。上下は、同じ側で同じ深さのトピックを順に移る
function walk(key: string): void {
  const box = current();
  const middle = box.y + box.h / 2;
  const nearest = (list: Box[]): Box | undefined =>
    list.reduce<Box | undefined>((best, b) => (best && Math.abs(best.y + best.h / 2 - middle) <= Math.abs(b.y + b.h / 2 - middle) ? best : b), undefined);
  const boxes = Array.from(view.boxes.values());
  let next: Box | null | undefined;
  if (key === "ArrowUp" || key === "ArrowDown") {
    next = nearest(boxes.filter(b => b.side === box.side && b.depth === box.depth && (key === "ArrowUp" ? b.y < box.y : b.y > box.y)));
  } else {
    const side = key === "ArrowLeft" ? "left" : "right";
    next = box.side !== null && box.side !== side ? box.parent : nearest(boxes.filter(b => b.parent === box && b.side === side));
  }
  if (next) select(next.topic.id);
}

// ---- クリップボード ----
let copied: { text: string; topic: Topic } | null = null; // 色などもそのまま貼り付けるため

async function copySelected(): Promise<boolean> {
  const { topic } = current();
  const text = toOutline(topic);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    await message(t("copyFailed"));
    return false;
  }
  copied = { text, topic };
  return true;
}

async function cut(): Promise<void> {
  const id = selected;
  if (id !== root.id && await copySelected() && selected === id) removeSelected();
}

async function paste(): Promise<void> {
  const text = await navigator.clipboard.readText();
  if (editing || busy.count) return;
  const made = copied?.text === text ? [copy(copied.topic)] : fromOutline(text);
  if (made.length === 0) return;
  const { topic: parent, side } = current();
  const to = side ?? lighterSide(root);
  apply(insert(root, parent.id, parent.children.length, made.map(m => ({ ...m, side: to }))), made[0].id);
}

// ---- 検索 ----
let query = "";

async function find(): Promise<void> {
  const text = await ask(t("findTitle"), t("findText"), query);
  if (text === null || text.trim() === "") return;
  query = text.trim();
  await findNext();
}

async function findNext(): Promise<void> {
  if (query === "") return find();
  const topics = Array.from(all(root));
  const at = topics.findIndex(topic => topic.id === selected);
  const word = query.toLowerCase();
  const hit = [...topics.slice(at + 1), ...topics.slice(0, at + 1)].find(topic => topic.text.toLowerCase().includes(word));
  if (!hit) return void await message(t("notFound", { text: query }));
  // 折りたたまれていたら開く
  let next = root;
  for (const parent of lineage(root, hit.id).slice(1)) if (parent.folded) next = change(next, parent.id, topic => ({ ...topic, folded: false }));
  if (next === root) select(hit.id);
  else apply(next, hit.id);
}

// ---- 拡大 ----
function zoomTo(zoom: number, at?: Point): void {
  setZoom(zoom, at);
  placeEditor();
  render();
}

function zoomBy(by: number, at?: Point): void {
  const next = ZOOMS[ZOOMS.indexOf(view.zoom) + by];
  if (next) zoomTo(next, at);
}

// ---- ファイル ----
// 時間のかかる処理の間、状態を出して操作を止める
async function work<T>(key: string, run: () => Promise<T>): Promise<T> {
  return hold(async () => {
    $("s-name").textContent = t(key);
    await new Promise(resolve => setTimeout(resolve, 0)); // 文字を出してから始める
    try {
      return await run();
    } finally {
      render();
    }
  });
}

async function load(file: string): Promise<void> {
  const text = os.readFile(file);
  if (text === null) return void await message(t("loadFailed"));
  try {
    const next = await work("loading", async () => parse(text));
    if (next === null) return void await message(t("notMap"));
    open(next, file);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e; // 枝が深すぎる
    await message(t("loadFailed"));
  }
}

async function write(file: string): Promise<boolean> {
  const tree = root;
  if (!os.writeFile(file, serialize({ ...map, root: tree }))) {
    await message(t("saveFailed"));
    return false;
  }
  path = file;
  saved = tree;
  render();
  return true;
}

async function save(): Promise<boolean> {
  return path === null ? saveAs() : write(path);
}

async function saveAs(): Promise<boolean> {
  const file = await chooseFile(t("saveTitle"), true, ".mm", path, path === null ? root.text : baseName(path));
  return file !== null && write(file);
}

// 変更を捨ててよいか。保存するか聞く。続けてよければ true
async function settle(): Promise<boolean> {
  if (!dirty()) return true;
  const answer = await message(t("askSave", { name: name() }), [
    { label: t("doSave"), value: "save" },
    { label: t("dontSave"), value: "discard" },
    { label: t("cancel"), value: "" },
  ]);
  if (answer === "save") return save();
  return answer === "discard";
}

async function newMap(): Promise<void> {
  if (await settle()) open(blank(), null);
}

async function openFile(): Promise<void> {
  if (!(await settle())) return;
  const file = await chooseFile(t("openTitle"), false, ".mm", path);
  if (file !== null) await load(file);
}

async function exportImage(): Promise<void> {
  const file = await chooseFile(t("exportTitle"), true, ".png", path, path === null ? root.text : baseName(path).replace(/\.mm$/i, ""));
  if (file === null) return;
  if (!opensInKingy(view.boxes) && await message(t("hugeImage"), [{ label: t("doSave"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return;
  const ok = await work("exporting", async () => os.writeFile(file, await toPng(view.boxes)));
  if (!ok) await message(t("saveFailed"));
}

async function exit(): Promise<void> {
  if (await settle()) os.exit();
}

// ---- メニュー ----
const topicItems = (): MenuItem[] => {
  const { topic: at, parent } = current();
  return [
    { label: t("cut"), key: "Ctrl+X", off: !parent, run: () => void cut() },
    { label: t("copy"), key: "Ctrl+C", run: () => void copySelected() },
    { label: t("paste"), key: "Ctrl+V", run: () => void paste() },
    { label: t("delete"), key: "Del", off: !parent, run: removeSelected },
    "-",
    { label: t("editText"), key: "F2", run: edit },
    { label: t("child"), key: "Tab", run: addChild },
    { label: t("sibling"), key: "Enter", off: !parent, run: addSibling },
    { label: t("fold"), key: "Space", on: at.folded, off: !parent || at.children.length === 0, run: toggle },
  ];
};

const MENUS: Record<string, () => MenuItem[]> = {
  file: () => [
    { label: t("new"), key: "Ctrl+N", run: () => void newMap() },
    { label: t("open"), key: "Ctrl+O", run: () => void openFile() },
    { label: t("save"), key: "Ctrl+S", run: () => void save() },
    { label: t("saveAs"), key: "Ctrl+Shift+S", run: () => void saveAs() },
    "-",
    { label: t("export"), run: () => void exportImage() },
    "-",
    { label: t("exit"), run: () => void exit() },
  ],
  edit: () => {
    const box = current(), near = siblings(box), at = near.indexOf(box.topic);
    return [
      { label: t("undo"), key: "Ctrl+Z", off: done.length === 0, run: undo },
      { label: t("redo"), key: "Ctrl+Y", off: undone.length === 0, run: redo },
      "-",
      ...topicItems(),
      "-",
      { label: t("moveUp"), key: "Ctrl+↑", off: at < 1, run: () => moveBy(-1) },
      { label: t("moveDown"), key: "Ctrl+↓", off: at < 0 || at === near.length - 1, run: () => moveBy(1) },
      "-",
      { label: t("find"), key: "Ctrl+F", run: () => void find() },
      { label: t("findNext"), key: "F3", off: query === "", run: () => void findNext() },
    ];
  },
  view: () => [
    { label: t("zoomIn"), key: "Ctrl++", off: view.zoom === ZOOMS[ZOOMS.length - 1], run: () => zoomBy(1) },
    { label: t("zoomOut"), key: "Ctrl+-", off: view.zoom === ZOOMS[0], run: () => zoomBy(-1) },
    { label: "100%", key: "Ctrl+0", run: () => zoomTo(1) },
    "-",
    { label: t("showCenter"), key: "Home", run: showCenter },
    { label: t("unfoldAll"), run: () => apply(setFolded(root, false)) },
    { label: t("foldAll"), run: () => apply(setFolded(root, true)) },
  ],
};

function showCenter(): void {
  select(root.id);
  center();
}

for (const [id, items] of Object.entries(MENUS)) {
  const button = make("div", "menu", t(id));
  const drop = (): void => {
    const { left, bottom } = button.getBoundingClientRect();
    commit();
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

// ---- ツールバー ----
// 空のトピックを足すのをやめたときは、もとのトピックに働かないように、always のものだけを実行する
function press(e: HTMLElement, title: string, run: () => void, always = false): HTMLElement {
  e.title = title;
  e.addEventListener("mousedown", (m: MouseEvent) => m.preventDefault()); // フォーカスを入力欄に残す
  e.addEventListener("click", () => {
    if (busy.count || e.classList.contains("off")) return;
    if (commit() || always) run();
  });
  return e;
}

function tool(id: string, run: () => void, always = false): HTMLElement {
  const e = make("div", "tool");
  e.id = id;
  const icon = make("img", "") as HTMLImageElement;
  icon.src = `icons/${id}.svg`;
  icon.width = icon.height = 16;
  icon.alt = "";
  e.append(icon);
  return press(e, t(id), run, always);
}

const zoomLabel = press(make("div", ""), "100%", () => zoomTo(1), true);
zoomLabel.id = "zoom";
$("toolbar").append(
  tool("undo", undo), tool("redo", redo), make("i", "sep"),
  tool("child", addChild, true), tool("sibling", addSibling, true), tool("delete", removeSelected), make("i", "sep"),
  ...COLORS.map((color, i) => {
    const e = make("div", "swatch");
    e.dataset.color = color;
    e.style.backgroundColor = color || "#ffffff";
    return press(e, `${t(color === "" ? "noColor" : "color")} (Ctrl+${i + 1})`, () => paint(color));
  }),
  make("div", "fill"), tool("zoomOut", () => zoomBy(-1), true), zoomLabel, tool("zoomIn", () => zoomBy(1), true),
);

// ---- マウス ----
interface Drop { parent: Topic; before: Topic | null; side: Side } // before の前に入れる。null なら最後

let held: { start: Point; last: Point; box: Box | null } | null = null; // 押している所
let drop: Drop | null = null;
let aimed: number | null = null; // 最後にボタンを押した所にあったトピック
let edge = 0; // ドラッグ中に端でスクロールするタイマー

function hover(p: Point | null): void {
  const knob = p && knobAt(p), box = p && !knob ? boxAt(p) : null;
  if (view.marks.hot === box?.topic.id && view.marks.hotKnob === knob?.topic.id) return;
  view.marks.hot = box?.topic.id;
  view.marks.hotKnob = knob?.topic.id;
  queue();
}

// 上のほうに落とすと前、下のほうに落とすと後ろ、真ん中に落とすと子にする
function aim(p: Point, moving: Box): void {
  const drag = view.drag as NonNullable<typeof view.drag>;
  drop = drag.line = drag.target = null;
  const box = boxAt(p, 4);
  for (let b = box; b; b = b.parent) if (b === moving) return;
  if (!box) return;
  const at = (p.y - box.y) / box.h;
  if (!box.parent || at >= 0.3 && at <= 0.7) {
    drop = { parent: box.topic, before: null, side: box.side ?? (p.x < box.x + box.w / 2 ? "left" : "right") };
    drag.target = box;
    return;
  }
  const parent = box.parent.topic;
  const next = parent.children[parent.children.indexOf(box.topic) + (at < 0.3 ? 0 : 1)] ?? null;
  drop = { parent, before: next, side: box.side as Side };
  drag.line = { x: box.x, y: at < 0.3 ? box.y - 4 : box.y + box.h + 4, w: box.w, h: 0 };
}

function dragTo(screen: Point): void {
  const { box } = held as { box: Box };
  const p = toMap(screen);
  view.drag ??= { box, at: p, line: null, target: null };
  view.drag.at = { x: p.x + 12, y: p.y + 8 }; // 落とす所を隠さない
  aim(p, box);
  queue();
}

function land(moving: Topic): void {
  if (drop === null || drop.before === moving) return;
  const { parent, before, side } = drop;
  // 位置が変わらないなら、何もしない
  const list = parent.children, from = list.indexOf(moving);
  if (from >= 0 && (moving.side === side || parent !== root) && (before ? list[from + 1] === before : from === list.length - 1)) return;
  apply(change(remove(root, moving.id), parent.id, p => {
    const rest = p.children;
    return { ...p, folded: false, children: rest.toSpliced(before ? rest.findIndex(c => c.id === before.id) : rest.length, 0, { ...moving, side }) };
  }), moving.id);
}

function release(keep: boolean): void {
  const moving = view.drag?.box.topic;
  clearInterval(edge);
  held = null;
  view.drag = null;
  if (keep && moving) land(moving);
  drop = null;
  queue();
}

const surface = $("scroll");
surface.addEventListener("mousedown", (e: MouseEvent) => {
  if (busy.count || held) return;
  e.preventDefault();
  area.focus();
  // 編集を決めると配置が変わるので、押した所を先に調べる
  const screen = pointOf(e), knob = knobAt(toMap(screen))?.topic.id;
  aimed = knob === undefined ? boxAt(toMap(screen))?.topic.id ?? null : null;
  if (menu.owner !== "") return; // メニューが開いていたら、閉じるだけ
  commit();
  if (knob !== undefined && e.button === 0) return toggle(knob);
  const box = aimed === null ? null : view.boxes.get(aimed) ?? null;
  if (box) {
    selected = box.topic.id;
    render();
  }
  if (e.button !== 0) return;
  held = { start: toMap(screen), last: screen, box };
  if (!box?.parent) return;
  edge = window.setInterval(() => {
    if (!view.drag || !held) return;
    const { x, y } = held.last;
    const by = (v: number, size: number): number => (v < 20 ? -12 : v > size - 20 ? 12 : 0);
    const [dx, dy] = [by(x, view.width), by(y, view.height)];
    if (dx === 0 && dy === 0) return;
    scrollBy(dx, dy);
    dragTo(held.last);
  }, 30);
});

document.addEventListener("mousemove", (e: MouseEvent) => {
  const screen = pointOf(e);
  if (held === null) return hover(e.target === surface || surface.contains(e.target as Node) ? toMap(screen) : null);
  if ((e.buttons & 1) === 0) return release(true);
  const { box, last, start } = held;
  if (box?.parent) {
    const from = toScreen(start);
    held.last = screen;
    if (view.drag || Math.hypot(screen.x - from.x, screen.y - from.y) > 4) dragTo(screen);
  } else {
    scrollBy(last.x - screen.x, last.y - screen.y);
    held.last = screen;
  }
});

document.addEventListener("mouseup", (e: MouseEvent) => {
  if (e.button === 0 && held) release(true);
});

surface.addEventListener("dblclick", () => {
  if (!busy.count && aimed === selected) edit();
});

surface.addEventListener("contextmenu", (e: MouseEvent) => {
  e.preventDefault();
  if (busy.count || aimed === null || !view.boxes.has(aimed)) return;
  selected = aimed;
  render();
  showMenu(e.clientX, e.clientY, topicItems(), "topic");
});

surface.addEventListener("wheel", (e: WheelEvent) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  if (!busy.count && !held) zoomBy(e.deltaY < 0 ? 1 : -1, pointOf(e));
}, { passive: false });

// ---- キー ----
const CTRL: Record<string, () => void> = {
  n: () => void newMap(), o: () => void openFile(), s: () => void save(), f: () => void find(),
  "+": () => zoomBy(1), "=": () => zoomBy(1), ";": () => zoomBy(1), "-": () => zoomBy(-1), "0": () => zoomTo(1),
};
// 文字の編集中は、入力欄に任せるもの
const CTRL_TOPIC: Record<string, () => void> = {
  z: undo, y: redo, x: () => void cut(), c: () => void copySelected(), v: () => void paste(),
  ArrowUp: () => moveBy(-1), ArrowDown: () => moveBy(1),
  ...Object.fromEntries(COLORS.map((color, i) => [String(i + 1), (): void => paint(color)])),
};

// 使ったキーなら true
function key(e: KeyboardEvent): boolean {
  if (e.altKey) return false;
  const name = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.ctrlKey) {
    const run = name === "s" && e.shiftKey ? (): void => void saveAs() : name === "z" && e.shiftKey ? redo : CTRL[name] ?? CTRL_TOPIC[name];
    if (!run || editing && Object.hasOwn(CTRL_TOPIC, name)) return false;
    commit();
    run();
    return true;
  }
  if (editing) {
    if (name === "Enter" && !e.shiftKey) commit();
    else if (name === "Tab") {
      commit();
      if (!e.shiftKey) addChild();
    } else if (name === "Escape") cancel();
    else return false;
    return true;
  }
  if (name.startsWith("Arrow")) walk(name);
  else if (name === "Enter") addSibling(e.shiftKey ? 0 : 1);
  else if (name === "Tab") addChild();
  else if (name === "F2") edit();
  else if (name === "F3") void findNext();
  else if (name === "Delete" || name === "Backspace") removeSelected();
  else if (name === " ") toggle();
  else if (name === "Home") showCenter();
  else {
    // 打った文字は、このあと入力欄に入る
    if (name.length === 1 || name === "Process") begin("");
    return false;
  }
  return true;
}

document.addEventListener("keydown", (e: KeyboardEvent) => {
  if (choosing()) {
    if (e.key === "Escape") cancelFile();
    return;
  }
  if (busy.count) return;
  if (menu.owner !== "") {
    if (menuKey(e.key)) e.preventDefault();
    return;
  }
  if (held) {
    if (e.key === "Escape") release(false);
    return e.preventDefault();
  }
  if (editing && (e.isComposing || e.key === "Process")) return;
  if (key(e)) e.preventDefault();
});

area.addEventListener("input", placeEditor);
view.moved = placeEditor;
busy.closed = (): void => area.focus();

// 閉じるボタン。変更があれば聞いてから閉じる
window.addEventListener("beforeunload", (e: Event) => {
  if (!busy.count) commit();
  if (!dirty()) return;
  e.preventDefault();
  if (!busy.count) void exit();
});
window.addEventListener("resize", () => {
  resize();
  placeEditor();
});

document.title = t("title");
view.boxes = layout(root);
resize();
open(map, null);
area.focus();
if (os.argument !== null) await load(os.argument);
