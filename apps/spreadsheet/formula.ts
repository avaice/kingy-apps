// 数式の構文解析
import { errorOf, type CellError } from "./values.ts";
import { readRef, type Ref } from "./refs.ts";

export type Node =
  | { kind: "value"; value: number | string | boolean | CellError }
  | { kind: "ref"; ref: Ref }
  | { kind: "name"; name: string }
  | { kind: "call"; name: string; args: (Node | null)[] }
  | { kind: "binary"; op: string; a: Node; b: Node }
  | { kind: "unary"; op: string; a: Node }
  | { kind: "array"; rows: (number | string | boolean | CellError)[][] };

export class SyntaxFault extends Error {}

const LEVEL: Record<string, number> = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5, ":": 8 };
const OPERATOR = /<>|<=|>=|[=<>&+\-*\/^:]/y;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
const WORD = /[A-Za-z_\\\u0080-\uffff][\w.\u0080-\uffff]*/y;
const FAULT = /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|CIRC!)/iy;

export function parse(text: string): Node {
  let at = 0;
  let depth = 0;

  const fail = (): never => {
    throw new SyntaxFault();
  };
  const space = (): void => {
    while (at < text.length && (text.charCodeAt(at) <= 32 || text[at] === "\u3000")) at++;
  };
  const match = (re: RegExp): string | null => {
    re.lastIndex = at;
    const m = re.exec(text);
    if (m === null) return null;
    at = re.lastIndex;
    return m[0];
  };
  const take = (ch: string): boolean => {
    space();
    if (text[at] !== ch) return false;
    at++;
    return true;
  };

  const constant = (): number | string | boolean | CellError => {
    space();
    if (text[at] === '"') return string();
    const sign = text[at] === "-" ? -1 : 1;
    if (text[at] === "-" || text[at] === "+") at++;
    const number = match(NUMBER);
    if (number !== null) return sign * Number(number);
    const fault = match(FAULT);
    if (fault !== null) return errorOf(fault.toUpperCase()) as CellError;
    const word = match(WORD)?.toUpperCase();
    return word === "TRUE" ? true : word === "FALSE" ? false : fail();
  };

  const string = (): string => {
    let out = "";
    for (at++; ; at++) {
      const end = text.indexOf('"', at);
      if (end < 0) fail();
      out += text.slice(at, end);
      at = end + 1;
      if (text[at] !== '"') return out;
      out += '"';
    }
  };

  const primary = (): Node => {
    space();
    const ch = text[at];
    if (ch === undefined) fail();
    if (ch === "(") {
      at++;
      const node = expression(0);
      if (!take(")")) fail();
      return node;
    }
    if (ch === '"') return { kind: "value", value: string() };
    if (ch === "{") {
      const rows: (number | string | boolean | CellError)[][] = [[]];
      at++;
      do {
        rows[rows.length - 1].push(constant());
        if (take(";")) {
          rows.push([]);
          at--;
          text = text.slice(0, at) + "," + text.slice(at + 1); // 次の値へ
        }
      } while (take(","));
      if (!take("}") || rows.some(row => row.length !== rows[0].length)) fail();
      return { kind: "array", rows };
    }
    const fault = match(FAULT);
    if (fault !== null) return { kind: "value", value: errorOf(fault.toUpperCase()) as CellError };
    const found = readRef(text, at);
    if (found !== null) {
      at = found.end;
      return { kind: "ref", ref: found.ref };
    }
    const number = match(NUMBER);
    if (number !== null) return { kind: "value", value: Number(number) };
    let word = match(WORD);
    if (word === null) return fail();
    word = word.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, "");
    if (text[at] === "(") {
      at++;
      const args: (Node | null)[] = [];
      if (!take(")")) {
        do {
          space();
          args.push(text[at] === "," || text[at] === ")" ? null : expression(0));
        } while (take(","));
        if (!take(")")) fail();
      }
      return { kind: "call", name: word, args };
    }
    if (word === "TRUE" || word === "FALSE") return { kind: "value", value: word === "TRUE" };
    return { kind: "name", name: word };
  };

  const operand = (): Node => {
    space();
    const ch = text[at];
    if (ch === "+" || ch === "-") {
      at++;
      return { kind: "unary", op: ch, a: binary(operand(), 6) };
    }
    if (ch === "@") at++; // 以前の Excel と同じ動きを表す印
    let node = primary();
    while (take("%")) node = { kind: "unary", op: "%", a: node };
    return node;
  };

  const binary = (left: Node, level: number): Node => {
    for (;;) {
      space();
      const start = at;
      const op = match(OPERATOR);
      if (op === null) return left;
      const own = LEVEL[op];
      if (own < level) {
        at = start;
        return left;
      }
      left = { kind: "binary", op, a: left, b: expression(own + 1) };
    }
  };

  const expression = (level: number): Node => {
    if (++depth > 256) fail();
    const node = binary(operand(), level);
    depth--;
    return node;
  };

  const node = expression(0);
  space();
  return at < text.length ? fail() : node;
}
