// テーブルの参照（売上[金額] の形）を、A1 の形に直す
import { colName, quoteSheet, ROWS, type Rect } from "./refs.ts";
import { child, children, get, type Element } from "./xml.ts";

export interface Table extends Rect { sheet: string; head: number; foot: number; columns: string[] } // head と foot は、見出しと集計の行の数

export function readTable(root: Element, sheet: string, rect: Rect): [string, Table][] {
  const node = child(root, "table");
  const columns = children(child(node, "tableColumns"), "tableColumn").map(column => (get(column, "name") ?? "").replace(/_x000a_/gi, "\n").toLowerCase());
  const table = { ...rect, sheet, head: Number(get(node, "headerRowCount") ?? 1), foot: Number(get(node, "totalsRowCount") ?? 0), columns };
  return [get(node, "displayName"), get(node, "name")].filter(name => name !== undefined).map(name => [(name as string).toLowerCase(), table]);
}

const WORD = /"(?:[^"]|"")*"|'(?:[^']|'')*'!?|[A-Za-z_\\\u0080-\uffff][\w.\u0080-\uffff]*/g;

// [ から始まるかっこの、終わりの次。' は次の文字をそのまま読む印
function shut(f: string, at: number): number {
  for (let depth = 0; at < f.length; at++) {
    if (f[at] === "'") at++;
    else if (f[at] === "[") depth++;
    else if (f[at] === "]" && --depth === 0) return at + 1;
  }
  return -1;
}

// r は数式のある行。直せない参照は、そのまま残す
export function plainRefs(f: string, tables: Map<string, Table>, sheet: string, r: number): string {
  if (tables.size === 0) return f;
  let out = "", last = 0;
  WORD.lastIndex = 0;
  for (let m = WORD.exec(f); m !== null; m = WORD.exec(f)) {
    const table = tables.get(m[0].toLowerCase());
    let end = WORD.lastIndex;
    if (table === undefined || f[end] === "(" || f[end] === "!" || f[m.index - 1] === "!") continue;
    let body = "";
    if (f[end] === "[") {
      const to = shut(f, end);
      if (to < 0) break;
      body = f.slice(end + 1, to - 1);
      WORD.lastIndex = end = to;
    }
    const text = place(body, table, r);
    if (text === null) continue;
    out += f.slice(last, m.index) + (table.sheet === sheet ? "" : `${quoteSheet(table.sheet)}!`) + text;
    last = end;
  }
  return out + f.slice(last);
}

function place(body: string, table: Table, r: number): string | null {
  const parts: string[] = [];
  if (body.trimStart()[0] === "[") {
    for (let at = body.indexOf("["); at >= 0;) {
      const to = shut(body, at);
      if (to < 0) return null;
      parts.push(body.slice(at + 1, to - 1));
      const next = body.indexOf("[", to);
      if (next >= 0) parts.push(body.slice(to, next).trim());
      at = next;
    }
  } else if (body !== "") parts.push(body);

  const top = table.r1 + table.head, bottom = table.r2 - table.foot;
  let from = Infinity, to = -1, row = false;
  const columns: number[] = [];
  for (const part of parts) {
    if (part === "," || part === ":") continue;
    switch (part.toLowerCase()) {
      case "#all": [from, to] = [table.r1, table.r2]; continue;
      case "#data": [from, to] = [Math.min(from, top), Math.max(to, bottom)]; continue;
      case "#headers":
        if (table.head === 0) return "#REF!";
        [from, to] = [table.r1, Math.max(to, table.r1)];
        continue;
      case "#totals":
        if (table.foot === 0) return "#REF!";
        [from, to] = [Math.min(from, table.r2), table.r2];
        continue;
      case "#this row": row = true; continue;
    }
    const c = table.columns.indexOf(part.replace(/'(.)/g, "$1").toLowerCase());
    if (c < 0) return null;
    columns.push(table.c1 + c);
  }
  if (row) {
    if (r < top || r > bottom) return "#VALUE!";
    [from, to] = [r, r];
  } else if (to < 0) [from, to] = [top, bottom];
  if (from > to || to >= ROWS) return "#REF!";
  const [left, right] = columns.length ? [Math.min(...columns), Math.max(...columns)] : [table.c1, table.c2];
  const cell = (c: number, at: number): string => `$${colName(c)}${row ? "" : "$"}${at + 1}`;
  return left === right && from === to ? cell(left, from) : `${cell(left, from)}:${cell(right, to)}`;
}
