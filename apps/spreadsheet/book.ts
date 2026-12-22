// ブックの中身と、元に戻すための履歴。中身の変更は、すべて Book の set と put を通す
import { rewrite, ROWS, COLS, shiftRect, overlaps, type Rect, type Ref } from "./refs.ts";
import type { Value } from "./values.ts";

export interface Span { r: number; c: number; h: number; w: number }

// 数式のセルの v は計算の結果。それ以外の項目は、作ったあとで変えない
// raw は CSV にあった文字。表示する文字と違うときだけ、読んだときの書式と一緒に持つ
// span は、複数のセルにまたがる配列数式の中での位置と全体の大きさ。どのセルも同じ数式を持つ
export interface Cell { v: Value; f?: string; array?: boolean; span?: Span; s: number; raw?: { text: string; s: number } }

export interface Style {
  font: string; size: number; bold: boolean; italic: boolean; under: boolean; strike: boolean;
  color: string; fill: string; // 色は #rrggbb。なければ ""
  h: "" | "left" | "center" | "right"; v: "" | "top" | "middle"; wrap: boolean; indent: number;
  // 罫線は「種類 色」。なければ ""
  left: string; right: string; top: string; bottom: string;
  format: string;
  quote: boolean; // ' を付けて入力した文字列
  // 画面には出さず、xlsx に書き戻すもの
  diagonal: string; // 斜めの罫線。「向き 種類 色」
  align: string; // 文字の向きや均等割り付けなどの、alignment の属性
}

export interface Filter extends Rect { shown: Map<number, Set<string>> } // 列ごとの、表示する値
export interface Height { h: number; fixed: boolean }

export const DEFAULT_WIDTH = 72;
export const DEFAULT_HEIGHT = 20;

export class Sheet {
  name: string;
  rows = new Map<number, Map<number, Cell>>();
  widths = new Map<number, number>();
  heights = new Map<number, Height>();
  hiddenRows = new Set<number>();
  hiddenCols = new Set<number>();
  rowStyles = new Map<number, number>();
  colStyles = new Map<number, number>();
  merges: Rect[] = [];
  frozen = { r: 0, c: 0 };
  filter: Filter | null = null;
  filtered = new Set<number>(); // 絞り込みで隠れている行
  hidden = false;
  gridlines = true;
  width = DEFAULT_WIDTH;
  height = DEFAULT_HEIGHT;
  // 画面には出さず、xlsx に書き戻すもの
  extra = ""; // 余白、用紙、改ページ
  viewing = ""; // sheetView の属性
  tab = ""; // 見出しの色
  fit = false; // 1 ページに収めて印刷する
  #extent: { r: number; c: number } | null = null;

  constructor(name: string) {
    this.name = name;
  }

  get(r: number, c: number): Cell | undefined {
    return this.rows.get(r)?.get(c);
  }

  // 中身のある最後の行と列。何もなければ -1
  get extent(): { r: number; c: number } {
    if (this.#extent === null) {
      let r = -1, c = -1;
      for (const [at, row] of this.rows) {
        if (row.size === 0) continue;
        if (at > r) r = at;
        for (const col of row.keys()) if (col > c) c = col;
      }
      this.#extent = { r, c };
    }
    return this.#extent;
  }

