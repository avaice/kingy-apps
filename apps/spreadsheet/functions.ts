// 関数の一覧
import { compare, Grid, isMany, Range, toBoolean, toNumber, toText, type Engine, type Many, type Result } from "./calc.ts";
import type { Node } from "./formula.ts";
import { address, COLS, colName, quoteSheet, readRef, ROWS } from "./refs.ts";
import { readInput, roundTo, show } from "./format.ts";
import { CellError, daysIn, DIV, ERRORS, NA, nowSerial, NUM, parts, REF, serial, tidy, VALUE, type Value } from "./values.ts";

// 引数は、種類ごとに決まった型で届く。種類は n 数、s 文字列、b 真偽値、v 値、e エラーも含む値、r 範囲。省いた引数は undefined
export type Argument = any;
type Run = (engine: Engine, args: Argument[]) => Result;
interface Entry { spec: string; least: number; repeat: number; run: Run }

export const functions = new Map<string, Entry>();
export const lazy = new Map<string, (engine: Engine, args: (Node | null)[]) => Result>();
export const VOLATILE = new Set(["NOW", "TODAY", "RAND", "RANDBETWEEN", "OFFSET", "INDIRECT"]);

// spec の ? から後は省ける。末尾の * は最後の 1 つを、** は最後の 2 つを繰り返す
function def(names: string, spec: string, run: Run): void {
  const repeat = spec.endsWith("**") ? 2 : spec.endsWith("*") ? 1 : 0;
  const body = spec.replace(/\*/g, "");
  const least = body.includes("?") ? body.indexOf("?") : body.length;
  for (const name of names.split(" ")) functions.set(name, { spec: body.replace("?", ""), least, repeat, run });
}

// ---- 範囲を読む ----
// 中身のある値を順に渡す
function each(arg: Result, run: (v: Value, r: number, c: number) => void): void {
  if (arg instanceof Range) {
    const { sheet, r1, c1, r2, c2 } = arg;
    if (r1 === r2 && c1 === c2) {
      const cell = sheet.get(r1, c1);
      if (cell && cell.v !== null) run(cell.v, 0, 0);
      return;
    }
    const { r: lastRow, c: lastCol } = sheet.extent;
    const bottom = Math.min(r2, lastRow), right = Math.min(c2, lastCol);
    for (let r = r1; r <= bottom; r++) {
      const row = sheet.rows.get(r);
      if (row === undefined) continue;
      for (let c = c1; c <= right; c++) {
        const cell = row.get(c);
        if (cell !== undefined && cell.v !== null) run(cell.v, r - r1, c - c1);
      }
    }
  } else if (arg instanceof Grid) {
    arg.rows.forEach((row, r) => row.forEach((v, c) => {
      if (v !== null) run(v, r, c);
    }));
  } else if (arg !== null && arg !== undefined) run(arg, 0, 0);
}

// SUM などの数。範囲の中の文字列と真偽値は数えず、じかに書いた引数は数に直す
function numbers(args: Result[]): number[] {
  const out: number[] = [];
  for (const arg of args) {
    if (!isMany(arg)) {
      if (arg !== undefined) out.push(toNumber(arg));
      continue;
    }
    each(arg, v => {
      if (typeof v === "number") out.push(v);
      else if (v instanceof CellError) throw v;
    });
  }
  return out;
}

const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
const mean = (list: number[]): number => {
  if (list.length === 0) throw DIV;
  return sum(list) / list.length;
};
const spreadOf = (list: number[], sample: boolean): number => {
  const n = list.length - (sample ? 1 : 0);
  if (n <= 0) throw DIV;
  const m = mean(list);
  return list.reduce((a, x) => a + (x - m) ** 2, 0) / n;
};
const sorted = (list: number[]): number[] => list.sort((a, b) => a - b);
const max = (list: number[]): number => list.reduce((a, b) => (b > a ? b : a), list[0] ?? 0);
const min = (list: number[]): number => list.reduce((a, b) => (b < a ? b : a), list[0] ?? 0);

function asMany(arg: Result): Many {
  return isMany(arg) ? arg : new Grid([[arg]]);
}

function fail(error: CellError): never {
  throw error;
}

const whole = (n: number): number => (n < 0 ? Math.ceil(tidy(n)) : Math.floor(tidy(n)));

// ---- 条件（COUNTIF など） ----
interface Criterion { test: (v: Value) => boolean; keys: (string | number | boolean)[] | null }

function wild(pattern: string): RegExp | null {
  if (!/[*?~]/.test(pattern)) return null;
  const body = pattern.replace(/~([*?~])|([*?])|[\\^$.|+()[\]{}]/g, (all, plain, mark) => (plain === "~" ? "~" : plain ? `\\${plain}` : mark === "*" ? "[^]*" : mark === "?" ? "[^]" : `\\${all}`));
  return new RegExp(`^${body}$`, "iu");
}

function criterion(raw: Value): Criterion {
  if (raw instanceof CellError) return { test: v => v === raw, keys: null };
  if (raw === null) raw = 0;
  if (typeof raw !== "string") return { test: v => v === raw || typeof v === "string" && typeof raw === "number" && readInput(v).v === raw, keys: typeof raw === "number" ? [raw, `s${raw}`] : [raw] };
  const [, op, text] = /^(<=|>=|<>|<|>|=)?([^]*)$/.exec(raw) as RegExpExecArray;
  const value = text === "" ? null : readInput(text).v;
  if (op === "<" || op === ">" || op === "<=" || op === ">=") {
    return {
      test: v => {
        if (v === null || v instanceof CellError || typeof v !== typeof value) return false;
        const order = compare(v, value);
        return op === "<" ? order < 0 : op === ">" ? order > 0 : op === "<=" ? order <= 0 : order >= 0;
      },
      keys: null,
    };
  }
  let test: Criterion["test"];
  let keys: Criterion["keys"] = null;
  if (value === null) test = v => v === null || op === undefined && v === "";
  else if (typeof value === "string") {
    const pattern = wild(text), lower = text.toLowerCase();
    test = pattern ? v => typeof v === "string" && pattern.test(v) : v => typeof v === "string" && v.toLowerCase() === lower;
    if (!pattern) keys = [`s${lower}`];
  } else {
    test = v => v === value || typeof v === "string" && v !== "" && readInput(v).v === value;
    if (typeof value === "number" && String(value) === text) keys = [value, `s${text}`];
  }
  return op === "<>" ? { test: v => !test(v), keys: null } : { test, keys };
}

// 条件をすべて満たす位置を渡す。pairs は範囲と条件の並び
function matching(engine: Engine, pairs: Argument[], run: (r: number, c: number) => void): void {
  const ranges: Many[] = [], tests: Criterion[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    ranges.push(asMany(pairs[i]));
    tests.push(criterion(pairs[i + 1] ?? null));
    if (ranges[0].height !== ranges[i / 2].height || ranges[0].width !== ranges[i / 2].width) throw VALUE;
  }
  // 同じ値を探すだけの条件があれば、その行だけを見る
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i], { keys } = tests[i];
    if (keys === null || !(range instanceof Range) || range.width > 1 || range.height < 32) continue;
    const index = engine.index(range);
    const rows = keys.flatMap(key => index.get(key) ?? []);
    if (rows.length > 1) rows.sort((a, b) => a - b);
    for (const r of rows) if (tests.every((test, n) => n === i || test.test(ranges[n].at(r, 0)))) run(r, 0);
    return;
  }
  let height = ranges[0].height;
  if (height > 1000) height = Math.min(height, Math.max(...ranges.map(range => (range instanceof Range ? range.sheet.extent.r + 1 - range.r1 : range.height))));
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < ranges[0].width; c++) if (tests.every((test, n) => test.test(ranges[n].at(r, c)))) run(r, c);
  }
}

