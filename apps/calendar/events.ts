// 予定。FILE に JSON で保存する
import { formatDay, formatTime, LAST_DAY, monthLength, parseDay, parseTime, toDay, toYmd } from "./dates.ts";

export type Repeat = "none" | "daily" | "weekly" | "monthly" | "yearly";
export const REPEATS: Repeat[] = ["none", "daily", "weekly", "monthly", "yearly"];

export interface CalendarEvent {
  id: number;
  title: string;
  memo: string;
  allDay: boolean;
  start: number;     // 開始の日
  startTime: number; // 0:00 からの分。終日なら 0
  end: number;       // 終了の日（その日も含む）
  endTime: number;
  repeat: Repeat;
  monthDay: number;     // 毎月・毎年の日。その日がない月は、月の最後の日にする
  until: number | null; // 繰り返しの最後の日
  skip: number[];       // 繰り返しから外した日（開始の日）
}

// 予定の、start の日に始まる 1 回分
export interface Occurrence { event: CalendarEvent; start: number }

interface Saved { id: number; title: string; memo: string; start: string; end: string; repeat: Repeat; monthDay: number; until: string; skip: string[] }

declare const kingy: {
  readFile(path: string): string | null;
  writeFile(path: string, text: string): boolean;
  createDir(path: string): boolean;
  size(path: string): number | null;
};

const DIR = "appdata/calendar";
export const FILE = `${DIR}/events.json`;
const DAY = 24 * 60;

// ---- ファイル ----
const iso = (day: number): string => formatDay(day, "-");

function pack(e: CalendarEvent): Saved {
  const at = (day: number, time: number): string => e.allDay ? iso(day) : `${iso(day)} ${formatTime(time)}`;
  return {
    id: e.id, title: e.title, memo: e.memo, start: at(e.start, e.startTime), end: at(e.end, e.endTime),
    repeat: e.repeat, monthDay: e.monthDay, until: e.until === null ? "" : iso(e.until), skip: e.skip.map(iso),
  };
}

function day(text: string): number {
  const value = parseDay(text);
  if (value === null) throw new Error(`date: ${text}`);
  return value;
}

function unpack(s: Saved): CalendarEvent {
  const [start, startTime] = s.start.split(" ");
  const [end, endTime] = s.end.split(" ");
  const allDay = startTime === undefined;
  const times = allDay ? [0, 0] : [parseTime(startTime), parseTime(endTime ?? "")];
  if (!Number.isInteger(s.id) || typeof s.title !== "string" || typeof s.memo !== "string" || !REPEATS.includes(s.repeat) || !Number.isInteger(s.monthDay) || s.monthDay < 1 || s.monthDay > 31 || times[0] === null || times[1] === null) throw new Error("event");
  const event: CalendarEvent = {
    id: s.id, title: s.title, memo: s.memo, allDay, start: day(start), startTime: times[0], end: day(end), endTime: times[1],
    repeat: s.repeat, monthDay: s.monthDay, until: s.until === "" ? null : day(s.until), skip: s.skip.map(day),
  };
  if (length(event) < 0 || tooLong(event)) throw new Error("event");
  return event;
}

// ファイルがなければ空。読めなければ null（上書きして失わないように、空とは分ける）
export function load(): CalendarEvent[] | null {
  const text = kingy.readFile(FILE);
  if (text === null) return kingy.size(FILE) === null ? [] : null;
  try {
    return (JSON.parse(text) as Saved[]).map(unpack);
  } catch {
    return null;
  }
}

export function save(events: CalendarEvent[]): boolean {
  const list = events.map(pack);
  try {
    list.forEach(unpack);
  } catch {
    return false; // 読めないものを書くと、すべての予定が使えなくなる
  }
  kingy.createDir("appdata");
  kingy.createDir(DIR);
  return kingy.writeFile(FILE, JSON.stringify(list));
}

// ---- 長さ ----
export function length(e: CalendarEvent): number {
  return (e.end - e.start) * DAY + (e.allDay ? DAY : e.endTime - e.startTime);
}

export function tooLong(e: CalendarEvent): boolean {
  const limit = { none: Infinity, daily: 1, weekly: 7, monthly: 28, yearly: 365 }[e.repeat];
  return length(e) > limit * DAY;
}

// 時刻の列に置く予定。終日と 24 時間以上の予定は、日にまたがる帯で見せる
export function timed(e: CalendarEvent): boolean {
  return !e.allDay && length(e) < DAY;
}

// 帯が、開始の日から後ろに何日続くか
export function span(e: CalendarEvent): number {
  if (timed(e)) return 0;
  return e.end - e.start - (!e.allDay && e.endTime === 0 ? 1 : 0);
}

// ---- 繰り返し ----
const monthsBetween = (from: number, to: number): number => {
  const [a, b] = [toYmd(from), toYmd(to)];
  return (b.y - a.y) * 12 + b.m - a.m;
};

function addMonths(day: number, count: number, monthDay: number): number {
  const { y, m } = toYmd(day);
  const n = y * 12 + m - 1 + count;
  const [year, month] = [Math.floor(n / 12), n % 12 + 1];
  return toDay(year, month, Math.min(monthDay, monthLength(year, month)));
}

