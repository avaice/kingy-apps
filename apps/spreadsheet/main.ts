// 画面の組み立てと、キーとマウスの操作
import {
  activeStyle, addSheet, autofit, border, clear, copyCells, customFormat, decimals, deleteLines, drag as dragFill, dragDown, duplicate, fillFrom, find, format, FORMATS, freeze, FUNCTIONS, hide, hideSheet,
  insertLines, merge, moveSheet, pasteCells, refilter, removeSheet, renameSheet, replaceAll, replaceOne, resize, shiftCells, shownSheets, sortBy, stamp, stepSheet, toggle, toggleFilter, total, type Border,
} from "./actions.ts";
import { advance, book, clip, content, current, edit, editor, engine, extend, hooks, next, page, refresh, select, selectAll, selectRect, settleTab, show, single, travel, view, walk, wholeCols, wholeRows } from "./app.ts";
import { Bar } from "./bars.ts";
import { choosing, fileKey } from "./files.ts";
import { isDate, show as shown } from "./format.ts";
import type { Query } from "./ops.ts";
import { pickColor, pickValues } from "./panels.ts";
import { address, COLS, contains, inside, rectName, references, ROWS, type Rect } from "./refs.ts";
import { blank, dirty, exit, file, load, newBook, openBook, save, saveAs, title, watch } from "./store.ts";
import { $, busy, closeMenu, make, menu, menuKey, message, os, showMenu, t, type Check, type Field, type MenuItem } from "./ui.ts";

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];

const place = $("place") as Field, grid = $("grid");

// 入力の途中なら、決めてから動かす
const then = (run: () => unknown) => (): void => {
  if (busy.count) return refresh();
  void editor.commit().then(done => {
    if (!done) return;
    void run();
    if (!busy.count && menu.owner === "" && !$("find").contains(document.activeElement)) editor.focus();
  });
};

// ---- 元に戻す ----
const undo = then(() => travel(book.undo())), redo = then(() => travel(book.redo()));

// ---- メニュー ----
const item = (key: string, run: () => unknown, extra: { key?: string; off?: boolean; on?: boolean } = {}): MenuItem => ({ label: t(key), ...extra, run: then(run) });

const copyItems = (): MenuItem[] => [
  item("cut", () => copyCells(true), { key: "Ctrl+X" }), item("copy", () => copyCells(false), { key: "Ctrl+C" }), item("paste", () => pasteCells("all"), { key: "Ctrl+V" }),
  item("pasteValues", () => pasteCells("values"), { key: "Ctrl+Shift+V" }), item("pasteFormats", () => pasteCells("formats"), { off: clip.copied === null || clip.cut }),
];

const lineItems = (row: boolean): MenuItem[] => {
  const kind = row ? "Rows" : "Cols", off = row ? wholeCols(current()) : wholeRows(current());
  return [item(`insert${kind}`, () => insertLines(row), { off }), item(`delete${kind}`, () => deleteLines(row), { off })];
};
const hideItems = (row: boolean): MenuItem[] => {
  const kind = row ? "Rows" : "Cols";
  const { sheet, state } = view, hidden = row ? sheet.hiddenRows : sheet.hiddenCols;
  const near = [...hidden].some(i => state.areas.some(a => i >= (row ? a.r1 : a.c1) - 1 && i <= (row ? a.r2 : a.c2) + 1));
  return [item(`hide${kind}`, () => hide(row, true), { off: row ? wholeCols(current()) : wholeRows(current()) }), item(`show${kind}`, () => hide(row, false), { off: !near })];
};