function sumIf(engine: Engine, target: Many, pairs: Argument[]): number[] {
  const out: number[] = [];
  matching(engine, pairs, (r, c) => {
    const v = target.at(r, c);
    if (v instanceof CellError) throw v;
    if (typeof v === "number") out.push(v);
  });
  return out;
}

// SUMIF の合計範囲は、左上だけを使って条件の範囲と同じ大きさにする
export function resized(range: Range, like: Many): Range {
  return new Range(range.sheet, range.r1, range.c1, Math.min(ROWS - 1, range.r1 + like.height - 1), Math.min(COLS - 1, range.c1 + like.width - 1));
}

// ---- 集計 ----
def("SUM", "r*", (_, a) => sum(numbers(a)));
def("PRODUCT", "r*", (_, a) => numbers(a).reduce((x, y) => x * y, 1));
def("SUMSQ", "r*", (_, a) => sum(numbers(a).map(x => x * x)));
def("AVERAGE", "r*", (_, a) => mean(numbers(a)));
def("MIN", "r*", (_, a) => min(numbers(a)));
def("MAX", "r*", (_, a) => max(numbers(a)));
def("COUNT", "r*", (_, a) => {
  let n = 0;
  for (const arg of a) each(arg, v => {
    if (typeof v === "number" || !isMany(arg) && !(v instanceof CellError) && (typeof v === "boolean" || typeof readInput(v as string).v === "number")) n++;
  });
  return n;
});
def("COUNTA", "r*", (_, a) => {
  let n = 0;
  for (const arg of a) each(arg, () => n++);
  return n;
});
def("COUNTBLANK", "r", (_, [range]) => {
  let n = asMany(range).height * asMany(range).width;
  each(range, v => {
    if (v !== "") n--;
  });
  return n;
});
def("AVERAGEA", "r*", (_, a) => mean(loose(a)));
def("MAXA", "r*", (_, a) => max(loose(a)));
def("MINA", "r*", (_, a) => min(loose(a)));
function loose(args: Result[]): number[] {
  const out: number[] = [];
  for (const arg of args) each(arg, v => out.push(typeof v === "string" ? 0 : toNumber(v)));
  return out;
}
def("MEDIAN", "r*", (_, a) => {
  const list = sorted(numbers(a)), n = list.length;
  if (n === 0) throw NUM;
  return n % 2 ? list[(n - 1) / 2] : (list[n / 2 - 1] + list[n / 2]) / 2;
});
def("MODE MODE.SNGL", "r*", (_, a) => {
  const counts = new Map<number, number>();
  let best = 0, top = 1;
  for (const x of numbers(a)) {
    const n = (counts.get(x) ?? 0) + 1;
    counts.set(x, n);
  }
  for (const [x, n] of counts) if (n > top) [best, top] = [x, n];
  return top > 1 ? best : fail(NA);
});
def("STDEV STDEV.S", "r*", (_, a) => Math.sqrt(spreadOf(numbers(a), true)));
def("STDEVP STDEV.P", "r*", (_, a) => Math.sqrt(spreadOf(numbers(a), false)));
def("VAR VAR.S", "r*", (_, a) => spreadOf(numbers(a), true));
def("VARP VAR.P", "r*", (_, a) => spreadOf(numbers(a), false));
def("AVEDEV", "r*", (_, a) => {
  const list = numbers(a), m = mean(list);
  return mean(list.map(x => Math.abs(x - m)));
});
def("GEOMEAN", "r*", (_, a) => {
  const list = numbers(a);
  return list.some(x => x <= 0) ? fail(NUM) : Math.exp(mean(list.map(Math.log)));
});
def("LARGE", "rn", (_, [range, k]) => sorted(numbers([range])).at(-Math.ceil(k)) ?? fail(NUM));
def("SMALL", "rn", (_, [range, k]) => (k < 1 ? fail(NUM) : sorted(numbers([range]))[Math.ceil(k) - 1] ?? fail(NUM)));
const percentile = (list: number[], p: number, exclusive = false): number => {
  const n = list.length;
  const at = exclusive ? p * (n + 1) - 1 : p * (n - 1);
  if (n === 0 || p < 0 || p > 1 || at < 0 || at > n - 1) throw NUM;
  const low = Math.floor(at);
  return list[low] + (at - low) * ((list[low + 1] ?? list[low]) - list[low]);
};
def("PERCENTILE PERCENTILE.INC", "rn", (_, [range, p]) => percentile(sorted(numbers([range])), p));
def("PERCENTILE.EXC", "rn", (_, [range, p]) => percentile(sorted(numbers([range])), p, true));
def("QUARTILE QUARTILE.INC", "rn", (_, [range, q]) => percentile(sorted(numbers([range])), whole(q) / 4));
def("QUARTILE.EXC", "rn", (_, [range, q]) => percentile(sorted(numbers([range])), whole(q) / 4, true));
def("PERCENTRANK PERCENTRANK.INC", "rn?n", (_, [range, x, digits = 3]) => {
  const list = sorted(numbers([range]));
  if (list.length === 0 || x < list[0] || x > list[list.length - 1]) throw NA;
  const at = list.findIndex(y => y >= x);
  const place = list[at] === x ? at : at - 1 + (x - list[at - 1]) / (list[at] - list[at - 1]);
  return list.length === 1 ? 1 : whole(place / (list.length - 1) * 10 ** digits) / 10 ** digits;
});
const rank = (x: number, range: Result, up: boolean, average: boolean): number => {
  let before = 0, same = 0;
  for (const y of numbers([range])) {
    if (y === x) same++;
    else if (up ? y < x : y > x) before++;
  }
  if (same === 0) throw NA;
  return before + 1 + (average ? (same - 1) / 2 : 0);
};
def("RANK RANK.EQ", "nr?n", (_, [x, range, up]) => rank(x, range, !!up, false));
def("RANK.AVG", "nr?n", (_, [x, range, up]) => rank(x, range, !!up, true));

function pairsOf(a: Result, b: Result): [number, number][] {
  const x = asMany(a), y = asMany(b);
  if (x.height * x.width !== y.height * y.width) throw NA;
  const out: [number, number][] = [];
  each(x, (v, r, c) => {
    const at = r * x.width + c;
    const w = y.at(Math.floor(at / y.width), at % y.width);
    if (v instanceof CellError) throw v;
    if (w instanceof CellError) throw w;
    if (typeof v === "number" && typeof w === "number") out.push([v, w]);
  });
  return out;
}
function regression(ys: Result, xs: Result): { slope: number; base: number; r: number } {
  const list = pairsOf(ys, xs);
  const my = mean(list.map(p => p[0])), mx = mean(list.map(p => p[1]));
  let xy = 0, xx = 0, yy = 0;
  for (const [y, x] of list) {
    xy += (x - mx) * (y - my);
    xx += (x - mx) ** 2;
    yy += (y - my) ** 2;
  }
  if (xx === 0) throw DIV;
  return { slope: xy / xx, base: my - xy / xx * mx, r: yy === 0 ? NaN : xy / Math.sqrt(xx * yy) };
}
def("CORREL PEARSON", "rr", (_, [a, b]) => {
  const { r } = regression(a, b);
  return Number.isNaN(r) ? fail(DIV) : r;
});
def("RSQ", "rr", (_, [a, b]) => {
  const { r } = regression(a, b);
  return Number.isNaN(r) ? fail(DIV) : r * r;
});
def("SLOPE", "rr", (_, [ys, xs]) => regression(ys, xs).slope);
def("INTERCEPT", "rr", (_, [ys, xs]) => regression(ys, xs).base);
def("FORECAST FORECAST.LINEAR", "nrr", (_, [x, ys, xs]) => {
  const { slope, base } = regression(ys, xs);
  return base + slope * x;
});

