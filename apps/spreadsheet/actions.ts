// メニューとツールバーから呼ぶ、選んだ範囲への操作
import { book, cellOf, clip, current, edit, editor, parts, putFormula, refresh, select, selectRect, show, single, view, wholeCols, wholeRows } from "./app.ts";
import { Sheet, type Style } from "./book.ts";
import { contentOf } from "./editor.ts";
import { isDate, show as shown } from "./format.ts";
import { applyFilter, copy, fill, fitRows, hasHeader, isTotal, matches, paste, pasteText, region, replaced, sort, used, type PasteMode, type Query } from "./ops.ts";
import { COLS, contains, overlaps, rectName, ROWS, type Rect } from "./refs.ts";
import { ask, message, os, t } from "./ui.ts";
import { nowSerial } from "./values.ts";

const areas = (): Rect[] => view.state.areas;
export const activeStyle = (): Style => book.styles[view.sheet.styleAt(view.state.r, view.state.c)];

// ---- 書式 ----
export function format(change: Partial<Style>): void {
  const { sheet } = view;
  const keys = Object.keys(change) as (keyof Style)[];
  edit(() => {
    for (const area of areas()) {
      for (const part of parts(sheet, area)) {
        book.format(sheet, part, _ => change);
        if (keys.some(key => key === "size" || key === "wrap" || key === "bold" || key === "format")) fitRows(book, sheet, part.r1, Math.min(part.r2, sheet.extent.r));
      }
    }
  });
}

export function toggle(key: "bold" | "italic" | "under" | "strike" | "wrap"): void {
  format({ [key]: !activeStyle()[key] });
}

export type Border = "all" | "outer" | "thick" | "none" | "top" | "bottom" | "left" | "right";

export function border(kind: Border): void {
  const { sheet } = view;
  const thin = "thin #000000", pen = kind === "thick" ? "medium #000000" : thin;
  edit(() => {
    for (const area of areas()) {
      const whole = wholeCols(area) || wholeRows(area);
      for (const part of whole ? [used(sheet, area)] : parts(sheet, area)) {
        const outer = kind === "outer" || kind === "thick";
        book.format(sheet, part, (_style, r, c): Partial<Style> => {
          if (kind === "all") return { left: thin, right: thin, top: thin, bottom: thin };
          if (kind === "none") return { left: "", right: "", top: "", bottom: "" };
          const out: Partial<Style> = {};
          if (r === part.r1 && (outer || kind === "top")) out.top = pen;
          if (r === part.r2 && (outer || kind === "bottom")) out.bottom = pen;
          if (c === part.c1 && (outer || kind === "left")) out.left = pen;
          if (c === part.c2 && (outer || kind === "right")) out.right = pen;
          return out;
        });
        // 隣のセルが持つ、同じ辺の罫線を揃える
        const side = (rect: Rect, key: "left" | "right" | "top" | "bottom"): void => {
          if (rect.r1 < 0 || rect.c1 < 0 || rect.r2 >= ROWS || rect.c2 >= COLS) return;
          for (const [r, c, cell] of [...sheet.cells(rect)]) if (book.styles[cell.s][key]) book.set(sheet, r, c, { ...cell, s: book.restyle(cell.s, { [key]: "" }) });
        };
        const every = kind === "all" || kind === "none" || outer;
        if (every || kind === "top") side({ ...part, r1: part.r1 - 1, r2: part.r1 - 1 }, "bottom");
        if (every || kind === "bottom") side({ ...part, r1: part.r2 + 1, r2: part.r2 + 1 }, "top");
        if (every || kind === "left") side({ ...part, c1: part.c1 - 1, c2: part.c1 - 1 }, "right");
        if (every || kind === "right") side({ ...part, c1: part.c2 + 1, c2: part.c2 + 1 }, "left");
      }
    }
  });
}

// 小数点以下の桁を増減する
export function decimals(by: number): void {
  const { sheet, state } = view;
  let code = activeStyle().format;
  if (code === "") {
    const value = sheet.get(state.r, state.c)?.v;
    const places = typeof value === "number" ? /\.(\d+)$/.exec(shown(value, "").text)?.[1].length ?? 0 : 0;
    code = places ? `0.${"0".repeat(places)}` : "0";
  }
  if (isDate(code) || code === "@") return;
  const next = code.split(";").map(section => section.replace(/("[^"]*"|\\.)|([0#?])(?:\.([0#?]+))?(?![0#?,.])/, (all, text: string | undefined, digit: string, places = "") => {
    if (text !== undefined) return all;
    const count = Math.max(0, Math.min(15, places.length + by));
    return digit + (count ? `.${places.slice(0, count).padEnd(count, "0")}` : "");
  })).join(";");
  format({ format: next });
}

