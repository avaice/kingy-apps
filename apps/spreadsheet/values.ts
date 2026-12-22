// セルの値と、日付の通し番号（Excel と同じ 1900 年方式）
export class CellError {
  text: string;
  constructor(text: string) {
    this.text = text;
  }
}

const error = (text: string): CellError => new CellError(text);
export const DIV = error("#DIV/0!"), NA = error("#N/A"), NAME = error("#NAME?"), NULL = error("#NULL!"), NUM = error("#NUM!"), REF = error("#REF!"), VALUE = error("#VALUE!"), CIRCULAR = error("#CIRC!");
export const ERRORS = [NULL, DIV, VALUE, REF, NAME, NUM, NA, CIRCULAR];
export const errorOf = (text: string): CellError | null => ERRORS.find(e => e.text === text) ?? null;

// 空のセルは null
export type Value = number | string | boolean | CellError | null;

const DAY = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);

// 通し番号 60 は、1900 年を閏年とみなした 2 月 29 日
export function serial(year: number, month: number, day: number): number {
  const n = Math.round((new Date(Date.UTC(2000, 0, 1)).setUTCFullYear(year, month - 1, day) - EPOCH) / DAY);
  return n < 61 ? n - 1 : n;
}

export interface Parts { year: number; month: number; day: number; week: number; hour: number; minute: number; second: number; ms: number }

export function parts(value: number): Parts {
  let days = Math.floor(value);
  let ms = Math.round((value - days) * DAY);
  if (ms >= DAY) {
    ms -= DAY;
    days++;
  }
  const d = new Date(EPOCH + (days < 60 ? days + 1 : days) * DAY);
  const time = { hour: Math.floor(ms / 3600000), minute: Math.floor(ms / 60000) % 60, second: Math.floor(ms / 1000) % 60, ms: ms % 1000 };
  if (days === 60) return { year: 1900, month: 2, day: 29, week: 3, ...time };
  if (days === 0) return { year: 1900, month: 1, day: 0, week: 6, ...time };
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), week: (days + 6) % 7, ...time };
}

export function nowSerial(): number {
  const d = new Date();
  return serial(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
}

export const daysIn = (year: number, month: number): number => new Date(Date.UTC(2000, month, 0)).getUTCDate() - (month === 2 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 1 : 0);

// 浮動小数点の誤差を除いて、15 桁に丸める（0.1+0.2 を 0.3 にする）
export function tidy(n: number): number {
  return Number.isInteger(n) ? n : Number(n.toPrecision(15));
}