def("COUNTIF COUNTIFS", "rv**", (engine, a) => {
  let n = 0;
  matching(engine, a, () => n++);
  // 中身のある所より下の、空のセル
  const range = asMany(a[0]);
  if (range.height > 1000 && range instanceof Range) {
    const seen = Math.max(0, ...a.filter((_, i) => i % 2 === 0).map(r => (r instanceof Range ? r.sheet.extent.r + 1 - r.r1 : 0)));
    if (range.height > seen && a.every((v, i) => i % 2 === 0 || criterion(v ?? null).test(null))) n += (range.height - seen) * range.width;
  }
  return n;
});
def("SUMIF", "rv?r", (engine, [range, test, target]) => sum(sumIf(engine, target === undefined || target === null ? asMany(range) : target instanceof Range && isMany(range) ? resized(target, range) : asMany(target), [range, test])));
def("AVERAGEIF", "rv?r", (engine, [range, test, target]) => mean(sumIf(engine, target === undefined || target === null ? asMany(range) : target instanceof Range && isMany(range) ? resized(target, range) : asMany(target), [range, test])));
const manyIf = (run: (list: number[]) => number): Run => (engine, [target, ...pairs]) => {
  const range = asMany(target), first = asMany(pairs[0]);
  if (range.height !== first.height || range.width !== first.width) throw VALUE;
  return run(sumIf(engine, range, pairs));
};
def("SUMIFS", "rrv**", manyIf(sum));
def("AVERAGEIFS", "rrv**", manyIf(mean));
def("MAXIFS", "rrv**", manyIf(max));
def("MINIFS", "rrv**", manyIf(min));
def("SUMPRODUCT", "r*", (_, a) => {
  const list = a.map(asMany);
  if (list.some(x => x.height !== list[0].height || x.width !== list[0].width)) throw VALUE;
  let total = 0;
  each(list[0], (v, r, c) => {
    let product = 1;
    for (const x of list) {
      const w = x === list[0] ? v : x.at(r, c);
      if (w instanceof CellError) throw w;
      product *= typeof w === "number" ? w : 0;
    }
    total += product;
  });
  return total;
});

const TOTALS: ((list: number[], range: Result[]) => number)[] = [
  mean, (_, a) => numbers(a).length, (list, a) => (functions.get("COUNTA") as Entry).run(null as unknown as Engine, a) as number, max, min,
  list => list.reduce((x, y) => x * y, 1), list => Math.sqrt(spreadOf(list, true)), list => Math.sqrt(spreadOf(list, false)), sum, list => spreadOf(list, true), list => spreadOf(list, false),
];
// 絞り込みで隠れた行と、範囲の中のほかの小計を除く
function visible(engine: Engine, range: Result, hidden: boolean, errors: boolean): Value[] {
  const out: Value[] = [];
  each(range, (v, r, c) => {
    if (range instanceof Range) {
      const at = range.r1 + r;
      if (range.sheet.filtered.has(at) || hidden && range.sheet.hiddenRows.has(at)) return;
      const f = range.sheet.get(at, range.c1 + c)?.f;
      if (f !== undefined && /\b(SUBTOTAL|AGGREGATE)\(/i.test(f)) return;
    }
    if (!(errors && v instanceof CellError)) out.push(v);
  });
  return out;
}
def("SUBTOTAL", "nr*", (engine, [kind, ...ranges]) => {
  const run = TOTALS[kind % 100 - 1] ?? fail(VALUE);
  const grid = new Grid([ranges.flatMap((range: Result) => visible(engine, range, kind > 100, false))]);
  return run(numbers([grid]), [grid]);
});
def("AGGREGATE", "nnr*", (engine, [kind, option, ...ranges]) => {
  const extra = kind >= 14 ? ranges.splice(1).map((v: Result) => numbers([v])[0]) : [];
  const grid = new Grid([ranges.flatMap((range: Result) => visible(engine, range, [1, 3, 5, 7].includes(option), [2, 3, 6, 7].includes(option)))]);
  if (kind <= 11) return (TOTALS[kind - 1] ?? fail(VALUE))(numbers([grid]), [grid]);
  const name = ["MEDIAN", "MODE", "LARGE", "SMALL", "PERCENTILE", "QUARTILE", "PERCENTILE.EXC", "QUARTILE.EXC"][kind - 12] ?? fail(VALUE);
  return (functions.get(name) as Entry).run(engine, [grid, ...extra]);
});

// ---- 数学 ----
const math = (name: string, run: (x: number) => number): void => def(name, "n", (_, [x]) => {
  const y = run(x);
  return Number.isFinite(y) ? y : fail(NUM);
});
math("ABS", Math.abs);
math("SIGN", Math.sign);
math("SQRT", Math.sqrt);
math("EXP", Math.exp);
math("LN", Math.log);
math("LOG10", x => Math.log10(x));
math("SIN", Math.sin);
math("COS", Math.cos);
math("TAN", Math.tan);
math("ASIN", Math.asin);
math("ACOS", Math.acos);
math("ATAN", Math.atan);
math("SINH", Math.sinh);
math("COSH", Math.cosh);
math("TANH", Math.tanh);
math("RADIANS", x => x * Math.PI / 180);
math("DEGREES", x => x * 180 / Math.PI);
math("INT", x => Math.floor(tidy(x)));
math("EVEN", x => Math.sign(x) * Math.ceil(Math.abs(x) / 2) * 2);
math("ODD", x => (x === 0 ? 1 : Math.sign(x) * (Math.ceil((Math.abs(x) + 1) / 2) * 2 - 1)));
math("FACT", x => (x < 0 ? NaN : factorial(Math.floor(x))));
const factorial = (n: number): number => {
  let out = 1;
  for (let i = 2; i <= n && out < Infinity; i++) out *= i;
  return out;
};
const choose = (n: number, k: number): number => {
  n = whole(n);
  k = whole(k);
  if (n < 0 || k < 0 || k > n) throw NUM;
  let out = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) out = out * (n - i + 1) / i;
  return Math.round(out);
};
def("ATAN2", "nn", (_, [x, y]) => (x === 0 && y === 0 ? fail(DIV) : Math.atan2(y, x)));
def("LOG", "n?n", (_, [x, base = 10]) => (x <= 0 || base <= 0 ? fail(NUM) : base === 1 ? fail(DIV) : base === 10 ? Math.log10(x) : Math.log(x) / Math.log(base)));
def("POWER", "nn", (_, [x, y]) => (x === 0 && y < 0 ? fail(DIV) : Number.isFinite(x ** y) ? x ** y : fail(NUM)));
def("PI", "", () => Math.PI);
def("MOD", "nn", (_, [x, y]) => (y === 0 ? fail(DIV) : tidy(x - y * Math.floor(tidy(x / y)))));
def("QUOTIENT", "nn", (_, [x, y]) => (y === 0 ? fail(DIV) : whole(x / y)));
def("ROUND", "n?n", (_, [x, n = 0]) => roundTo(x, whole(n)));
const cut = (x: number, n: number, up: boolean): number => {
  const scale = 10 ** Math.abs(n);
  const moved = tidy(n >= 0 ? Math.abs(x) * scale : Math.abs(x) / scale);
  const part = up ? Math.ceil(moved) : Math.floor(moved);
  return Math.sign(x) * (n >= 0 ? part / scale : part * scale);
};
def("ROUNDUP", "n?n", (_, [x, n = 0]) => cut(x, whole(n), true));
def("ROUNDDOWN TRUNC", "n?n", (_, [x, n = 0]) => cut(x, whole(n), false));
def("MROUND", "nn", (_, [x, step]) => (step === 0 ? 0 : x * step < 0 ? fail(NUM) : tidy(Math.round(tidy(x / step)) * step)));
def("CEILING", "nn", (_, [x, step]) => (step === 0 ? 0 : x > 0 && step < 0 ? fail(NUM) : tidy(Math.ceil(tidy(x / step)) * step)));
def("FLOOR", "nn", (_, [x, step]) => (step === 0 ? fail(DIV) : x > 0 && step < 0 ? fail(NUM) : tidy(Math.floor(tidy(x / step)) * step)));
def("CEILING.MATH CEILING.PRECISE ISO.CEILING", "n?nn", (_, [x, step = 1, away = 0]) => {
  step = Math.abs(step);
  return step === 0 ? 0 : tidy((x < 0 && away ? Math.floor(tidy(x / step)) : Math.ceil(tidy(x / step))) * step);
});
def("FLOOR.MATH FLOOR.PRECISE", "n?nn", (_, [x, step = 1, near = 0]) => {
  step = Math.abs(step);
  return step === 0 ? 0 : tidy((x < 0 && near ? Math.ceil(tidy(x / step)) : Math.floor(tidy(x / step))) * step);
});
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
def("GCD", "r*", (_, a) => numbers(a).map(x => (x < 0 ? fail(NUM) : whole(x))).reduce(gcd, 0));
def("LCM", "r*", (_, a) => numbers(a).map(x => (x < 0 ? fail(NUM) : whole(x))).reduce((x, y) => (x === 0 || y === 0 ? 0 : x / gcd(x, y) * y), 1));
def("COMBIN", "nn", (_, [n, k]) => choose(n, k));
def("COMBINA", "nn", (_, [n, k]) => (n === 0 && k === 0 ? 1 : choose(n + k - 1, k)));
def("PERMUT", "nn", (_, [n, k]) => Math.round(choose(n, k) * factorial(whole(k))));
def("RAND", "", () => Math.random());
def("RANDBETWEEN", "nn", (_, [low, high]) => {
  low = Math.ceil(low);
  high = Math.floor(high);
  return low > high ? fail(NUM) : low + Math.floor(Math.random() * (high - low + 1));
});
def("MMULT", "rr", (_, [x, y]) => {
  const a = asMany(x), b = asMany(y);
  if (a.width !== b.height) throw VALUE;
  const get = (m: Many, r: number, c: number): number => {
    const v = m.at(r, c);
    return typeof v === "number" ? v : v instanceof CellError ? fail(v) : fail(VALUE);
  };
  return new Grid(Array.from({ length: a.height }, (_1, r) => Array.from({ length: b.width }, (_2, c) => {
    let total = 0;
    for (let i = 0; i < a.width; i++) total += get(a, r, i) * get(b, i, c);
    return total;
  })));
});
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
def("BASE", "nn?n", (_, [n, radix, width = 0]) => (n < 0 || radix < 2 || radix > 36 ? fail(NUM) : Math.floor(n).toString(radix).toUpperCase().padStart(width, "0")));
def("DECIMAL", "sn", (_, [text, radix]) => fromBase(text, radix));
function fromBase(text: string, radix: number): number {
  let n = 0;
  for (const ch of text.trim().toUpperCase()) {
    const digit = DIGITS.indexOf(ch);
    if (digit < 0 || digit >= radix) throw NUM;
    n = n * radix + digit;
  }
  return n;
}
for (const [a, x] of [["BIN", 2], ["OCT", 8], ["HEX", 16]] as [string, number][]) {
  const size = x === 2 ? 1024 : x === 8 ? 2 ** 30 : 2 ** 40; // 負の数は 10 桁の補数で表す
  def(`DEC2${a}`, "n?n", (_, [n, width = 0]) => {
    n = whole(n);
    return n < -size / 2 || n >= size / 2 ? fail(NUM) : (n < 0 ? n + size : n).toString(x).toUpperCase().padStart(width, "0");
  });
  def(`${a}2DEC`, "s", (_, [text]) => {
    const n = text.length > 10 ? fail(NUM) : fromBase(text, x);
    return n >= size / 2 ? n - size : n;
  });
}

