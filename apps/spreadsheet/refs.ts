// 番地（A1 の形）と、数式の中の参照。行と列はどれも 0 始まり
export const ROWS = 1048576;
export const COLS = 16384;

export interface Rect { r1: number; c1: number; r2: number; c2: number }

// 数式の中の参照。fixed は $ の付いた所（r1 c1 r2 c2 の順）
export interface Ref extends Rect {
  sheet: string | null;
  kind: "cell" | "range" | "cols" | "rows";
  fixed: [boolean, boolean, boolean, boolean];
}

export const keyOf = (r: number, c: number): number => r * COLS + c;

const colNames: string[] = [];
export function colName(c: number): string {
  let name = colNames[c];
  if (name === undefined) {
    name = "";
    for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
    colNames[c] = name;
  }
  return name;
}

export function colIndex(name: string): number {
  let n = 0;
  for (let i = 0; i < name.length; i++) n = n * 26 + (name.charCodeAt(i) & 31);
  return n - 1;
}

export const address = (r: number, c: number): string => colName(c) + (r + 1);

export function rectName(rect: Rect): string {
  const { r1, c1, r2, c2 } = rect;
  if (r1 === r2 && c1 === c2) return address(r1, c1);
  if (r1 === 0 && r2 === ROWS - 1) return `${colName(c1)}:${colName(c2)}`;
  if (c1 === 0 && c2 === COLS - 1) return `${r1 + 1}:${r2 + 1}`;
  return `${address(r1, c1)}:${address(r2, c2)}`;
}

export function inside(rect: Rect, r: number, c: number): boolean {
  return r >= rect.r1 && r <= rect.r2 && c >= rect.c1 && c <= rect.c2;
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
}

export function contains(outer: Rect, inner: Rect): boolean {
  return outer.r1 <= inner.r1 && outer.c1 <= inner.c1 && outer.r2 >= inner.r2 && outer.c2 >= inner.c2;
}

export function union(a: Rect, b: Rect): Rect {
  return { r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1), r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) };
}

const SHEET = String.raw`(?:('(?:[^']|'')+'|[A-Za-z_\u0080-\uffff][\w.\u0080-\uffff]*)!)?`;
const END = String.raw`(?![\w.(!\u0080-\uffff])`;
const REFERENCE = new RegExp([
  String.raw`${SHEET}(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})(?::(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6}))?${END}`,
  String.raw`${SHEET}(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})${END}`,
  String.raw`${SHEET}(\$?)([1-9]\d{0,6}):(\$?)([1-9]\d{0,6})${END}`,
].join("|"), "y");

const unquote = (name: string | undefined): string | null =>
  name === undefined ? null : name[0] === "'" ? name.slice(1, -1).replace(/''/g, "'") : name;

function ordered(ref: Ref): Ref {
  const [r1, c1, r2, c2] = ref.fixed;
  if (ref.r1 > ref.r2) {
    [ref.r1, ref.r2] = [ref.r2, ref.r1];
    ref.fixed = [r2, c1, r1, c2];
  }
  if (ref.c1 > ref.c2) {
    [ref.c1, ref.c2] = [ref.c2, ref.c1];
    ref.fixed = [ref.fixed[0], c2, ref.fixed[2], c1];
  }
  return ref;
}

// text の at から始まる参照と、その終わりの位置
export function readRef(text: string, at: number): { ref: Ref; end: number } | null {
  REFERENCE.lastIndex = at;
  const m = REFERENCE.exec(text);
  if (m === null) return null;
  const end = REFERENCE.lastIndex;
  let ref: Ref;
  if (m[3] !== undefined) {
    const r1 = Number(m[5]) - 1, c1 = colIndex(m[3]);
    const range = m[7] !== undefined;
    const r2 = range ? Number(m[9]) - 1 : r1, c2 = range ? colIndex(m[7]) : c1;
    const f1 = m[4] === "$", f2 = m[2] === "$";
    ref = { sheet: unquote(m[1]), kind: range ? "range" : "cell", r1, c1, r2, c2, fixed: [f1, f2, range ? m[8] === "$" : f1, range ? m[6] === "$" : f2] };
  } else if (m[12] !== undefined) {
    ref = { sheet: unquote(m[10]), kind: "cols", r1: 0, r2: ROWS - 1, c1: colIndex(m[12]), c2: colIndex(m[14]), fixed: [true, m[11] === "$", true, m[13] === "$"] };
  } else {
    ref = { sheet: unquote(m[15]), kind: "rows", c1: 0, c2: COLS - 1, r1: Number(m[17]) - 1, r2: Number(m[19]) - 1, fixed: [m[16] === "$", true, m[18] === "$", true] };
  }
  ordered(ref);
  return ref.r2 < ROWS && ref.c2 < COLS ? { ref, end } : null;
}

