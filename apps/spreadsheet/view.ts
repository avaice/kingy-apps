// 表の描画。見えているセルだけを要素にして、使い回す
import type { Book, Sheet, Style } from "./book.ts";
import { general, show } from "./format.ts";
import { fontSize, lineHeight, textWidth } from "./measure.ts";
import { colName, COLS, inside, keyOf, overlaps, ROWS, type Rect } from "./refs.ts";
import { CellError } from "./values.ts";

const HEAD = 20; // 列見出しの高さ
const REACH = 40; // はみ出す文字を探す列の数
const DRIFT = 20000; // 要素の座標が大きくなりすぎないように、基準を移す間隔
export const PADDING = 3;

// 行か列の位置。大きさの違う所だけを覚える
export class Axis {
  #count: number;
  #size: number;
  #at: number[] = [];
  #sizes: number[] = [];
  #sum: number[] = [0]; // 標準の大きさとの差の合計

  constructor(count: number, size: number, sizes: Map<number, number>) {
    this.#count = count;
    this.#size = size;
    this.#at = [...sizes.keys()].sort((a, b) => a - b);
    for (const at of this.#at) {
      const own = sizes.get(at) as number;
      this.#sizes.push(own);
      this.#sum.push(this.#sum[this.#sum.length - 1] + own - size);
    }
  }