// ---- 論理 ----
lazy.set("IF", (engine, args) => {
  if (args.length < 1 || args.length > 3) throw VALUE;
  const test = engine.scalar(args[0]);
  const branch = (node: Node | null | undefined, missing: Value): Result => (node === undefined ? missing : node === null ? 0 : engine.evaluate(node));
  if (!isMany(test)) return toBoolean(test) ? branch(args[1], true) : branch(args[2], false);
  const quiet = (node: Node | null | undefined, missing: Value): Result => {
    try {
      return branch(node, missing);
    } catch (e) {
      if (e instanceof CellError) return e;
      throw e;
    }
  };
  return engine.spread([test, quiet(args[1], true), quiet(args[2], false)], ([v, yes, no]) => (toBoolean(v) ? yes : no));
});
lazy.set("IFS", (engine, args) => {
  for (let i = 0; i + 1 < args.length; i += 2) {
    const test = engine.scalar(args[i]);
    if (toBoolean(isMany(test) ? test.at(0, 0) : test)) return args[i + 1] === null ? 0 : engine.evaluate(args[i + 1] as Node);
  }
  throw NA;
});
const rescue = (only: CellError | null) => (engine: Engine, args: (Node | null)[]): Result => {
  if (args.length !== 2) throw VALUE;
  const other = (): Result => (args[1] === null ? 0 : engine.evaluate(args[1]));
  const caught = (v: unknown): boolean => v instanceof CellError && (only === null || v === only);
  let value: Result;
  try {
    value = engine.scalar(args[0]);
  } catch (e) {
    if (caught(e)) return other();
    throw e;
  }
  if (!isMany(value)) return caught(value) ? other() : value ?? 0;
  let has = false;
  each(value, v => has ||= caught(v));
  return has ? engine.spread([value, other()], ([v, w]) => (caught(v) ? w : v)) : value;
};
lazy.set("IFERROR", rescue(null));
lazy.set("IFNA", rescue(NA));
lazy.set("SWITCH", (engine, args) => {
  const one = (node: Node | null): Value => {
    const v = engine.scalar(node);
    return isMany(v) ? v.at(0, 0) : v;
  };
  const value = one(args[0] ?? null);
  let i = 1;
  for (; i + 1 < args.length; i += 2) if (compare(value, one(args[i])) === 0) return args[i + 1] === null ? 0 : engine.evaluate(args[i + 1] as Node);
  if (i < args.length) return args[i] === null ? 0 : engine.evaluate(args[i] as Node);
  throw NA;
});
lazy.set("CHOOSE", (engine, args) => {
  const v = engine.scalar(args[0] ?? null);
  const node = args[whole(toNumber(isMany(v) ? v.at(0, 0) : v))];
  if (node === undefined || node === args[0]) throw VALUE;
  return node === null ? 0 : engine.evaluate(node);
});
function truths(args: Result[]): boolean[] {
  const out: boolean[] = [];
  for (const arg of args) {
    each(arg, v => {
      if (v instanceof CellError) throw v;
      if (typeof v !== "string") out.push(toBoolean(v));
      else if (!isMany(arg)) out.push(toBoolean(v));
    });
  }
  return out.length ? out : fail(VALUE);
}
def("AND", "r*", (_, a) => truths(a).every(Boolean));
def("OR", "r*", (_, a) => truths(a).some(Boolean));
def("XOR", "r*", (_, a) => truths(a).filter(Boolean).length % 2 === 1);
def("NOT", "b", (_, [v]) => !v);
def("TRUE", "", () => true);
def("FALSE", "", () => false);

