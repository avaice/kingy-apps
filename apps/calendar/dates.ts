// 日付は、1970年1月1日からの日数で扱う（時差や夏時間に左右されない）
const DAY = 24 * 60 * 60 * 1000;

export interface Ymd { y: number; m: number; d: number } // m は 1〜12

export function toDay(y: number, m: number, d: number): number {
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

export function toYmd(day: number): Ymd {
  const date = new Date(day * DAY);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

// 0 が日曜
export function weekday(day: number): number {
  return ((day + 4) % 7 + 7) % 7;
}

export function monthLength(y: number, m: number): number {
  return toYmd(toDay(y, m + 1, 0)).d;
}

export function today(): number {
  const now = new Date();
  return toDay(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

const two = (n: number): string => String(n).padStart(2, "0");

export const LAST_DAY = toDay(9999, 12, 31); // 4 桁の年で書ける最後の日

export function formatDay(day: number, separator = "/"): string {
  const { y, m, d } = toYmd(day);
  return [y, two(m), two(d)].join(separator);
}

export function formatTime(minutes: number): string {
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

// "2026/1/31"・"2026-01-31"・"20260131"・全角の数字を受け付ける。日付でなければ null
export function parseDay(text: string): number | null {
  const s = text.normalize("NFKC").trim();
  const match = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (match === null) return null;
  const [y, m, d] = match.slice(1).map(Number);
  if (y < 1000 || m < 1 || m > 12 || d < 1 || d > monthLength(y, m)) return null;
  return toDay(y, m, d);
}

// "9"・"9:00"・"0900"・全角の数字を受け付けて、0:00 からの分を返す。時刻でなければ null
export function parseTime(text: string): number | null {
  const match = /^(\d{1,2})(?::?(\d{2}))?$/.exec(text.normalize("NFKC").trim());
  if (match === null) return null;
  const [hour, minute] = [Number(match[1]), Number(match[2] ?? 0)];
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}
