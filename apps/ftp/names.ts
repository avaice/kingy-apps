// サーバーが返す文字と一覧を読む
export interface Item {
  name: string;
  dir: boolean;
  link: boolean; // シンボリックリンク。指し先がフォルダかは、開くまで分からない
  size: number | null;
  time: string; // 画面に出す更新日時
}

export type Charset = "auto" | "utf-8" | "shift_jis";

// Shift_JIS に直す表。文字 → 2 バイト
let table: Map<string, number> | null = null;

function jisTable(): Map<string, number> {
  if (table) return table;
  const codes: number[] = [];
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    // 0xa0〜0xdf は 1 バイトの文字。0xed と 0xee は、ほかの場所にもある文字なので使わない
    if ((lead >= 0xa0 && lead <= 0xdf) || lead === 0xed || lead === 0xee) continue;
    for (let trail = 0x40; trail <= 0xfc; trail++) if (trail !== 0x7f) codes.push((lead << 8) | trail);
  }
  const bytes = new Uint8Array(codes.length * 3);
  codes.forEach((code, i) => bytes.set([code >> 8, code & 255, 10], i * 3));
  const chars = new TextDecoder("shift_jis").decode(bytes).split("\n");
  table = new Map();
  codes.forEach((code, i) => {
    const char = chars[i];
    if (char.length === 1 && char !== "\ufffd" && !table?.has(char)) table?.set(char, code);
  });
  return table;
}

// 文字をサーバーに送るバイト列にする。表せない文字があれば null
export function encode(text: string, charset: Charset): Uint8Array | null {
  if (charset !== "shift_jis") return new TextEncoder().encode(text);
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const pair = code < 0x80 ? undefined : jisTable().get(char);
    if (code < 0x80) out.push(code);
    else if (code >= 0xff61 && code <= 0xff9f) out.push(code - 0xff61 + 0xa1);
    else if (pair !== undefined) out.push(pair >> 8, pair & 255);
    else return null;
  }
  return new Uint8Array(out);
}

export function decode(bytes: Uint8Array, charset: Charset): string {
  return new TextDecoder(charset === "auto" ? "utf-8" : charset).decode(bytes);
}

export function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

// 一覧を 1 行ずつ読む。UTF-8 で読めない行は Shift_JIS とみなす。charset は、日本語の名前に多いほう（なければ null）
export function decodeList(bytes: Uint8Array): { text: string; charset: Charset | null } {
  if (isUtf8(bytes)) return { text: decode(bytes, "utf-8"), charset: bytes.some(b => b >= 0x80) ? "utf-8" : null };
  const lines: string[] = [];
  let lead = 0; // UTF-8 の行がどれだけ多いか
  for (let at = 0; at < bytes.length;) {
    const end = bytes.indexOf(10, at);
    const line = bytes.subarray(at, end < 0 ? bytes.length : end);
    const utf8 = isUtf8(line);
    if (line.some(b => b >= 0x80)) lead += utf8 ? 1 : -1;
    lines.push(decode(line, utf8 ? "utf-8" : "shift_jis"));
    at += line.length + 1;
  }
  return { text: lines.join("\n"), charset: lead > 0 ? "utf-8" : "shift_jis" };
}

const pad = (n: number): string => String(n).padStart(2, "0");
const stamp = (d: Date): string => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// MLSD の 1 行（RFC 3659）。「type=file;size=12;modify=20260101000000; 名前」
function parseFacts(line: string): Item | null {
  const at = line.indexOf(" ");
  if (at < 0) return null;
  const facts = new Map(line.slice(0, at).split(";").map(fact => {
    const eq = fact.indexOf("=");
    return [fact.slice(0, eq).toLowerCase(), fact.slice(eq + 1)] as [string, string];
  }));
  const type = (facts.get("type") ?? "file").toLowerCase();
  if (type === "cdir" || type === "pdir") return null;
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)/.exec(facts.get("modify") ?? "");
  const size = facts.get("size");
  const dir = type === "dir";
  return {
    name: line.slice(at + 1), dir, link: type.startsWith("os.unix=s"),
    size: !dir && size !== undefined && /^\d+$/.test(size) ? Number(size) : null,
    time: m ? stamp(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])))) : "",
  };
}

const UNIX = /^([-bcdlps])\S{9,10}\s+.*?\s?(\d+)\s+([A-Z][a-z]{2}\s+\d{1,2}|\d{1,2}\s+[A-Z][a-z]{2}|\d{1,2}月\s*\d{1,2}日?|\d{4}-\d\d-\d\d)\s+(\d{1,2}:\d\d|\d{4})\s(.+)$/;
const DOS = /^(\d\d)-(\d\d)-(\d{4}|\d\d)\s+(\d\d):(\d\d)([AP]M)?\s+(<DIR>|\d+)\s+(.+)$/;

// ls -l の日付。年がなければ、今日までの 1 年のうちのその日
function unixTime(day: string, clock: string, now: Date): string {
  const digits = day.match(/\d+/g) ?? [];
  if (digits.length === 3) return `${digits.join("/")} ${clock}`;
  const word = /[a-z]{3}/i.exec(day)?.[0].toLowerCase();
  const month = word === undefined ? Number(digits[0]) - 1 : MONTHS.indexOf(word);
  const date = Number(digits[digits.length - 1]);
  if (month < 0) return "";
  if (!clock.includes(":")) return `${clock}/${pad(month + 1)}/${pad(date)}`;
  const [hour, minute] = clock.split(":").map(Number);
  const found = new Date(now.getFullYear(), month, date, hour, minute);
  if (found.getTime() > now.getTime() + 86400000) found.setFullYear(found.getFullYear() - 1);
  return stamp(found);
}

// LIST の 1 行。決まった形はないので、ls -l と Windows の dir の形を読む
function parseLine(line: string, now: Date): Item | null {
  const unix = UNIX.exec(line);
  if (unix) {
    const [, type, size, day, clock, rest] = unix;
    const link = type === "l";
    const arrow = link ? rest.indexOf(" -> ") : -1;
    return { name: arrow < 0 ? rest : rest.slice(0, arrow), dir: type === "d", link, size: type === "-" ? Number(size) : null, time: unixTime(day, clock, now) };
  }
  const dos = DOS.exec(line);
  if (!dos) return null;
  const [, month, day, year, hour, minute, half, size, name] = dos;
  const hours = half ? (Number(hour) % 12) + (half === "PM" ? 12 : 0) : Number(hour);
  const full = year.length === 4 ? year : `${Number(year) < 70 ? "20" : "19"}${year}`;
  return { name, dir: size === "<DIR>", link: false, size: size === "<DIR>" ? null : Number(size), time: `${full}/${month}/${day} ${pad(hours)}:${minute}` };
}

// unknown は、読めなかった行（なければ null）
export function parseList(text: string, facts: boolean, now = new Date()): { items: Item[]; unknown: string | null } {
  const items: Item[] = [];
  let unknown: string | null = null;
  for (const line of text.split("\n").map(line => line.replace(/\r$/, ""))) {
    const item = facts ? parseFacts(line) : parseLine(line, now);
    if (item === null) {
      if (!facts && line.trim() !== "" && !/^\S+\s+\d+\S*$/.test(line)) unknown ??= line; // 「total 12」は ls -l の 1 行目
    } else if (item.name !== "" && item.name !== "." && item.name !== ".." && !item.name.includes("/")) items.push(item);
  }
  return { items, unknown };
}
