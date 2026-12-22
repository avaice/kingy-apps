// 数式の計算と、セルの依存関係。変わったセルに関係する数式だけを計算し直す
import { Book, Sheet, type Cell, type Change } from "./book.ts";
import { functions, lazy, resized, VOLATILE, type Argument } from "./functions.ts";
import { parse, type Node } from "./formula.ts";
import { keyOf, ROWS, type Rect } from "./refs.ts";
import { plain, readInput } from "./format.ts";
import { CellError, CIRCULAR, DIV, NA, NAME, NUM, REF, VALUE, type Value } from "./values.ts";

export class Range implements Rect {
  sheet: Sheet;
  r1: number;
  c1: number;
  r2: number;
  c2: number;

  constructor(sheet: Sheet, r1: number, c1: number, r2: number, c2: number) {
    this.sheet = sheet;
    this.r1 = r1;
    this.c1 = c1;
    this.r2 = r2;
    this.c2 = c2;
  }

  get height(): number {
    return this.r2 - this.r1 + 1;
  }

  get width(): number {
    return this.c2 - this.c1 + 1;
  }

  at(r: number, c: number): Value {
    return this.sheet.get(this.r1 + r, this.c1 + c)?.v ?? null;
  }
}

export class Grid {
  rows: Value[][];

  constructor(rows: Value[][]) {
    this.rows = rows;
  }

  get height(): number {
    return this.rows.length;
  }

  get width(): number {
    return this.rows[0]?.length ?? 0;
  }

  at(r: number, c: number): Value {
    return this.rows[r]?.[c] ?? null;
  }
}

export type Many = Range | Grid;
export type Result = Value | Many;
export const isMany = (v: Result): v is Many => v instanceof Range || v instanceof Grid;

interface Formula {
  sheet: Sheet; r: number; c: number; cell: Cell;
  tree: Node | null;
  uses: Range[];
  volatile: boolean;
  unknown: boolean; // 知らない関数や名前を使っている
  array: boolean; // 範囲を 1 つずつ計算した
  state: 0 | 1 | 2; // 計算前、計算中、計算済み
  circular: boolean;
  result?: Result; // 複数のセルにまたがる配列数式の、全体の結果
}

interface Watch { r1: number; r2: number; c1: number; c2: number; users: Set<Formula> }
interface Graph { formulas: Map<number, Map<number, Formula>>; cells: Map<number, Set<Formula>>; columns: Map<number, Map<string, Watch>>; wide: Map<string, Watch> }

const WIDE = 32; // これより多くの列にまたがる範囲は、列ごとに分けない
const BULK = 5000; // これより多くのセルが変わったら、全部計算し直す

export function toNumber(v: Value): number {
  if (typeof v === "number") return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof CellError) throw v;
  const read = readInput(v).v;
  if (typeof read !== "number") throw VALUE;
  return read;
}

const TYPE: Record<string, number> = { number: 0, string: 1, boolean: 2 };
export function compare(a: Value, b: Value): number {
  if (a instanceof CellError) throw a;
  if (b instanceof CellError) throw b;
  a ??= typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  b ??= typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  if (typeof a !== typeof b) return TYPE[typeof a] - TYPE[typeof b];
  if (typeof a === "string") {
    a = a.toLowerCase();
    b = (b as string).toLowerCase();
  }
  return a < (b as typeof a) ? -1 : a > (b as typeof a) ? 1 : 0;
}

export class Engine {
  book: Book;
  #graphs = new Map<Sheet, Graph>();
  #volatile = new Set<Formula>();
  #clean = new Set<string>(); // この計算の間、未計算の数式がないと分かった範囲
  #indexes = new Map<string, Map<string | number | boolean, number[]>>();
  #ids = new Map<Sheet, number>();
  home!: Formula; // 計算中の数式
  #inner = 0; // 範囲を受け取る関数の引数の中

  constructor(book: Book) {
    this.book = book;
  }