const MENUS: Record<string, () => MenuItem[]> = {
  file: () => [
    item("new", newBook, { key: "Ctrl+N" }), item("open", openBook, { key: "Ctrl+O" }), item("save", save, { key: "Ctrl+S" }), item("saveAs", saveAs, { key: "Ctrl+Shift+S" }), "-",
    item("exit", exit),
  ],
  edit: () => [
    item("undo", () => travel(book.undo()), { key: "Ctrl+Z", off: !book.canUndo }), item("redo", () => travel(book.redo()), { key: "Ctrl+Y", off: !book.canRedo }), "-",
    ...copyItems(), "-",
    item("fillDown", () => fillFrom(true), { key: "Ctrl+D" }), item("fillRight", () => fillFrom(false), { key: "Ctrl+R" }), item("clear", () => clear(), { key: "Del" }), "-",
    item("find", () => openFind("find-text"), { key: "Ctrl+F" }), item("replace", () => openFind("to-text"), { key: "Ctrl+H" }), item("selectAll", selectAll, { key: "Ctrl+A" }),
  ],
  view: () => {
    const { frozen, gridlines } = view.sheet, { r, c } = view.state;
    return [
      item("freezeRow", () => freeze(1, 0), { on: frozen.r === 1 && frozen.c === 0 }), item("freezeCol", () => freeze(0, 1), { on: frozen.r === 0 && frozen.c === 1 }),
      item("freezeHere", () => freeze(r, c), { off: r === 0 && c === 0 }), item("unfreeze", () => freeze(0, 0), { off: frozen.r === 0 && frozen.c === 0 }), "-",
      ...hideItems(true), ...hideItems(false), "-",
      item("gridlines", () => edit(() => book.put(view.sheet, "gridlines", !gridlines)), { on: gridlines }), item("recalculate", recalculate, { key: "F9" }),
    ];
  },
  insert: () => [
    ...lineItems(true).slice(0, 1), ...lineItems(false).slice(0, 1), item("addSheet", addSheet, { key: "Shift+F11" }), "-",
    ...FUNCTIONS.map(name => item(name, () => total(name), name === "SUM" ? { key: "Alt+=" } : {})), "-",
    item("today", () => stamp(false), { key: "Ctrl+;" }), item("now", () => stamp(true), { key: "Ctrl+:" }),
  ],
  format: () => {
    const style = activeStyle();
    return [
      item("bold", () => toggle("bold"), { key: "Ctrl+B", on: style.bold }), item("italic", () => toggle("italic"), { key: "Ctrl+I", on: style.italic }),
      item("under", () => toggle("under"), { key: "Ctrl+U", on: style.under }), item("strike", () => toggle("strike"), { key: "Ctrl+5", on: style.strike }), "-",
      ...(["top", "middle", ""] as const).map(v => item(`v${v || "bottom"}`, () => format({ v }), { on: style.v === v })), "-",
      item("wrap", () => toggle("wrap"), { on: style.wrap }), item("merge", merge, { on: view.sheet.mergeAt(view.state.r, view.state.c) !== null }), "-",
      item("customFormat", customFormat, { key: "Ctrl+1" }), item("clearFormat", () => clear(true)),
    ];
  },
  data: () => {
    const { filter } = view.sheet;
    return [
      item("sortUp", () => sortBy(false)), item("sortDown", () => sortBy(true)), "-",
      item("filter", toggleFilter, { key: "Ctrl+Shift+L", on: filter !== null }), item("refilter", refilter, { off: !filter?.shown.size }),
    ];
  },
};

function openMenu(name: string): void {
  const node = $(`menu-${name}`), box = node.getBoundingClientRect();
  showMenu(box.left, box.bottom + 1, MENUS[name](), name);
  node.classList.add("open");
}

for (const name of Object.keys(MENUS)) {
  const node = make("div", "menu", t(name));
  node.id = `menu-${name}`;
  node.addEventListener("mousedown", (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy.count) return;
    if (menu.owner === name) closeMenu();
    else openMenu(name);
  });
  node.addEventListener("mousemove", () => {
    if (menu.owner in MENUS && menu.owner !== name) openMenu(name);
  });
  $("menubar").append(node);
}

// ---- ツールバー ----
interface Tool { id: string; run: () => unknown; on?: () => boolean; off?: () => boolean; drop?: boolean }
const align = (h: "left" | "center" | "right"): Tool => ({ id: h, run: () => format({ h: activeStyle().h === h ? "" : h }), on: () => activeStyle().h === h });

const BORDERS: Border[] = ["all", "outer", "thick", "none", "top", "bottom", "left", "right"];
const TOOLS: (Tool | "size" | "format" | "-")[] = [
  { id: "open", run: openBook }, { id: "save", run: save }, "-",
  { id: "undo", run: undo, off: () => !book.canUndo }, { id: "redo", run: redo, off: () => !book.canRedo }, "-",
  "size", { id: "bold", run: () => toggle("bold"), on: () => activeStyle().bold }, { id: "italic", run: () => toggle("italic"), on: () => activeStyle().italic },
  { id: "under", run: () => toggle("under"), on: () => activeStyle().under }, { id: "strike", run: () => toggle("strike"), on: () => activeStyle().strike },
  { id: "color", drop: true, run: () => pickColor($("color"), t("noColor"), activeStyle().color, color => format({ color })) },
  { id: "fill", drop: true, run: () => pickColor($("fill"), t("noFill"), activeStyle().fill, fill => format({ fill })) },
  { id: "border", drop: true, run: () => {
    const box = $("border").getBoundingClientRect();
    showMenu(box.left, box.bottom + 2, BORDERS.map(kind => item(`border_${kind}`, () => border(kind))), "border");
    $("border").classList.add("open");
  } }, "-",
  align("left"), align("center"), align("right"), { id: "wrap", run: () => toggle("wrap"), on: () => activeStyle().wrap },
  { id: "merge", run: merge, on: () => view.sheet.mergeAt(view.state.r, view.state.c) !== null }, "-",
  "format", { id: "percent", run: () => format({ format: "0%" }) }, { id: "comma", run: () => format({ format: "#,##0" }) },
  { id: "less", run: () => decimals(-1) }, { id: "more", run: () => decimals(1) }, "-",
  { id: "sum", run: () => total("SUM") }, { id: "up", run: () => sortBy(false) }, { id: "down", run: () => sortBy(true) }, { id: "filter", run: toggleFilter, on: () => view.sheet.filter !== null },
];
const TIPS: Record<string, string> = { sum: "SUM", up: "sortUp", down: "sortDown", percent: "percent", comma: "commaStyle", size: "fontSize" };

