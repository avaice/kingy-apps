// 開いているブックと、選んでいる場所
import { Book, Sheet, type Cell, type Change } from "./book.ts";
import { Engine } from "./calc.ts";
import { contentOf, Editor, formulaFormat, tidyFormula } from "./editor.ts";
import { isPercent, readInput } from "./format.ts";
import { fitRows, used, visible, widen, type Copied } from "./ops.ts";
import { COLS, inside, overlaps, ROWS, translate, union, type Rect } from "./refs.ts";
import { $, message, t } from "./ui.ts";
import { tidy, type Value } from "./values.ts";
import { View, type Mark, type State } from "./view.ts";

const BIG = 500000; // 一度に書き換えるセルの数の目安

interface Shown { sheet: Sheet; state: State }

// コピーしたもの。text はクリップボードに入った文字で、入らなかったら前からあった文字
export const clip = { copied: null as Copied | null, cut: false, text: "", marked: false };
export const hooks = { refresh: (): void => {} };

const places = new Map<Sheet, { state: State; x: number; y: number }>(); // シートごとの、選んでいる場所とスクロール
const head = { r: 0, c: 0 }; // 選択範囲の、動かしている側の角

export const book: Book = new Book((): Shown => ({ sheet: view.sheet, state: view.state }), changed);
book.refused = () => void message(t("partOfArray"));
export const engine = new Engine(book);
export const view: View = new View($("grid"), book);
export const editor: Editor = new Editor({ view, book, enter, leave: refresh, show });

function changed(changes: Change[], structural: boolean): void {
  engine.update(changes, structural);
  if (clip.cut || structural) clip.marked = false;
  if (clip.cut) clip.copied = null;
  if (!book.sheets.includes(view.sheet) || view.sheet.hidden) show(book.sheets.find(sheet => !sheet.hidden) ?? book.sheets[0]);
  else if (changes.some(change => !("sheet" in change))) view.layout();
  refresh();
}

export function refresh(): void {
  if (editor.active === null) {
    const { rect } = clip.copied ?? { rect: null };
    view.marks = rect && clip.marked && clip.copied?.sheet === view.sheet ? [{ rect, cls: "cut" } as Mark] : [];
  }
  view.queue();
  hooks.refresh();
}

export function show(sheet: Sheet): void {
  if (view.sheet !== sheet) places.set(view.sheet, { state: view.state, x: view.x, y: view.y });
  open(sheet);
}

function open(sheet: Sheet): void {
  view.sheet = sheet;
  view.layout();
  const place = places.get(sheet) ?? { state: { areas: [sheet.mergeAt(0, 0) ?? { r1: 0, c1: 0, r2: 0, c2: 0 }], r: 0, c: 0 }, x: 0, y: 0 };
  view.state = place.state;
  view.x = place.x;
  view.y = place.y;
  Object.assign(head, { r: place.state.r, c: place.state.c });
  if (editor.active) editor.shown();
  refresh();
}

// 開いたブックに入れ替えた後
export function reset(sheet: Sheet): void {
  places.clear();
  Object.assign(clip, { copied: null, cut: false, marked: false });
  open(sheet);
}

export function travel(step: unknown): void {
  const shown = step as Shown | null;
  if (shown === null) return;
  if (book.sheets.includes(shown.sheet) && !shown.sheet.hidden && shown.sheet !== view.sheet) show(shown.sheet);
  if (shown.sheet === view.sheet) {
    view.state = shown.state;
    Object.assign(head, { r: shown.state.r, c: shown.state.c });
    view.reveal(shown.state.r, shown.state.c);
  }
  refresh();
}

// ---- 選択 ----
export const current = (): Rect => view.state.areas[view.state.areas.length - 1];
export const wholeCols = (rect: Rect): boolean => rect.r1 === 0 && rect.r2 === ROWS - 1;
export const wholeRows = (rect: Rect): boolean => rect.c1 === 0 && rect.c2 === COLS - 1;

// 1 つのセルか、1 つの結合したセルか
export function single(rect: Rect): boolean {
  if (rect.r1 === rect.r2 && rect.c1 === rect.c2) return true;
  const m = view.sheet.mergeAt(rect.r1, rect.c1);
  return m !== null && m.r1 === rect.r1 && m.c1 === rect.c1 && m.r2 === rect.r2 && m.c2 === rect.c2;
}

// 結合したセルの途中で切れないように広げる
function grown(rect: Rect): Rect {
  if (wholeCols(rect) || wholeRows(rect)) return rect;
  for (let again = true; again;) {
    again = false;
    for (const m of view.sheet.merges) {
      if (!overlaps(m, rect)) continue;
      const next = union(m, rect);
      if (next.r1 === rect.r1 && next.c1 === rect.c1 && next.r2 === rect.r2 && next.c2 === rect.c2) continue;
      rect = next;
      again = true;
    }
  }
  return rect;
}

