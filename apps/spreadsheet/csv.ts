// CSV と TSV の読み書き
import { Book, Sheet } from "./book.ts";
import { isDate, isPercent, readInput, show } from "./format.ts";
import type { Tick } from "./zip.ts";
import { tidy, type Value } from "./values.ts";

export type Encoding = "utf-8" | "utf-8-bom" | "utf-16le" | "shift_jis";
export interface Text { text: string; encoding: Encoding }

export function decodeText(bytes: Uint8Array): Text {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: new TextDecoder().decode(bytes), encoding: "utf-8-bom" };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("shift_jis").decode(bytes), encoding: "shift_jis" };
  }
}

let kanji: Map<string, number> | null = null;
// 2 バイト文字をすべて読んで、逆引きの表にする
function table(): Map<string, number> {
  if (kanji !== null) return kanji;
  const bytes = new Uint8Array(3 * 60 * 189);
  const codes: number[] = [];
  let n = 0;
  for (let high = 0x81; high <= 0xfc; high++) {
    if (high >= 0xa0 && high < 0xe0) continue;
    for (let low = 0x40; low <= 0xfc; low++) {
      if (low === 0x7f) continue;
      codes.push(high << 8 | low);
      bytes[n++] = high;
      bytes[n++] = low;
      bytes[n++] = 10; // 読めない組が次の文字に影響しないように区切る
    }
  }
  kanji = new Map();
  const lines = new TextDecoder("shift_jis").decode(bytes.subarray(0, n)).split("\n");
  codes.forEach((code, i) => {
    const ch = lines[i];
    // 同じ文字が複数あるときは Windows と同じものを選ぶ（NEC 選定の IBM 拡張文字は使わない）
    if (ch.length === 1 && ch !== "\ufffd" && !(kanji as Map<string, number>).has(ch) && !(code >= 0xed40 && code <= 0xeffc)) (kanji as Map<string, number>).set(ch, code);
  });
  // 読むと別の文字になるもの
  for (const [ch, code] of [["〜", 0x8160], ["‖", 0x8161], ["−", 0x817c], ["—", 0x815c], ["¢", 0x8191], ["£", 0x8192], ["¬", 0x81ca]] as [string, number][]) kanji.set(ch, code);
  return kanji;
}

// Shift_JIS で書けない文字があれば null
export function encodeText(text: string, encoding: Encoding): Uint8Array | null {
  if (encoding === "utf-8") return new TextEncoder().encode(text);
  if (encoding === "utf-8-bom") return new TextEncoder().encode(`\ufeff${text}`);
  if (encoding === "utf-16le") {
    const out = new Uint8Array(text.length * 2 + 2);
    out.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) {
      out[i * 2 + 2] = text.charCodeAt(i);
      out[i * 2 + 3] = text.charCodeAt(i) >> 8;
    }
    return out;
  }
  const out = new Uint8Array(text.length * 2);
  let n = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code < 0x80) out[n++] = code;
    else if (ch === "¥") out[n++] = 0x5c;
    else if (code >= 0xff61 && code <= 0xff9f) out[n++] = code - 0xfec0;
    else {
      const pair = table().get(ch);
      if (pair === undefined) return null;
      out[n++] = pair >> 8;
      out[n++] = pair & 255;
    }
  }
  return out.subarray(0, n);
}

// 1 行目に多く出てくる区切り
export function separatorOf(text: string): string {
  const line = text.slice(0, 10000).replace(/"(?:[^"]|"")*"/g, "").split(/[\r\n]/, 1)[0];
  const n = (ch: string): number => line.split(ch).length;
  return n("\t") > n(",") ? "\t" : n(";") > n(",") ? ";" : ",";
}

export function* parse(text: string, separator: string): Generator<string[]> {
  let row: string[] = [];
  const length = text.length;
  for (let at = 0; at < length;) {
    let field = "";
    if (text[at] === '"') {
      for (at++; at < length;) {
        const end = text.indexOf('"', at);
        if (end < 0) {
          field += text.slice(at);
          at = length;
          break;
        }
        field += text.slice(at, end);
        at = end + 1;
        if (text[at] !== '"') break;
        field += '"';
        at++;
      }
    }
    let end = at;
    while (end < length && text[end] !== separator && text[end] !== "\n" && text[end] !== "\r") end++;
    row.push(field + text.slice(at, end));
    at = end;
    if (text[at] === separator) {
      at++;
      if (at < length) continue;
      row.push("");
    }
    if (text[at] === "\r") at++;
    if (text[at] === "\n") at++;
    yield row;
    row = [];
  }
}

// 先頭の 0 と 16 桁以上の数字は、番号として文字列のままにする
export function fieldValue(text: string): { v: Value; format?: string } {
  return /^\s*[+-]?(0\d|\d{16})/.test(text) && !/[\/:]/.test(text) ? { v: text } : readInput(text);
}

export async function readCsv(book: Book, sheet: Sheet, text: string, separator: string, tick: Tick): Promise<boolean> {
  let r = 0;
  for (const row of parse(text, separator)) {
    if (r >= 1048576 || row.length > 16384) return false;
    row.forEach((field, c) => {
      if (field === "") return;
      const { v, format } = fieldValue(field.replace(/\r\n?/g, "\n"));
      const s = format ? book.restyle(0, { format }) : 0;
      sheet.place(r, c, exact(v, format ?? "") === field ? { v, s } : { v, s, raw: { text: field, s } });
    });
    if (++r % 200 === 0) await tick();
  }
  return true;
}

export const quoted = (text: string, separator: string): string => (text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

// 書く文字。表示では秒や小数が落ちるときは、落とさずに書く
function exact(v: Value, format: string): string {
  if (typeof v !== "number") return show(v, format).text;
  if (format === "") return String(v);
  const { text } = show(v, format);
  const same = (text: string): boolean => {
    const read = readInput(text).v;
    return typeof read === "number" && Math.abs(read - v) <= Math.abs(v) * 1e-14;
  };
  if (same(text)) return text;
  if (isDate(format) && v >= 0 && v < 2958466) {
    const day = v >= 1 ? "yyyy/m/d" : "", codes = v % 1 === 0 ? [day] : ["h:mm", "h:mm:ss", "h:mm:ss.000"].map(time => `${day} ${time}`.trim());
    const texts = codes.map(code => show(v, code).text);
    return texts.find(same) ?? texts[texts.length - 1];
  }
  return isPercent(format) ? `${tidy(v * 100)}%` : String(v);
}

export function writeCsv(book: Book, sheet: Sheet, separator: string, newline: string): string {
  const { r: last } = sheet.extent;
  const lines: string[] = [];
  let width = 0;
  for (const row of sheet.rows.values()) for (const [c, cell] of row) if (cell.v !== null && c >= width) width = c + 1;
  for (let r = 0; r <= last; r++) {
    const row = sheet.rows.get(r);
    const fields: string[] = [];
    for (let c = 0; c < width; c++) {
      const cell = row?.get(c);
      fields.push(cell === undefined ? "" : quoted(cell.raw?.s === cell.s ? cell.raw.text : exact(cell.v, book.styles[cell.s].format), separator));
    }
    lines.push(fields.join(separator));
  }
  while (lines.length && /^[,;\t]*$/.test(lines[lines.length - 1])) lines.pop();
  return lines.length ? lines.join(newline) + newline : "";
}