  place(r: number, c: number, cell: Cell | undefined): void {
    let row = this.rows.get(r);
    if (cell === undefined) {
      row?.delete(c); // 空になった行も残す。行を動かす前の履歴と、行の Map を共有しているため
      if (this.#extent && (r === this.#extent.r || c === this.#extent.c)) this.#extent = null;
      return;
    }
    if (row === undefined) this.rows.set(r, row = new Map());
    row.set(c, cell);
    if (this.#extent) {
      if (r > this.#extent.r) this.#extent.r = r;
      if (c > this.#extent.c) this.#extent.c = c;
    }
  }

  touch(): void {
    this.#extent = null;
  }

  styleAt(r: number, c: number): number {
    return this.get(r, c)?.s ?? this.rowStyles.get(r) ?? this.colStyles.get(c) ?? 0;
  }

  rowHidden(r: number): boolean {
    return this.hiddenRows.has(r) || this.filtered.has(r);
  }

  mergeAt(r: number, c: number): Rect | null {
    for (const m of this.merges) if (r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) return m;
    return null;
  }

  // 範囲の中の、中身のあるセルを行の順に
  *cells(rect: Rect): Generator<[number, number, Cell]> {
    const last = Math.min(rect.r2, this.extent.r);
    const all = last - rect.r1 >= this.rows.size;
    const rows = all ? [...this.rows.keys()].filter(r => r >= rect.r1 && r <= last).sort((a, b) => a - b) : null;
    for (let i = rect.r1, n = 0; rows ? n < rows.length : i <= last; i++, n++) {
      const r = rows ? rows[n] : i;
      const row = this.rows.get(r);
      if (row === undefined) continue;
      if (rect.c2 - rect.c1 < row.size) {
        for (let c = rect.c1; c <= rect.c2; c++) {
          const cell = row.get(c);
          if (cell) yield [r, c, cell];
        }
      } else {
        for (const c of [...row.keys()].sort((a, b) => a - b)) if (c >= rect.c1 && c <= rect.c2) yield [r, c, row.get(c) as Cell];
      }
    }
  }
}

interface CellChange { sheet: Sheet; r: number; c: number; before?: Cell; after?: Cell }
interface PropChange { target: Record<string, unknown>; key: string; before: unknown; after: unknown }
export type Change = CellChange | PropChange;
interface Step { changes: Change[]; before: unknown; after: unknown; id: number }

const STEPS = 200;
const CHANGES = 400000; // 履歴に残すセルの数

export const BASE: Style = {
  font: "", size: 11, bold: false, italic: false, under: false, strike: false, color: "", fill: "", h: "", v: "", wrap: false, indent: 0,
  left: "", right: "", top: "", bottom: "", format: "", quote: false, diagonal: "", align: "",
};

export class Book {
  sheets: Sheet[] = [];
  names = new Map<string, string>(); // 名前（大文字）→ 数式
  styles: Style[] = [BASE];
  #styleIds = new Map<string, number>([[JSON.stringify(BASE), 0]]);
  #undo: Step[] = [];
  #redo: Step[] = [];
  #open: Change[] | null = null;
  #count = 1;
  #base = 0; // 履歴の始まりの状態の番号
  #view: () => unknown;
  #changed: (changes: Change[], structural: boolean) => void;
  refused = (): void => {}; // 配列数式の一部だけを変えようとして、取り消した後

  // view は元に戻すときに一緒に戻す画面の状態（選択範囲など）。changed は変更のたびに呼ばれる
  constructor(view: () => unknown, changed: (changes: Change[], structural: boolean) => void) {
    this.#view = view;
    this.#changed = changed;
  }

  // 中身を入れ替えて、履歴を消す
  load(sheets: Sheet[], styles: Style[], names: Map<string, string>): void {
    this.sheets = sheets;
    this.styles = styles;
    this.names = names;
    this.#styleIds = new Map(styles.map((style, i) => [JSON.stringify(style), i]));
    this.#undo = [];
    this.#redo = [];
    this.#base = this.#count++;
  }

  style(style: Style): number {
    const key = JSON.stringify(style);
    let id = this.#styleIds.get(key);
    if (id === undefined) {
      id = this.styles.length;
      this.styles.push(style);
      this.#styleIds.set(key, id);
    }
    return id;
  }

  restyle(id: number, change: Partial<Style>): number {
    return this.style({ ...this.styles[id], ...change });
  }

  find(name: string): Sheet | undefined {
    const key = name.toLowerCase();
    return this.sheets.find(s => s.name.toLowerCase() === key);
  }

  // 今の状態の番号。保存したときの番号と違えば、変更がある
  get state(): number {
    return this.#undo[this.#undo.length - 1]?.id ?? this.#base;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  // run の中の変更を、1 回で元に戻せるようにまとめる。取り消したら false
  edit(run: () => void): boolean {
    if (this.#open !== null) {
      run();
      return true;
    }
    const before = this.#view();
    const changes: Change[] = this.#open = [];
    const cancel = (): void => {
      for (let i = changes.length; i-- > 0;) this.#apply(changes[i], false);
    };
    try {
      run();
      if (changes.some(change => ("sheet" in change ? change.before?.span ?? change.after?.span : change.key === "rows")) && this.#split()) {
        cancel();
        this.refused();
        return false;
      }
    } catch (e) {
      cancel();
      throw e;
    } finally {
      this.#open = null;
    }
    if (changes.length === 0) return true;
    this.#undo.push({ changes, before, after: null, id: this.#count++ });
    this.#redo = [];
    let total = 0;
    for (let i = this.#undo.length; i-- > 0;) {
      total += this.#undo[i].changes.length;
      if (i < this.#undo.length - 1 && total > CHANGES || this.#undo.length - i > STEPS) {
        this.#base = this.#undo[i].id;
        this.#undo.splice(0, i + 1);
        break;
      }
    }
    this.#notify(changes);
    return true;
  }

  // 一部が欠けた配列数式があるか
  #split(): boolean {
    for (const sheet of this.sheets) {
      let rest = 0;
      for (const [r, row] of sheet.rows) {
        for (const [c, { f, span }] of row) {
          if (span === undefined) continue;
          rest++;
          if (span.r > 0 || span.c > 0) continue;
          for (let i = 0; i < span.h; i++) {
            for (let j = 0; j < span.w; j++) {
              const other = sheet.get(r + i, c + j);
              if (other === undefined || other.f !== f || other.span?.r !== i || other.span.c !== j) return true;
            }
          }
          rest -= span.h * span.w;
        }
      }
      if (rest !== 0) return true;
    }
    return false;
  }

  set(sheet: Sheet, r: number, c: number, cell: Cell | undefined): void {
    const before = sheet.get(r, c);
    if (before === cell || before && cell && before.f === cell.f && before.s === cell.s && before.array === cell.array && before.span === cell.span && (cell.f !== undefined || before.v === cell.v)) return;
    this.#record({ sheet, r, c, before, after: cell });
  }

  // 値だけを変え、書式は残す
  value(sheet: Sheet, r: number, c: number, v: Value, f?: string): void {
    const s = sheet.styleAt(r, c);
    this.set(sheet, r, c, v === null && f === undefined && s === (sheet.rowStyles.get(r) ?? sheet.colStyles.get(c) ?? 0) ? undefined : f === undefined ? { v, s } : { v, f, s });
  }

  put<T extends object, K extends keyof T & string>(target: T, key: K, after: T[K]): void {
    if (target[key] !== after) this.#record({ target: target as Record<string, unknown>, key, before: target[key], after });
  }

  #record(change: Change): void {
    if (this.#open === null) throw new Error("outside of edit");
    this.#open.push(change);
    this.#apply(change, true);
  }

  #apply(change: Change, forward: boolean): void {
    if ("sheet" in change) {
      change.sheet.place(change.r, change.c, forward ? change.after : change.before);
      return;
    }
    change.target[change.key] = forward ? change.after : change.before;
    if (change.target instanceof Sheet) change.target.touch();
  }

  #notify(changes: Change[]): void {
    this.#changed(changes, changes.some(change => !("sheet" in change) && (change.key === "rows" || change.key === "sheets" || change.key === "name" || change.key === "names")));
  }

  // 戻した画面の状態を返す
  undo(): unknown {
    const step = this.#undo.pop();
    if (step === undefined) return null;
    step.after = this.#view();
    for (let i = step.changes.length; i-- > 0;) this.#apply(step.changes[i], false);
    this.#redo.push(step);
    this.#notify(step.changes);
    return step.before;
  }

  redo(): unknown {
    const step = this.#redo.pop();
    if (step === undefined) return null;
    for (const change of step.changes) this.#apply(change, true);
    this.#undo.push(step);
    this.#notify(step.changes);
    return step.after;
  }

  // すべての数式の参照を書き換える。home は数式のあるシート
  adjust(change: (ref: Ref, home: Sheet | null) => Ref | null, skip?: (sheet: Sheet, r: number, c: number) => boolean): void {
    for (const sheet of this.sheets) {
      for (const [r, row] of sheet.rows) {
        for (const [c, cell] of row) {
          if (cell.f === undefined || skip?.(sheet, r, c)) continue;
          const f = rewrite(cell.f, ref => change(ref, sheet));
          if (f !== cell.f) this.set(sheet, r, c, { ...cell, f });
        }
      }
    }
    let names: Map<string, string> | null = null;
    for (const [name, f] of this.names) {
      const next = rewrite(f, ref => change(ref, null));
      if (next !== f) (names ??= new Map(this.names)).set(name, next);
    }
    if (names) this.put(this as { names: Map<string, string> }, "names", names);
  }

  // 行か列を挿入する（n > 0）、削除する（n < 0）
  shift(sheet: Sheet, axis: "row" | "col", at: number, n: number): void {
    const row = axis === "row";
    const key = sheet.name.toLowerCase();
    this.adjust((ref, home) => ((ref.sheet === null ? home === sheet : ref.sheet.toLowerCase() === key) ? shiftRect(ref, axis, at, n) : ref));
    const move = (i: number): number => (i < at ? i : n < 0 && i < at - n ? -1 : i + n);
    const limit = row ? ROWS : COLS;
    const fits = (i: number): boolean => i >= 0 && i < limit;
    function shiftMap<T>(map: Map<number, T>): Map<number, T> {
      const out = new Map<number, T>();
      for (const [i, value] of map) if (fits(move(i))) out.set(move(i), value);
      return out;
    }
    const shiftSet = (set: Set<number>): Set<number> => new Set([...set].map(move).filter(fits));
    if (row) {
      this.put(sheet, "rows", shiftMap(sheet.rows));
      this.put(sheet, "heights", shiftMap(sheet.heights));
      this.put(sheet, "hiddenRows", shiftSet(sheet.hiddenRows));
      this.put(sheet, "filtered", shiftSet(sheet.filtered));
      this.put(sheet, "rowStyles", shiftMap(sheet.rowStyles));
    } else {
      const rows = new Map<number, Map<number, Cell>>();
      for (const [r, cells] of sheet.rows) {
        const next = shiftMap(cells);
        if (next.size) rows.set(r, next);
      }
      this.put(sheet, "rows", rows);
      this.put(sheet, "widths", shiftMap(sheet.widths));
      this.put(sheet, "hiddenCols", shiftSet(sheet.hiddenCols));
      this.put(sheet, "colStyles", shiftMap(sheet.colStyles));
    }
    const merges = sheet.merges.map(m => shiftRect(m, axis, at, n)).filter((m): m is Rect => m !== null && (m.r1 !== m.r2 || m.c1 !== m.c2));
    this.put(sheet, "merges", merges);
    if (sheet.filter) {
      const rect = shiftRect(sheet.filter, axis, at, n);
      this.put(sheet, "filter", rect && { ...rect, shown: row ? rect.shown : shiftMap(rect.shown) });
      if (rect === null) this.put(sheet, "filtered", new Set<number>());
    }
    const frozen = row ? sheet.frozen.r : sheet.frozen.c;
    if (frozen > at) {
      const next = n > 0 ? frozen + n : Math.max(at, frozen + n);
      this.put(sheet, "frozen", row ? { r: next, c: sheet.frozen.c } : { r: sheet.frozen.r, c: next });
    }
    // 挿入した所は、手前の行か列の書式と大きさに合わせる
    if (n > 0 && at > 0) this.#extend(sheet, axis, at, n);
  }

  #extend(sheet: Sheet, axis: "row" | "col", at: number, n: number): void {
    if (axis === "row") {
      const style = sheet.rowStyles.get(at - 1);
      if (style !== undefined) {
        const next = new Map(sheet.rowStyles);
        for (let i = 0; i < n; i++) next.set(at + i, style);
        this.put(sheet, "rowStyles", next);
      }
      for (const [c, cell] of sheet.rows.get(at - 1) ?? []) {
        if (cell.s !== 0) for (let i = 0; i < n; i++) this.set(sheet, at + i, c, { v: null, s: cell.s });
      }
      return;
    }
    const width = sheet.widths.get(at - 1), style = sheet.colStyles.get(at - 1);
    if (width !== undefined) {
      const next = new Map(sheet.widths);
      for (let i = 0; i < n; i++) next.set(at + i, width);
      this.put(sheet, "widths", next);
    }
    if (style !== undefined) {
      const next = new Map(sheet.colStyles);
      for (let i = 0; i < n; i++) next.set(at + i, style);
      this.put(sheet, "colStyles", next);
    }
    for (const [r, row] of [...sheet.rows]) {
      const s = row.get(at - 1)?.s;
      if (s) for (let i = 0; i < n; i++) this.set(sheet, r, at + i, { v: null, s });
    }
  }