const between = (r: number, c: number, toR: number, toC: number): Rect => ({ r1: Math.min(r, toR), c1: Math.min(c, toC), r2: Math.max(r, toR), c2: Math.max(c, toC) });

export function selectRect(rect: Rect, r: number, c: number, add = false): void {
  view.state = { areas: add ? [...view.state.areas, rect] : [rect], r, c };
  Object.assign(head, { r: r === rect.r1 ? rect.r2 : rect.r1, c: c === rect.c1 ? rect.c2 : rect.c1 });
  refresh();
}

export function select(r: number, c: number, add = false): void {
  const m = view.sheet.mergeAt(r, c);
  selectRect(m ?? { r1: r, c1: c, r2: r, c2: c }, m?.r1 ?? r, m?.c1 ?? c, add);
  Object.assign(head, { r, c });
}

// 今の範囲を (r, c) まで伸ばす
export function extend(r: number, c: number): void {
  const { state } = view;
  const old = current();
  Object.assign(head, { r, c });
  let rect = between(state.r, state.c, r, c);
  if (wholeCols(old) && wholeRows(old)) rect = old;
  else if (wholeCols(old)) rect = { ...rect, r1: 0, r2: ROWS - 1 };
  else if (wholeRows(old)) rect = { ...rect, c1: 0, c2: COLS - 1 };
  view.state = { ...state, areas: [...state.areas.slice(0, -1), grown(rect)] };
  refresh();
}

export function selectAll(): void {
  selectRect({ r1: 0, c1: 0, r2: ROWS - 1, c2: COLS - 1 }, view.state.r, view.state.c);
}

const filled = (r: number, c: number): boolean => (view.sheet.get(r, c)?.v ?? null) !== null;

// (r, c) から 1 つ動いた先。jump なら、続いているセルの端まで
export function next(r: number, c: number, dr: number, dc: number, jump: boolean): { r: number; c: number } {
  const { sheet, rows, cols } = view;
  const m = sheet.mergeAt(r, c);
  if (m) {
    if (dr > 0) r = m.r2;
    if (dr < 0) r = m.r1;
    if (dc > 0) c = m.c2;
    if (dc < 0) c = m.c1;
  }
  const down = dr !== 0, axis = down ? rows : cols, step = down ? dr : dc;
  let at = axis.next(down ? r : c, step);
  if (jump) {
    const full = (i: number): boolean => (down ? filled(i, c) : filled(r, i));
    const last = down ? sheet.extent.r : sheet.extent.c;
    const edge = step > 0 ? axis.next(down ? ROWS : COLS, -1) : axis.next(-1, 1);
    const run = full(down ? r : c) && full(at);
    for (;;) {
      if (!run && full(at)) break;
      const to = axis.next(at, step);
      if (to === at || run && !full(to)) break;
      if (step > 0 && at > last) {
        at = edge;
        break;
      }
      at = to;
    }
  }
  return down ? { r: at, c } : { r, c: at };
}

// 矢印キー
export function walk(dr: number, dc: number, far: boolean, jump: boolean): void {
  const { state } = view;
  const rect = current();
  if (far && (dr && wholeCols(rect) || dc && wholeRows(rect))) return;
  const from = far ? head : state;
  const to = next(from.r, from.c, dr, dc, jump);
  if (far) extend(to.r, to.c);
  else select(to.r, to.c);
  view.reveal(wholeCols(current()) ? view.rows.at(view.y) : to.r, wholeRows(current()) ? view.cols.at(view.x) : to.c);
}

export function page(dr: number, dc: number, far: boolean): void {
  const { state } = view, { w, h } = view.inner;
  const from = far ? head : state;
  const r = dr ? view.rows.at(Math.max(0, view.rows.pos(from.r) + dr * Math.max(20, h - 20))) : from.r;
  const c = dc ? view.cols.at(Math.max(0, view.cols.pos(from.c) + dc * Math.max(20, w - 40))) : from.c;
  view.scrollTo(view.x + dc * Math.max(20, w - 40), view.y + dr * Math.max(20, h - 20));
  if (far) extend(r, c);
  else select(r, c);
  view.reveal(r, c);
}

let tabFrom = -1; // Tab で進み始めた列。Enter で戻る

// Enter と Tab。範囲を選んでいれば、その中を順に動く
export function advance(dr: number, dc: number): void {
  const { sheet, state, rows, cols } = view;
  const { areas } = state;
  if (areas.length === 1 && single(areas[0])) {
    const from = tabFrom;
    let to = next(state.r, state.c, dr, dc, false);
    if (dr > 0 && from >= 0) to = { r: to.r, c: from };
    select(to.r, to.c);
    tabFrom = dc > 0 ? from < 0 ? state.c : from : -1;
    view.reveal(to.r, to.c);
    return;
  }
  let at = Math.max(0, areas.findIndex(area => inside(area, state.r, state.c)));
  let { r, c } = state;
  const step = dr || dc;
  for (let n = 0; n < 100000; n++) {
    const area = areas[at];
    if (dr) {
      r += step;
      if (r > area.r2 || r < area.r1) c += step, r = step > 0 ? area.r1 : area.r2;
    } else {
      c += step;
      if (c > area.c2 || c < area.c1) r += step, c = step > 0 ? area.c1 : area.c2;
    }
    if (!inside(area, r, c)) {
      at = (at + step + areas.length) % areas.length;
      const to = areas[at];
      [r, c] = step > 0 ? [to.r1, to.c1] : [to.r2, to.c2];
    }
    const m = sheet.mergeAt(r, c);
    if (rows.size(r) && cols.size(c) && (m === null || m.r1 === r && m.c1 === c)) break;
  }
  view.state = { areas, r, c };
  view.reveal(r, c);
  refresh();
}
export const settleTab = (): void => {
  tabFrom = -1;
};