// ---- 情報 ----
const check = (name: string, test: (v: Value) => boolean): void => def(name, "e", (_, [v]) => test(v ?? null));
check("ISBLANK", v => v === null);
check("ISNUMBER", v => typeof v === "number");
check("ISTEXT", v => typeof v === "string");
check("ISNONTEXT", v => typeof v !== "string");
check("ISLOGICAL", v => typeof v === "boolean");
check("ISERROR", v => v instanceof CellError);
check("ISERR", v => v instanceof CellError && v !== NA);
check("ISNA", v => v === NA);
def("ISEVEN", "n", (_, [n]) => Math.abs(whole(n)) % 2 === 0);
def("ISODD", "n", (_, [n]) => Math.abs(whole(n)) % 2 === 1);
def("ISFORMULA", "r", (_, [range]) => (range instanceof Range ? range.sheet.get(range.r1, range.c1)?.f !== undefined : fail(VALUE)));
def("FORMULATEXT", "r", (_, [range]) => {
  const f = range instanceof Range ? range.sheet.get(range.r1, range.c1)?.f : undefined;
  return f === undefined ? fail(NA) : `=${f}`;
});
def("ISREF", "r", (_, [range]) => range instanceof Range);
def("NA", "", () => fail(NA));
def("N", "v", (_, [v]) => (typeof v === "number" ? v : v === true ? 1 : 0));
def("T", "v", (_, [v]) => (typeof v === "string" ? v : ""));
def("TYPE", "e", (_, [v]) => (typeof v === "string" ? 2 : typeof v === "boolean" ? 4 : v instanceof CellError ? 16 : 1));
def("ERROR.TYPE", "e", (_, [v]) => (v instanceof CellError ? ERRORS.indexOf(v) + 1 : fail(NA)));

// ---- 検索 ----
// 並べ替え済みの列か行から、value 以下（down なら以上）の最後の位置
function near(range: Many, value: Value, vertical: boolean, down: boolean): number {
  let size = vertical ? range.height : range.width;
  if (vertical && range instanceof Range) size = Math.min(size, range.sheet.extent.r + 1 - range.r1);
  const get = (i: number): Value => (vertical ? range.at(i, 0) : range.at(0, i));
  const kind = typeof (value ?? 0);
  let low = 0, high = size - 1, found = -1;
  while (low <= high) {
    const middle = low + high >> 1;
    // 型の違う値は飛ばす
    let at = middle;
    while (at <= high && typeof get(at) !== kind) at++;
    if (at > high) {
      high = middle - 1;
      continue;
    }
    const order = compare(get(at), value);
    if (down ? order >= 0 : order <= 0) {
      found = at;
      low = at + 1;
    } else high = middle - 1;
  }
  return found;
}

function exact(engine: Engine, range: Many, value: Value, vertical: boolean, wildcards = true): number {
  if (value === null) value = 0;
  const pattern = wildcards && typeof value === "string" ? wild(value) : null;
  const size = vertical ? range.height : range.width;
  if (pattern === null && vertical && range instanceof Range && size >= 32) {
    const column = range.width === 1 ? range : new Range(range.sheet, range.r1, range.c1, range.r2, range.c1);
    return engine.index(column).get(typeof value === "string" ? `s${value.toLowerCase()}` : value as number)?.[0] ?? -1;
  }
  const last = vertical && range instanceof Range ? Math.min(size, range.sheet.extent.r + 1 - range.r1) : size;
  for (let i = 0; i < last; i++) {
    const v = vertical ? range.at(i, 0) : range.at(0, i);
    if (v === null || v instanceof CellError || typeof v !== typeof value) continue;
    if (pattern ? pattern.test(v as string) : compare(v, value) === 0) return i;
  }
  return -1;
}
const given = (v: Value): Value => (v instanceof CellError ? fail(v) : v);
def("VLOOKUP", "vrn?b", (engine, [value, table, col, about = true]) => {
  const range = asMany(table);
  col = whole(col);
  if (col < 1) throw VALUE;
  if (col > range.width) throw REF;
  const at = about ? near(range, value, true, false) : exact(engine, range, value, true);
  return at < 0 ? fail(NA) : given(range.at(at, col - 1));
});
def("HLOOKUP", "vrn?b", (engine, [value, table, row, about = true]) => {
  const range = asMany(table);
  row = whole(row);
  if (row < 1) throw VALUE;
  if (row > range.height) throw REF;
  const at = about ? near(range, value, false, false) : exact(engine, range, value, false);
  return at < 0 ? fail(NA) : given(range.at(row - 1, at));
});
def("LOOKUP", "vr?r", (_, [value, source, target]) => {
  const range = asMany(source);
  const vertical = range.height >= range.width;
  const at = near(range, value, vertical, false);
  if (at < 0) throw NA;
  if (target) {
    const out = asMany(target);
    return given(out.height >= out.width ? out.at(at, 0) : out.at(0, at));
  }
  return given(vertical ? range.at(at, range.width - 1) : range.at(range.height - 1, at));
});
def("MATCH", "vr?n", (engine, [value, source, kind = 1]) => {
  const range = asMany(source), vertical = range.width === 1;
  if (!vertical && range.height !== 1) throw NA;
  const at = kind === 0 ? exact(engine, range, value, vertical) : near(range, value, vertical, kind < 0);
  return at < 0 ? fail(NA) : at + 1;
});
// XLOOKUP と XMATCH の探し方
function seek(engine: Engine, value: Value, source: Result, kind: number, order: number): number {
  const range = asMany(source), vertical = range.width === 1;
  if (!vertical && range.height !== 1) throw VALUE;
  if (order > 0 && (kind === 0 || kind === 2)) {
    const at = exact(engine, range, value, vertical, kind === 2);
    return at;
  }
  const pattern = kind === 2 && typeof value === "string" ? wild(value) : null;
  let size = vertical ? range.height : range.width;
  if (vertical && range instanceof Range) size = Math.min(size, range.sheet.extent.r + 1 - range.r1);
  let best = -1, gap: Value = null;
  for (let n = 0; n < size; n++) {
    const i = order < 0 ? size - 1 - n : n;
    const v = vertical ? range.at(i, 0) : range.at(0, i);
    if (v === null || v instanceof CellError || typeof v !== typeof (value ?? 0)) continue;
    const at = compare(v, value);
    if (at === 0 || pattern?.test(v as string)) return i;
    if (kind === -1 && at < 0 && (best < 0 || compare(v, gap) > 0) || kind === 1 && at > 0 && (best < 0 || compare(v, gap) < 0)) [best, gap] = [i, v];
  }
  return best;
}
def("XMATCH", "vr?nn", (engine, [value, range, kind = 0, order = 1]) => {
  const at = seek(engine, value, range, kind, order);
  return at < 0 ? fail(NA) : at + 1;
});
def("XLOOKUP", "vrr?vnn", (engine, [value, range, target, missing, kind = 0, order = 1]) => {
  const at = seek(engine, value, range, kind, order);
  if (at < 0) return missing === undefined ? fail(NA) : missing;
  const out = asMany(target);
  if (asMany(range).width === 1) return out.width === 1 ? given(out.at(at, 0)) : slice(out, at, 0, 1, out.width);
  return out.height === 1 ? given(out.at(0, at)) : slice(out, 0, at, out.height, 1);
});
function slice(range: Many, r: number, c: number, height: number, width: number): Many {
  if (range instanceof Range) return new Range(range.sheet, range.r1 + r, range.c1 + c, range.r1 + r + height - 1, range.c1 + c + width - 1);
  return new Grid(range.rows.slice(r, r + height).map(row => row.slice(c, c + width)));
}
def("INDEX", "r?nn", (_, [source, row = 0, col]) => {
  const range = asMany(source);
  row = whole(row);
  col = col === undefined ? undefined : whole(col);
  if (col === undefined) [row, col] = range.height === 1 && range.width > 1 ? [1, row] : [row, range.width === 1 ? 1 : 0];
  if (row < 0 || col < 0) throw VALUE;
  if (row > range.height || col > range.width) throw REF;
  const out = slice(range, row ? row - 1 : 0, col ? col - 1 : 0, row ? 1 : range.height, col ? 1 : range.width);
  return out;
});
def("ROW", "?r", (engine, [range]) => (range instanceof Range ? range.height === 1 ? range.r1 + 1 : new Grid(Array.from({ length: Math.min(range.height, range.sheet.extent.r + 2) }, (_, i) => [(range as Range).r1 + i + 1])) : engine.home.r + 1));
def("COLUMN", "?r", (engine, [range]) => (range instanceof Range ? range.width === 1 ? range.c1 + 1 : new Grid([Array.from({ length: range.width }, (_, i) => (range as Range).c1 + i + 1)]) : engine.home.c + 1));
def("ROWS", "r", (_, [range]) => asMany(range).height);
def("COLUMNS", "r", (_, [range]) => asMany(range).width);
def("SHEET", "?r", (engine, [range]) => engine.book.sheets.indexOf(range instanceof Range ? range.sheet : engine.home.sheet) + 1);
def("SHEETS", "", engine => engine.book.sheets.length);
def("TRANSPOSE", "r", (_, [source]) => {
  const range = asMany(source);
  return new Grid(Array.from({ length: range.width }, (_1, c) => Array.from({ length: range.height }, (_2, r) => range.at(r, c))));
});
def("OFFSET", "rnn?nn", (engine, [range, dr, dc, height, width]) => {
  if (!(range instanceof Range)) throw VALUE;
  height ??= range.height;
  width ??= range.width;
  let r = range.r1 + whole(dr), c = range.c1 + whole(dc);
  if (height < 0) [r, height] = [r + height + 1, -height];
  if (width < 0) [c, width] = [c + width + 1, -width];
  if (r < 0 || c < 0 || height === 0 || width === 0 || r + height > ROWS || c + width > COLS) throw REF;
  return engine.ensure(new Range(range.sheet, r, c, r + height - 1, c + width - 1));
});
def("INDIRECT", "s?b", (engine, [text, a1 = true]) => {
  if (!a1) {
    const m = /^R(\d+)C(\d+)$/i.exec(text) ?? fail(REF);
    return engine.ensure(new Range(engine.home.sheet, Number(m[1]) - 1, Number(m[2]) - 1, Number(m[1]) - 1, Number(m[2]) - 1));
  }
  const found = readRef(text, 0);
  if (found && found.end === text.length) {
    const { ref } = found;
    const sheet = ref.sheet === null ? engine.home.sheet : engine.book.find(ref.sheet) ?? fail(REF);
    return engine.ensure(new Range(sheet, ref.r1, ref.c1, ref.r2, ref.c2));
  }
  if (!engine.book.names.has(text.toUpperCase())) throw REF;
  return engine.ensure(engine.range({ kind: "name", name: text.toUpperCase() }));
});
def("ADDRESS", "nn?nbs", (_, [r, c, kind = 1, a1 = true, sheet]) => {
  if (r < 1 || c < 1 || r > ROWS || c > COLS) throw VALUE;
  const row = kind === 1 || kind === 2, col = kind === 1 || kind === 3;
  const text = a1 ? `${col ? "$" : ""}${colName(c - 1)}${row ? "$" : ""}${r}` : `R${row ? r : `[${r}]`}C${col ? c : `[${c}]`}`;
  return sheet === undefined ? text : `${quoteSheet(sheet)}!${text}`;
});
def("HYPERLINK", "s?v", (_, [link, name]) => name ?? link);
def("CELL", "s?r", (engine, [kind, range]) => {
  const at = range instanceof Range ? range : new Range(engine.home.sheet, engine.home.r, engine.home.c, engine.home.r, engine.home.c);
  switch (kind.toLowerCase()) {
    case "address": return `$${address(at.r1, at.c1).replace(/\d+$/, "$$$&")}`;
    case "row": return at.r1 + 1;
    case "col": return at.c1 + 1;
    case "contents": return given(at.at(0, 0)) ?? 0;
    case "type": return at.at(0, 0) === null ? "b" : typeof at.at(0, 0) === "string" ? "l" : "v";
  }
  throw VALUE;
});

