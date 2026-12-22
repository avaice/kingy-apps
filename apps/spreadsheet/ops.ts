// 選んだ範囲への操作。コピー、連続データ、並べ替え、絞り込み、検索
import type { Book, Cell, Filter, Height, Sheet } from "./book.ts";
import { fieldValue, parse, quoted } from "./csv.ts";
import { isDate, show } from "./format.ts";
import { countLines, lineHeight, textWidth } from "./measure.ts";
import { COLS, contains, overlaps, references, ROWS, translate, type Rect } from "./refs.ts";
import { CellError, daysIn, parts, serial, type Value } from "./values.ts";

// 絞り込みで隠れた行を除いた、続いている範囲
export function visible(sheet: Sheet, rect: Rect): Rect[] {
  if (sheet.filtered.size === 0 || rect.r1 === rect.r2) return [rect];
  const out: Rect[] = [];
  let from = rect.r1;
  for (const r of [...sheet.filtered].filter(r => r >= rect.r1 && r <= rect.r2).sort((a, b) => a - b)) {
    if (r > from) out.push({ ...rect, r1: from, r2: r - 1 });
    from = r + 1;
  }
  if (from <= rect.r2) out.push({ ...rect, r1: from });
  return out;
}

// 中身のある所までに縮める
export function used(sheet: Sheet, rect: Rect): Rect {
  const { r, c } = sheet.extent;
  return { r1: rect.r1, c1: rect.c1, r2: Math.max(rect.r1, Math.min(rect.r2, r)), c2: Math.max(rect.c1, Math.min(rect.c2, c)) };
}

// (r, c) の周りの、空の行と列で囲まれた範囲
export function region(sheet: Sheet, r: number, c: number): Rect {
  const rect = { r1: r, c1: c, r2: r, c2: c };
  const { r: lastRow, c: lastCol } = sheet.extent;
  const filled = (r1: number, c1: number, r2: number, c2: number): boolean => {
    for (let i = Math.max(0, r1); i <= Math.min(r2, lastRow); i++) {
      const row = sheet.rows.get(i);
      if (row === undefined) continue;
      for (let j = Math.max(0, c1); j <= Math.min(c2, lastCol); j++) if ((row.get(j)?.v ?? null) !== null) return true;
    }
    return false;
  };
  for (let grown = true; grown;) {
    grown = false;
    while (rect.r2 < lastRow && filled(rect.r2 + 1, rect.c1 - 1, rect.r2 + 1, rect.c2 + 1)) rect.r2++, grown = true;
    while (rect.r1 > 0 && filled(rect.r1 - 1, rect.c1 - 1, rect.r1 - 1, rect.c2 + 1)) rect.r1--, grown = true;
    while (rect.c2 < lastCol && filled(rect.r1 - 1, rect.c2 + 1, rect.r2 + 1, rect.c2 + 1)) rect.c2++, grown = true;
    while (rect.c1 > 0 && filled(rect.r1 - 1, rect.c1 - 1, rect.r2 + 1, rect.c1 - 1)) rect.c1--, grown = true;
  }
  return rect;
}

// ---- コピーと貼り付け ----
export interface Copied { sheet: Sheet; rect: Rect; rows: number[]; cells: [number, number, Cell][]; merges: Rect[]; text: string; whole: boolean }

