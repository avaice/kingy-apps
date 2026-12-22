// 表示形式（Excel の書式コード）で値を文字にする。入力された文字を値にする
import { CellError, daysIn, errorOf, parts, serial, tidy, type Parts, type Value } from "./values.ts";

export interface Shown { text: string; color?: string }

const COLORS: Record<string, string> = { black: "#000000", red: "#ff0000", blue: "#0000ff", green: "#00ff00", white: "#ffffff", cyan: "#00ffff", magenta: "#ff00ff", yellow: "#ffff00", 黒: "#000000", 赤: "#ff0000", 青: "#0000ff", 緑: "#00ff00", 白: "#ffffff", 水: "#00ffff", 紫: "#ff00ff", 黄: "#ffff00" };
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_JA = "日月火水木金土";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const ERAS = [
  { from: serial(2019, 5, 1), year: 2018, short: "R", one: "令", name: "令和" },
  { from: serial(1989, 1, 8), year: 1988, short: "H", one: "平", name: "平成" },
  { from: serial(1926, 12, 25), year: 1925, short: "S", one: "昭", name: "昭和" },
  { from: serial(1912, 7, 30), year: 1911, short: "T", one: "大", name: "大正" },
  { from: 0, year: 1867, short: "M", one: "明", name: "明治" },
];

type Token = { kind: "text" | "digit" | "date" | "fill"; text: string };
interface Section { tokens: Token[]; color?: string; test?: (n: number) => boolean; date: boolean; percent: number; scale: number; general: boolean; text: boolean; comma: boolean; exponent: boolean; fraction: boolean; elapsed: boolean; half: boolean }

const DATE = /^(\[(?:h+|m+|s+)\]|y+|m+|d+|h+|s+|a{3,4}|g+|e+|am\/pm|a\/p|午前\/午後)/i;