// 「"」で囲んだ文字列と「'」で囲んだシート名の外だけを書き換える
export const outside = (f: string, change: (part: string) => string): string => f.split(/("[^"]*"|'[^']*')/).map((part, i) => (i % 2 ? part : change(part))).join("");

export function quoteSheet(name: string): string {
  return !/[\u3000\uff01-\uff5e]/.test(name) && /^[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*$/.test(name) && !/^([A-Za-z]{1,3}\d+|[Rr]\d*([Cc]\d*)?|[Cc]\d*)$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

export function refText(ref: Ref): string {
  const [f1, f2, f3, f4] = ref.fixed;
  const col = (c: number, fixed: boolean): string => (fixed ? "$" : "") + colName(c);
  const row = (r: number, fixed: boolean): string => (fixed ? "$" : "") + (r + 1);
  const sheet = ref.sheet === null ? "" : `${quoteSheet(ref.sheet)}!`;
  if (ref.kind === "cell") return sheet + col(ref.c1, f2) + row(ref.r1, f1);
  if (ref.kind === "cols") return `${sheet}${col(ref.c1, f2)}:${col(ref.c2, f4)}`;
  if (ref.kind === "rows") return `${sheet}${row(ref.r1, f1)}:${row(ref.r2, f3)}`;
  return `${sheet}${col(ref.c1, f2)}${row(ref.r1, f1)}:${col(ref.c2, f4)}${row(ref.r2, f3)}`;
}

// 文字列・エラー値・参照・名前・数を、ひとまとまりずつ取り出す
const WORD = /"(?:[^"]|"")*"|#[A-Z\/0]+[!?A]?|[A-Za-z_\\\u0080-\uffff][\w.\u0080-\uffff]*|(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;

export interface Found { ref: Ref; start: number; end: number }

export function references(formula: string): Found[] {
  const out: Found[] = [];
  for (let at = 0; at < formula.length;) {
    const code = formula.charCodeAt(at);
    // 記号と空白は読み飛ばす（$ と ' からは参照が始まりうる）
    if (code < 48 && code !== 34 && code !== 35 && code !== 36 && code !== 39 && code !== 46 || code > 57 && code < 65) {
      at++;
      continue;
    }
    const found = readRef(formula, at);
    if (found !== null) {
      out.push({ ref: found.ref, start: at, end: found.end });
      at = found.end;
      continue;
    }
    WORD.lastIndex = at;
    at = WORD.test(formula) ? WORD.lastIndex : at + 1;
  }
  return out;
}

// 数式の中の参照を書き換える。change が null を返した参照は #REF! になる
export function rewrite(formula: string, change: (ref: Ref) => Ref | null): string {
  let out = "", last = 0;
  for (const { ref, start, end } of references(formula)) {
    const next = change(ref);
    if (next === ref) continue;
    out += formula.slice(last, start) + (next === null ? "#REF!" : refText(next));
    last = end;
  }
  return last === 0 ? formula : out + formula.slice(last);
}

// 数式を別のセルに写したときの書き換え。$ のない所だけ動く
export function translate(formula: string, dr: number, dc: number): string {
  if (dr === 0 && dc === 0) return formula;
  return rewrite(formula, ref => {
    const [f1, f2, f3, f4] = ref.fixed;
    const next = {
      ...ref,
      r1: f1 ? ref.r1 : ref.r1 + dr, c1: f2 ? ref.c1 : ref.c1 + dc,
      r2: f3 ? ref.r2 : ref.r2 + dr, c2: f4 ? ref.c2 : ref.c2 + dc,
    };
    if (Math.min(next.r1, next.c1, next.r2, next.c2) < 0 || Math.max(next.r1, next.r2) >= ROWS || Math.max(next.c1, next.c2) >= COLS) return null;
    return ordered(next);
  });
}

// 行か列の挿入（n > 0）と削除（n < 0）で、at 以降が動いた後の範囲。消えたら null
export function shiftSpan(from: number, to: number, at: number, n: number, limit: number): [number, number] | null {
  if (n > 0) {
    const a = from >= at ? from + n : from, b = to >= at ? Math.min(to + n, limit - 1) : to;
    return a >= limit ? null : [a, b];
  }
  const end = at - n; // 削除する範囲の次
  const a = from >= end ? from + n : Math.min(from, at), b = to >= end ? to + n : Math.min(to, at - 1);
  return a > b ? null : [a, b];
}

export function shiftRect<T extends Rect>(rect: T, axis: "row" | "col", at: number, n: number): T | null {
  const row = axis === "row";
  if (row ? rect.r1 === 0 && rect.r2 === ROWS - 1 : rect.c1 === 0 && rect.c2 === COLS - 1) return rect; // 列全体・行全体
  const span = row ? shiftSpan(rect.r1, rect.r2, at, n, ROWS) : shiftSpan(rect.c1, rect.c2, at, n, COLS);
  if (span === null) return null;
  if (span[0] === (row ? rect.r1 : rect.c1) && span[1] === (row ? rect.r2 : rect.c2)) return rect;
  return row ? { ...rect, r1: span[0], r2: span[1] } : { ...rect, c1: span[0], c2: span[1] };
}