// ---- 入力 ----
// 打った文字から作ったセル。数式が読めなければ null
export function cellOf(sheet: Sheet, r: number, c: number, text: string): Cell | undefined | null {
  const old = sheet.get(r, c);
  let s = sheet.styleAt(r, c);
  const { format, quote, wrap } = book.styles[s];
  let v: Value = null, f: string | undefined, auto = "", quoted = false;
  if (format !== "@" && /^[=＝][^]/.test(text)) {
    const tidied = tidyFormula(text, book.sheets.map(sheet => sheet.name));
    if (tidied === null) return null;
    f = tidied;
    auto = formulaFormat(book, sheet, f);
  } else if (text[0] === "'") {
    v = text.slice(1);
    quoted = true;
  } else if (format === "@") v = text === "" ? null : text;
  else {
    const input = readInput(text);
    v = input.v;
    auto = input.format ?? "";
    // パーセントのセルに打った数は、% を付けたものとして読む
    if (typeof v === "number" && isPercent(format) && !input.format && Math.abs(v) >= 1) v = tidy(v / 100);
  }
  if (auto && format === "") s = book.restyle(s, { format: auto });
  if (quote !== quoted) s = book.restyle(s, { quote: quoted });
  if (!wrap && typeof v === "string" && v.includes("\n")) s = book.restyle(s, { wrap: true });
  if (f !== undefined) {
    if (old?.f === undefined || !old.array) return { v: null, f, s };
    return old.span ? { v: null, f, s, array: true, span: old.span } : { v: null, f, s, array: true };
  }
  return v === null && s === (sheet.rowStyles.get(r) ?? sheet.colStyles.get(c) ?? 0) ? undefined : { v, s };
}

// 数式を書き込む。複数のセルにまたがる配列数式なら、全体を書き換える
export function putFormula(sheet: Sheet, r: number, c: number, cell: Cell): void {
  const span = sheet.get(r, c)?.span;
  if (!span) return book.set(sheet, r, c, cell);
  for (let i = 0; i < span.h; i++) {
    for (let j = 0; j < span.w; j++) {
      const at: [number, number] = [r - span.r + i, c - span.c + j], old = sheet.get(...at) as Cell;
      book.set(sheet, ...at, { ...old, v: null, f: cell.f });
    }
  }
}

async function enter(text: string, all: boolean): Promise<boolean> {
  const { sheet, r, c, original } = editor.active as NonNullable<Editor["active"]>;
  if (text === original && !all) return true;
  const cell = cellOf(sheet, r, c, text);
  if (cell === null) {
    await message(t("badFormula"));
    return false;
  }
  book.edit(() => {
    if (cell?.f !== undefined && sheet.get(r, c)?.span) return putFormula(sheet, r, c, cell);
    book.set(sheet, r, c, cell);
    if (all) {
      for (const area of view.state.areas.flatMap(area => parts(sheet, area))) {
        for (let i = area.r1; i <= area.r2; i++) {
          for (let j = area.c1; j <= area.c2; j++) {
            const m = sheet.mergeAt(i, j);
            if (i === r && j === c || m && (m.r1 !== i || m.c1 !== j)) continue;
            book.set(sheet, i, j, cell?.f === undefined ? cellOf(sheet, i, j, text) ?? undefined : { ...cell, f: translate(cell.f, i - r, j - c), s: cellOf(sheet, i, j, text)?.s ?? cell.s });
          }
        }
        fitRows(book, sheet, area.r1, area.r2);
      }
    } else fitRows(book, sheet, r, r);
    if (cell && !sheet.mergeAt(r, c)) widen(book, sheet, c, cell);
  });
  return true;
}

// 操作する範囲。隠れた行を除き、大きすぎるときは使っている所までにする
export function parts(sheet: Sheet, rect: Rect): Rect[] {
  const big = (rect.r2 - rect.r1 + 1) * (rect.c2 - rect.c1 + 1) > BIG;
  return visible(sheet, big && !wholeCols(rect) && !wholeRows(rect) ? used(sheet, rect) : rect);
}

export const content = (): string => contentOf(book, view.sheet.get(view.state.r, view.state.c));

export function edit(run: () => void): boolean {
  return book.edit(run);
}