// from から to までの日にかかる予定を、開始の早い順に返す
export function occurrences(events: CalendarEvent[], from: number, to: number): Occurrence[] {
  const found: Occurrence[] = [];
  for (const event of events) {
    const first = Math.max(event.start, from - (event.end - event.start));
    const last = Math.min(to, event.repeat === "none" ? event.start : event.until ?? to);
    if (first > last) continue;
    const add = (start: number): void => {
      if (start >= first && start <= last && !event.skip.includes(start)) found.push({ event, start });
    };
    if (event.repeat === "none") {
      add(event.start);
    } else if (event.repeat === "daily" || event.repeat === "weekly") {
      const step = event.repeat === "daily" ? 1 : 7;
      for (let start = event.start + Math.ceil((first - event.start) / step) * step; start <= last; start += step) add(start);
    } else {
      const step = event.repeat === "monthly" ? 1 : 12;
      const from = Math.ceil(monthsBetween(event.start, first) / step) * step;
      for (let n = from; n <= monthsBetween(event.start, last); n += step) add(addMonths(event.start, n, event.monthDay));
    }
  }
  return found.sort((a: Occurrence, b: Occurrence): number =>
    a.start - b.start || span(b.event) - span(a.event) || Number(timed(a.event)) - Number(timed(b.event)) || a.event.startTime - b.event.startTime || a.event.id - b.event.id);
}

// ---- 変更 ----
export const same = (a: CalendarEvent, b: CalendarEvent): boolean => JSON.stringify(a) === JSON.stringify(b);

export const freshId = (list: CalendarEvent[]): number => list.reduce((max: number, e: CalendarEvent): number => Math.max(max, e.id), 0) + 1;

const replace = (list: CalendarEvent[], e: CalendarEvent): CalendarEvent[] => list.map(old => old.id === e.id ? e : old);

// 繰り返しから、target の回だけを外す
export function removeOne(list: CalendarEvent[], { event, start }: Occurrence): CalendarEvent[] {
  return replace(list, { ...event, skip: [...event.skip, start].sort((a: number, b: number): number => a - b) });
}

// target の回から後ろをなくす
export function removeFollowing(list: CalendarEvent[], { event, start }: Occurrence): CalendarEvent[] {
  const rest = { ...event, until: start - 1 };
  if (start <= event.start || occurrences([rest], event.start, start - 1).length === 0) return list.filter(e => e.id !== event.id);
  return replace(list, rest);
}

// target の回だけを made にする
export function changeOne(list: CalendarEvent[], target: Occurrence, made: CalendarEvent): CalendarEvent[] {
  return [...removeOne(list, target), { ...made, id: freshId(list), repeat: "none", until: null }];
}

const byMonth = (e: CalendarEvent): boolean => e.repeat === "monthly" || e.repeat === "yearly";

// target の回を made に動かすとき、ほかの回が移る日を返す
function shift({ event, start }: Occurrence, made: CalendarEvent): (day: number) => number {
  if (!byMonth(event)) return (day: number): number => day + made.start - start;
  return (day: number): number => addMonths(made.start, monthsBetween(start, day), made.monthDay);
}

// 毎月・毎年の、until までの最後の回。ほかは until のまま
function lastStart(event: CalendarEvent, until: number): number {
  if (!byMonth(event)) return until;
  const step = event.repeat === "monthly" ? 1 : 12;
  const n = Math.floor(monthsBetween(event.start, until) / step) * step;
  const last = addMonths(event.start, n, event.monthDay);
  return last <= until ? last : addMonths(event.start, n - step, event.monthDay);
}

// 繰り返しの設定を、target の回の動きに合わせる
function follow({ event, start }: Occurrence, made: CalendarEvent, move: (day: number) => number): CalendarEvent {
  const moved = made.start !== start;
  // 日を変えていなければ、月末に丸めた回からでも、元の日で続ける
  const monthDay = !moved && byMonth(event) ? event.monthDay : made.monthDay;
  let { until } = made;
  // 終わりを変えていなければ、動かした後も同じ回で終わるようにする
  if (moved && until !== null && until === event.until) until = Math.min(LAST_DAY, Math.max(move(lastStart(event, until)), made.start));
  return { ...made, monthDay, until };
}

// target の回から後ろを made にする。前の回は残す
export function changeFollowing(list: CalendarEvent[], target: Occurrence, made: CalendarEvent): CalendarEvent[] {
  const { event, start } = target;
  const same = made.repeat === event.repeat;
  const next = same ? follow(target, made, shift(target, made)) : { ...made, until: made.until === null ? null : Math.max(made.until, made.start) };
  // 種類が変わったら、外した日は動かさない
  const move = same ? shift(target, next) : (day: number): number => day;
  next.skip = event.skip.filter(day => day > start).map(move).filter(day => day > made.start && day <= LAST_DAY);
  const rest = removeFollowing(list, target);
  if (rest.some(e => e.id === event.id)) return [...rest, { ...next, id: freshId(list) }];
  return replace(list, { ...next, id: event.id });
}

// 種類を変えずに、すべての回を made に合わせる
export function changeAll(list: CalendarEvent[], target: Occurrence, made: CalendarEvent): CalendarEvent[] {
  const { event } = target;
  if (event.repeat === "none") return replace(list, { ...made, id: event.id });
  const next = follow(target, made, shift(target, made));
  const move = shift(target, next);
  const start = move(event.start);
  return replace(list, { ...next, id: event.id, start, end: start + made.end - made.start, skip: event.skip.map(move).filter(day => day <= LAST_DAY) });
}