export function copy(book: Book, sheet: Sheet, rect: Rect): Copied {
  const whole = rect.r1 === 0 && rect.r2 === ROWS - 1 || rect.c1 === 0 && rect.c2 === COLS - 1;
  const area = used(sheet, rect);
  const rows: number[] = [];
  for (const part of visible(sheet, area)) for (let r = part.r1; r <= part.r2; r++) rows.push(r);
  const place = new Map(rows.map((r, i) => [r, i]));
  const cells: Copied["cells"] = [];
  // 一部だけを写した配列数式は、値にする
  const split = (r: number, c: number, { span }: Cell): boolean => span !== undefined
    && (sheet.filtered.size > 0 || !contains(area, { r1: r - span.r, c1: c - span.c, r2: r - span.r + span.h - 1, c2: c - span.c + span.w - 1 }));
  for (const [r, c, cell] of sheet.cells(area)) if (place.has(r)) cells.push([place.get(r) as number, c - area.c1, split(r, c, cell) ? { v: cell.v, s: cell.s } : { ...cell }]);
  const lines: string[][] = rows.map(() => []);
  for (const [r, c, cell] of cells) lines[r][c] = quoted(show(cell.v, book.styles[cell.s].format).text, "\t");
  const width = area.c2 - area.c1 + 1;
  const text = lines.map(line => Array.from({ length: width }, (_, c) => line[c] ?? "").join("\t")).join("\r\n");
  const merges = sheet.merges.filter(m => contains(area, m) && place.has(m.r1)).map(m => ({ r1: place.get(m.r1) as number, r2: (place.get(m.r1) as number) + m.r2 - m.r1, c1: m.c1 - area.c1, c2: m.c2 - area.c1 }));
  return { sheet, rect: area, rows, cells, merges, text, whole };
}

export type PasteMode = "all" | "values" | "formats";

// 貼り付けた範囲を返す。シートに入らなければ null
export function paste(book: Book, sheet: Sheet, copied: Copied, target: Rect, mode: PasteMode): Rect | null {
  const height = copied.rows.length, width = copied.rect.c2 - copied.rect.c1 + 1;
  // 選んだ範囲がちょうど何倍かなら、繰り返して埋める
  const tall = target.r2 - target.r1 + 1, wide = target.c2 - target.c1 + 1;
  const down = tall % height === 0 && tall < ROWS ? tall / height : 1, across = wide % width === 0 && wide < COLS ? wide / width : 1;
  const area = { r1: target.r1, c1: target.c1, r2: target.r1 + height * down - 1, c2: target.c1 + width * across - 1 };
  if (area.r2 >= ROWS || area.c2 >= COLS) return null;
  const cells: (Cell | undefined)[][] = Array.from({ length: height }, () => []);
  for (const [r, c, cell] of copied.cells) cells[r][c] = cell;
  if (mode === "all") book.clear(sheet, area, true);
  for (let r = area.r1; r <= area.r2; r++) {
    for (let c = area.c1; c <= area.c2; c++) {
      const i = (r - area.r1) % height, j = (c - area.c1) % width;
      const cell = cells[i][j];
      if (mode === "values") {
        const { v } = cell ?? { v: null };
        const s = sheet.styleAt(r, c), from = cell ? book.styles[cell.s].format : "";
        // 日付などは、書式がないと読めない数になる
        book.set(sheet, r, c, { v, s: typeof v === "number" && isDate(from) && book.styles[s].format === "" ? book.restyle(s, { format: from }) : s });
      } else if (mode === "formats") {
        const old = sheet.get(r, c);
        const s = cell?.s ?? copied.sheet.styleAt(copied.rows[i], copied.rect.c1 + j);
        book.set(sheet, r, c, old ? { ...old, s } : { v: null, s });
      } else if (cell) {
        const f = cell.f && translate(cell.f, r - copied.rows[i], c - copied.rect.c1 - j);
        book.set(sheet, r, c, f === undefined ? { v: cell.v, s: cell.s } : { ...cell, v: null, f });
      }
    }
  }
  if (mode !== "values" && copied.merges.length) {
    const merges = sheet.merges.filter(m => !overlaps(m, area));
    for (let y = 0; y < down; y++) {
      for (let x = 0; x < across; x++) {
        const r = area.r1 + y * height, c = area.c1 + x * width;
        merges.push(...copied.merges.map(m => ({ r1: m.r1 + r, r2: m.r2 + r, c1: m.c1 + c, c2: m.c2 + c })));
      }
    }
    book.put(sheet, "merges", merges);
  }
  return area;
}

