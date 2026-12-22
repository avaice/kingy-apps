// 日本の祝日。国民の祝日に関する法律の、2022年からの決まりで計算する
import { toDay, toYmd, weekday } from "./dates.ts";

const FIRST = 2022;
const LAST = 2099; // 春分・秋分の計算式が使える最後の年
const FIXED: [number, number, string][] = [
  [1, 1, "元日"], [2, 11, "建国記念の日"], [2, 23, "天皇誕生日"], [4, 29, "昭和の日"], [5, 3, "憲法記念日"],
  [5, 4, "みどりの日"], [5, 5, "こどもの日"], [8, 11, "山の日"], [11, 3, "文化の日"], [11, 23, "勤労感謝の日"],
];
const MONDAYS: [number, number, string][] = [[1, 2, "成人の日"], [7, 3, "海の日"], [9, 3, "敬老の日"], [10, 2, "スポーツの日"]]; // 月、何回目か

const years = new Map<number, Map<number, string>>();

function list(y: number): Map<number, string> {
  const days = new Map<number, string>();
  for (const [m, d, name] of FIXED) days.set(toDay(y, m, d), name);
  for (const [m, n, name] of MONDAYS) {
    const first = toDay(y, m, 1);
    days.set(first + (8 - weekday(first)) % 7 + (n - 1) * 7, name);
  }
  const equinox = (base: number): number => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  days.set(toDay(y, 3, equinox(20.8431)), "春分の日");
  days.set(toDay(y, 9, equinox(23.2488)), "秋分の日");
  const legal = [...days.keys()];
  // 祝日に挟まれた日
  for (const day of legal) {
    if (days.has(day + 2) && !days.has(day + 1) && weekday(day + 1) !== 0) days.set(day + 1, "国民の休日");
  }
  // 日曜と重なったら、その後の最初の祝日でない日
  for (const day of legal) {
    if (weekday(day) !== 0) continue;
    let next = day + 1;
    while (days.has(next)) next++;
    days.set(next, "振替休日");
  }
  return days;
}

export function holiday(day: number): string | null {
  const { y } = toYmd(day);
  if (y < FIRST || y > LAST) return null;
  let days = years.get(y);
  if (!days) years.set(y, days = list(y));
  return days.get(day) ?? null;
}