  // ---- 依存関係 ----
  #graph(sheet: Sheet): Graph {
    let graph = this.#graphs.get(sheet);
    if (graph === undefined) this.#graphs.set(sheet, graph = { formulas: new Map(), cells: new Map(), columns: new Map(), wide: new Map() });
    return graph;
  }

  #watch(use: Range, user: Formula, on: boolean): void {
    const graph = this.#graph(use.sheet);
    if (use.r1 === use.r2 && use.c1 === use.c2) {
      const key = keyOf(use.r1, use.c1);
      let users = graph.cells.get(key);
      if (on) {
        if (users === undefined) graph.cells.set(key, users = new Set());
        users.add(user);
      } else if (users?.delete(user) && users.size === 0) graph.cells.delete(key);
      return;
    }
    const name = `${use.r1}:${use.r2}:${use.c1}:${use.c2}`;
    const maps: Map<string, Watch>[] = [];
    if (use.c2 - use.c1 >= WIDE) maps.push(graph.wide);
    else {
      for (let c = use.c1; c <= use.c2; c++) {
        let map = graph.columns.get(c);
        if (map === undefined) graph.columns.set(c, map = new Map());
        maps.push(map);
      }
    }
    for (const map of maps) {
      let watch = map.get(name);
      if (on) {
        if (watch === undefined) map.set(name, watch = { r1: use.r1, r2: use.r2, c1: use.c1, c2: use.c2, users: new Set() });
        watch.users.add(user);
      } else if (watch?.users.delete(user) && watch.users.size === 0) map.delete(name);
    }
  }

  #scan(node: Node, out: Formula, seen: Set<string>): void {
    switch (node.kind) {
      case "ref": {
        const sheet = node.ref.sheet === null ? out.sheet : this.book.find(node.ref.sheet);
        if (sheet) out.uses.push(new Range(sheet, node.ref.r1, node.ref.c1, node.ref.r2, node.ref.c2));
        return;
      }
      case "name": {
        const tree = this.#name(node.name, out.sheet);
        if (tree === null) out.unknown = true;
        else if (!seen.has(node.name)) this.#scan(tree, out, seen.add(node.name));
        return;
      }
      case "call":
        if (VOLATILE.has(node.name)) out.volatile = true;
        if (!functions.has(node.name) && !lazy.has(node.name)) out.unknown = true;
        for (const arg of node.args) if (arg) this.#scan(arg, out, seen);
        if ((node.name === "SUMIF" || node.name === "AVERAGEIF") && node.args[2]) this.#widened(node.args[0], node.args[2], out);
        return;
      case "binary":
        this.#scan(node.b, out, seen);
      // fallthrough
      case "unary":
        this.#scan(node.a, out, seen);
    }
  }

  // SUMIF の合計範囲は、条件の範囲と同じ大きさまで使う
  #widened(like: Node | null, target: Node, out: Formula): void {
    const find = (node: Node | null): Range | null => {
      if (node?.kind === "name") node = this.#name(node.name, out.sheet);
      if (node?.kind !== "ref") return null;
      const sheet = node.ref.sheet === null ? out.sheet : this.book.find(node.ref.sheet);
      return sheet ? new Range(sheet, node.ref.r1, node.ref.c1, node.ref.r2, node.ref.c2) : null;
    };
    const a = find(like), b = find(target);
    if (a && b) out.uses.push(resized(b, a));
  }

  #names = new Map<string, { text: string; tree: Node | null }>();
  // sheet だけの名前があれば、それを使う
  #name(name: string, sheet: Sheet): Node | null {
    const { names } = this.book, local = `${name}@${this.book.sheets.indexOf(sheet)}`;
    if (names.has(local)) name = local;
    const text = names.get(name);
    if (text === undefined) return null;
    let entry = this.#names.get(name);
    if (entry?.text !== text) {
      let tree: Node | null = null;
      try {
        tree = parse(text);
      } catch { /* 読めない名前は、ないものとして扱う */ }
      this.#names.set(name, entry = { text, tree });
    }
    return entry.tree;
  }

  #add(sheet: Sheet, r: number, c: number, cell: Cell): Formula {
    const formula: Formula = { sheet, r, c, cell, tree: null, uses: [], volatile: false, unknown: false, array: false, state: 0, circular: false };
    try {
      formula.tree = parse(cell.f as string);
      this.#scan(formula.tree, formula, new Set());
      const { span } = cell;
      if (span && (span.r || span.c)) formula.uses.push(new Range(sheet, r - span.r, c - span.c, r - span.r, c - span.c));
    } catch {
      formula.tree = null;
      formula.unknown = true;
    }
    const { formulas } = this.#graph(sheet);
    let column = formulas.get(c);
    if (column === undefined) formulas.set(c, column = new Map());
    column.set(r, formula);
    for (const use of formula.uses) this.#watch(use, formula, true);
    if (formula.volatile) this.#volatile.add(formula);
    return formula;
  }

  #drop(sheet: Sheet, r: number, c: number): void {
    const column = this.#graph(sheet).formulas.get(c);
    const formula = column?.get(r);
    if (column === undefined || formula === undefined) return;
    column.delete(r);
    for (const use of formula.uses) this.#watch(use, formula, false);
    this.#volatile.delete(formula);
    formula.state = 2;
  }

  formula(sheet: Sheet, r: number, c: number): Formula | undefined {
    return this.#graphs.get(sheet)?.formulas.get(c)?.get(r);
  }

  // すべての数式を読み直す。saved なら、ファイルにあった計算の結果をそのまま使う
  async load(saved: boolean, tick: () => Promise<void> | void): Promise<void> {
    this.#reset();
    const todo: Formula[] = [];
    let n = 0;
    for (const sheet of this.book.sheets) {
      for (const [r, row] of sheet.rows) {
        for (const [c, cell] of row) {
          if (cell.f === undefined) continue;
          const formula = this.#add(sheet, r, c, cell);
          if (saved && cell.v !== null && !formula.volatile) formula.state = 2;
          else todo.push(formula);
          if (++n % 500 === 0) await tick();
        }
      }
    }
    for (const formula of this.#mark(todo)) {
      this.#calculate(formula);
      if (++n % 500 === 0) await tick();
    }
  }

  // 計算できず、ファイルにあった結果を残している数式
  get stale(): Formula[] {
    return this.#all().filter(({ unknown, cell }) => unknown && !cell.span?.r && !cell.span?.c && cell.v !== null && cell.v !== NAME);
  }

  #reset(): void {
    this.#graphs.clear();
    this.#volatile.clear();
    this.#clean.clear();
    this.#indexes.clear();
    this.#names.clear();
  }

  #all(): Formula[] {
    const out: Formula[] = [];
    for (const { formulas } of this.#graphs.values()) for (const column of formulas.values()) for (const formula of column.values()) out.push(formula);
    return out;
  }

  // 変更を受けて計算し直す
  update(changes: Change[], structural: boolean): void {
    let todo: Formula[] = [];
    if (structural) {
      this.#reset();
      for (const sheet of this.book.sheets) for (const [r, row] of sheet.rows) for (const [c, cell] of row) if (cell.f !== undefined) this.#add(sheet, r, c, cell);
      todo = this.#all();
    } else {
      const seen = new Map<Sheet, Set<number>>();
      const done = new Set<Watch>();
      let count = 0;
      for (const change of changes) {
        if (!("sheet" in change)) continue;
        const { sheet, r, c, before, after } = change;
        const now = sheet.get(r, c);
        if (before?.f === after?.f && before?.array === after?.array && (after?.f !== undefined || (before?.v ?? null) === (after?.v ?? null))) {
          // 書式だけの変更
          const formula = after?.f === undefined ? undefined : this.formula(sheet, r, c);
          if (formula && now) formula.cell = now;
          continue;
        }
        let cells = seen.get(sheet);
        if (cells === undefined) seen.set(sheet, cells = new Set());
        if (cells.has(keyOf(r, c))) continue;
        cells.add(keyOf(r, c));
        count++;
        this.#drop(sheet, r, c);
        if (now?.f !== undefined) todo.push(this.#add(sheet, r, c, now));
        else if (count <= BULK) this.#users(sheet, r, c, todo, done);
      }
      if (count === 0) return;
      if (count > BULK) todo = this.#all();
    }
    for (const formula of this.#mark([...todo, ...this.#volatile])) this.#calculate(formula);
    this.#clean.clear();
    this.#indexes.clear();
  }

  // RAND や NOW を計算し直す
  refresh(): void {
    for (const formula of this.#mark(this.#all())) this.#calculate(formula);
    this.#clean.clear();
    this.#indexes.clear();
  }

  // (r, c) を使う数式を out に足す。done にある範囲は、もう足してある
  #users(sheet: Sheet, r: number, c: number, out: Formula[], done: Set<Watch>): void {
    const graph = this.#graphs.get(sheet);
    if (graph === undefined) return;
    for (const user of graph.cells.get(keyOf(r, c)) ?? []) out.push(user);
    for (const watches of [graph.columns.get(c), graph.wide]) {
      for (const watch of watches?.values() ?? []) {
        if (r < watch.r1 || r > watch.r2 || c < watch.c1 || c > watch.c2 || done.has(watch)) continue;
        done.add(watch);
        for (const user of watch.users) out.push(user);
      }
    }
  }

  // 影響を受ける数式を、すべて未計算にする
  #mark(from: Formula[]): Set<Formula> {
    this.#clean.clear();
    this.#indexes.clear();
    const dirty = new Set(from);
    const done = new Set<Watch>();
    for (const formula of dirty) {
      formula.state = 0;
      formula.circular = false;
      const next: Formula[] = [];
      this.#users(formula.sheet, formula.r, formula.c, next, done);
      for (const user of next) dirty.add(user);
    }
    return dirty;
  }

  // 範囲の中の、まだ計算していない数式
  #pending(range: Range, out: Formula[]): void {
    const graph = this.#graphs.get(range.sheet);
    if (graph === undefined) return;
    if (range.r1 === range.r2 && range.c1 === range.c2) {
      const formula = graph.formulas.get(range.c1)?.get(range.r1);
      if (formula && formula.state !== 2) out.push(formula);
      return;
    }
    const id = this.#id(range);
    if (this.#clean.has(id)) return;
    const before = out.length;
    const check = (column: Map<number, Formula>): void => {
      if (column.size < range.height) {
        for (const formula of column.values()) if (formula.state !== 2 && formula.r >= range.r1 && formula.r <= range.r2) out.push(formula);
      } else {
        for (let r = range.r1; r <= range.r2; r++) {
          const formula = column.get(r);
          if (formula && formula.state !== 2) out.push(formula);
        }
      }
    };
    if (range.width > graph.formulas.size) {
      for (const [c, column] of graph.formulas) if (c >= range.c1 && c <= range.c2) check(column);
    } else {
      for (let c = range.c1; c <= range.c2; c++) {
        const column = graph.formulas.get(c);
        if (column) check(column);
      }
    }
    if (out.length === before) this.#clean.add(id);
  }

  #id(range: Range): string {
    let id = this.#ids.get(range.sheet);
    if (id === undefined) this.#ids.set(range.sheet, id = this.#ids.size);
    return `${id}:${range.r1}:${range.r2}:${range.c1}:${range.c2}`;
  }

  // 使っているセルを先に計算する。長くつながった数式でもあふれないように、再帰しない
  #calculate(root: Formula): void {
    if (root.state === 2) return;
    const stack = [root];
    while (stack.length) {
      const formula = stack[stack.length - 1];
      if (formula.state === 2) {
        stack.pop();
        continue;
      }
      if (formula.state === 0) {
        formula.state = 1;
        const pending: Formula[] = [];
        for (const use of formula.uses) this.#pending(use, pending);
        let wait = false;
        for (const next of pending) {
          if (next.state === 1) formula.circular = true;
          else {
            stack.push(next);
            wait = true;
          }
        }
        if (wait) continue;
      }
      stack.pop();
      this.#evaluate(formula);
      formula.state = 2;
    }
  }

  // INDIRECT など、計算して初めて分かる範囲を先に計算する
  ensure(range: Range): Range {
    const pending: Formula[] = [];
    this.#pending(range, pending);
    if (pending.some(formula => formula.state === 1)) throw CIRCULAR;
    const { home } = this, inner = this.#inner;
    for (const formula of pending) this.#calculate(formula);
    this.home = home;
    this.#inner = inner;
    return range;
  }

  #evaluate(formula: Formula): void {
    const { cell } = formula;
    if (formula.unknown) {
      cell.v ??= NAME; // ファイルから読んだ結果があれば残す
      return;
    }
    if (formula.circular) {
      cell.v = CIRCULAR;
      return;
    }
    if (cell.span) {
      const { span } = cell;
      const first = this.formula(formula.sheet, formula.r - span.r, formula.c - span.c) ?? formula;
      if (first === formula || first.result === undefined) first.result = this.#whole(first);
      const { result } = first;
      cell.v = (isMany(result) ? result.at(result.height === 1 ? 0 : span.r, result.width === 1 ? 0 : span.c) : result) ?? 0;
      if (isMany(result) && (span.r >= result.height && result.height > 1 || span.c >= result.width && result.width > 1)) cell.v = NA;
      return;
    }
    this.home = formula;
    this.#inner = 0;
    formula.array = cell.array === true;
    try {
      let result = this.evaluate(formula.tree as Node);
      if (isMany(result)) result = cell.array ? result.at(0, 0) : this.#single(result);
      cell.v = result === null ? 0 : typeof result === "number" && !Number.isFinite(result) ? NUM : result;
    } catch (e) {
      if (!(e instanceof CellError)) {
        if (!(e instanceof RangeError)) throw e;
        e = NUM;
      }
      cell.v = e as CellError;
    }
  }

  #whole(formula: Formula): Result {
    this.home = formula;
    this.#inner = 0;
    try {
      return this.evaluate(formula.tree as Node);
    } catch (e) {
      if (e instanceof CellError) return e;
      if (e instanceof RangeError) return NUM;
      throw e;
    }
  }

  // 1 つの値が要る所の範囲。同じ行か列の値にして、なければ左上にする
  #single(many: Many): Value {
    if (many instanceof Range) {
      if (many.width === 1 && this.home.r >= many.r1 && this.home.r <= many.r2) return many.at(this.home.r - many.r1, 0);
      if (many.height === 1 && this.home.c >= many.c1 && this.home.c <= many.c2) return many.at(0, this.home.c - many.c1);
    }
    return many.at(0, 0);
  }

  // 範囲の中にしかない 1 つの値か、1 つずつ計算する範囲
  #operand(value: Result): Result {
    if (!isMany(value)) return value;
    if (value.width === 1 && value.height === 1) return value.at(0, 0);
    if (value instanceof Range && this.#inner === 0 && !this.home.cell.array) {
      if (value.width === 1 && this.home.r >= value.r1 && this.home.r <= value.r2 || value.height === 1 && this.home.c >= value.c1 && this.home.c <= value.c2) return this.#single(value);
    }
    return value;
  }

  evaluate(node: Node): Result {
    switch (node.kind) {
      case "value":
        if (node.value instanceof CellError) throw node.value;
        return node.value;
      case "ref": {
        const { ref } = node;
        const sheet = ref.sheet === null ? this.home.sheet : this.book.find(ref.sheet);
        if (sheet === undefined) throw REF;
        if (ref.kind !== "cell") return new Range(sheet, ref.r1, ref.c1, ref.r2, ref.c2);
        const v = sheet.get(ref.r1, ref.c1)?.v ?? null;
        if (v instanceof CellError) throw v;
        return v;
      }
      case "name": {
        const tree = this.#name(node.name, this.home.sheet);
        if (tree === null) throw NAME;
        return this.evaluate(tree);
      }
      case "array":
        return new Grid(node.rows);
      case "unary": {
        const { op } = node;
        return this.spread([this.#operand(this.evaluate(node.a))], ([v]) => (op === "+" ? v : op === "-" ? -toNumber(v) : toNumber(v) / 100));
      }
      case "binary": {
        const { op } = node;
        if (op === ":") {
          const a = this.range(node.a), b = this.range(node.b);
          if (a.sheet !== b.sheet) throw REF;
          return this.ensure(new Range(a.sheet, Math.min(a.r1, b.r1), Math.min(a.c1, b.c1), Math.max(a.r2, b.r2), Math.max(a.c2, b.c2)));
        }
        const a = this.#operand(this.evaluate(node.a)), b = this.#operand(this.evaluate(node.b));
        if (isMany(a) || isMany(b)) return this.spread([a, b], ([x, y]) => operate(op, x, y));
        return operate(op, a, b);
      }
      case "call":
        return this.#call(node.name, node.args);
    }
  }

  // 参照としての範囲
  range(node: Node | null): Range {
    if (node?.kind === "ref") {
      const { ref } = node;
      const sheet = ref.sheet === null ? this.home.sheet : this.book.find(ref.sheet);
      if (sheet === undefined) throw REF;
      return new Range(sheet, ref.r1, ref.c1, ref.r2, ref.c2);
    }
    if (node?.kind === "name") {
      const tree = this.#name(node.name, this.home.sheet);
      if (tree) return this.range(tree);
    }
    const value = node && this.evaluate(node);
    if (value instanceof Range) return value;
    throw VALUE;
  }

  // 範囲のまま受け取る引数
  many(node: Node | null): Result {
    if (node === null) return null;
    if (node.kind === "ref") return this.range(node);
    this.#inner++;
    try {
      return this.evaluate(node);
    } finally {
      this.#inner--;
    }
  }

  scalar(node: Node | null): Result {
    return node === null ? null : this.#operand(this.evaluate(node));
  }

  // 範囲の混ざった引数を、1 つずつ計算する
  spread(args: Result[], run: (values: Value[]) => Value): Result {
    if (!args.some(isMany)) return run(args as Value[]);
    let height = 1, width = 1;
    for (const arg of args) {
      if (!isMany(arg)) continue;
      // 列全体などは、中身のある所まで
      const h = arg instanceof Range && arg.r2 === ROWS - 1 ? Math.max(1, arg.sheet.extent.r + 1 - arg.r1) : arg.height;
      const w = arg instanceof Range && arg.width > 256 ? Math.max(1, Math.min(arg.width, arg.sheet.extent.c + 1 - arg.c1)) : arg.width;
      height = Math.max(height, h);
      width = Math.max(width, w);
    }
    this.home.array = true;
    const rows: Value[][] = [];
    for (let r = 0; r < height; r++) {
      const row: Value[] = [];
      for (let c = 0; c < width; c++) {
        try {
          row.push(run(args.map(arg => (isMany(arg) ? arg.at(arg.height === 1 ? 0 : r, arg.width === 1 ? 0 : c) : arg))));
        } catch (e) {
          if (!(e instanceof CellError)) throw e;
          row.push(e);
        }
      }
      rows.push(row);
    }
    return new Grid(rows);
  }

  #call(name: string, args: (Node | null)[]): Result {
    const special = lazy.get(name);
    if (special) return special(this, args);
    const entry = functions.get(name);
    if (entry === undefined) throw NAME;
    const { spec, least, repeat, run } = entry;
    if (args.length < least || args.length > spec.length && !repeat) throw VALUE;
    const kinds: string[] = [];
    let spread = false;
    const values: Result[] = [];
    for (let i = 0; i < args.length; i++) {
      const kind = i < spec.length ? spec[i] : spec[spec.length - repeat + (i - spec.length) % repeat];
      const value = kind === "r" ? this.many(args[i]) : kind === "e" ? this.#caught(args[i]) : this.scalar(args[i]);
      kinds.push(kind);
      values.push(value);
      if (kind !== "r" && isMany(value)) spread = true;
    }
    if (!spread) return run(this, values.map((value, i) => (args[i] === null && kinds[i] !== "r" ? undefined : convert(value, kinds[i]))) as Argument[]);
    // 範囲のまま使う引数は、そのまま渡す
    const at = kinds.map((kind, i) => i).filter(i => kinds[i] !== "r");
    return this.spread(at.map(i => values[i]), scalars => {
      const all = [...values] as Argument[];
      at.forEach((i, n) => all[i] = args[i] === null ? undefined : convert(scalars[n], kinds[i]) as Argument);
      const result = run(this, all);
      return isMany(result) ? result.at(0, 0) : result;
    });
  }

  #caught(node: Node | null): Result {
    try {
      return this.scalar(node);
    } catch (e) {
      if (e instanceof CellError) return e;
      throw e;
    }
  }

  // 1 列の範囲の、値 → 行（範囲の中での番号）の表。文字列のキーには "s" を付ける
  index(range: Range): Map<string | number | boolean, number[]> {
    const id = this.#id(range);
    let index = this.#indexes.get(id);
    if (index === undefined) {
      index = new Map();
      const last = Math.min(range.r2, range.sheet.extent.r);
      for (let r = range.r1; r <= last; r++) {
        const v = range.sheet.get(r, range.c1)?.v ?? null;
        if (v === null || v instanceof CellError) continue;
        const key = typeof v === "string" ? `s${v.toLowerCase()}` : v;
        const rows = index.get(key);
        if (rows) rows.push(r - range.r1);
        else index.set(key, [r - range.r1]);
      }
      this.#indexes.set(id, index);
    }
    return index;
  }

  // xlsx に配列数式として書くもの
  spreads(sheet: Sheet, r: number, c: number): boolean {
    return this.formula(sheet, r, c)?.array === true;
  }
}

