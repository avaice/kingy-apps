// 予定。FILE に JSON で保存する
import { formatDay, formatTime, monthLength, parseDay, parseTime, toDay, toYmd } from "./dates.ts";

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
  until: number | null; // 繰り返しの最後の日
  skip: number[];       // 繰り返しから外した日（開始の日）
}

// 予定の、start の日に始まる 1 回分
export interface Occurrence { event: CalendarEvent; start: number }

interface Saved { id: number; title: string; memo: string; start: string; end: string; repeat: Repeat; until: string; skip: string[] }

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
    repeat: e.repeat, until: e.until === null ? "" : iso(e.until), skip: e.skip.map(iso),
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
  if (!Number.isInteger(s.id) || typeof s.title !== "string" || typeof s.memo !== "string" || !REPEATS.includes(s.repeat) || times[0] === null || times[1] === null) throw new Error("event");
  const event: CalendarEvent = {
    id: s.id, title: s.title, memo: s.memo, allDay, start: day(start), startTime: times[0], end: day(end), endTime: times[1],
    repeat: s.repeat, until: s.until === "" ? null : day(s.until), skip: s.skip.map(day),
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
  kingy.createDir("appdata");
  kingy.createDir(DIR);
  return kingy.writeFile(FILE, JSON.stringify(events.map(pack)));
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

// その日がない月は、月の最後の日にする
function addMonths(day: number, count: number): number {
  const { y, m, d } = toYmd(day);
  const n = y * 12 + m - 1 + count;
  const [year, month] = [Math.floor(n / 12), n % 12 + 1];
  return toDay(year, month, Math.min(d, monthLength(year, month)));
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
      for (let n = from; n <= monthsBetween(event.start, last); n += step) add(addMonths(event.start, n));
    }
  }
  return found.sort((a: Occurrence, b: Occurrence): number =>
    a.start - b.start || span(b.event) - span(a.event) || Number(timed(a.event)) - Number(timed(b.event)) || a.event.startTime - b.event.startTime || a.event.id - b.event.id);
}

export const same = (a: CalendarEvent, b: CalendarEvent): boolean => JSON.stringify(a) === JSON.stringify(b);

export const freshId = (list: CalendarEvent[]): number => list.reduce((max: number, e: CalendarEvent): number => Math.max(max, e.id), 0) + 1;

// 繰り返しから、target の回だけを外す
export function without(list: CalendarEvent[], { event, start }: Occurrence): CalendarEvent[] {
  return list.map(e => e.id === event.id ? { ...e, skip: [...e.skip, start].sort((a: number, b: number): number => a - b) } : e);
}

// 繰り返しの target の回を made に変えたとき、すべての回を合わせて変える
export function changeAll(list: CalendarEvent[], { event, start }: Occurrence, made: CalendarEvent): CalendarEvent[] {
  const by = made.start - start;
  const replace = (e: CalendarEvent): CalendarEvent[] => list.map(old => old.id === event.id ? { ...e, id: event.id } : old);
  if (event.repeat === "none") return replace(made);

  let move = (day: number): number => day + by;
  let kept = made.repeat === event.repeat;
  if (kept && by !== 0 && (event.repeat === "monthly" || event.repeat === "yearly")) {
    // 何回目かを変えずに、made の日にそろえる
    const first = addMonths(made.start, -monthsBetween(event.start, start));
    kept = toYmd(first).d === toYmd(made.start).d; // 最初の月にその日がなければ、そろえられない
    move = (day: number): number => addMonths(first, monthsBetween(event.start, day));
  }
  if (kept) {
    const first = move(event.start);
    // 終了日を変えていなければ、回数が減らないように一緒に動かす
    const until = made.until !== null && made.until === event.until ? made.until + by : made.until;
    return replace({ ...made, start: first, end: first + made.end - made.start, until, skip: event.skip.map(move) });
  }
  // 日の並びが変わるので、前の回はそのまま残し、この回から新しい繰り返しにする
  const next = made.until !== null && made.until < made.start ? { ...made, until: made.start } : made;
  if (start <= event.start) return replace(next);
  return [...list.map(old => old.id === event.id ? { ...old, until: start - 1 } : old), { ...next, id: freshId(list) }];
}