  // 切り取ったセルを貼り付ける。移した範囲を指す数式も付いていく
  move(from: Sheet, rect: Rect, to: Sheet, r: number, c: number): void {
    const dr = r - rect.r1, dc = c - rect.c1;
    const target = { r1: r, c1: c, r2: rect.r2 + dr, c2: rect.c2 + dc };
    const cells = [...from.cells(rect)];
    const inSource = (ref: Ref, home: Sheet | null): boolean => (ref.sheet === null ? home === from : ref.sheet.toLowerCase() === from.name.toLowerCase())
      && ref.r1 >= rect.r1 && ref.r2 <= rect.r2 && ref.c1 >= rect.c1 && ref.c2 <= rect.c2;
    const moved = (ref: Ref, home: Sheet | null): Ref => {
      const next = { ...ref, r1: ref.r1 + dr, r2: ref.r2 + dr, c1: ref.c1 + dc, c2: ref.c2 + dc };
      if (from !== to) next.sheet = home === to ? null : to.name;
      return next;
    };
    const within = (sheet: Sheet, i: number, j: number): boolean => sheet === from && i >= rect.r1 && i <= rect.r2 && j >= rect.c1 && j <= rect.c2;
    this.adjust((ref, home) => (inSource(ref, home) ? moved(ref, home) : ref), within);
    const merges = from.merges.filter(m => overlaps(m, rect));
    this.clear(from, rect, true);
    this.clear(to, target, true);
    for (const [i, j, cell] of cells) {
      // 移したセルの数式は、もとのシートを指し続ける
      const f = cell.f && rewrite(cell.f, ref => (inSource(ref, from) ? moved(ref, to) : ref.sheet === null && from !== to ? { ...ref, sheet: from.name } : ref));
      this.set(to, i + dr, j + dc, f === undefined ? cell : { ...cell, f });
    }
    if (merges.length) this.put(to, "merges", [...to.merges, ...merges.map(m => ({ r1: m.r1 + dr, c1: m.c1 + dc, r2: m.r2 + dr, c2: m.c2 + dc }))]);
  }