const sizeBox = make("k-select", "") as Field, formatBox = make("k-select", "") as Field;

function options(box: HTMLElement, list: [string, string][]): void {
  box.replaceChildren(...list.map(([label, value]) => {
    const option = make("option", "", label);
    option.setAttribute("value", value);
    return option;
  }));
}
let sizes = "";
function drawSizes(own: number): void {
  const list = SIZES.includes(own) ? SIZES : [...SIZES, own].sort((a, b) => a - b);
  if (list.join() !== sizes) options(sizeBox, list.map((n): [string, string] => [String(n), String(n)]));
  sizes = list.join();
  sizeBox.value = String(own);
}

for (const tool of TOOLS) {
  if (tool === "-") $("toolbar").append(make("i", "sep"));
  else if (tool === "size" || tool === "format") {
    const box = tool === "size" ? sizeBox : formatBox;
    box.id = tool;
    box.title = t(tool === "size" ? "fontSize" : "numberFormat");
    $("toolbar").append(box);
  } else {
    const node = make("div", tool.drop ? "tool drop" : "tool");
    node.id = tool.id;
    node.title = t(TIPS[tool.id] ?? tool.id);
    const icon = make("img", "") as HTMLImageElement;
    icon.src = `icons/${tool.id}.svg`;
    icon.width = icon.height = 16;
    node.append(icon);
    if (tool.id === "color" || tool.id === "fill") node.append(make("div", "ink"));
    node.addEventListener("mousedown", (e: MouseEvent) => {
      e.preventDefault();
      // 開いているパネルのボタンを、もう一度押したときは閉じるだけにする
      if (menu.owner === tool.id) {
        e.stopPropagation();
        closeMenu();
        node.dataset.shut = "1";
      }
    });
    node.addEventListener("click", () => {
      const shut = node.dataset.shut === "1";
      node.dataset.shut = "";
      if (!shut && !busy.count && !tool.off?.()) then(tool.run)();
    });
    $("toolbar").append(node);
  }
}
options(formatBox, [...FORMATS.map(([key]): [string, string] => [t(`format_${key}`), key]), [t("format_custom"), "custom"]]);
sizeBox.addEventListener("change", then(() => format({ size: Number(sizeBox.value) })));
formatBox.addEventListener("change", then(() => {
  const found = FORMATS.find(([key]) => key === formatBox.value);
  return found ? format({ format: found[1] }) : customFormat().then(refresh);
}));

// ---- 表示の更新 ----
function recalculate(): void {
  engine.refresh();
  refresh();
}