// ほかのアプリでコピーした文字を、タブと改行で分けて入れる
export function pasteText(book: Book, sheet: Sheet, r: number, c: number, text: string): Rect | null {
  const rows = [...parse(text, "\t")];
  if (rows.length === 0) return null;
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  if (r + rows.length > ROWS || c + width > COLS) return null;
  rows.forEach((row, i) => row.forEach((field, j) => {
    const s = sheet.styleAt(r + i, c + j);
    const { v, format } = book.styles[s].format === "@" ? { v: field, format: undefined } : fieldValue(field.replace(/\r\n?/g, "\n"));
    book.value(sheet, r + i, c + j, v === "" ? null : v);
    if (format && book.styles[s].format === "") book.set(sheet, r + i, c + j, { v, s: book.restyle(s, { format }) });
  }));
  return { r1: r, c1: c, r2: r + rows.length - 1, c2: c + width - 1 };
}

// ---- 連続データ ----
const LISTS = ["日月火水木金土", "日曜日 月曜日 火曜日 水曜日 木曜日 金曜日 土曜日", "Sun Mon Tue Wed Thu Fri Sat", "Sunday Monday Tuesday Wednesday Thursday Friday Saturday", "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec",
  "January February March April May June July August September October November December", "1月 2月 3月 4月 5月 6月 7月 8月 9月 10月 11月 12月", "子丑寅卯辰巳午未申酉戌亥", "甲乙丙丁戊己庚辛壬癸"].map(list => (list.includes(" ") ? list.split(" ") : [...list]));

// 並びの続き。n 番目（0 からで、もとの長さ以上か負）の値を返す関数。単なる繰り返しなら null
function series(values: Value[], dates: boolean, step: boolean): ((n: number) => Value) | null {
  const size = values.length;
  if (values.every(v => typeof v === "number")) {
    const list = values as number[];
    if (size === 1) return dates !== step ? n => list[0] + n : null;
    // 同じ日付の続く月は、月ごとに増やす
    if (dates && list.every(Number.isInteger)) {
      const all = list.map(parts), months = (all[1].year - all[0].year) * 12 + all[1].month - all[0].month;
      if (months !== 0 && all.every((p, i) => p.day === all[0].day && (i === 0 || (p.year - all[i - 1].year) * 12 + p.month - all[i - 1].month === months))) {
        return n => {
          const at = all[0].year * 12 + all[0].month - 1 + months * n, year = Math.floor(at / 12), month = at % 12 + 1;
          return serial(year, month, Math.min(all[0].day, daysIn(year, month)));
        };
      }
    }
    // 最小二乗法の直線
    const mx = (size - 1) / 2, my = list.reduce((a, b) => a + b, 0) / size;
    let xy = 0, xx = 0;
    list.forEach((y, x) => {
      xy += (x - mx) * (y - my);
      xx += (x - mx) ** 2;
    });
    return n => Number((my + (n - mx) * xy / xx).toPrecision(14));
  }
  if (!values.every(v => typeof v === "string") || step) return null;
  const list = values as string[];
  const names = LISTS.find(names => list.every(v => names.includes(v)));
  if (names) {
    const first = names.indexOf(list[0]), gap = size > 1 ? names.indexOf(list[1]) - first : 1;
    if (list.every((v, i) => names[((first + gap * i) % names.length + names.length) % names.length] === v)) return n => names[((first + gap * n) % names.length + names.length) % names.length];
  }
  // 文字の中の、最後の数
  const split = list.map(v => /^([^]*?)(\d{1,15})(\D*)$/.exec(v));
  if (split.some(m => m === null)) return null;
  const cut = split as RegExpExecArray[];
  if (cut.some(m => m[1] !== cut[0][1] || m[3] !== cut[0][3])) return null;
  const first = Number(cut[0][2]), gap = size > 1 ? Number(cut[1][2]) - first : 1;
  if (cut.some((m, i) => Number(m[2]) !== first + gap * i)) return null;
  const pad = cut[0][2][0] === "0" ? cut[0][2].length : 0;
  return n => `${cut[0][1]}${String(Math.abs(first + gap * n)).padStart(pad, "0")}${cut[0][3]}`;
}

