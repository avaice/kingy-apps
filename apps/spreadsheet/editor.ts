// セルの中身の編集。セルの上の入力欄と数式バーを、同じ中身に保つ
import type { Book, Cell, Sheet } from "./book.ts";
import { names } from "./functions.ts";
import { parse, type Node } from "./formula.ts";
import { isDate, isPercent, plain, readInput, show } from "./format.ts";
import { fontSize, lineHeight, textWidth } from "./measure.ts";
import { outside, rectName, references, refText, quoteSheet, type Rect } from "./refs.ts";
import { $, make } from "./ui.ts";
import { CellError, parts, tidy } from "./values.ts";
import type { View } from "./view.ts";

export const REF_COLORS = ["#1375bf", "#cf3a2b", "#7841b4", "#128365", "#b86a06", "#c2338f"];

// ---- 中身と文字の変換 ----
const looksSpecial = (text: string): boolean => /^['=]/.test(text) || typeof readInput(text).v !== "string";

// 数式バーに出す文字
export function contentOf(book: Book, cell: Cell | undefined): string {
  if (cell === undefined) return "";
  if (cell.f !== undefined) return `=${cell.f}`;
  const { v } = cell;
  if (v === null) return "";
  const { format, quote } = book.styles[cell.s];
  if (typeof v === "string") return quote || format !== "@" && looksSpecial(v) ? `'${v}` : v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof CellError) return v.text;
  if (isPercent(format)) return `${plain(tidy(v * 100))}%`;
  if (isDate(format) && v >= 0 && v < 2958466) {
    const p = parts(v), day = v >= 1, time = v % 1 !== 0;
    return show(v, `${day ? "yyyy/m/d" : ""}${day && time ? " " : ""}${time || !day ? p.second ? "h:mm:ss" : "h:mm" : ""}`).text;
  }
  return plain(v);
}