  // 中身を消す。all なら書式と結合も消す
  clear(sheet: Sheet, rect: Rect, all: boolean): void {
    for (const [r, c, cell] of [...sheet.cells(rect)]) {
      if (all) this.set(sheet, r, c, (sheet.rowStyles.get(r) ?? sheet.colStyles.get(c)) === undefined ? undefined : { v: null, s: 0 });
      else if (cell.v !== null || cell.f !== undefined) this.value(sheet, r, c, null);
    }
    if (all && sheet.merges.some(m => overlaps(m, rect))) this.put(sheet, "merges", sheet.merges.filter(m => !overlaps(m, rect)));
  }

  rename(sheet: Sheet, name: string): void {
    const old = sheet.name.toLowerCase();
    this.adjust(ref => (ref.sheet?.toLowerCase() === old ? { ...ref, sheet: name } : ref));
    this.put(sheet, "name", name);
  }

  remove(sheet: Sheet): void {
    const old = sheet.name.toLowerCase();
    this.adjust(ref => (ref.sheet?.toLowerCase() === old ? null : ref));
    this.arrange(this.sheets.filter(s => s !== sheet));
  }

  // シートの並びを変える。シートごとの名前（名前@番号）の番号も合わせる
  arrange(sheets: Sheet[]): void {
    const names = new Map<string, string>();
    for (const [name, f] of this.names) {
      const at = name.lastIndexOf("@");
      const to = at < 0 ? 0 : sheets.indexOf(this.sheets[Number(name.slice(at + 1))]);
      if (to >= 0) names.set(at < 0 ? name : `${name.slice(0, at)}@${to}`, f);
    }
    this.put(this as { names: Map<string, string> }, "names", names);
    this.put(this as { sheets: Sheet[] }, "sheets", sheets);
  }