// ---- 文字列 ----
const count = (n: number): number => (n < 0 ? fail(VALUE) : Math.floor(n));
def("LEN", "s", (_, [s]) => s.length);
def("LEFT", "s?n", (_, [s, n = 1]) => s.slice(0, count(n)));
def("RIGHT", "s?n", (_, [s, n = 1]) => (count(n) === 0 ? "" : s.slice(-count(n))));
def("MID", "snn", (_, [s, at, n]) => (at < 1 ? fail(VALUE) : s.slice(Math.floor(at) - 1, Math.floor(at) - 1 + count(n))));
// 全角を 2 バイトと数える
const bytes = (ch: string): number => (/^[\u0000-\u00ff\uff61-\uff9f]$/.test(ch) ? 1 : 2);
const lengthB = (s: string): number => [...s].reduce((n, ch) => n + bytes(ch), 0);
function sliceB(s: string, from: number, size: number): string {
  let out = "", at = 0;
  for (const ch of s) {
    const n = bytes(ch);
    if (at >= from && at + n <= from + size) out += ch;
    at += n;
  }
  return out;
}
def("LENB", "s", (_, [s]) => lengthB(s));
def("LEFTB", "s?n", (_, [s, n = 1]) => sliceB(s, 0, count(n)));
def("RIGHTB", "s?n", (_, [s, n = 1]) => sliceB(s, Math.max(0, lengthB(s) - count(n)), count(n)));
def("MIDB", "snn", (_, [s, at, n]) => (at < 1 ? fail(VALUE) : sliceB(s, Math.floor(at) - 1, count(n))));
def("UPPER", "s", (_, [s]) => s.toUpperCase());
def("LOWER", "s", (_, [s]) => s.toLowerCase());
def("PROPER", "s", (_, [s]) => s.toLowerCase().replace(/(^|[^a-z\u00c0-\u024f])([a-z\u00c0-\u024f])/g, (_1: string, a: string, b: string) => a + b.toUpperCase()));
def("TRIM", "s", (_, [s]) => s.replace(/ +/g, " ").replace(/^ | $/g, ""));
def("CLEAN", "s", (_, [s]) => s.replace(/[\u0000-\u001f]/g, ""));
def("CONCATENATE", "s*", (_, a) => a.map(s => s ?? "").join(""));
def("CONCAT", "r*", (_, a) => {
  let out = "";
  for (const arg of a) each(arg, v => out += toText(v));
  return out;
});
def("TEXTJOIN", "sbr*", (_, [mark, skip, ...a]) => {
  const list: string[] = [];
  for (const arg of a) {
    if (skip) each(arg, v => {
      if (v !== "") list.push(toText(v));
    });
    else {
      const range = asMany(arg);
      const last = range instanceof Range ? Math.min(range.height, range.sheet.extent.r + 1 - range.r1) : range.height;
      for (let r = 0; r < last; r++) for (let c = 0; c < range.width; c++) list.push(toText(range.at(r, c)));
    }
  }
  return list.join(mark);
});
def("REPT", "sn", (_, [s, n]) => (s.length * count(n) > 32767 ? fail(VALUE) : s.repeat(count(n))));
def("EXACT", "ss", (_, [a, b]) => a === b);
def("FIND", "ss?n", (_, [part, s, from = 1]) => {
  const at = from < 1 ? -1 : s.indexOf(part, Math.floor(from) - 1);
  return at < 0 ? fail(VALUE) : at + 1;
});
def("SEARCH", "ss?n", (_, [part, s, from = 1]) => {
  if (from < 1) throw VALUE;
  const rest = s.slice(Math.floor(from) - 1);
  const pattern = wild(part);
  const at = pattern ? rest.search(new RegExp(pattern.source.slice(1, -1), "iu")) : rest.toLowerCase().indexOf(part.toLowerCase());
  return at < 0 ? fail(VALUE) : at + Math.floor(from);
});
def("SUBSTITUTE", "sss?n", (_, [s, from, to, nth]) => {
  if (from === "") return s;
  if (nth === undefined) return s.split(from).join(to);
  let at = -from.length;
  for (let i = 0; i < Math.floor(nth); i++) {
    at = s.indexOf(from, at + from.length);
    if (at < 0) return s;
  }
  return s.slice(0, at) + to + s.slice(at + from.length);
});
def("REPLACE", "snns", (_, [s, at, n, to]) => (at < 1 ? fail(VALUE) : s.slice(0, at - 1) + to + s.slice(at - 1 + count(n))));
def("TEXT", "vs", (_, [v, code]) => {
  if (typeof v === "string") {
    const read = readInput(v).v;
    if (typeof read === "number") v = read;
  }
  return show(v ?? 0, code).text;
});
def("VALUE", "v", (_, [v]) => toNumber(v));
def("NUMBERVALUE", "s?ss", (_, [s, point = ".", comma = ","]) => toNumber(s.split(comma).join("").replace(point, ".")));
def("FIXED", "n?nb", (_, [n, places = 2, plain = false]) => {
  n = roundTo(n, places);
  return show(n, `${plain ? "0" : "#,##0"}${places > 0 ? `.${"0".repeat(places)}` : ""}`).text;
});
const money = (sign: string, usual: number): Run => (_, [n, places = usual]) => show(roundTo(n, places), `${sign}#,##0${places > 0 ? `.${"0".repeat(places)}` : ""}`).text;
def("YEN", "n?n", money("¥", 0));
def("DOLLAR", "n?n", money("$", 2));
def("CHAR UNICHAR", "n", (_, [n]) => (n < 1 || n > 0x10ffff ? fail(VALUE) : String.fromCodePoint(Math.floor(n))));
def("CODE UNICODE", "s", (_, [s]) => s.codePointAt(0) ?? fail(VALUE));
const HALF = "｡｢｣､･ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝﾞﾟ";
const FULL = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜";
def("ASC", "s", (_, [s]) => s.normalize("NFC").replace(/[\u3000-\u30ff\uff01-\uff5e]/g, (ch: string) => {
  const code = ch.charCodeAt(0);
  if (code === 0x3000) return " ";
  if (code >= 0xff01) return String.fromCharCode(code - 0xfee0);
  const [base, mark = ""] = ch.normalize("NFD");
  const at = FULL.indexOf(base);
  return at < 0 || base >= "\u3041" && base <= "\u3096" ? ch : HALF[at] + (mark === "\u3099" ? "ﾞ" : mark === "\u309a" ? "ﾟ" : "");
}));
def("JIS DBCS", "s", (_, [s]) => s.replace(/([｡-ﾝ])([ﾞﾟ]?)/g, (_1: string, ch: string, mark: string) => {
  const full = FULL[HALF.indexOf(ch)];
  const joined = (full + (mark === "ﾞ" ? "\u3099" : mark === "ﾟ" ? "\u309a" : "")).normalize("NFC");
  return joined.length === 1 ? joined : full + (mark === "ﾞ" ? "゛" : "゜");
}).replace(/[!-~]/g, (ch: string) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0)).replace(/ /g, "\u3000"));