  #before(i: number): number {
    let low = 0, high = this.#at.length;
    while (low < high) {
      const middle = low + high >> 1;
      if (this.#at[middle] < i) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  pos(i: number): number {
    return i * this.#size + this.#sum[this.#before(i)];
  }

  size(i: number): number {
    const at = this.#before(i);
    return this.#at[at] === i ? this.#sizes[at] : this.#size;
  }

  at(px: number): number {
    let low = 0, high = this.#count - 1;
    while (low < high) {
      const middle = low + high + 1 >> 1;
      if (this.pos(middle) <= px) low = middle;
      else high = middle - 1;
    }
    while (low < this.#count - 1 && this.size(low) === 0) low++;
    return low;
  }

  // from から step の向きに、隠れていない次の番号。なければ from
  next(from: number, step: number): number {
    for (let i = from + step; i >= 0 && i < this.#count; i += step) if (this.size(i) > 0) return i;
    return from;
  }
}

function make(cls: string): HTMLElement {
  const e = document.createElement("div");
  e.className = cls;
  return e;
}

interface Spec { css: string; text: string; cls: string }

// 使い回す要素の入れ物。key ごとに 1 つの要素を持ち、変わった所だけを書き直す
class Layer {
  el: HTMLElement;
  #used = new Map<string | number, { node: HTMLElement; spec: Spec }>();
  #free: HTMLElement[] = [];

  constructor(cls: string, parent: HTMLElement) {
    this.el = make(cls);
    parent.append(this.el);
  }

  update(specs: Map<string | number, Spec>): void {
    for (const [key, entry] of this.#used) {
      if (specs.has(key)) continue;
      this.#used.delete(key);
      if (this.#free.length < 200) {
        entry.node.style.display = "none";
        this.#free.push(entry.node);
      } else entry.node.remove();
    }
    for (const [key, spec] of specs) {
      const entry = this.#used.get(key);
      if (entry === undefined) {
        let node = this.#free.pop();
        if (node === undefined) this.el.append(node = document.createElement("div"));
        node.className = spec.cls;
        node.style.cssText = spec.css;
        if (node.textContent !== spec.text) node.textContent = spec.text;
        this.#used.set(key, { node, spec });
        continue;
      }
      if (entry.spec.css !== spec.css) entry.node.style.cssText = spec.css;
      if (entry.spec.cls !== spec.cls) entry.node.className = spec.cls;
      if (entry.spec.text !== spec.text) entry.node.textContent = spec.text;
      entry.spec = spec;
    }
  }
}

// 動く部分と固定した部分に分かれる、1 つの区画
class Pane {
  el: HTMLElement;
  lines: Layer;
  cells: Layer;
  marks: Layer;
  inner: HTMLElement;
  x = 0; // 要素の座標の基準
  y = 0;

  constructor(cls: string, parent: HTMLElement) {
    this.el = make(`pane ${cls}`);
    this.inner = make("inner");
    this.el.append(this.inner);
    this.lines = new Layer("layer", this.inner);
    this.cells = new Layer("layer", this.inner);
    this.marks = new Layer("layer", this.inner);
    parent.append(this.el);
  }
}

export interface Mark { rect: Rect; cls: string; color?: string }
export type Hit =
  | { zone: "cell" | "col" | "row" | "corner"; r: number; c: number }
  | { zone: "colEdge" | "rowEdge"; r: number; c: number }
  | { zone: "fill"; r: number; c: number }
  | { zone: "filter"; r: number; c: number };

export interface State { areas: Rect[]; r: number; c: number }

const cssOf = new WeakMap<Style, string>();
const LINE: Record<string, string> = { thin: "1px solid", hair: "1px dotted", dotted: "1px dotted", dashed: "1px dashed", dashDot: "1px dashed", dashDotDot: "1px dashed", medium: "2px solid", mediumDashed: "2px dashed", mediumDashDot: "2px dashed", mediumDashDotDot: "2px dashed", slantDashDot: "2px dashed", thick: "3px solid", double: "3px double" };
const line = (border: string): string => {
  const [kind, color] = border.split(" ");
  return `${LINE[kind] ?? LINE.thin} ${color}`;
};

function styleCss(style: Style): string {
  let css = cssOf.get(style);
  if (css === undefined) {
    css = "";
    if (style.size !== 11) css += `font-size:${fontSize(style)}px;line-height:${lineHeight(style)}px;`;
    if (style.bold) css += "font-weight:bold;";
    if (style.italic) css += "font-style:italic;";
    if (style.under || style.strike) css += `text-decoration:${style.under ? "underline" : ""}${style.strike ? " line-through" : ""};`;
    if (style.v !== "") css += `justify-content:${style.v === "top" ? "flex-start" : "center"};`;
    if (style.wrap) css += "white-space:pre-wrap;overflow-wrap:break-word;";
    cssOf.set(style, css);
  }
  return css;
}

export class View {
  el: HTMLElement;
  book: Book;
  sheet!: Sheet;
  rows!: Axis;
  cols!: Axis;
  x = 0; // 動く部分の、スクロールした量
  y = 0;
  width = 0;
  height = 0;
  side = 40; // 行見出しの幅
  marks: Mark[] = [];
  state: State = { areas: [{ r1: 0, c1: 0, r2: 0, c2: 0 }], r: 0, c: 0 };
  // 編集中のセル。文字を入力欄に任せる
  editing: { sheet: Sheet; r: number; c: number } | null = null;
  scrolled: () => void = () => {};
  drawn: () => void = () => {};
  #panes: Pane[] = [];
  #heads: Pane[] = [];
  #corner: HTMLElement;
  #handle: HTMLElement;
  #queued = false;
  #frozenX = 0;
  #frozenY = 0;

  constructor(el: HTMLElement, book: Book) {
    this.el = el;
    this.book = book;
    // 順に、動く部分、上に固定、左に固定、左上に固定
    for (const cls of ["", "top", "left", "top left"]) this.#panes.push(new Pane(cls, el));
    for (const cls of ["head cols", "head cols left", "head rows", "head rows top"]) this.#heads.push(new Pane(cls, el));
    this.#corner = make("corner");
    this.#handle = make("handle");
    el.append(this.#corner, this.#handle);
  }

  // 行と列の大きさを読み直す
  layout(): void {
    const { sheet } = this;
    const rows = new Map<number, number>();
    for (const [r, { h }] of sheet.heights) if (h !== sheet.height) rows.set(r, h);
    for (const r of sheet.hiddenRows) rows.set(r, 0);
    for (const r of sheet.filtered) rows.set(r, 0);
    const cols = new Map(sheet.widths);
    for (const c of sheet.hiddenCols) cols.set(c, 0);
    this.rows = new Axis(ROWS, sheet.height, rows);
    this.cols = new Axis(COLS, sheet.width, cols);
    this.queue();
  }

  queue(): void {
    if (this.#queued) return;
    this.#queued = true;
    requestAnimationFrame(() => {
      this.#queued = false;
      this.draw();
    });
  }

  // 固定した部分を除いた、セルの見える大きさ
  get inner(): { w: number; h: number } {
    return { w: Math.max(0, this.width - this.side - this.#frozenX), h: Math.max(0, this.height - HEAD - this.#frozenY) };
  }

  // スクロールの範囲。使っている所の少し先まで
  get reach(): { x: number; y: number } {
    const { extent } = this.sheet;
    const { w, h } = this.inner;
    const right = Math.max(this.cols.pos(Math.min(COLS, extent.c + 6)), this.x + this.#frozenX + w), bottom = Math.max(this.rows.pos(Math.min(ROWS, extent.r + 11)), this.y + this.#frozenY + h);
    return { x: Math.max(0, right - this.#frozenX - w), y: Math.max(0, bottom - this.#frozenY - h) };
  }

  measure(): void {
    this.width = this.el.clientWidth;
    this.height = this.el.clientHeight;
    this.queue();
  }

  scrollTo(x: number, y: number): void {
    const { w, h } = this.inner;
    const maxX = Math.max(0, this.cols.pos(COLS) - this.#frozenX - w), maxY = Math.max(0, this.rows.pos(ROWS) - this.#frozenY - h);
    x = Math.round(Math.max(0, Math.min(maxX, x)));
    y = Math.round(Math.max(0, Math.min(maxY, y)));
    if (x === this.x && y === this.y) return;
    this.x = x;
    this.y = y;
    this.queue();
  }

  // (r, c) が見えるようにスクロールする
  reveal(r: number, c: number): void {
    this.#freeze();
    const { frozen } = this.sheet;
    const { w, h } = this.inner;
    let { x, y } = this;
    if (c >= frozen.c) {
      const left = this.cols.pos(c) - this.#frozenX, right = left + this.cols.size(c);
      if (right > x + w) x = right - w;
      if (left < x) x = left;
    }
    if (r >= frozen.r) {
      const top = this.rows.pos(r) - this.#frozenY, bottom = top + this.rows.size(r);
      if (bottom > y + h) y = bottom - h;
      if (top < y) y = top;
    }
    this.scrollTo(x, y);
  }

  #freeze(): void {
    const { frozen } = this.sheet;
    this.#frozenX = this.cols.pos(frozen.c);
    this.#frozenY = this.rows.pos(frozen.r);
    const last = this.rows.at(this.y + this.#frozenY + this.height);
    this.side = Math.max(40, String(last + 1).length * 7 + 14);
  }

  // セルの範囲の、この部品の中での位置
  place(rect: Rect): { x: number; y: number; w: number; h: number } {
    const { frozen } = this.sheet;
    const x = this.side + this.cols.pos(rect.c1) - (rect.c1 < frozen.c ? 0 : this.x), y = HEAD + this.rows.pos(rect.r1) - (rect.r1 < frozen.r ? 0 : this.y);
    return { x, y, w: this.cols.pos(rect.c2 + 1) - this.cols.pos(rect.c1), h: this.rows.pos(rect.r2 + 1) - this.rows.pos(rect.r1) };
  }

  hit(px: number, py: number): Hit {
    const x = px - this.side, y = py - HEAD;
    const cx = x < this.#frozenX ? x : x + this.x, cy = y < this.#frozenY ? y : y + this.y;
    const c = this.cols.at(Math.max(0, cx)), r = this.rows.at(Math.max(0, cy));
    if (x < 0 && y < 0) return { zone: "corner", r: 0, c: 0 };
    if (y < 0) {
      if (cx - this.cols.pos(c) < 4 && c > 0) return { zone: "colEdge", r, c: c - 1 };
      return { zone: this.cols.pos(c + 1) - cx <= 4 ? "colEdge" : "col", r, c };
    }
    if (x < 0) {
      if (cy - this.rows.pos(r) < 3 && r > 0) return { zone: "rowEdge", r: r - 1, c };
      return { zone: this.rows.pos(r + 1) - cy <= 3 ? "rowEdge" : "row", r, c };
    }
    const handle = this.handleAt();
    if (handle && Math.abs(px - handle.x) <= 5 && Math.abs(py - handle.y) <= 5) return { zone: "fill", r, c };
    if (this.#filterButton(r, c)) {
      const box = this.place({ r1: r, c1: c, r2: r, c2: c });
      if (px >= box.x + box.w - 18 && py >= box.y + box.h - 18) return { zone: "filter", r, c };
    }
    return { zone: "cell", r, c };
  }

  #filterButton(r: number, c: number): boolean {
    const { filter } = this.sheet;
    return filter !== null && r === filter.r1 && c >= filter.c1 && c <= filter.c2;
  }

  // 右下のつまみの中心。見えていなければ null
  handleAt(): { x: number; y: number } | null {
    const { areas } = this.state;
    const rect = areas[0];
    if (areas.length !== 1 || this.editing || rect.r2 === ROWS - 1 || rect.c2 === COLS - 1) return null;
    const { frozen } = this.sheet;
    const x = this.side + this.cols.pos(rect.c2 + 1) - (rect.c2 < frozen.c ? 0 : this.x) - 1, y = HEAD + this.rows.pos(rect.r2 + 1) - (rect.r2 < frozen.r ? 0 : this.y) - 1;
    if (rect.c2 >= frozen.c && x < this.side + this.#frozenX || rect.r2 >= frozen.r && y < HEAD + this.#frozenY) return null;
    return x > this.width || y > this.height ? null : { x, y };
  }

  draw(): void {
    this.#freeze();
    this.scrollTo(this.x, this.y);
    const { frozen } = this.sheet;
    const { side } = this;
    const fx = Math.min(this.#frozenX, this.width), fy = Math.min(this.#frozenY, this.height);
    const { w, h } = this.inner;
    const right = this.cols.at(fx + this.x + Math.max(0, w - 1)), bottom = this.rows.at(fy + this.y + Math.max(0, h - 1));
    const main = { r1: this.rows.at(fy + this.y), c1: this.cols.at(fx + this.x), r2: bottom, c2: right };
    const left = { c1: 0, c2: frozen.c - 1 }, top = { r1: 0, r2: frozen.r - 1 };
    const put = (pane: Pane, x: number, y: number, width: number, height: number, sx: number, sy: number): boolean => {
      const { el, inner } = pane;
      const on = width > 0 && height > 0;
      el.style.display = on ? "" : "none";
      if (!on) return false;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      if (Math.abs(sx - pane.x) > DRIFT) pane.x = sx;
      if (Math.abs(sy - pane.y) > DRIFT) pane.y = sy;
      inner.style.left = `${pane.x - sx}px`;
      inner.style.top = `${pane.y - sy}px`;
      return true;
    };
    const x = this.x + fx, y = this.y + fy;
    if (put(this.#panes[0], side + fx, HEAD + fy, w, h, x, y)) this.#cells(this.#panes[0], main);
    if (put(this.#panes[1], side + fx, HEAD, w, fy, x, 0)) this.#cells(this.#panes[1], { ...main, ...top });
    if (put(this.#panes[2], side, HEAD + fy, fx, h, 0, y)) this.#cells(this.#panes[2], { ...main, ...left });
    if (put(this.#panes[3], side, HEAD, fx, fy, 0, 0)) this.#cells(this.#panes[3], { ...left, ...top });
    if (put(this.#heads[0], side + fx, 0, w, HEAD, x, 0)) this.#colHeads(this.#heads[0], main.c1, main.c2);
    if (put(this.#heads[1], side, 0, fx, HEAD, 0, 0)) this.#colHeads(this.#heads[1], 0, frozen.c - 1);
    if (put(this.#heads[2], 0, HEAD + fy, side, h, 0, y)) this.#rowHeads(this.#heads[2], main.r1, main.r2);
    if (put(this.#heads[3], 0, HEAD, side, fy, 0, 0)) this.#rowHeads(this.#heads[3], 0, frozen.r - 1);
    this.#corner.style.width = `${side}px`;
    const handle = this.handleAt();
    this.#handle.style.display = handle ? "" : "none";
    if (handle) {
      this.#handle.style.left = `${handle.x - 3}px`;
      this.#handle.style.top = `${handle.y - 3}px`;
    }
    this.scrolled();
    this.drawn();
  }

  #colHeads(pane: Pane, c1: number, c2: number): void {
    const specs = new Map<number, Spec>();
    const { areas } = this.state;
    for (let c = c1; c <= c2; c++) {
      const width = this.cols.size(c);
      if (width === 0) continue;
      const area = areas.find(a => c >= a.c1 && c <= a.c2);
      specs.set(c, { css: `left:${this.cols.pos(c) - pane.x}px;top:0;width:${width}px;height:${HEAD}px`, text: colName(c), cls: area ? area.r1 === 0 && area.r2 === ROWS - 1 ? "th full" : "th on" : "th" });
    }
    pane.cells.update(specs);
  }

  #rowHeads(pane: Pane, r1: number, r2: number): void {
    const specs = new Map<number, Spec>();
    const { areas } = this.state;
    for (let r = r1; r <= r2; r++) {
      const height = this.rows.size(r);
      if (height === 0) continue;
      const area = areas.find(a => r >= a.r1 && r <= a.r2);
      const filtered = this.sheet.filter && this.sheet.filtered.size > 0 && r > this.sheet.filter.r1 && r <= this.sheet.filter.r2;
      specs.set(r, { css: `left:0;top:${this.rows.pos(r) - pane.y}px;width:${this.side}px;height:${height}px`, text: String(r + 1), cls: `th${area ? area.c1 === 0 && area.c2 === COLS - 1 ? " full" : " on" : ""}${filtered ? " part" : ""}` });
    }
    pane.cells.update(specs);
  }

  #cells(pane: Pane, view: Rect): void {
    const { sheet, rows, cols } = this;
    const lines = new Map<string, Spec>(), cells = new Map<number, Spec>(), marks = new Map<string, Spec>();
    const left = cols.pos(view.c1) - pane.x, top = rows.pos(view.r1) - pane.y;
    const width = cols.pos(view.c2 + 1) - pane.x - left, height = rows.pos(view.r2 + 1) - pane.y - top;
    if (sheet.gridlines) {
      for (let c = view.c1; c <= view.c2; c++) if (cols.size(c)) lines.set(`c${c}`, { css: `left:${cols.pos(c + 1) - pane.x - 1}px;top:${top}px;width:1px;height:${height}px`, text: "", cls: "line" });
      for (let r = view.r1; r <= view.r2; r++) if (rows.size(r)) lines.set(`r${r}`, { css: `left:${left}px;top:${rows.pos(r + 1) - pane.y - 1}px;width:${width}px;height:1px`, text: "", cls: "line" });
    }
    pane.lines.update(lines);

    const merges = sheet.merges.filter(m => overlaps(m, view));
    for (const m of merges) this.#cell(pane, cells, m.r1, m.c1, m);
    for (let r = view.r1; r <= view.r2; r++) {
      if (rows.size(r) === 0) continue;
      const row = merges.length ? merges.filter(m => r >= m.r1 && r <= m.r2) : merges;
      for (let c = view.c1; c <= view.c2; c++) {
        if (cols.size(c) === 0 || row.length && row.some(m => c >= m.c1 && c <= m.c2)) continue;
        this.#cell(pane, cells, r, c, null);
      }
      // 画面の外から、はみ出してくる文字
      const cellsOf = sheet.rows.get(r);
      if (!cellsOf?.size) continue;
      for (const step of [-1, 1]) {
        for (let c = step < 0 ? view.c1 - 1 : view.c2 + 1, n = 0; c >= 0 && c < COLS && n < REACH; c += step, n++) {
          const cell = cellsOf.get(c);
          if (cell === undefined || cell.v === null) continue;
          if (typeof cell.v === "string" && cols.size(c) && !sheet.mergeAt(r, c)) this.#cell(pane, cells, r, c, null);
          break;
        }
      }
    }
    pane.cells.update(cells);

    const mark = (key: string, rect: Rect, cls: string, extra = ""): void => {
      if (!overlaps(rect, view)) return;
      // 列全体のような大きな範囲は、見える所の少し外までにする
      const r1 = Math.max(rect.r1, view.r1 - 2), r2 = Math.min(rect.r2, view.r2 + 2), c1 = Math.max(rect.c1, view.c1 - 2), c2 = Math.min(rect.c2, view.c2 + 2);
      const x = cols.pos(c1) - pane.x - 1, y = rows.pos(r1) - pane.y - 1;
      marks.set(key, { css: `left:${x}px;top:${y}px;width:${cols.pos(c2 + 1) - pane.x - x}px;height:${rows.pos(r2 + 1) - pane.y - y}px;${extra}`, text: "", cls });
    };
    const { areas, r, c } = this.state;
    if (this.editing === null) {
      areas.forEach((rect, i) => mark(`s${i}`, rect, areas.length === 1 && this.#single(rect) ? "sel one" : "sel"));
      if (areas.length > 1 || !this.#single(areas[0])) mark("a", sheet.mergeAt(r, c) ?? { r1: r, c1: c, r2: r, c2: c }, "act");
    }
    this.marks.forEach(({ rect, cls, color }, i) => mark(`m${i}`, rect, cls, color ? `border-color:${color}` : ""));
    pane.marks.update(marks);
  }

  #single(rect: Rect): boolean {
    if (rect.r1 === rect.r2 && rect.c1 === rect.c2) return true;
    const m = this.sheet.mergeAt(rect.r1, rect.c1);
    return m !== null && m.r1 === rect.r1 && m.c1 === rect.c1 && m.r2 === rect.r2 && m.c2 === rect.c2;
  }

  #empty(r: number, c: number): boolean {
    const cell = this.sheet.get(r, c);
    return (cell === undefined || cell.v === null && cell.f === undefined) && !this.sheet.mergeAt(r, c) && !(this.editing?.sheet === this.sheet && this.editing.r === r && this.editing.c === c);
  }

  #cell(pane: Pane, out: Map<number, Spec>, r: number, c: number, merge: Rect | null): void {
    const { sheet, rows, cols, book } = this;
    const cell = sheet.get(r, c);
    const id = sheet.styleAt(r, c);
    const style = book.styles[id];
    const r2 = merge ? merge.r2 : r, c2 = merge ? merge.c2 : c;
    // 隣のセルの左と上の罫線は、このセルの右と下に引く
    const rightCol = cols.next(c2, 1), nextRow = rows.next(r2, 1);
    const right = (merge ? book.styles[sheet.styleAt(r, c2)] : style).right || (rightCol > c2 ? book.styles[sheet.styleAt(r, rightCol)].left : "");
    const bottom = (merge ? book.styles[sheet.styleAt(r2, c)] : style).bottom || (nextRow > r2 ? book.styles[sheet.styleAt(nextRow, c)].top : "");
    const value = cell?.v ?? null;
    const button = this.#filterButton(r, c);
    if (value === null && !style.fill && !right && !bottom && !merge && !button) return;
    const editing = this.editing?.sheet === sheet && this.editing.r === r && this.editing.c === c;

    let x = cols.pos(c) - pane.x, w = cols.pos(c2 + 1) - pane.x - x;
    const y = rows.pos(r) - pane.y, h = rows.pos(r2 + 1) - pane.y - y;
    let css = styleCss(style);
    let text = "", color = style.color, cls = "td";
    if (value !== null && !editing) {
      const shown = show(value, style.format);
      text = shown.text;
      color = shown.color ?? color;
      const align = style.h || (typeof value === "number" ? "right" : typeof value === "string" ? "left" : "center");
      const room = w - PADDING * 2 - 1 - style.indent * 9 - (button ? 16 : 0);
      if (typeof value === "number") {
        if (style.format === "" && !style.wrap) {
          for (let digits = 10; digits >= 1 && textWidth(text, style) > room + 1; digits--) text = general(value, digits);
        }
        if (textWidth(text, style) > room + 1) text = "#".repeat(Math.max(1, Math.floor(room / textWidth("#", style))));
      } else if (typeof value === "string" && !merge && !style.wrap && !button) {
        if (text.includes("\n")) text = text.replace(/\n/g, "");
        let more = textWidth(text, style) - room;
        if (more > 0) {
          // 隣が空なら、はみ出して表示する
          let toRight = align === "left" ? more : align === "center" ? more / 2 : 0, toLeft = more - toRight;
          let white = !style.fill && !right && !bottom;
          const grow = (step: number, need: number): number => {
            let got = 0;
            for (let at = cols.next(c, step), last = c; got < need && at !== last && this.#empty(r, at); last = at, at = cols.next(at, step)) {
              got += cols.size(at);
              if (book.styles[sheet.styleAt(r, at)].fill) white = false;
            }
            return got;
          };
          toRight = grow(1, toRight);
          toLeft = grow(-1, toLeft);
          more = toLeft + toRight;
          if (more > 0) {
            if (style.fill || right || bottom) out.set(-keyOf(r, c) - 1, this.#box(x, y, w, h, style.fill, right, bottom));
            // 中央揃えの位置は、もとのセルに合わせる
            if (align === "center") css += `padding-left:${toRight > toLeft ? PADDING + toRight - toLeft : PADDING}px;padding-right:${toLeft > toRight ? PADDING + toLeft - toRight : PADDING}px;`;
            x -= toLeft;
            w += more;
            css += `left:${x}px;top:${y}px;width:${w - 1}px;height:${h - 1}px;z-index:1;text-align:${align};${white ? "background:#fff;" : ""}${color ? `color:${color};` : ""}`;
            if (style.indent && align !== "center") css += `padding-${align}:${PADDING + style.indent * 9}px;`;
            out.set(keyOf(r, c), { css, text, cls });
            return;
          }
        }
      }
      if (align !== "left") css += `text-align:${align};`;
      if (style.indent && align !== "center") css += `padding-${align}:${PADDING + style.indent * 9}px;`;
      if (value instanceof CellError && !style.color) color = "#cf3a2b";
    }
    if (button) cls += sheet.filter?.shown.has(c) ? " filter on" : " filter";
    out.set(keyOf(r, c), { css: css + this.#box(x, y, w, h, style.fill || (merge ? "#ffffff" : ""), right, bottom).css + (color ? `color:${color};` : ""), text, cls });
  }

  #box(x: number, y: number, w: number, h: number, fill: string, right: string, bottom: string): Spec {
    // 罫線も塗りもない所は、下の枠線を隠さない
    const full = fill !== "" && fill !== "#ffffff";
    const width = right || full ? w : w - 1, height = bottom || full ? h : h - 1;
    return { css: `left:${x}px;top:${y}px;width:${width}px;height:${height}px;${fill ? `background-color:${fill};` : ""}${right ? `border-right:${line(right)};` : ""}${bottom ? `border-bottom:${line(bottom)};` : ""}`, text: "", cls: "td" };
  }

  // 列の中身がちょうど入る幅
  fitWidth(c: number): number {
    let best = 0;
    for (const [r, row] of this.sheet.rows) {
      const cell = row.get(c);
      if (cell === undefined || cell.v === null) continue;
      const merge = this.sheet.mergeAt(r, c);
      if (merge && merge.c2 > merge.c1) continue;
      const style = this.book.styles[cell.s];
      const extra = PADDING * 2 + 2 + style.indent * 9 + (this.#filterButton(r, c) ? 16 : 0);
      for (const part of show(cell.v, style.format).text.split("\n")) best = Math.max(best, textWidth(part, style) + extra);
    }
    return best === 0 ? this.sheet.width : Math.min(1000, Math.ceil(best));
  }

  covers(r: number, c: number): boolean {
    return this.state.areas.some(area => inside(area, r, c));
  }
}