  // 範囲の書式を変える。行全体・列全体なら、空のセルは行と列に覚えさせる
  format(sheet: Sheet, rect: Rect, change: (style: Style, r: number, c: number) => Partial<Style>): void {
    const memo = new Map<number, number>();
    const plain = change.length < 2; // 場所によらない変更
    const next = (id: number, r: number, c: number): number => {
      if (!plain) return this.restyle(id, change(this.styles[id], r, c));
      let to = memo.get(id);
      if (to === undefined) memo.set(id, to = this.restyle(id, change(this.styles[id], r, c)));
      return to;
    };
    const cols = rect.r1 === 0 && rect.r2 === ROWS - 1, rows = rect.c1 === 0 && rect.c2 === COLS - 1;
    if (!cols && !rows) {
      for (let r = rect.r1; r <= rect.r2; r++) {
        for (let c = rect.c1; c <= rect.c2; c++) {
          const cell = sheet.get(r, c);
          this.set(sheet, r, c, cell ? { ...cell, s: next(cell.s, r, c) } : { v: null, s: next(sheet.styleAt(r, c), r, c) });
        }
      }
      return;
    }
    for (const [r, c, cell] of [...sheet.cells(rect)]) this.set(sheet, r, c, { ...cell, s: next(cell.s, r, c) });
    const rowStyles = new Map(sheet.rowStyles);
    if (cols) {
      const styles = new Map(sheet.colStyles);
      for (let c = rect.c1; c <= rect.c2; c++) {
        styles.set(c, next(styles.get(c) ?? 0, -1, c));
        if (!rows) for (const [r, id] of sheet.rowStyles) if (!sheet.get(r, c)) this.set(sheet, r, c, { v: null, s: next(id, r, c) });
      }
      this.put(sheet, "colStyles", styles);
      if (!rows) return;
      for (const [r, id] of rowStyles) rowStyles.set(r, next(id, r, -1));
      this.put(sheet, "rowStyles", rowStyles);
      return;
    }
    // いちばん多い列の書式を行に覚えさせ、違う列にだけ空のセルを作る
    const counts = new Map([[0, COLS - sheet.colStyles.size]]);
    for (const id of sheet.colStyles.values()) counts.set(id, (counts.get(id) ?? 0) + 1);
    const [base] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
    const others: [number, number][] = [];
    if (counts.size > 1) {
      for (let c = 0; c < COLS; c++) {
        const id = sheet.colStyles.get(c) ?? 0;
        if (id !== base) others.push([c, id]);
      }
    }
    for (let r = rect.r1; r <= rect.r2; r++) {
      const own = rowStyles.get(r);
      if (own === undefined) for (const [c, id] of others) if (!sheet.get(r, c)) this.set(sheet, r, c, { v: null, s: next(id, r, c) });
      rowStyles.set(r, next(own ?? base, r, -1));
    }
    this.put(sheet, "rowStyles", rowStyles);
  }
}