function parseSection(code: string): Section {
  const out: Section = { tokens: [], date: false, percent: 0, scale: 0, general: false, text: false, comma: false, exponent: false, fraction: false, elapsed: false, half: false };
  const push = (kind: Token["kind"], text: string): void => {
    const last = out.tokens[out.tokens.length - 1];
    if (last && last.kind === kind && (kind === "text" || kind === "digit")) last.text += text;
    else out.tokens.push({ kind, text });
  };
  for (let i = 0; i < code.length;) {
    const ch = code[i];
    if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      push("text", code.slice(i + 1, end < 0 ? code.length : end));
      i = end < 0 ? code.length : end + 1;
      continue;
    }
    if (ch === "\\" || ch === "!") {
      push("text", code[i + 1] ?? "");
      i += 2;
      continue;
    }
    if (ch === "_") {
      push("text", " ");
      i += 2;
      continue;
    }
    if (ch === "*") {
      push("fill", code[i + 1] ?? " ");
      i += 2;
      continue;
    }
    const rest = code.slice(i);
    if (/^general/i.test(rest) || rest.startsWith("G/標準")) {
      out.general = true;
      push("digit", "");
      i += rest[1] === "/" ? 4 : 7;
      continue;
    }
    const date = DATE.exec(rest);
    if (date && !(/^e/i.test(rest) && /[0#?]\.?$/.test(code.slice(0, i)))) {
      const text = date[0].toLowerCase();
      if (text[0] === "[") out.elapsed = true;
      if (text.includes("/")) out.half = true;
      out.date = true;
      push("date", text);
      i += text.length;
      continue;
    }
    if (ch === "[") {
      const end = code.indexOf("]", i);
      if (end < 0) break;
      const inner = code.slice(i + 1, end);
      const test = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(inner);
      if (test) {
        const n = Number(test[2]);
        out.test = { "<": (x: number) => x < n, ">": (x: number) => x > n, "<=": (x: number) => x <= n, ">=": (x: number) => x >= n, "=": (x: number) => x === n, "<>": (x: number) => x !== n }[test[1]];
      } else if (inner[0] === "$") push("text", inner.slice(1).split("-")[0]);
      else out.color ??= COLORS[inner.toLowerCase()];
      i = end + 1;
      continue;
    }
    if (ch === "@") {
      out.text = true;
      out.tokens.push({ kind: "digit", text: "@" });
      i++;
      continue;
    }
    if ("0#?".includes(ch) || ch === "." && /[0#?]/.test((code[i - 1] ?? "") + (code[i + 1] ?? "")) && !out.date) {
      push("digit", ch);
      i++;
      continue;
    }
    if (ch === "," && !out.date && /[0#?,.]$/.test(code.slice(0, i))) {
      if (/^,+(?=[^0#?,]|$)/.test(rest)) out.scale++;
      else out.comma = true;
      i++;
      continue;
    }
    if (/^e[+-]0/i.test(rest)) {
      out.exponent = true;
      push("digit", rest.slice(0, 2).toUpperCase());
      i += 2;
      continue;
    }
    if (ch === "/" && /[0#?]\s*$/.test(code.slice(0, i)) && /^\/\s*[0-9#?]/.test(rest)) {
      out.fraction = true;
      const bottom = /^\/\s*([0-9#?]+)/.exec(rest) as RegExpExecArray;
      out.tokens.push({ kind: "digit", text: `/${bottom[1]}` });
      i += bottom[0].length;
      continue;
    }
    if (ch === "%") out.percent++;
    // 秒の小数
    if (ch === "." && out.date && /^\.0+/.test(rest)) {
      const zeros = (/^\.0+/.exec(rest) as RegExpExecArray)[0];
      push("date", zeros);
      i += zeros.length;
      continue;
    }
    push("text", ch);
    i++;
  }
  // 時・秒の隣の m は分
  const dates = out.tokens.filter(token => token.kind === "date");
  dates.forEach((token, i) => {
    if (/^m{1,2}$/.test(token.text) && (/^\[?h/.test(dates[i - 1]?.text ?? "") || /^\[?s/.test(dates[i + 1]?.text ?? ""))) token.text = token.text.replace(/m/g, "n");
  });
  return out;
}

function split(code: string): string[] {
  const out = [""];
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === ";") {
      out.push("");
      continue;
    }
    let end = i;
    if (ch === '"') end = code.indexOf('"', i + 1);
    else if (ch === "\\" || ch === "_" || ch === "*" || ch === "!") end = i + 1;
    if (end < 0) end = code.length;
    out[out.length - 1] += code.slice(i, end + 1);
    i = end;
  }
  return out;
}

const cache = new Map<string, Section[]>();
function sections(code: string): Section[] {
  let list = cache.get(code);
  if (list === undefined) cache.set(code, list = split(code).slice(0, 4).map(parseSection));
  return list;
}

export const isDate = (code: string): boolean => code !== "" && sections(code)[0].date;
export const isPercent = (code: string): boolean => sections(code)[0].percent > 0;

// 幅 digits 桁に収まるように丸めた標準の表示
export function general(n: number, digits = 11): string {
  if (!Number.isFinite(n)) return "#NUM!";
  if (n === 0) return "0";
  const abs = Math.abs(n), sign = n < 0 ? "-" : "";
  const point = Math.floor(Math.log10(abs)) + 1; // 整数部の桁数
  if (point > digits || abs < 1e-4 && abs.toPrecision(Math.max(1, Math.min(15, digits - 5))).replace(/0+$/, "").length > digits || abs < 1e-9) {
    const [head, exponent] = abs.toExponential(Math.max(0, Math.min(14, digits - 6))).split("e");
    const power = Number(exponent);
    return `${sign}${head.includes(".") ? head.replace(/\.?0+$/, "") : head}E${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  }
  const places = Math.max(0, Math.min(20, digits - Math.max(1, point) - 1));
  const text = Number(abs.toPrecision(15)).toFixed(places);
  return sign + (text.includes(".") ? text.replace(/\.?0+$/, "") : text);
}

// 数式バーと、文字列につなぐときの数
export function plain(n: number): string {
  const text = String(tidy(n));
  return text.includes("e") ? general(n, 20) : text;
}

const two = (n: number): string => String(n).padStart(2, "0");

function dateText(token: string, p: Parts, value: number, half: boolean): string {
  const hour = half ? p.hour % 12 || 12 : p.hour;
  switch (token) {
    case "y": case "yy": return two(p.year % 100);
    case "m": return String(p.month);
    case "mm": return two(p.month);
    case "mmm": return MONTHS[p.month - 1].slice(0, 3);
    case "mmmm": return MONTHS[p.month - 1];
    case "mmmmm": return MONTHS[p.month - 1][0];
    case "d": return String(p.day);
    case "dd": return two(p.day);
    case "ddd": return WEEK[p.week].slice(0, 3);
    case "dddd": return WEEK[p.week];
    case "aaa": return WEEK_JA[p.week];
    case "aaaa": return `${WEEK_JA[p.week]}曜日`;
    case "h": return String(hour);
    case "hh": return two(hour);
    case "n": return String(p.minute);
    case "nn": return two(p.minute);
    case "s": return String(p.second);
    case "ss": return two(p.second);
    case "am/pm": return p.hour < 12 ? "AM" : "PM";
    case "a/p": return p.hour < 12 ? "A" : "P";
    case "午前/午後": return p.hour < 12 ? "午前" : "午後";
  }
  if (token[0] === "y") return String(p.year).padStart(4, "0");
  if (token[0] === "g" || token[0] === "e") {
    const era = ERAS.find(e => value >= e.from) ?? ERAS[ERAS.length - 1];
    if (token[0] === "e") return String(p.year - era.year).padStart(token.length, "0");
    return token.length === 1 ? era.short : token.length === 2 ? era.one : era.name;
  }
  if (token[0] === "[") {
    const unit = token[1] === "h" ? 24 : token[1] === "m" ? 1440 : 86400;
    return String(Math.floor(tidy(value * unit) + 1e-7)).padStart(token.length - 2, "0");
  }
  if (token[0] === ".") return `.${String(p.ms).padStart(3, "0").slice(0, token.length - 1).padEnd(token.length - 1, "0")}`;
  return token;
}

function fractionText(n: number, shape: string): [string, string] {
  if (/^[1-9]\d*$/.test(shape)) return [String(Math.round(n * Number(shape))), shape];
  const max = 10 ** shape.length - 1;
  let best = [0, 1], gap = Infinity;
  for (let bottom = 1; bottom <= max && gap > 1e-12; bottom++) {
    const top = Math.round(n * bottom), miss = Math.abs(n - top / bottom);
    if (miss < gap - 1e-12) [best, gap] = [[top, bottom], miss];
  }
  return [String(best[0]), String(best[1])];
}

// 桁の並び（0 # ?）に数字を当てはめる
function digits(shape: string, text: string): string {
  let out = "";
  for (let i = 0; i < shape.length; i++) {
    const at = text.length - shape.length + i;
    if (i === 0 && at > 0) out += text.slice(0, at);
    out += at >= 0 ? text[at] : shape[i] === "0" ? "0" : shape[i] === "?" ? " " : "";
  }
  return out;
}

const group = (text: string): string => text.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function numberText(section: Section, n: number): string {
  const { tokens } = section;
  if (section.date) {
    const seconds = tokens.some(token => token.text[0] === ".") ? n : Math.round(n * 86400) / 86400;
    if (n < 0 || n >= 2958466) return "########";
    const p = parts(seconds);
    return tokens.map(token => (token.kind === "date" ? dateText(token.text, p, seconds, section.half) : token.kind === "fill" ? "" : token.text)).join("");
  }
  n = Math.abs(n) * 100 ** section.percent / 1000 ** section.scale;
  if (section.general) return tokens.map(token => (token.kind === "digit" ? general(n) : token.kind === "fill" ? "" : token.text)).join("");
  const shape = tokens.filter(token => token.kind === "digit").map(token => token.text).join("");
  if (shape === "") return tokens.map(token => (token.kind === "fill" ? "" : token.text)).join("");
  if (section.fraction) {
    const places = tokens.filter(token => token.kind === "digit");
    const whole = places.length > 2;
    let int = Math.floor(n);
    let [top, bottom] = fractionText(whole ? n - int : n, places[places.length - 1].text.slice(1));
    if (whole && top === bottom) {
      int++;
      top = "0";
    }
    return tokens.map(token => {
      if (token.kind === "fill") return "";
      if (token.kind !== "digit") return token.text;
      if (token.text[0] === "/") return whole && top === "0" ? " ".repeat(bottom.length + 1) : `/${bottom}`;
      if (whole && token === places[0]) return int === 0 && top !== "0" ? "" : digits(token.text, String(int));
      return whole && top === "0" ? " " : digits(token.text, top);
    }).join("").trimEnd();
  }
  let mantissa = shape, power = "";
  if (section.exponent) {
    const at = shape.indexOf("E");
    mantissa = shape.slice(0, at);
    const step = Math.max(1, mantissa.split(".")[0].length);
    let e = n === 0 ? 0 : Math.floor(Math.log10(n) + 1e-12);
    e = step > 1 && mantissa[0] === "#" ? Math.floor(e / step) * step : e - (step - 1);
    const places = (mantissa.split(".")[1] ?? "").length;
    if (Number((n / 10 ** e).toFixed(places)) >= 10 ** step) e += step > 1 && mantissa[0] === "#" ? step : 1;
    n /= 10 ** e;
    power = `E${e < 0 ? "-" : shape[at + 1] === "+" ? "+" : ""}${digits(shape.slice(at + 2), String(Math.abs(e)))}`;
  }
  const [whole, decimal = ""] = mantissa.split(".");
  const [int, frac = ""] = roundText(n, decimal.length).split(".");
  let left = digits(whole, int === "0" ? "" : int);
  if (section.comma) left = group(left);
  let kept = "";
  for (let i = frac.length; i-- > 0;) {
    if (kept === "" && frac[i] === "0" && decimal[i] !== "0") {
      if (decimal[i] === "?") kept = " ";
    } else kept = frac[i] + kept;
  }
  const text = left + (mantissa.includes(".") ? `.${kept}` : "") + power;
  // 数字は最初の桁の所に入れる。桁の間に文字がある形（電話番号など）は、後ろから割り振る
  const slots = tokens.filter(token => token.kind === "digit");
  if (slots.length === 1 || section.exponent || mantissa.includes(".") || section.comma) {
    let done = false;
    return tokens.map(token => {
      if (token.kind === "fill") return "";
      if (token.kind !== "digit") return token.text;
      if (done) return "";
      done = true;
      return text;
    }).join("");
  }
  let rest = int === "0" ? "" : int;
  let out = "";
  for (let i = tokens.length; i-- > 0;) {
    const token = tokens[i];
    if (token.kind === "text") out = token.text + out;
    if (token.kind !== "digit") continue;
    const part = token === slots[0] ? rest : rest.slice(Math.max(0, rest.length - token.text.length));
    rest = rest.slice(0, rest.length - part.length);
    out = digits(token.text, part) + out;
  }
  return out;
}

// 四捨五入した 10 進の表記。1.005 のような誤差は 15 桁で丸めてから扱う
export function roundText(n: number, places: number): string {
  if (n >= 1e21) return BigInt(Math.round(n)).toString() + (places ? `.${"0".repeat(places)}` : "");
  return roundTo(n, places).toFixed(Math.min(100, places));
}

export function roundTo(n: number, places: number): number {
  if (!Number.isFinite(n) || places > 20) return n;
  const [head, power = "0"] = Math.abs(tidy(n)).toString().split("e");
  const moved = Math.round(Number(`${head}e${Number(power) + places}`));
  const [back, e = "0"] = String(moved).split("e");
  return Math.sign(n) * Number(`${back}e${Number(e) - places}`);
}

export function show(value: Value, code: string): Shown {
  if (value === null) return { text: "" };
  if (value instanceof CellError) return { text: value.text };
  if (typeof value === "boolean") return { text: value ? "TRUE" : "FALSE" };
  const list = code === "" ? [] : sections(code);
  if (typeof value === "string") {
    const section = list.length > 3 ? list[3] : list.find(s => s.text);
    if (section === undefined || !section.text && list.length <= 3) return { text: value };
    return { text: section.tokens.map(token => (token.text === "@" && token.kind === "digit" ? value : token.kind === "fill" ? "" : token.text)).join(""), color: section.color };
  }
  if (!Number.isFinite(value)) return { text: "#NUM!" };
  if (list.length === 0 || list.length === 1 && list[0].text) return { text: general(value) };
  let section = list[0], minus = value < 0;
  if (list.some(s => s.test)) {
    section = list.find(s => (s.test ? s.test(value) : true)) ?? list[0];
    if (section.test && section !== list[0]) minus = false;
  } else if (value < 0 && list.length > 1) {
    section = list[1];
    minus = false;
  } else if (value === 0 && list.length > 2) section = list[2];
  if (section.date) minus = false;
  const text = numberText(section, value);
  // 丸めて 0 になった負の数には - を付けない
  return { text: minus && /[1-9]/.test(text) ? `-${text}` : text, color: section.color };
}

// ---- 入力 ----
const YEAR = new Date().getFullYear();

function validDate(year: number, month: number, day: number): number | null {
  if (year < 30) year += 2000;
  else if (year < 100) year += 1900;
  return year >= 1900 && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month) ? serial(year, month, day) : null;
}

function readDate(text: string): { v: number; format: string } | null {
  let m = /^(\d{4}|\d{2})([\/.-])(\d{1,2})\2(\d{1,2})$/.exec(text);
  if (m) {
    if (m[2] === "." && m[1].length < 4) return null;
    const v = validDate(Number(m[1]), Number(m[3]), Number(m[4]));
    return v === null ? null : { v, format: "yyyy/m/d" };
  }
  m = /^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日$/.exec(text);
  if (m) {
    const v = validDate(Number(m[1] ?? YEAR), Number(m[2]), Number(m[3]));
    return v === null ? null : { v, format: m[1] ? 'yyyy"年"m"月"d"日"' : 'm"月"d"日"' };
  }
  m = /^(令和|平成|昭和|大正|明治|[RHSTM])(\d{1,2}|元)[年.\/](\d{1,2})[月.\/](\d{1,2})日?$/i.exec(text);
  if (m) {
    const word = m[1].toUpperCase();
    const era = ERAS.find(e => e.name === word || e.short === word);
    const v = era ? validDate(era.year + (m[2] === "元" ? 1 : Number(m[2])), Number(m[3]), Number(m[4])) : null;
    return v === null ? null : { v, format: m[1].length > 1 ? 'ggge"年"m"月"d"日"' : "ge.m.d" };
  }
  m = /^(\d{4})[\/-](\d{1,2})$/.exec(text) ?? /^(\d{4})年(\d{1,2})月$/.exec(text);
  if (m) {
    const v = validDate(Number(m[1]), Number(m[2]), 1);
    return v === null ? null : { v, format: text.includes("年") ? 'yyyy"年"m"月"' : "yyyy/m" };
  }
  m = /^(\d{1,2})[\/-](\d{1,2})$/.exec(text);
  if (m) {
    const v = validDate(YEAR, Number(m[1]), Number(m[2]));
    return v === null ? null : { v, format: "m/d" };
  }
  return null;
}

function readTime(text: string): { v: number; format: string } | null {
  let m = /^(\d{1,4}):(\d{1,2})(?::(\d{1,2})(\.\d{1,3})?)?(?:\s*(am|pm))?$/i.exec(text);
  let half = m?.[5]?.toLowerCase();
  if (!m) {
    const ja = /^(午前|午後)?(\d{1,2})時(?:(\d{1,2})分)?(?:(\d{1,2})秒)?$/.exec(text);
    if (!ja) return null;
    m = ["", ja[2], ja[3] ?? "0", ja[4]] as unknown as RegExpExecArray;
    half = ja[1] === undefined ? undefined : ja[1] === "午前" ? "am" : "pm";
  }
  let hour = Number(m[1]);
  const minute = Number(m[2]), second = Number(m[3] ?? 0) + Number(m[4] ?? 0);
  if (minute > 59 || second >= 60 || half && hour > 12) return null;
  if (half) hour = hour % 12 + (half === "pm" ? 12 : 0);
  return { v: (hour * 3600 + minute * 60 + second) / 86400, format: hour > 23 ? "[h]:mm:ss" : half ? `h:mm${m[3] ? ":ss" : ""} AM/PM` : m[3] ? "h:mm:ss" : "h:mm" };
}

const narrow = (text: string): string => text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, " ").replace(/￥/g, "¥");

export interface Input { v: Value; format?: string }

// 数、日付、時刻、真偽値、エラー値として読めれば、その値。読めなければ文字列のまま
export function readInput(raw: string): Input {
  const text = narrow(raw).trim();
  if (text === "") return { v: raw === "" ? null : raw };
  const m = /^([+-]?)\s*([¥\\$€£]?)\s*([+-]?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d*)?(e[+-]?\d+)?\s*(%?)$/i.exec(text) ?? /^(\()([¥\\$€£]?)()(\d{1,3}(?:,\d{3})+|\d+)(\.\d*)?()\)()$/.exec(text);
  if (m && (m[4] !== undefined || (m[5] ?? "").length > 1) && !(m[1] && m[3])) {
    const n = Number((m[4] ?? "0").replace(/,/g, "") + (m[5] ?? "") + (m[6] ?? "")) * (m[1] === "-" || m[3] === "-" || m[1] === "(" ? -1 : 1);
    if (Number.isFinite(n)) {
      const places = m[5] !== undefined && m[5].length > 1 ? ".00" : "";
      if (m[7]) return { v: tidy(n / 100), format: `0${places}%` };
      const comma = m[4]?.includes(",");
      const sign = m[2] === "\\" ? "¥" : m[2];
      if (sign) return { v: tidy(n), format: `${sign === "¥" || sign === "$" ? sign : `"${sign}"`}#,##0${places}` };
      return { v: tidy(n), format: comma ? `#,##0${places}` : m[6] ? "0.00E+00" : undefined };
    }
  }
  if (/^(true|false)$/i.test(text)) return { v: text.toLowerCase() === "true" };
  if (text[0] === "#") {
    const error = errorOf(text.toUpperCase());
    if (error) return { v: error };
  }
  if (!/^[\d令平昭大明午RHSTM]/i.test(text)) return { v: raw };
  const date = readDate(text) ?? readTime(text);
  if (date) return date;
  const at = text.lastIndexOf(" ");
  const day = at > 0 ? readDate(text.slice(0, at).trim()) : null, time = at > 0 ? readTime(text.slice(at + 1)) : null;
  if (day && time && time.v < 1) return { v: day.v + time.v, format: "yyyy/m/d h:mm" };
  return { v: raw };
}