const money = os.language === "ja" ? "¥#,##0" : "$#,##0.00";
export const FORMATS: [string, string][] = [
  ["general", ""], ["number", "#,##0"], ["fixed", "#,##0.00"], ["money", money], ["percent", "0%"],
  ["date", "yyyy/m/d"], ["longDate", os.language === "ja" ? 'yyyy"年"m"月"d"日"' : "mmmm d, yyyy"], ["era", 'ggge"年"m"月"d"日"'],
  ["time", "h:mm"], ["dateTime", "yyyy/m/d h:mm"], ["elapsed", "[h]:mm"], ["text", "@"],
];

export async function customFormat(): Promise<void> {
  const code = await ask(t("customFormat"), t("formatCode"), activeStyle().format || "General");
  if (code !== null) format({ format: /^(general|g\/標準)?$/i.test(code.trim()) ? "" : code.trim() });
}

export async function merge(): Promise<void> {
  const { sheet } = view;
  const list = areas().map(area => used(sheet, area).r2 < area.r2 && (wholeCols(area) || wholeRows(area)) ? used(sheet, area) : area);
  if (sheet.merges.some(m => list.some(area => overlaps(area, m)))) {
    edit(() => book.put(sheet, "merges", sheet.merges.filter(m => !list.some(area => overlaps(area, m)))));
    return;
  }
  const targets = list.filter(area => !(area.r1 === area.r2 && area.c1 === area.c2));
  if (targets.length === 0) return;
  const kept = targets.map(area => [...sheet.cells(area)].filter(([, , cell]) => cell.v !== null));
  if (kept.some(cells => cells.length > 1) && await message(t("mergeLoss"), [{ label: t("ok"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return;
  edit(() => {
    targets.forEach((area, i) => {
      const cell = kept[i][0]?.[2];
      for (const [r, c] of kept[i]) if (r !== area.r1 || c !== area.c1) book.value(sheet, r, c, null);
      if (cell) book.set(sheet, area.r1, area.c1, cell);
      book.format(sheet, { r1: area.r1, c1: area.c1, r2: area.r1, c2: area.c1 }, _ => ({ h: "center", v: "middle" }));
    });
    book.put(sheet, "merges", [...sheet.merges, ...targets]);
  });
  const { r1, c1 } = targets[targets.length - 1];
  if (areas().length === 1) select(r1, c1);
}

// ---- 中身 ----
export function clear(all = false): void {
  const { sheet } = view;
  edit(() => {
    for (const area of areas()) for (const part of parts(sheet, area)) all ? book.format(sheet, part, _ => book.styles[0]) : book.clear(sheet, part, false);
  });
}

export function fillFrom(down: boolean): void {
  const { sheet } = view;
  edit(() => {
    for (const area of areas()) {
      let rect = parts(sheet, area).reduce((a, b) => ({ ...a, r2: b.r2 }));
      // 1 つだけなら、隣から写す
      if (down && rect.r1 === rect.r2 && rect.r1 > 0) rect = { ...rect, r1: rect.r1 - 1 };
      if (!down && rect.c1 === rect.c2 && rect.c1 > 0) rect = { ...rect, c1: rect.c1 - 1 };
      fill(book, sheet, down ? { ...rect, r2: rect.r1 } : { ...rect, c2: rect.c1 }, rect, true);
    }
  });
}

// 端のつまみで伸ばす。縮めたときは、外れた所を消す
export function drag(source: Rect, target: Rect, step: boolean): void {
  const { sheet } = view;
  edit(() => {
    if (contains(source, target)) {
      if (target.r2 < source.r2) book.clear(sheet, { ...source, r1: target.r2 + 1 }, false);
      else if (target.c2 < source.c2) book.clear(sheet, { ...source, c1: target.c2 + 1 }, false);
      return;
    }
    fill(book, sheet, source, target, false, step);
    fitRows(book, sheet, target.r1, target.r2);
  });
  selectRect(target, view.state.r, view.state.c);
}

// つまみのダブルクリック。隣の列のデータの終わりまで伸ばす
export function dragDown(): void {
  const { sheet } = view;
  const rect = current();
  let end = rect.r2;
  for (const c of [rect.c1 - 1, rect.c2 + 1]) {
    if (c < 0 || c >= COLS || end > rect.r2) continue;
    while ((sheet.get(end + 1, c)?.v ?? null) !== null) end++;
  }
  if (end > rect.r2) drag(rect, { ...rect, r2: end }, false);
}

export const FUNCTIONS = ["SUM", "AVERAGE", "COUNT", "MAX", "MIN"] as const;

export function total(name: string): void {
  const { sheet, state } = view;
  const numeric = (r: number, c: number): boolean => typeof sheet.get(r, c)?.v === "number";
  const area = current();
  if (!single(area) && areas().length === 1) {
    // 選んだ範囲の下に、列ごとに入れる。最後の行が空なら、そこに入れる
    const rect = used(sheet, area);
    const empty = area.r2 > rect.r2 || rect.r2 > rect.r1 && Array.from({ length: rect.c2 - rect.c1 + 1 }, (_, i) => sheet.get(rect.r2, rect.c1 + i)?.v ?? null).every(v => v === null);
    const across = rect.r1 === rect.r2;
    const last = empty && area.r2 === rect.r2 ? rect.r2 - 1 : rect.r2;
    if (across ? rect.c2 + 1 >= COLS : last + 1 >= ROWS) return;
    edit(() => {
      if (across) {
        const f = `${name}(${rectName(rect)})`;
        book.set(sheet, rect.r1, rect.c2 + 1, cellOf(sheet, rect.r1, rect.c2 + 1, `=${f}`) ?? undefined);
      } else {
        for (let c = rect.c1; c <= rect.c2; c++) {
          if (!Array.from({ length: Math.min(last - rect.r1 + 1, 1000) }, (_, i) => rect.r1 + i).some(r => numeric(r, c))) continue;
          book.set(sheet, last + 1, c, cellOf(sheet, last + 1, c, `=${name}(${rectName({ r1: rect.r1, c1: c, r2: last, c2: c })})`) ?? undefined);
        }
      }
    });
    return;
  }
  // 上か左に続いている数を合計する
  const { r, c } = state;
  let from = r, left = c;
  if (r > 0 && numeric(r - 1, c)) while (from > 0 && numeric(from - 1, c)) from--;
  else if (c > 0 && numeric(r, c - 1)) while (left > 0 && numeric(r, left - 1)) left--;
  const text = from < r ? rectName({ r1: from, c1: c, r2: r - 1, c2: c }) : left < c ? rectName({ r1: r, c1: left, r2: r, c2: c - 1 }) : "";
  editor.begin(`=${name}(${text})`, true);
  if (text === "") editor.area.setSelectionRange(name.length + 2, name.length + 2);
}

export function stamp(time: boolean): void {
  const text = shown(nowSerial(), time ? "h:mm" : "yyyy/m/d").text;
  if (editor.active) editor.insert(text);
  else editor.begin(text, true);
}

// ---- 行と列 ----
const cuts = (rect: Rect): boolean => view.sheet.merges.some(m => overlaps(m, rect) && !contains(rect, m));

// 選んでいる行か列の、重なりのない範囲。後ろから順
function spans(row: boolean): [number, number][] {
  const out: [number, number][] = [];
  for (const [from, to] of areas().map((a): [number, number] => (row ? [a.r1, a.r2] : [a.c1, a.c2])).sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out.reverse();
}

export async function insertLines(row: boolean): Promise<void> {
  const { sheet } = view;
  const list = spans(row);
  const count = list.reduce((n, [from, to]) => n + to - from + 1, 0);
  const { r, c } = sheet.extent;
  if ((row ? r : c) + count >= (row ? ROWS : COLS)) return void await message(t("outside"));
  edit(() => {
    for (const [from, to] of list) book.shift(sheet, row ? "row" : "col", from, to - from + 1);
  });
}

export function deleteLines(row: boolean): void {
  const { sheet } = view;
  edit(() => {
    for (const [from, to] of spans(row)) book.shift(sheet, row ? "row" : "col", from, from - to - 1);
  });
  const [from] = spans(row)[0];
  if (areas().length > 1) row ? selectRect({ r1: from, c1: 0, r2: from, c2: COLS - 1 }, from, view.state.c) : selectRect({ r1: 0, c1: from, r2: ROWS - 1, c2: from }, view.state.r, from);
}

// 選んだ範囲だけに、セルを挿入するか削除する
export async function shiftCells(down: boolean, insert: boolean): Promise<void> {
  const { sheet } = view;
  const area = current();
  const rows = area.r2 - area.r1 + 1, cols = area.c2 - area.c1 + 1;
  const { r, c } = sheet.extent;
  const from = insert ? area : down ? { ...area, r1: area.r2 + 1 } : { ...area, c1: area.c2 + 1 };
  const rest = down ? { ...from, r2: Math.max(r, area.r2) } : { ...from, c2: Math.max(c, area.c2) };
  const whole = down ? { ...area, r2: ROWS - 1 } : { ...area, c2: COLS - 1 };
  if (insert && (down ? rest.r2 + rows >= ROWS : rest.c2 + cols >= COLS)) return void await message(t("outside"));
  if (cuts(whole) || insert && cuts(area)) return void await message(t("mergedCells"));
  edit(() => {
    if (!insert) book.clear(sheet, area, true);
    const sign = insert ? 1 : -1;
    if (down ? rest.r1 <= rest.r2 : rest.c1 <= rest.c2) book.move(sheet, rest, sheet, rest.r1 + (down ? rows * sign : 0), rest.c1 + (down ? 0 : cols * sign));
  });
}

export function hide(row: boolean, on: boolean): void {
  const { sheet } = view;
  edit(() => {
    const next = new Set(row ? sheet.hiddenRows : sheet.hiddenCols);
    for (const [from, to] of spans(row)) {
      if (on) for (let i = from; i <= to; i++) next.add(i);
      else for (const i of [...next]) if (i >= from - 1 && i <= to + 1) next.delete(i);
    }
    book.put(sheet, row ? "hiddenRows" : "hiddenCols", next);
  });
}

// 見出しで選んだ行か列の大きさを、まとめて変える
export function resize(row: boolean, at: number, size: number): void {
  const { sheet } = view;
  const list = areas().filter(row ? wholeRows : wholeCols).map((a): [number, number] => (row ? [a.r1, a.r2] : [a.c1, a.c2]));
  const all = list.some(([from, to]) => at >= from && at <= to) ? list : [[at, at]];
  edit(() => {
    const limit = row ? Math.max(at, sheet.extent.r, 1000) : COLS;
    if (row) {
      const heights = new Map(sheet.heights);
      for (const [from, to] of all) for (let i = from; i <= Math.min(to, limit); i++) heights.set(i, { h: size, fixed: true });
      book.put(sheet, "heights", heights);
    } else {
      const widths = new Map(sheet.widths);
      for (const [from, to] of all) for (let i = from; i <= to; i++) widths.set(i, size);
      book.put(sheet, "widths", widths);
      fitRows(book, sheet, 0, sheet.extent.r);
    }
  });
}

export function autofit(row: boolean, at: number): void {
  const { sheet } = view;
  const list = areas().filter(row ? wholeRows : wholeCols).map((a): [number, number] => (row ? [a.r1, a.r2] : [a.c1, a.c2]));
  const all = list.some(([from, to]) => at >= from && at <= to) ? list : [[at, at]];
  edit(() => {
    if (row) {
      for (const [from, to] of all) fitRows(book, sheet, from, Math.min(to, Math.max(from, sheet.extent.r)), true);
      return;
    }
    const widths = new Map(sheet.widths);
    for (const [from, to] of all) for (let c = from; c <= Math.min(to, Math.max(from, sheet.extent.c)); c++) widths.set(c, Math.max(20, view.fitWidth(c)));
    book.put(sheet, "widths", widths);
    fitRows(book, sheet, 0, sheet.extent.r);
  });
}

export function freeze(r: number, c: number): void {
  edit(() => book.put(view.sheet, "frozen", { r, c }));
  view.scrollTo(0, 0);
}

// ---- コピーと貼り付け ----
const plainText = (text: string): string => text.replace(/\r/g, "");

export async function copyCells(cut: boolean): Promise<void> {
  if (areas().length > 1) return void await message(t("manyAreas"));
  const area = current();
  if (cut && cuts(area)) return void await message(t("mergedCells"));
  const copied = copy(book, view.sheet, area);
  Object.assign(clip, { copied, cut, text: plainText(copied.text), marked: true });
  refresh();
  try {
    await navigator.clipboard.writeText(copied.text);
  } catch {
    // 大きすぎてクリップボードに入らない。アプリの中では貼り付けられる
    clip.text = plainText(await navigator.clipboard.readText().catch(() => ""));
  }
}

export async function pasteCells(mode: PasteMode): Promise<void> {
  const { sheet } = view;
  const text = await navigator.clipboard.readText().catch(() => "");
  const { copied, cut } = clip;
  const own = copied !== null && plainText(text) === clip.text;
  if (!own && (text === "" || mode === "formats")) return;
  const area = current();
  if (areas().length > 1) return void await message(t("manyAreas"));
  const height = own ? copied.rows.length : 1, width = own ? copied.rect.c2 - copied.rect.c1 + 1 : 1;
  if (cuts({ ...area, r2: Math.max(area.r2, area.r1 + height - 1), c2: Math.max(area.c2, area.c1 + width - 1) })) return void await message(t("mergedCells"));
  let done: Rect | null = null;
  edit(() => {
    if (own && cut) {
      const { rect } = copied;
      if (area.r1 + rect.r2 - rect.r1 >= ROWS || area.c1 + rect.c2 - rect.c1 >= COLS) return;
      done = { r1: area.r1, c1: area.c1, r2: area.r1 + rect.r2 - rect.r1, c2: area.c1 + rect.c2 - rect.c1 };
      book.move(copied.sheet, rect, sheet, area.r1, area.c1);
    } else done = own ? paste(book, sheet, copied, single(area) ? { ...area, r2: area.r1, c2: area.c1 } : area, mode) : pasteText(book, sheet, area.r1, area.c1, text);
    if (done) fitRows(book, sheet, (done as Rect).r1, (done as Rect).r2);
  });
  if (done === null) return void await message(t("outside"));
  const { r1, c1 } = done as Rect;
  selectRect(done, r1, c1);
}

// ---- 並べ替えと絞り込み ----
function table(): Rect {
  const { sheet, state } = view;
  const area = current();
  if (!single(area)) return used(sheet, area);
  const rect = region(sheet, state.r, state.c);
  while (rect.r2 > rect.r1 + 1 && isTotal(sheet, rect.r2, rect)) rect.r2--;
  return rect;
}

export async function sortBy(down: boolean, col = view.state.c): Promise<void> {
  const { sheet } = view;
  const { filter } = sheet;
  const own = filter !== null && col >= filter.c1 && col <= filter.c2 && (single(current()) || contains(filter, current()));
  const rect = own ? { r1: filter.r1, c1: filter.c1, r2: Math.min(filter.r2, Math.max(filter.r1, sheet.extent.r)), c2: filter.c2 } : table();
  const body = own || hasHeader(book, sheet, rect) ? { ...rect, r1: rect.r1 + 1 } : rect;
  if (body.r1 > body.r2) return;
  if (sheet.merges.some(m => overlaps(m, body))) return void await message(t("mergedCells"));
  edit(() => {
    sort(book, sheet, body, col, down);
    fitRows(book, sheet, body.r1, body.r2);
  });
}

export function toggleFilter(): void {
  const { sheet } = view;
  const { filter } = sheet;
  edit(() => applyFilter(book, sheet, filter ? null : { ...table(), shown: new Map() }));
}

export function setFilter(c: number, shown: Set<string> | null): void {
  const { sheet } = view;
  const { filter } = sheet;
  if (filter === null) return;
  const next = new Map(filter.shown);
  if (shown) next.set(c, shown);
  else next.delete(c);
  edit(() => applyFilter(book, sheet, { ...filter, shown: next }));
}

export function refilter(): void {
  const { sheet } = view;
  edit(() => applyFilter(book, sheet, sheet.filter));
}

// ---- 検索と置換 ----
function* order(step: number): Generator<[number, number]> {
  const { sheet, state } = view;
  const all = [...sheet.cells({ r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 })].filter(([r, c]) => !sheet.rowHidden(r) && !sheet.hiddenCols.has(c)).map(([r, c]): [number, number] => [r, c]);
  if (step < 0) all.reverse();
  const after = ([r, c]: [number, number]): boolean => (r === state.r ? (c - state.c) * step > 0 : (r - state.r) * step > 0);
  const at = all.findIndex(after);
  if (at >= 0) yield* all.slice(at);
  yield* at < 0 ? all : all.slice(0, at);
}

const hit = (r: number, c: number, query: Query): boolean => {
  const cell = view.sheet.get(r, c);
  return cell !== undefined && matches(book, cell, contentOf(book, cell), query);
};

export async function find(query: Query, step: number): Promise<void> {
  if (query.text === "") return;
  for (const [r, c] of order(step)) {
    if (!hit(r, c, query)) continue;
    select(r, c);
    view.reveal(r, c);
    return;
  }
  await message(t("notFound", { text: query.text }));
}

// 置き換えたセル。変わらないか、読めない数式になるなら null
function swapped(sheet: Sheet, r: number, c: number, query: Query, to: string): ReturnType<typeof cellOf> {
  const old = contentOf(book, sheet.get(r, c));
  const text = replaced(old, query, to);
  return text === old ? null : cellOf(sheet, r, c, text);
}

export async function replaceOne(query: Query, to: string): Promise<void> {
  const { sheet, state } = view;
  if (query.text === "") return;
  if (hit(state.r, state.c, query)) {
    const cell = swapped(sheet, state.r, state.c, query, to);
    if (cell !== null && !edit(() => (cell?.f === undefined ? book.set(sheet, state.r, state.c, cell) : putFormula(sheet, state.r, state.c, cell)))) return;
  }
  await find(query, 1);
}

export async function replaceAll(query: Query, to: string): Promise<void> {
  const { sheet } = view;
  if (query.text === "") return;
  let count = 0;
  const area = current();
  const done = edit(() => {
    for (const [r, c] of [...sheet.cells(single(area) ? { r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 } : area)]) {
      if (sheet.rowHidden(r) || !hit(r, c, query)) continue;
      const cell = swapped(sheet, r, c, query, to);
      if (cell === null) continue;
      book.set(sheet, r, c, cell);
      count++;
    }
  });
  if (done) await message(count ? t("replacedCount", { count }) : t("notFound", { text: query.text }));
}

// ---- シート ----
const NAME = /^(?!')[^[\]:*?/\\]{1,31}(?<!')$/;

function freeName(base: string): string {
  for (let n = 1; ; n++) {
    const tail = base === "Sheet" ? String(n) : ` (${n + 1})`;
    const name = base.slice(0, 31 - tail.length) + tail;
    if (!book.find(name)) return name;
  }
}

function place(sheet: Sheet, at: number): void {
  edit(() => book.arrange([...book.sheets.slice(0, at), sheet, ...book.sheets.slice(at)]));
  show(sheet);
}

export function addSheet(): void {
  place(new Sheet(freeName("Sheet")), book.sheets.indexOf(view.sheet) + 1);
}

export function duplicate(): void {
  const { sheet } = view;
  const next = new Sheet(freeName(sheet.name));
  for (const [r, row] of sheet.rows) next.rows.set(r, new Map([...row].map(([c, cell]) => [c, { ...cell }])));
  Object.assign(next, {
    widths: sheet.widths, heights: sheet.heights, hiddenRows: sheet.hiddenRows, hiddenCols: sheet.hiddenCols, rowStyles: sheet.rowStyles, colStyles: sheet.colStyles, merges: sheet.merges,
    frozen: sheet.frozen, filter: sheet.filter, filtered: sheet.filtered, gridlines: sheet.gridlines, width: sheet.width, height: sheet.height, extra: sheet.extra, viewing: sheet.viewing, tab: sheet.tab, fit: sheet.fit,
  });
  place(next, book.sheets.indexOf(sheet) + 1);
}

export async function renameSheet(): Promise<void> {
  const { sheet } = view;
  const name = (await ask(t("renameSheet"), t("sheetName"), sheet.name))?.trim();
  if (name === undefined || name === sheet.name) return;
  const other = book.find(name);
  if (!NAME.test(name) || other && other !== sheet) return void await message(t("badName"));
  edit(() => book.rename(sheet, name));
}

export const shownSheets = (): Sheet[] => book.sheets.filter(sheet => !sheet.hidden);

export function removeSheet(): void {
  edit(() => book.remove(view.sheet));
}

export function moveSheet(by: number): void {
  const list = shownSheets();
  const other = list[list.indexOf(view.sheet) + by];
  if (other === undefined) return;
  const rest = book.sheets.filter(sheet => sheet !== view.sheet);
  rest.splice(rest.indexOf(other) + (by > 0 ? 1 : 0), 0, view.sheet);
  edit(() => book.arrange(rest));
}

export function hideSheet(sheet: Sheet, on: boolean): void {
  edit(() => book.put(sheet, "hidden", on));
  if (!on) show(sheet);
}

export function stepSheet(by: number): void {
  const list = shownSheets();
  const to = list[list.indexOf(view.sheet) + by];
  if (to) show(to);
}