// source を、それを含む target まで広げる。plain なら連続データにせず、そのまま写す。step は Ctrl を押したとき
export function fill(book: Book, sheet: Sheet, source: Rect, target: Rect, plain: boolean, step = false): void {
  const vertical = target.r1 !== source.r1 || target.r2 !== source.r2;
  const size = vertical ? source.r2 - source.r1 + 1 : source.c2 - source.c1 + 1;
  const [from, to] = vertical ? [target.r1 - source.r1, target.r2 - source.r1] : [target.c1 - source.c1, target.c2 - source.c1];
  const lanes = vertical ? [source.c1, source.c2] : [source.r1, source.r2];
  for (let lane = lanes[0]; lane <= lanes[1]; lane++) {
    const at = (n: number): [number, number] => (vertical ? [source.r1 + n, lane] : [lane, source.c1 + n]);
    const cells = Array.from({ length: size }, (_, i) => {
      const cell = sheet.get(...at(i));
      return cell?.span ? { v: cell.v, s: cell.s } : cell;
    });
    const styles = Array.from({ length: size }, (_, i) => sheet.styleAt(...at(i)));
    const next = plain || cells.some(cell => cell === undefined || cell.f !== undefined || cell.v === null) ? null : series(cells.map(cell => (cell as Cell).v), isDate(book.styles[styles[0]].format), step);
    for (let n = from; n <= to; n++) {
      if (n >= 0 && n < size) continue;
      const [r, c] = at(n);
      if (sheet.filtered.has(r)) continue;
      const i = (n % size + size) % size, cell = cells[i], s = styles[i];
      if (cell?.f !== undefined) book.set(sheet, r, c, { ...cell, v: null, f: translate(cell.f, vertical ? n - i : 0, vertical ? 0 : n - i) });
      else book.set(sheet, r, c, cell === undefined && s === 0 ? undefined : { v: next ? next(n) : cell?.v ?? null, s });
    }
  }
}

// ---- 並べ替え ----
const order = (v: Value): number => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : typeof v === "boolean" ? 2 : 3);

export function sort(book: Book, sheet: Sheet, rect: Rect, col: number, down: boolean): void {
  const rows: number[] = [];
  for (const part of visible(sheet, rect)) for (let r = part.r1; r <= part.r2; r++) rows.push(r);
  const lines = rows.map(r => ({ r, key: sheet.get(r, col)?.v ?? null, cells: Array.from({ length: rect.c2 - rect.c1 + 1 }, (_, i) => sheet.get(r, rect.c1 + i)) }));
  lines.sort((a, b) => {
    // 空のセルは、いつも最後
    if (a.key === null || b.key === null) return (a.key === null ? 1 : 0) - (b.key === null ? 1 : 0);
    let n = order(a.key) - order(b.key);
    if (n === 0 && !(a.key instanceof CellError)) n = typeof a.key === "string" ? a.key.localeCompare(b.key as string, "ja") : Number(a.key) - Number(b.key);
    return down ? -n : n;
  });
  lines.forEach(({ r: from, cells }, i) => {
    const r = rows[i];
    if (r === from) return;
    cells.forEach((cell, j) => book.set(sheet, r, rect.c1 + j, cell?.f === undefined ? cell : { ...cell, v: null, f: translate(cell.f, r - from, 0) }));
  });
}

// 1 行目が見出しに見えるか。文字だけで、下に文字でない値があるか、書式が違う
export function hasHeader(book: Book, sheet: Sheet, rect: Rect): boolean {
  if (rect.r1 === rect.r2) return false;
  let differs = false;
  for (let c = rect.c1; c <= rect.c2; c++) {
    const top = sheet.get(rect.r1, c), below = sheet.get(rect.r1 + 1, c);
    if (typeof top?.v !== "string") return false;
    if (below && below.v !== null && typeof below.v !== "string") differs = true;
    const a = book.styles[sheet.styleAt(rect.r1, c)], b = book.styles[sheet.styleAt(rect.r1 + 1, c)];
    if (a.bold !== b.bold || a.fill !== b.fill) differs = true;
  }
  return differs;
}