// ---- 日付と時刻 ----
const day = (n: number): number => (n < 0 || n >= 2958466 ? fail(NUM) : Math.floor(tidy(n)));
// 範囲を超えた月と日は、前後の年と月に繰り越す
function dateOf(year: number, month: number, d: number): number {
  const months = year * 12 + month - 1;
  const n = serial(Math.floor(months / 12), (months % 12 + 12) % 12 + 1, 1) + d - 1;
  return n < 0 || n >= 2958466 ? fail(NUM) : n;
}
def("TODAY", "", () => Math.floor(nowSerial()));
def("NOW", "", () => nowSerial());
def("DATE", "nnn", (_, [y, m, d]) => dateOf(y < 1900 ? 1900 + whole(y) : whole(y), whole(m), whole(d)));
def("TIME", "nnn", (_, [h, m, s]) => {
  const n = (whole(h) * 3600 + whole(m) * 60 + whole(s)) / 86400;
  return n < 0 ? fail(NUM) : n % 1;
});
def("YEAR", "n", (_, [n]) => (day(n), parts(n).year));
def("MONTH", "n", (_, [n]) => (day(n), parts(n).month));
def("DAY", "n", (_, [n]) => (day(n), parts(n).day));
const clock = (n: number): number => (n < 0 ? fail(NUM) : Math.round(n * 86400) / 86400);
def("HOUR", "n", (_, [n]) => parts(clock(n)).hour);
def("MINUTE", "n", (_, [n]) => parts(clock(n)).minute);
def("SECOND", "n", (_, [n]) => parts(clock(n)).second);
def("WEEKDAY", "n?n", (_, [n, kind = 1]) => {
  const { week } = parts(day(n));
  if (kind === 1) return week + 1;
  if (kind === 3) return (week + 6) % 7;
  const first = kind === 2 ? 1 : kind >= 11 && kind <= 17 ? (kind - 10) % 7 : fail(NUM);
  return (week - first + 7) % 7 + 1;
});
const isoWeek = (n: number): number => {
  const thursday = n - (parts(n).week + 6) % 7 + 3;
  return Math.floor((thursday - serial(parts(thursday).year, 1, 1)) / 7) + 1;
};
def("WEEKNUM", "n?n", (_, [n, kind = 1]) => {
  n = day(n);
  if (kind === 21) return isoWeek(n);
  const first = kind === 1 ? 0 : kind === 2 ? 1 : (kind - 10) % 7;
  const start = serial(parts(n).year, 1, 1);
  return Math.floor((n - start + (parts(start).week - first + 7) % 7) / 7) + 1;
});
def("ISOWEEKNUM", "n", (_, [n]) => isoWeek(day(n)));
const addMonths = (n: number, months: number, end: boolean): number => {
  const p = parts(day(n));
  const first = parts(dateOf(p.year, p.month + whole(months), 1));
  const last = daysIn(first.year, first.month);
  return serial(first.year, first.month, end ? last : Math.min(p.day, last));
};
def("EDATE", "nn", (_, [n, months]) => addMonths(n, months, false));
def("EOMONTH", "nn", (_, [n, months]) => addMonths(n, months, true));
def("DAYS", "nn", (_, [to, from]) => day(to) - day(from));
const days360 = (from: number, to: number, european: boolean): number => {
  const a = parts(from), b = parts(to);
  let d1 = a.day, d2 = b.day;
  if (european) {
    d1 = Math.min(30, d1);
    d2 = Math.min(30, d2);
  } else {
    if (d1 === daysIn(a.year, a.month)) d1 = 30;
    if (d2 === 31 && d1 >= 30) d2 = 30;
  }
  return (b.year - a.year) * 360 + (b.month - a.month) * 30 + d2 - d1;
};
def("DAYS360", "nn?b", (_, [from, to, european = false]) => days360(day(from), day(to), european));
def("DATEDIF", "nns", (_, [from, to, unit]) => {
  from = day(from);
  to = day(to);
  if (from > to) throw NUM;
  const a = parts(from), b = parts(to);
  const months = (b.year - a.year) * 12 + b.month - a.month - (b.day < a.day ? 1 : 0);
  switch (unit.toUpperCase()) {
    case "D": return to - from;
    case "M": return months;
    case "Y": return Math.floor(months / 12);
    case "YM": return months % 12;
    case "MD": return b.day >= a.day ? b.day - a.day : to - dateOf(b.year, b.month - 1, Math.min(a.day, daysIn(b.month === 1 ? b.year - 1 : b.year, b.month === 1 ? 12 : b.month - 1)));
    case "YD": {
      const last = dateOf(a.year + Math.floor(months / 12), a.month, a.day);
      return to - last;
    }
  }
  throw NUM;
});
def("YEARFRAC", "nn?n", (_, [from, to, basis = 0]) => {
  [from, to] = [Math.min(day(from), day(to)), Math.max(day(from), day(to))];
  if (basis === 0 || basis === 4) return days360(from, to, basis === 4) / 360;
  if (basis === 2) return (to - from) / 360;
  if (basis === 3) return (to - from) / 365;
  if (basis !== 1) throw NUM;
  const a = parts(from).year, b = parts(to).year;
  const average = to <= addMonths(from, 12, false)
    ? (a === b ? daysIn(a, 2) === 29 : daysIn(a, 2) === 29 && from <= serial(a, 2, 29) || daysIn(b, 2) === 29 && to >= serial(b, 2, 29)) ? 366 : 365
    : (serial(b + 1, 1, 1) - serial(a, 1, 1)) / (b - a + 1);
  return (to - from) / average;
});
def("DATEVALUE", "s", (_, [s]) => {
  const { v } = readInput(s);
  return typeof v === "number" && !/^[\d.,]+$/.test(s) ? Math.floor(v) : fail(VALUE);
});
def("TIMEVALUE", "s", (_, [s]) => {
  const { v } = readInput(s);
  return typeof v === "number" && !/^[\d.,]+$/.test(s) ? v % 1 : fail(VALUE);
});
// 休む曜日（日曜が 0）
function weekend(kind: Value | undefined): boolean[] {
  if (typeof kind === "string") {
    if (!/^[01]{7}$/.test(kind) || kind === "1111111") throw VALUE;
    return [6, 0, 1, 2, 3, 4, 5].map(i => kind[i] === "1");
  }
  const n = kind === undefined ? 1 : toNumber(kind);
  const off = n >= 1 && n <= 7 ? [(n + 5) % 7, (n + 6) % 7] : n >= 11 && n <= 17 ? [n - 11] : fail(NUM);
  return [0, 1, 2, 3, 4, 5, 6].map(i => off.includes(i));
}
const workdays = (from: number, to: number, off: boolean[], holidays: Result): number => {
  const sign = from > to ? -1 : 1;
  [from, to] = [Math.min(day(from), day(to)), Math.max(day(from), day(to))];
  const closed = new Set(numbers([holidays ?? null].filter(v => v !== null)).map(Math.floor));
  let n = Math.floor((to - from + 1) / 7) * off.filter(x => !x).length;
  for (let d = to - (to - from + 1) % 7 + 1; d <= to; d++) if (!off[parts(d).week]) n++;
  for (const d of closed) if (d >= from && d <= to && !off[parts(d).week]) n--;
  return n * sign;
};
const workday = (from: number, n: number, off: boolean[], holidays: Result): number => {
  const closed = new Set(numbers([holidays ?? null].filter(v => v !== null)).map(Math.floor));
  const step = n < 0 ? -1 : 1;
  let d = day(from);
  for (let left = Math.abs(whole(n)); left > 0;) {
    d = day(d + step);
    if (!off[parts(d).week] && !closed.has(d)) left--;
  }
  return d;
};
def("NETWORKDAYS", "nn?r", (_, [from, to, holidays]) => workdays(from, to, weekend(1), holidays));
def("NETWORKDAYS.INTL", "nn?vr", (_, [from, to, kind, holidays]) => workdays(from, to, weekend(kind), holidays));
def("WORKDAY", "nn?r", (_, [from, n, holidays]) => workday(from, n, weekend(1), holidays));
def("WORKDAY.INTL", "nn?vr", (_, [from, n, kind, holidays]) => workday(from, n, weekend(kind), holidays));
def("DATESTRING", "n", (_, [n]) => show(day(n), 'ggge"年"mm"月"dd"日"').text);