// 打った数式を整える。全角の記号と英数字は半角に、関数と参照は大文字にする。読めなければ null
// sheets にある名前は、そのままにする
export function tidyFormula(text: string, sheets: string[]): string | null {
  let f = text.replace(/[”“]/g, '"');
  const wide = sheets.filter(name => /[\u3000！-～]/.test(name)).sort((a, b) => b.length - a.length);
  f = outside(f, part => {
    let out = "";
    for (let i = 0; i < part.length; i++) {
      const name = wide.find(name => part.startsWith(name, i) && /[!！]/.test(part[i + name.length] ?? ""));
      if (name !== undefined) {
        out += quoteSheet(name);
        i += name.length - 1;
      } else out += part[i] === "\u3000" ? " " : /[！-～]/.test(part[i]) ? String.fromCharCode(part.charCodeAt(i) - 0xfee0) : part[i];
    }
    return out;
  });
  f = f.replace(/^[=+]\s*/, "").trimEnd();
  if (f === "") return null;
  // 閉じていないかっこを補う
  const bare = f.replace(/"[^"]*"/g, "").replace(/'[^']*'/g, "");
  const open = bare.split("(").length - bare.split(")").length;
  if (open > 0) f += ")".repeat(open);
  try {
    parse(f);
  } catch {
    return null;
  }
  f = outside(f, part => part.replace(/[A-Za-z_][\w.]*(?=\()/g, name => name.toUpperCase()).replace(/\b(true|false)\b/gi, name => name.toUpperCase()));
  let out = "", last = 0;
  for (const { ref, start, end } of references(f)) {
    out += f.slice(last, start) + refText(ref);
    last = end;
  }
  return out + f.slice(last);
}

const SAME = new Set(["SUM", "MAX", "MIN", "AVERAGE", "SUMIF", "SUMIFS", "AVERAGEIF", "AVERAGEIFS", "MAXIFS", "MINIFS", "ROUND", "ROUNDUP", "ROUNDDOWN", "SUBTOTAL", "MEDIAN", "LARGE", "SMALL", "ABS"]);

// 数式の結果に合う書式。日付や金額を足し引きしたものは、もとのセルに合わせる
export function formulaFormat(book: Book, sheet: Sheet, f: string): string {
  const walk = (node: Node | null | undefined): string => {
    if (!node) return "";
    if (node.kind === "ref") {
      const from = node.ref.sheet === null ? sheet : book.find(node.ref.sheet);
      return from ? book.styles[from.styleAt(node.ref.r1, node.ref.c1)].format : "";
    }
    if (node.kind === "unary") return node.op === "%" ? "" : walk(node.a);
    if (node.kind === "binary") {
      const a = walk(node.a), b = walk(node.b);
      if (node.op === "+" || node.op === "-") return a && b && isDate(a) && isDate(b) ? /[hs]/i.test(a) && !/[yd]/i.test(a) ? a : "" : a || b;
      if (node.op === "*") return isDate(a) || isDate(b) ? "" : isPercent(a) ? b : isPercent(b) ? a : a || b;
      if (node.op === "/") return isDate(a) || node.b.kind !== "value" ? "" : a;
      return "";
    }
    if (node.kind !== "call") return "";
    switch (node.name) {
      case "TODAY": case "DATE": case "EDATE": case "EOMONTH": case "WORKDAY": case "WORKDAY.INTL": case "DATEVALUE": return "yyyy/m/d";
      case "NOW": return "yyyy/m/d h:mm";
      case "TIME": case "TIMEVALUE": return "h:mm";
      case "IF": return walk(node.args[1]) || walk(node.args[2]);
      case "IFERROR": return walk(node.args[0]);
    }
    if (!SAME.has(node.name)) return "";
    const range = node.name.endsWith("IFS") ? node.args[0] : node.name.endsWith("IF") ? node.args[2] ?? node.args[0] : node.args[node.name === "SUBTOTAL" ? 1 : 0];
    return walk(range);
  };
  try {
    const format = walk(parse(f));
    return format === "@" ? "" : format;
  } catch {
    return "";
  }
}

// ---- 編集 ----
export interface Host {
  view: View;
  book: Book;
  // 入力を決める。続けて編集するなら false
  enter(text: string, all: boolean): Promise<boolean>;
  // 決めた後か、取り消した後
  leave(): void;
  show(sheet: Sheet): void;
}

export class Editor {
  active: { sheet: Sheet; r: number; c: number; original: string } | null = null;
  // 打ち始めた編集では矢印キーで次のセルへ移り、F2 からの編集では中の文字を動く
  typing = false;
  area = $("editor") as HTMLTextAreaElement;
  bar = $("bar") as HTMLTextAreaElement;
  #host: Host;
  #point: { start: number; end: number; sheet: Sheet; r: number; c: number; toR: number; toC: number } | null = null; // 選んでいる参照
  #names: string[] = [];
  #at = 0;
  #entering = false;

  constructor(host: Host) {
    this.#host = host;
    for (const field of [this.area, this.bar]) {
      field.addEventListener("input", () => {
        if (this.active === null) return;
        this.#point = null;
        (field === this.area ? this.bar : this.area).value = field.value;
        this.#changed();
      });
      field.addEventListener("mousedown", () => {
        this.typing = false;
        this.#point = null;
      });
    }
  }

  get field(): HTMLTextAreaElement {
    return document.activeElement === this.bar ? this.bar : this.area;
  }

  get text(): string {
    return this.area.value;
  }

  // 編集していないときも、キーと日本語入力を受け取れるように、入力欄にフォーカスを置く
  focus(): void {
    if (document.activeElement !== this.area) this.area.focus();
  }

  begin(text: string, typing: boolean, bar = false): void {
    const { view, book } = this.#host;
    const { r, c } = view.state;
    this.active = { sheet: view.sheet, r, c, original: contentOf(book, view.sheet.get(r, c)) };
    this.typing = typing;
    this.#point = null;
    view.editing = { sheet: view.sheet, r, c };
    view.reveal(r, c);
    this.area.value = text;
    if (this.bar.value !== text) this.bar.value = text;
    if (!bar) {
      this.area.focus();
      this.area.setSelectionRange(text.length, text.length);
    }
    this.#changed();
  }

  async commit(all = false): Promise<boolean> {
    if (this.active === null) return true;
    if (this.#entering) return false;
    this.#entering = true;
    const { sheet } = this.active;
    const done = await this.#host.enter(this.text, all);
    this.#entering = false;
    if (!done) {
      this.field.focus();
      return false;
    }
    this.#close(sheet);
    return true;
  }

  cancel(): void {
    if (this.active) this.#close(this.active.sheet);
  }

  #close(sheet: Sheet): void {
    this.active = null;
    this.#point = null;
    this.#host.view.editing = null;
    this.#host.view.marks = [];
    this.area.value = "";
    this.area.style.cssText = "";
    this.#list([]);
    if (this.#host.view.sheet !== sheet) this.#host.show(sheet);
    this.focus();
    this.#host.leave();
  }

  // 入力欄を、セルの位置と中身の大きさに合わせる
  place(): void {
    if (this.active === null) return;
    const { view, book } = this.#host;
    const { sheet, r, c } = this.active;
    if (sheet !== view.sheet) {
      this.area.style.cssText = "";
      return;
    }
    const style = book.styles[sheet.styleAt(r, c)];
    const box = view.place(sheet.mergeAt(r, c) ?? { r1: r, c1: c, r2: r, c2: c });
    const lines = this.text.split("\n");
    const room = Math.max(40, view.width - box.x - 4);
    const need = Math.max(...lines.map(line => textWidth(line, style))) + 14;
    const width = style.wrap ? box.w + 1 : Math.max(box.w + 1, Math.min(room, need));
    const rows = lines.reduce((n, line) => n + Math.max(1, Math.ceil((textWidth(line, style) + 1) / Math.max(10, width - 10))), 0);
    const height = Math.max(box.h + 1, Math.min(view.height - 40, rows * lineHeight(style) + 5));
    this.area.style.cssText = `left:${box.x - 1}px;top:${Math.min(box.y - 1, Math.max(0, view.height - height))}px;width:${width}px;height:${height}px;font-size:${fontSize(style)}px;line-height:${lineHeight(style)}px;${style.bold ? "font-weight:bold;" : ""}${style.italic ? "font-style:italic;" : ""}`;
  }

  #changed(): void {
    this.place();
    this.#paint();
    this.#suggest();
  }

  // 数式の中の参照を、表の上で色分けする
  #paint(): void {
    const { view, book } = this.#host;
    const { active } = this;
    if (active === null) return;
    const seen = new Map<string, string>();
    view.marks = !this.formula ? [] : references(this.text).flatMap(({ ref }) => {
      const sheet = ref.sheet === null ? active.sheet : book.find(ref.sheet);
      const key = refText(ref).replace(/\$/g, "");
      if (!seen.has(key)) seen.set(key, REF_COLORS[seen.size % REF_COLORS.length]);
      return sheet === view.sheet ? [{ rect: ref, cls: "ref", color: seen.get(key) }] : [];
    });
    view.queue();
  }

  shown(): void {
    this.place();
    this.#paint();
  }

  get formula(): boolean {
    return /^[=＝]/.test(this.text);
  }

  // ---- 参照をマウスや矢印キーで選ぶ ----
  get pointing(): boolean {
    if (this.active === null || !this.formula) return false;
    if (this.#point) return true;
    const { field } = this;
    const at = field.selectionStart ?? 0;
    return at > 0 && (at !== field.selectionEnd || /[=＝(（,，+＋\-*＊\/／^&＆<＜>＞:;]\s*$/.test(field.value.slice(0, at)));
  }

  point(rect: Rect, r: number, c: number, toR: number, toC: number): void {
    const { active, field } = this;
    if (active === null) return;
    const { sheet } = this.#host.view;
    const start = this.#point?.start ?? field.selectionStart ?? 0, end = this.#point?.end ?? field.selectionEnd ?? start;
    const text = (sheet === active.sheet ? "" : `${quoteSheet(sheet.name)}!`) + rectName(rect);
    const value = field.value.slice(0, start) + text + field.value.slice(end);
    this.area.value = this.bar.value = value;
    field.focus();
    field.setSelectionRange(start + text.length, start + text.length);
    this.#point = { start, end: start + text.length, sheet, r, c, toR, toC };
    this.#changed();
  }

  get anchor(): { r: number; c: number; toR: number; toC: number } {
    const { active } = this;
    if (this.#point && this.#point.sheet === this.#host.view.sheet) return this.#point;
    const r = active?.r ?? 0, c = active?.c ?? 0;
    return { r, c, toR: r, toC: c };
  }

  // F4: カーソルの所の参照の $ を切り替える
  toggleFixed(): void {
    const { field } = this;
    const at = field.selectionStart ?? 0;
    const found = references(field.value).find(({ start, end }) => at >= start && at <= end);
    if (!found || !this.formula) return;
    const { ref, start, end } = found;
    const [row, col] = ref.fixed;
    const [r, c] = ref.kind === "cols" ? [true, !col] : ref.kind === "rows" ? [!row, true] : row && col ? [true, false] : row ? [false, true] : col ? [false, false] : [true, true];
    const text = refText({ ...ref, fixed: [r, c, r, c] });
    this.area.value = this.bar.value = field.value.slice(0, start) + text + field.value.slice(end);
    field.setSelectionRange(start + text.length, start + text.length);
    this.#point = null;
    this.#changed();
  }

  insert(text: string): void {
    const { field } = this;
    const start = field.selectionStart ?? 0, end = field.selectionEnd ?? start;
    this.area.value = this.bar.value = field.value.slice(0, start) + text + field.value.slice(end);
    field.setSelectionRange(start + text.length, start + text.length);
    this.#changed();
  }

  // ---- 関数名の候補 ----
  #suggest(): void {
    const { field } = this;
    const before = field.value.slice(0, field.selectionStart ?? 0);
    const word = this.formula && before.split('"').length % 2 === 1 ? /(?:^|[^\w.$!:'])([A-Za-z][\w.]*)$/.exec(before)?.[1].toUpperCase() : undefined;
    this.#list(word ? names.filter(name => name.startsWith(word)).slice(0, 8) : []);
  }

  #list(found: string[]): void {
    this.#names = found;
    this.#at = 0;
    const box = $("names");
    box.className = found.length ? "open" : "";
    if (found.length === 0) return;
    box.replaceChildren(...found.map((name, i) => {
      const item = make("div", i === 0 ? "item at" : "item", name);
      item.addEventListener("mousedown", (e: MouseEvent) => {
        e.preventDefault();
        this.#at = i;
        this.#complete();
      });
      return item;
    }));
    const from = this.field.getBoundingClientRect();
    box.style.left = `${from.left}px`;
    box.style.top = `${Math.min(from.bottom + 2, window.innerHeight - box.offsetHeight)}px`;
  }

  #complete(): void {
    const { field } = this;
    const at = field.selectionStart ?? 0;
    const start = at - (/[\w.]*$/.exec(field.value.slice(0, at)) as RegExpExecArray)[0].length;
    const text = `${this.#names[this.#at]}(`;
    this.area.value = this.bar.value = field.value.slice(0, start) + text + field.value.slice(at);
    field.focus();
    field.setSelectionRange(start + text.length, start + text.length);
    this.#changed();
  }

  // 候補が出ているときのキー。使ったら true
  suggestKey(key: string): boolean {
    if (this.#names.length === 0) return false;
    if (key === "ArrowDown" || key === "ArrowUp") {
      const items = $("names").children;
      items[this.#at].className = "item";
      this.#at = (this.#at + (key === "ArrowDown" ? 1 : this.#names.length - 1)) % this.#names.length;
      items[this.#at].className = "item at";
    } else if (key === "Tab") this.#complete();
    else if (key === "Escape") this.#list([]);
    else return false;
    return true;
  }
}