// ---- 絞り込み ----
export const shownText = (book: Book, sheet: Sheet, r: number, c: number): string => {
  const cell = sheet.get(r, c);
  return cell ? show(cell.v, book.styles[cell.s].format).text : "";
};

const TOTAL = /(^|[^\w.])(SUM|SUBTOTAL|AGGREGATE|PRODUCT|AVERAGE|MEDIAN|COUNT|COUNTA|MAX|MIN)\(\s*(\d+\s*,\s*){0,2}$/i;

// 上の行の最大や個数に数を足す連番
const numbering = (before: string, after: string): boolean => /(^|[^\w.])(MAX|COUNT|COUNTA)\(\s*$/i.test(before) && (/^[^()]*\)\s*\+\s*\d/.test(after) || /\d\s*\+\s*\w+\(\s*$/.test(before));

// 数式の中で集計している、同じ列の上の行の範囲
function totals(sheet: Sheet, r: number, c: number): Rect[] {
  const f = sheet.get(r, c)?.f;
  if (f === undefined) return [];
  return references(f).filter(({ ref, start, end }) => {
    if (ref.sheet !== null || ref.c1 !== c || ref.c2 !== c || ref.r2 >= r) return false;
    const before = f.slice(0, start);
    return TOTAL.test(before) && !numbering(before, f.slice(end));
  }).map(({ ref }) => ref);
}

// 先頭からのすべての行を集計する、合計などの行か。前の行までの累計や連番は、データの行とみなす
export function isTotal(sheet: Sheet, r: number, rect: Rect): boolean {
  for (let c = rect.c1; c <= Math.min(rect.c2, sheet.extent.c); c++) {
    if (totals(sheet, r, c).some(({ r1, r2 }) => r1 <= rect.r1 + 1 && r2 > rect.r1 + 1 && totals(sheet, r2, c).length === 0)) return true;
  }
  return false;
}

export function applyFilter(book: Book, sheet: Sheet, filter: Filter | null): void {
  if (filter) {
    // 下に足した行も含める
    let { r2 } = filter;
    while (r2 < sheet.extent.r && !isTotal(sheet, r2 + 1, filter) && [...sheet.cells({ r1: r2 + 1, r2: r2 + 1, c1: filter.c1, c2: filter.c2 })].some(([, , cell]) => cell.v !== null)) r2++;
    filter = { ...filter, r2 };
  }
  const hidden = new Set<number>();
  if (filter && filter.shown.size) {
    for (let r = filter.r1 + 1; r <= Math.min(filter.r2, sheet.extent.r); r++) {
      for (const [c, shown] of filter.shown) {
        if (shown.has(shownText(book, sheet, r, c))) continue;
        hidden.add(r);
        break;
      }
    }
  }
  book.put(sheet, "filter", filter);
  book.put(sheet, "filtered", hidden);
}

// 列 c の値の一覧。ほかの列の条件に合う行だけを見る
export function filterValues(book: Book, sheet: Sheet, filter: Filter, c: number): string[] {
  const found = new Map<string, Value>();
  for (let r = filter.r1 + 1; r <= Math.min(filter.r2, sheet.extent.r); r++) {
    if ([...filter.shown].some(([other, shown]) => other !== c && !shown.has(shownText(book, sheet, r, other)))) continue;
    const text = shownText(book, sheet, r, c);
    if (!found.has(text)) found.set(text, sheet.get(r, c)?.v ?? null);
  }
  return [...found].sort(([a, x], [b, y]) => (a === "" ? 1 : b === "" ? -1 : typeof x === "number" && typeof y === "number" ? x - y : order(x) - order(y) || a.localeCompare(b, "ja"))).map(([text]) => text);
}

// ---- 検索 ----
export interface Query { text: string; exact: boolean; case: boolean }

// セルの中身（数式バーに出るもの）か、表示されている文字に含まれるか
export function matches(book: Book, cell: Cell, content: string, query: Query): boolean {
  const same = (text: string): boolean => {
    const [a, b] = query.case ? [text, query.text] : [text.toLowerCase(), query.text.toLowerCase()];
    return query.exact ? a === b : a.includes(b);
  };
  return same(content) || cell.f === undefined && same(show(cell.v, book.styles[cell.s].format).text);
}

export function replaced(content: string, query: Query, to: string): string {
  if (query.exact) return to;
  return content.replace(new RegExp(query.text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), query.case ? "gu" : "giu"), () => to);
}

// ---- 行の高さ ----
// 折り返しと文字の大きさに合わせる。手で決めた高さは変えない（force なら変える）
export function fitRows(book: Book, sheet: Sheet, r1: number, r2: number, force = false): void {
  const heights = fitted(book, sheet, r1, r2, force);
  if (heights) book.put(sheet, "heights", heights);
}

// 合わせた後の行の高さ。変わらなければ null
export function fitted(book: Book, sheet: Sheet, r1: number, r2: number, force = false): Map<number, Height> | null {
  const heights = new Map(sheet.heights);
  let changed = false;
  for (let r = r1; r <= Math.min(r2, Math.max(r1, sheet.extent.r)); r++) {
    const old = heights.get(r);
    if (old?.fixed && !force) continue;
    let h = sheet.height;
    for (const [c, cell] of sheet.rows.get(r) ?? []) {
      if (cell.v === null) continue;
      const style = book.styles[cell.s];
      if (!style.wrap && style.size <= 11) continue;
      const merge = sheet.mergeAt(r, c);
      if (merge && merge.r2 > merge.r1) continue;
      let lines = 1;
      if (style.wrap) {
        let width = 0;
        for (let i = c; i <= (merge?.c2 ?? c); i++) width += sheet.hiddenCols.has(i) ? 0 : sheet.widths.get(i) ?? sheet.width;
        const text = show(cell.v, style.format).text;
        width -= 7 + style.indent * 9;
        if (typeof cell.v === "string" && (text.includes("\n") || textWidth(text, style) > width)) lines = countLines(text, style, width);
      }
      h = Math.max(h, lines * lineHeight(style) + 4);
    }
    h = Math.min(546, h);
    if ((old?.h ?? sheet.height) === h && !old?.fixed) continue;
    if (h === sheet.height) heights.delete(r);
    else heights.set(r, { h, fixed: false });
    changed = true;
  }
  return changed ? heights : null;
}


// ---- 列の幅 ----
const NUMBER_PAD = 8; // セルの余白と枠線
const SAMPLE = 1000; // 幅を決めるために見る行の数
const WIDEST = 300;

// 幅を決めていない列を、入れた数や日付が収まるように広げる
export function widen(book: Book, sheet: Sheet, c: number, cell: Cell | undefined): void {
  if (cell === undefined || sheet.widths.has(c)) return;
  const style = book.styles[cell.s];
  const v = cell.f !== undefined && isDate(style.format) ? 46387.5 : cell.v; // 数式の日付は、桁の多い日で決める
  if (typeof v !== "number" || style.format === "") return;
  const width = Math.ceil(textWidth(show(v, style.format).text, style)) + NUMBER_PAD;
  if (width > sheet.width) book.put(sheet, "widths", new Map(sheet.widths).set(c, width));
}

// CSV は幅を持たないので、先頭の行に合わせる
export function fitCols(book: Book, sheet: Sheet): void {
  for (let r = 0; r <= Math.min(sheet.extent.r, SAMPLE); r++) {
    for (const [c, cell] of sheet.rows.get(r) ?? []) {
      const style = book.styles[cell.s];
      const width = Math.min(WIDEST, Math.ceil(textWidth(show(cell.v, style.format).text.split("\n")[0], style)) + NUMBER_PAD);
      if (width > (sheet.widths.get(c) ?? sheet.width)) sheet.widths.set(c, width);
    }
  }
}