// ---- 財務 ----
const annuity = (rate: number, n: number, pv: number, fv: number, start: number): number =>
  (rate === 0 ? -(pv + fv) / n : -rate * (pv * (1 + rate) ** n + fv) / ((1 + rate * start) * ((1 + rate) ** n - 1)));
const future = (rate: number, n: number, pay: number, pv: number, start: number): number =>
  (rate === 0 ? -(pv + pay * n) : -(pv * (1 + rate) ** n + pay * (1 + rate * start) * ((1 + rate) ** n - 1) / rate));
def("PMT", "nnn?nn", (_, [rate, n, pv, fv = 0, start = 0]) => annuity(rate, n, pv, fv, start));
def("FV", "nnn?nn", (_, [rate, n, pay, pv = 0, start = 0]) => future(rate, n, pay, pv, start));
def("PV", "nnn?nn", (_, [rate, n, pay, fv = 0, start = 0]) => (rate === 0 ? -(fv + pay * n) : -(fv + pay * (1 + rate * start) * ((1 + rate) ** n - 1) / rate) / (1 + rate) ** n));
def("NPER", "nnn?nn", (_, [rate, pay, pv, fv = 0, start = 0]) => {
  if (rate === 0) return pay === 0 ? fail(NUM) : -(pv + fv) / pay;
  const x = pay * (1 + rate * start) / rate;
  const n = Math.log((x - fv) / (x + pv)) / Math.log(1 + rate);
  return Number.isFinite(n) ? n : fail(NUM);
});
const interest = (rate: number, k: number, n: number, pv: number, fv: number, start: number): number => {
  if (k < 1 || k > n) throw NUM;
  const pay = annuity(rate, n, pv, fv, start);
  if (start && k === 1) return 0;
  const owed = future(rate, k - 1, pay, pv, start) * rate;
  return start ? owed / (1 + rate) : owed;
};
def("IPMT", "nnnn?nn", (_, [rate, k, n, pv, fv = 0, start = 0]) => interest(rate, k, n, pv, fv, start));
def("PPMT", "nnnn?nn", (_, [rate, k, n, pv, fv = 0, start = 0]) => annuity(rate, n, pv, fv, start) - interest(rate, k, n, pv, fv, start));
// 0 になる利率を、ニュートン法と二分法で探す
function solve(f: (x: number) => number, guess: number): number {
  let x = guess;
  for (let i = 0; i < 50; i++) {
    const y = f(x), slope = (f(x + 1e-6) - y) / 1e-6;
    const next = x - y / slope;
    if (!Number.isFinite(next) || next <= -1) break;
    if (Math.abs(next - x) < 1e-12) return next;
    x = next;
  }
  let low = -0.99;
  for (let high = -0.9; high < 100; high = high < 1 ? high + 0.05 : high * 1.5) {
    let a = f(low);
    if (a * f(high) <= 0) {
      let top = high;
      for (let i = 0; i < 100; i++) {
        const middle = (low + top) / 2, y = f(middle);
        if (a * y <= 0) top = middle;
        else [low, a] = [middle, y];
      }
      return low;
    }
    low = high;
  }
  throw NUM;
}
def("RATE", "nnn?nnn", (_, [n, pay, pv, fv = 0, start = 0, guess = 0.1]) => solve(rate => future(rate, n, pay, pv, start) - fv, guess));
def("NPV", "nr*", (_, [rate, ...a]) => numbers(a).reduce((total, x, i) => total + x / (1 + rate) ** (i + 1), 0));
def("IRR", "r?n", (_, [range, guess = 0.1]) => {
  const list = numbers([range]);
  if (!list.some(x => x > 0) || !list.some(x => x < 0)) throw NUM;
  return solve(rate => list.reduce((total, x, i) => total + x / (1 + rate) ** i, 0), guess);
});
def("SLN", "nnn", (_, [cost, rest, life]) => (life === 0 ? fail(DIV) : (cost - rest) / life));
def("DB", "nnnn?n", (_, [cost, rest, life, period, months = 12]) => {
  const rate = roundTo(1 - (rest / cost) ** (1 / life), 3);
  let total = 0;
  for (let i = 1; i <= period; i++) {
    const loss = i === 1 ? cost * rate * months / 12 : i === life + 1 ? (cost - total) * rate * (12 - months) / 12 : (cost - total) * rate;
    if (i === period) return loss;
    total += loss;
  }
  throw NUM;
});
def("EFFECT", "nn", (_, [rate, n]) => (1 + rate / n) ** n - 1);
def("NOMINAL", "nn", (_, [rate, n]) => n * ((1 + rate) ** (1 / n) - 1));

export const names = [...functions.keys(), ...lazy.keys()].sort();