function convert(value: Result, kind: string): Result {
  if (kind === "r" || isMany(value)) return value;
  if (value instanceof CellError && kind !== "e") throw value;
  if (kind === "n") return toNumber(value);
  if (kind === "s") return toText(value);
  if (kind === "b") return toBoolean(value);
  return value;
}

export function toText(v: Value): string {
  if (typeof v === "string") return v;
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof CellError) throw v;
  return plain(v);
}

export function toBoolean(v: Value): boolean {
  if (typeof v === "string") {
    if (/^true$/i.test(v)) return true;
    if (/^false$/i.test(v)) return false;
    throw VALUE;
  }
  if (v instanceof CellError) throw v;
  return v !== null && v !== 0 && v !== false;
}

function operate(op: string, a: Value, b: Value): Value {
  if (a instanceof CellError) throw a;
  if (b instanceof CellError) throw b;
  switch (op) {
    case "&": return toText(a) + toText(b);
    case "=": return compare(a, b) === 0;
    case "<>": return compare(a, b) !== 0;
    case "<": return compare(a, b) < 0;
    case ">": return compare(a, b) > 0;
    case "<=": return compare(a, b) <= 0;
    case ">=": return compare(a, b) >= 0;
  }
  const x = toNumber(a), y = toNumber(b);
  switch (op) {
    case "+": return near(x + y, x);
    case "-": return near(x - y, x);
    case "*": return x * y;
    case "/":
      if (y === 0) throw DIV;
      return x / y;
  }
  if (x === 0 && y === 0) throw NUM;
  if (x === 0 && y < 0) throw DIV;
  const power = x ** y;
  if (!Number.isFinite(power)) throw NUM;
  return power;
}

// 0.3-0.2-0.1 のような、桁落ちした誤差だけの答えは 0 にする
const near = (sum: number, x: number): number => (sum !== 0 && Math.abs(sum) < Math.abs(x) * 1e-15 ? 0 : sum);