let tabs: unknown[] = [];
function drawTabs(): void {
  const list = shownSheets();
  const now = [view.sheet, ...list.flatMap(sheet => [sheet, sheet.name])];
  if (now.length === tabs.length && now.every((part, i) => part === tabs[i])) return;
  tabs = now;
  const box = $("tabs");
  box.replaceChildren(...list.map(sheet => {
    const tab = make("div", sheet === view.sheet ? "tab on" : "tab", sheet.name);
    tab.addEventListener("mousedown", (e: MouseEvent) => {
      e.preventDefault();
      if (busy.count || sheet === view.sheet) return;
      // 数式を入力しているときは、ほかのシートのセルも選べる
      if (editor.active && editor.pointing) show(sheet);
      else then(() => show(sheet))();
    });
    return tab;
  }));
  const on = box.querySelector(".on") as HTMLElement | null;
  if (on === null) return;
  const from = on.offsetLeft - box.offsetLeft;
  if (from < box.scrollLeft) box.scrollLeft = from;
  else if (from + on.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = from + on.offsetWidth - box.clientWidth;
}
$("tabs").addEventListener("wheel", (e: WheelEvent) => {
  $("tabs").scrollLeft += e.deltaY;
});
$("tabs").addEventListener("dblclick", () => {
  if (!busy.count) then(renameSheet)();
});
$("tabs").addEventListener("contextmenu", (e: MouseEvent) => {
  e.preventDefault();
  if (busy.count || editor.active) return;
  const at = shownSheets().indexOf(view.sheet), last = shownSheets().length - 1;
  const hidden = book.sheets.filter(sheet => sheet.hidden);
  showMenu(e.clientX, e.clientY, [
    item("addSheet", addSheet), item("renameSheet", renameSheet), item("duplicate", duplicate), item("deleteSheet", removeSheet, { off: last === 0 }), "-",
    item("moveLeft", () => moveSheet(-1), { off: at === 0 }), item("moveRight", () => moveSheet(1), { off: at === last }), "-",
    item("hideSheet", () => hideSheet(view.sheet, true), { off: last === 0 }),
    ...hidden.map((sheet): MenuItem => ({ label: t("showSheet", { name: sheet.name }), run: then(() => hideSheet(sheet, false)) })),
  ], "tabs");
});
$("add").append(Object.assign(make("img", "") as HTMLImageElement, { src: "icons/add.svg", width: 16, height: 16 }));
$("add").title = t("addSheet");
$("add").addEventListener("mousedown", (e: MouseEvent) => e.preventDefault());
$("add").addEventListener("click", () => {
  if (!busy.count) then(addSheet)();
});

let summing = 0;
// 選んだ範囲の合計など。大きな範囲でも操作を待たせないように、少し後で計算する
function summarize(): void {
  clearTimeout(summing);
  $("s-sum").textContent = "";
  if (single(current()) && view.state.areas.length === 1) return;
  summing = setTimeout(() => {
    const { sheet, state } = view;
    let count = 0, numbers = 0, sum = 0;
    state.areas.forEach((area, i) => {
      for (const [r, c, cell] of sheet.cells(area)) {
        if (cell.v === null || sheet.rowHidden(r) || state.areas.some((other, j) => j < i && inside(other, r, c))) continue;
        count++;
        if (typeof cell.v !== "number") continue;
        numbers++;
        sum += cell.v;
      }
    });
    if (count < 2) return;
    const { format } = activeStyle();
    // 日付は足しても意味がないので、個数だけにする
    const date = isDate(format) && /[yde]/i.test(format);
    const code = isDate(format) ? "[h]:mm" : format === "@" ? "" : format;
    const text = (n: number): string => shown(Number(n.toPrecision(14)), code).text.trim();
    $("s-sum").textContent = numbers && !date ? t("summary", { sum: text(sum), average: text(sum / numbers), count }) : t("countOnly", { count });
  }, 60);
}

let waiting = false;
hooks.refresh = (): void => {
  if (waiting) return;
  waiting = true;
  requestAnimationFrame(() => {
    waiting = false;
    drawTabs();
    drawStatus();
    summarize();
    if (editor.active === null) {
      if (document.activeElement !== editor.bar) editor.bar.value = content();
      const rect = current();
      place.value = single(rect) || document.activeElement === place ? address(view.state.r, view.state.c) : rectName(rect);
    }
    const style = activeStyle();
    drawSizes(style.size);
    formatBox.value = FORMATS.find(([, code]) => code === style.format)?.[0] ?? "custom";
    for (const tool of TOOLS) {
      if (typeof tool === "string") continue;
      const node = $(tool.id);
      node.classList.toggle("on", tool.on?.() ?? false);
      node.classList.toggle("off", tool.off?.() ?? false);
    }
    ($("color").lastChild as HTMLElement).style.backgroundColor = style.color || "#222222";
    ($("fill").lastChild as HTMLElement).style.backgroundColor = style.fill || "#d4d4d4";
  });
};

function drawStatus(): void {
  $("s-name").textContent = file.busy || `${title()}${dirty() ? " *" : ""}`;
}
watch(drawStatus);

const down = new Bar($("v-bar"), true, 60, at => view.scrollTo(view.x, at)), across = new Bar($("h-bar"), false, 72, at => view.scrollTo(at, view.y));
view.scrolled = (): void => {
  const { x, y } = view.reach, { w, h } = view.inner;
  down.update(view.y, y, h);
  across.update(view.x, x, w);
  if (editor.active) editor.place();
};

// ---- 名前ボックス ----
place.title = t("place");
place.addEventListener("submit", () => {
  place.blur();
  if (busy.count) return refresh();
  const text = place.value.trim();
  const at = book.names.get(text.toUpperCase()) ?? text;
  const [found] = references(at);
  if (found && found.start === 0 && found.end === at.length) {
    const { ref } = found;
    const sheet = ref.sheet === null ? view.sheet : book.find(ref.sheet);
    if (sheet) {
      if (sheet !== view.sheet) show(sheet);
      selectRect({ r1: ref.r1, c1: ref.c1, r2: ref.r2, c2: ref.c2 }, ref.r1, ref.c1);
      view.reveal(ref.r1, ref.c1);
      return editor.focus();
    }
  }
  if (!/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(text) || /^(true|false|r|c)$/i.test(text)) return void message(t("badPlace"));
  // 知らない名前なら、選んだ範囲にその名前を付ける
  const { r1, c1, r2, c2 } = current();
  const name = `${rectName({ r1, c1, r2, c2 }).replace(/([A-Z]+)?(\d+)?/g, (_, col = "", row = "") => (col && `$${col}`) + (row && `$${row}`))}`;
  edit(() => book.put(book as { names: Map<string, string> }, "names", new Map([...book.names, [text.toUpperCase(), `'${view.sheet.name.replace(/'/g, "''")}'!${name}`]])));
  editor.focus();
});

// ---- 検索と置換 ----
const query = (): Query => ({ text: ($("find-text") as Field).value, exact: ($("find-exact") as Check).checked, case: ($("find-case") as Check).checked });

function openFind(id: string): void {
  $("find").className = "open";
  view.measure();
  $(id).focus();
}
function closeFind(): void {
  $("find").className = "";
  view.measure();
  editor.focus();
}
for (const [id, key] of [["find-label", "findLabel"], ["to-label", "toLabel"], ["find-prev", "findPrev"], ["find-next", "findNext"], ["to-one", "replaceOne"], ["to-all", "replaceAll"], ["find-case", "matchCase"], ["find-exact", "wholeCell"]]) $(id).textContent = t(key);
const search = (id: string, event: string, run: () => Promise<void>): void => $(id).addEventListener(event, () => {
  if (!busy.count) void run();
});
const into = (): string => ($("to-text") as Field).value;
search("find-text", "submit", () => find(query(), 1));
search("to-text", "submit", () => replaceOne(query(), into()));
search("find-prev", "click", () => find(query(), -1));
search("find-next", "click", () => find(query(), 1));
search("to-one", "click", () => replaceOne(query(), into()));
search("to-all", "click", () => replaceAll(query(), into()));
$("find-x").addEventListener("click", closeFind);

// ---- マウス ----
type Drag =
  | { kind: "select" | "col" | "row" | "point" | "fill" }
  | { kind: "colEdge" | "rowEdge"; at: number; from: number; size: number; now: number };
let drag: Drag | null = null;
let mouse = { x: 0, y: 0, ctrl: false };

const spot = (e: MouseEvent): { x: number; y: number; ctrl: boolean } => {
  const box = grid.getBoundingClientRect();
  return { x: e.clientX - box.left, y: e.clientY - box.top, ctrl: e.ctrlKey };
};

const col = (c: number, to = c): Rect => ({ r1: 0, r2: ROWS - 1, c1: Math.min(c, to), c2: Math.max(c, to) });
const row = (r: number, to = r): Rect => ({ c1: 0, c2: COLS - 1, r1: Math.min(r, to), r2: Math.max(r, to) });
const top = (): number => view.rows.at(view.y + view.rows.pos(view.sheet.frozen.r)), left = (): number => view.cols.at(view.x + view.cols.pos(view.sheet.frozen.c));

function press(x: number, y: number, e: MouseEvent): void {
  const hit = view.hit(x, y);
  const { r, c, zone } = hit;
  settleTab();
  if (zone === "filter") return void setTimeout(() => pickValues(c), 0); // この mousedown でメニューが閉じた後に出す
  if (zone === "fill") drag = { kind: "fill" };
  else if (zone === "colEdge") drag = { kind: "colEdge", at: c, from: x, size: view.cols.size(c), now: view.cols.size(c) };
  else if (zone === "rowEdge") drag = { kind: "rowEdge", at: r, from: y, size: view.rows.size(r), now: view.rows.size(r) };
  else if (zone === "corner") selectAll();
  else if (zone === "col") {
    selectRect(e.shiftKey ? col(view.state.c, c) : col(c), e.shiftKey ? view.state.r : top(), e.shiftKey ? view.state.c : c, e.ctrlKey);
    drag = { kind: "col" };
  } else if (zone === "row") {
    selectRect(e.shiftKey ? row(view.state.r, r) : row(r), e.shiftKey ? view.state.r : r, e.shiftKey ? view.state.c : left(), e.ctrlKey);
    drag = { kind: "row" };
  } else {
    if (e.shiftKey) extend(r, c);
    else select(r, c, e.ctrlKey);
    drag = { kind: "select" };
  }
}

grid.addEventListener("mousedown", (e: MouseEvent) => {
  if (e.target === editor.area || busy.count) return;
  e.preventDefault();
  if (menu.owner !== "") closeMenu();
  mouse = spot(e);
  if (e.button !== 0) return;
  if (editor.active && editor.pointing) {
    const { r, c, zone } = view.hit(mouse.x, mouse.y);
    if (zone === "corner" || zone === "colEdge" || zone === "rowEdge") return;
    const from = e.shiftKey ? editor.anchor : { r, c };
    editor.point(zone === "col" ? col(from.c, c) : zone === "row" ? row(from.r, r) : pointed(from.r, from.c, r, c), from.r, from.c, r, c);
    drag = { kind: "point" };
    return;
  }
  if (editor.active === null) {
    editor.focus();
    return press(mouse.x, mouse.y, e);
  }
  const { x, y } = mouse;
  void editor.commit().then(done => {
    if (done) press(x, y, e);
  });
});

function pointed(r: number, c: number, toR: number, toC: number): Rect {
  const a = view.sheet.mergeAt(r, c) ?? { r1: r, c1: c, r2: r, c2: c };
  if (r === toR && c === toC) return { r1: a.r1, c1: a.c1, r2: a.r1, c2: a.c1 };
  return { r1: Math.min(r, toR), c1: Math.min(c, toC), r2: Math.max(r, toR), c2: Math.max(c, toC) };
}

// つまみで伸ばす先
function filling(r: number, c: number): Rect {
  const rect = view.state.areas[0];
  const below = r - rect.r2, above = rect.r1 - r, right = c - rect.c2, before = rect.c1 - c;
  const most = Math.max(below, above, right, before);
  if (most <= 0) {
    // 範囲の中へ戻したら、縮める
    return rect.r2 - r >= rect.c2 - c ? { ...rect, r2: r } : { ...rect, c2: c };
  }
  if (most === below) return { ...rect, r2: r };
  if (most === above) return { ...rect, r1: r };
  return most === right ? { ...rect, c2: c } : { ...rect, c1: c };
}

function follow(): void {
  if (drag === null) return;
  const { sheet } = view;
  if (drag.kind === "colEdge" || drag.kind === "rowEdge") {
    drag.now = Math.max(0, Math.min(drag.kind === "colEdge" ? 1800 : 546, drag.size + (drag.kind === "colEdge" ? mouse.x : mouse.y) - drag.from));
    const line = drag.kind === "colEdge" ? col(drag.at) : row(drag.at);
    view.marks = [{ rect: line, cls: "fill" }];
    if (drag.kind === "colEdge") sheet.widths.get(drag.at) !== drag.now && preview(drag);
    else preview(drag);
    return;
  }
  // 見えている範囲の端までを指す
  const x = Math.max(view.side, Math.min(view.width - 1, mouse.x)), y = Math.max(20, Math.min(view.height - 1, mouse.y));
  const { r, c } = view.hit(x, y);
  if (drag.kind === "select") extend(r, c);
  else if (drag.kind === "col") extend(view.state.r, c);
  else if (drag.kind === "row") extend(r, view.state.c);
  else if (drag.kind === "fill") {
    view.marks = [{ rect: filling(r, c), cls: "fill" }];
    view.queue();
  } else {
    const from = editor.anchor;
    if (from.toR !== r || from.toC !== c) editor.point(pointed(from.r, from.c, r, c), from.r, from.c, r, c);
  }
}

// 離すまでの間、行か列の大きさを仮に変えて見せる
function preview(edge: Extract<Drag, { at: number }>): void {
  const { sheet } = view;
  if (edge.kind === "colEdge") {
    const own = sheet.widths;
    sheet.widths = new Map(own).set(edge.at, edge.now);
    view.layout();
    sheet.widths = own;
  } else {
    const own = sheet.heights;
    sheet.heights = new Map(own).set(edge.at, { h: edge.now, fixed: true });
    view.layout();
    sheet.heights = own;
  }
}

const CURSORS: Record<string, string> = { colEdge: "col-resize", rowEdge: "row-resize", fill: "crosshair" };
document.addEventListener("mousemove", (e: MouseEvent) => {
  mouse = spot(e);
  if (drag) follow();
  else if (e.target !== editor.area && inside({ r1: 0, c1: 0, r2: view.height, c2: view.width }, mouse.y, mouse.x)) grid.style.cursor = CURSORS[view.hit(mouse.x, mouse.y).zone] ?? "";
});

document.addEventListener("mouseup", () => {
  const done = drag;
  drag = null;
  if (done === null) return;
  if (done.kind === "fill") {
    const mark = view.marks.find(({ cls }) => cls === "fill");
    const source = view.state.areas[0];
    if (mark && !(contains(mark.rect, source) && contains(source, mark.rect))) dragFill(source, mark.rect, mouse.ctrl);
  } else if (done.kind === "colEdge" || done.kind === "rowEdge") {
    const line = done.kind === "rowEdge";
    if (done.now === 0) {
      view.layout();
      const { state } = view;
      view.state = { ...state, areas: [line ? row(done.at) : col(done.at)] };
      hide(line, true);
      view.state = state;
    } else if (done.now !== done.size) resize(line, done.at, done.now);
  } else return;
  refresh();
});

// 表の外へドラッグしている間、スクロールする
setInterval(() => {
  if (drag === null || drag.kind === "colEdge" || drag.kind === "rowEdge") return;
  const { frozen } = view.sheet;
  const over = (at: number, from: number, to: number): number => (at < from ? at - from : at > to ? at - to : 0);
  const dx = drag.kind === "row" ? 0 : over(mouse.x, frozen.c && mouse.x > view.side ? 0 : view.side, view.width), dy = drag.kind === "col" ? 0 : over(mouse.y, frozen.r && mouse.y > 20 ? 0 : 20, view.height);
  if (dx === 0 && dy === 0) return;
  view.scrollTo(view.x + dx, view.y + dy);
  follow();
}, 50);

grid.addEventListener("dblclick", (e: MouseEvent) => {
  if (e.target === editor.area || busy.count || editor.active) return;
  const { x, y } = spot(e);
  const { zone, r, c } = view.hit(x, y);
  drag = null;
  if (zone === "cell") editor.begin(content(), false);
  else if (zone === "colEdge") autofit(false, c);
  else if (zone === "rowEdge") autofit(true, r);
  else if (zone === "fill") dragDown();
});

grid.addEventListener("wheel", (e: WheelEvent) => {
  e.preventDefault();
  if (e.shiftKey) view.scrollTo(view.x + e.deltaY, view.y);
  else view.scrollTo(view.x + e.deltaX, view.y + e.deltaY);
});

function cellMenu(x: number, y: number): void {
  const rows = wholeRows(current()), cols = wholeCols(current());
  const lines: MenuItem[] = rows && cols ? [] : rows ? [...lineItems(true), "-", ...hideItems(true)] : cols ? [...lineItems(false), "-", ...hideItems(false)] : [
    item("insertDown", () => shiftCells(true, true)), item("insertRight", () => shiftCells(false, true)), item("deleteUp", () => shiftCells(true, false)), item("deleteLeft", () => shiftCells(false, false)), "-",
    ...lineItems(true), ...lineItems(false),
  ];
  showMenu(x, y, [...copyItems(), "-", ...lines, ...(lines.length ? ["-" as const] : []), item("clear", () => clear(), { key: "Del" }), item("clearFormat", () => clear(true))], "cells");
}
grid.addEventListener("contextmenu", (e: MouseEvent) => {
  e.preventDefault();
  if (busy.count || editor.active) return;
  const { x, y } = spot(e);
  const { zone, r, c } = view.hit(x, y);
  if (zone === "corner") selectAll();
  else if (zone === "col" || zone === "colEdge") view.state.areas.some(a => wholeCols(a) && c >= a.c1 && c <= a.c2) || selectRect(col(c), top(), c);
  else if (zone === "row" || zone === "rowEdge") view.state.areas.some(a => wholeRows(a) && r >= a.r1 && r <= a.r2) || selectRect(row(r), r, left());
  else if (!view.covers(r, c)) select(r, c);
  cellMenu(e.clientX, e.clientY);
});

// ---- キー ----
const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

// どこにいても効くもの
function commandKey(e: KeyboardEvent): (() => unknown) | null {
  if (!e.ctrlKey || e.altKey) return null;
  switch (e.key.toLowerCase()) {
    case "s": return e.shiftKey ? saveAs : save;
    case "o": return openBook;
    case "n": return newBook;
    case "f": return () => openFind("find-text");
    case "h": return () => openFind("to-text");
  }
  return null;
}

// 編集中のキー。使ったら true
function editKey(e: KeyboardEvent): boolean {
  const { key, ctrlKey, shiftKey, altKey } = e;
  if (!ctrlKey && !altKey && !shiftKey && editor.suggestKey(key)) return true;
  if (key === "Enter") {
    if (altKey) editor.insert("\n");
    else {
      void editor.commit(ctrlKey).then(done => {
        if (done && !ctrlKey) advance(shiftKey ? -1 : 1, 0);
      });
    }
    return true;
  }
  if (key === "Tab") {
    void editor.commit().then(done => {
      if (done) advance(0, shiftKey ? -1 : 1);
    });
    return true;
  }
  if (key === "Escape") editor.cancel();
  else if (key === "F4") editor.toggleFixed();
  else if (key === "F2") editor.typing = !editor.typing;
  else if (ctrlKey && (key === ";" || key === ":")) stamp(key === ":");
  else {
    const arrow = ARROWS[key];
    if (!arrow || !editor.typing || altKey) return false;
    if (editor.pointing) {
      const at = editor.anchor;
      const to = next(at.toR, at.toC, arrow[0], arrow[1], ctrlKey);
      const [r, c] = shiftKey ? [at.r, at.c] : [to.r, to.c];
      editor.point(pointed(r, c, to.r, to.c), r, c, to.r, to.c);
      view.reveal(to.r, to.c);
    } else {
      void editor.commit().then(done => {
        if (done) walk(arrow[0], arrow[1], false, ctrlKey);
      });
    }
  }
  return true;
}

const CTRL: Record<string, () => unknown> = {
  z: undo, y: redo, c: () => copyCells(false), x: () => copyCells(true), v: () => pasteCells("all"), a: selectAll,
  b: () => toggle("bold"), i: () => toggle("italic"), u: () => toggle("under"), "5": () => toggle("strike"), "1": customFormat,
  d: () => fillFrom(true), r: () => fillFrom(false), ";": () => stamp(false), ":": () => stamp(true),
  "+": () => lines(true), "-": () => lines(false),
  Home: () => jump(view.sheet.frozen.r, view.sheet.frozen.c, false), End: () => jump(Math.max(0, view.sheet.extent.r), Math.max(0, view.sheet.extent.c), false),
  PageDown: () => stepSheet(1), PageUp: () => stepSheet(-1),
};
const CTRL_SHIFT: Record<string, () => unknown> = {
  z: redo, v: () => pasteCells("values"), l: toggleFilter, "+": () => lines(true), ":": () => stamp(true),
  Home: () => jump(view.sheet.frozen.r, view.sheet.frozen.c, true), End: () => jump(Math.max(0, view.sheet.extent.r), Math.max(0, view.sheet.extent.c), true),
};

function jump(r: number, c: number, far: boolean): void {
  if (far) extend(r, c);
  else select(r, c);
  view.reveal(r, c);
}

function lines(insert: boolean): unknown {
  const whole = wholeRows(current()) ? true : wholeCols(current()) ? false : null;
  if (whole === null) return shiftCells(true, insert);
  return insert ? insertLines(whole) : deleteLines(whole);
}

// 編集していないときのキー
function gridKey(e: KeyboardEvent): boolean {
  const { key, ctrlKey, shiftKey, altKey } = e;
  const { r } = view.state;
  const arrow = ARROWS[key];
  if (altKey) {
    if (key === "=") total("SUM");
    else if (key === "PageDown" || key === "PageUp") page(0, key === "PageDown" ? 1 : -1, shiftKey);
    else return false;
    return true;
  }
  if (arrow) {
    settleTab();
    walk(arrow[0], arrow[1], shiftKey, ctrlKey);
    return true;
  }
  if (ctrlKey) {
    if (key === " ") selectRect(col(current().c1, current().c2), view.state.r, view.state.c);
    else {
      const name = key.length === 1 ? key.toLowerCase() : key;
      const run = (shiftKey ? CTRL_SHIFT : CTRL)[name];
      if (!run) return false;
      void run();
    }
    return true;
  }
  if (key === "Enter") advance(shiftKey ? -1 : 1, 0);
  else if (key === "Tab") advance(0, shiftKey ? -1 : 1);
  else if (key === "Home") jump(r, view.sheet.frozen.c, shiftKey);
  else if (key === "PageDown" || key === "PageUp") page(key === "PageDown" ? 1 : -1, 0, shiftKey);
  else if (key === "Delete") clear();
  else if (key === "F2") editor.begin(content(), false);
  else if (key === "F9") recalculate();
  else if (key === "F11" && shiftKey) addSheet();
  else if (key === "ContextMenu" || key === "F10" && shiftKey) {
    const box = view.place(current()), at = grid.getBoundingClientRect();
    cellMenu(at.left + Math.min(box.x + 20, view.width), at.top + Math.min(box.y + 20, view.height));
  } else if (key === "Escape") {
    clip.marked = false;
    clip.copied = null;
    refresh();
  } else if (key === " " && shiftKey) selectRect(row(current().r1, current().r2), view.state.r, view.state.c);
  else if (key === "Backspace") editor.begin("", true);
  else {
    // 打った文字は、このあと入力欄に入る
    if (key.length === 1 || key === "Process") editor.begin("", true);
    return false;
  }
  return true;
}

document.addEventListener("keydown", (e: KeyboardEvent) => {
  if (choosing()) return fileKey(e.key);
  if (busy.count) return;
  if (menuKey(e.key)) {
    if (menu.owner === "") editor.focus();
    return e.preventDefault();
  }
  if (menu.owner !== "") return;
  const at = document.activeElement;
  const typing = at === editor.area || at === editor.bar || at === document.body || at === null;
  if (editor.active && (e.isComposing || e.key === "Process")) return;
  const run = commandKey(e);
  if (run) {
    e.preventDefault();
    return then(run)();
  }
  if (!typing) {
    if (e.key !== "Escape") return;
    if ($("find").contains(at)) closeFind();
    else editor.focus();
    return refresh();
  }
  if (editor.active ? editKey(e) : gridKey(e)) e.preventDefault();
});

editor.bar.title = t("formulaBar");
editor.bar.addEventListener("focus", () => {
  if (editor.active === null && !busy.count) editor.begin(content(), false, true);
});

busy.closed = (): void => {
  if (editor.active === null) editor.focus();
};

// 閉じるボタン。変更があれば聞いてから閉じる
window.addEventListener("beforeunload", (e: Event) => {
  if (!dirty() && editor.active === null) return;
  e.preventDefault();
  if (!busy.count) void exit();
});
window.addEventListener("resize", () => view.measure());

document.title = t("title");
await blank();
view.measure();
editor.focus();
if (os.argument !== null) await load(os.argument);
