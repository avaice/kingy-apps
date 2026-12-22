import { formatDay, formatTime, monthLength, parseDay, parseTime, toDay, toYmd, today, weekday } from "./dates.ts";
import { type CalendarEvent, changeAll, changeFollowing, changeOne, FILE, freshId, length, load, type Occurrence, occurrences, removeFollowing, removeOne, type Repeat, same, save, span, timed, tooLong } from "./events.ts";
import { holiday } from "./holidays.ts";

type Vars = Record<string, string | number>;
interface Field extends HTMLElement { value: string }
interface Check extends HTMLElement { checked: boolean }
interface Choice { label: string; value: string }

declare const kingy: {
  language: string;
  t(key: string, vars?: Vars): string;
  exit(): void;
  revision(): string;
  dialog(options: { title?: string; text?: string; icon?: string; field?: string; buttons: Choice[]; default?: number; cancel?: number }): Promise<{ button: string; text: string }>;
};

const t = (key: string, vars?: Vars): string => kingy.t(key, vars);
const DAYS = t("days").split(" ");
const LANE = 19;       // 予定 1 行の高さ
const HOUR = 40;       // 1 時間の高さ
const GUTTER = 48;     // 時刻を書く幅
const SCROLLBAR = 10; // スクロールバーが重なる幅
const BANDS = 4;       // 終日の欄に一度に見せる行の数

function $(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

function field(id: string): Field {
  return $(id) as Field;
}

function make(tag: string, cls: string, text = ""): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function place(e: HTMLElement, left: number, top: number, width: number, height: number): HTMLElement {
  e.style.left = `${left}px`;
  e.style.top = `${top}px`;
  e.style.width = `${width}px`;
  e.style.height = `${height}px`;
  return e;
}

for (const e of Array.from(document.querySelectorAll("[data-t]")) as HTMLElement[]) e.textContent = t(e.dataset.t as string);
document.title = t("title");

// ---- ダイアログ ----
let asking = false;

async function ask(options: Parameters<typeof kingy.dialog>[0]): Promise<{ button: string; text: string }> {
  asking = true;
  const answer = await kingy.dialog({ title: t("title"), ...options });
  asking = false;
  return answer;
}

async function warn(key: string, vars?: Vars): Promise<void> {
  await ask({ text: t(key, vars), buttons: [{ label: t("ok"), value: "" }] });
}

// ---- 予定 ----
let events: CalendarEvent[] = [];
let revision = "";

const nameOf = (e: CalendarEvent): string => e.title || t("untitled");

function reload(): boolean {
  revision = kingy.revision();
  const list = load();
  if (list !== null) events = list;
  return list !== null;
}

// ほかのウィンドウの変更を消さないように、読み直してから変える。target は変える予定
async function change(target: CalendarEvent | null, edit: (list: CalendarEvent[]) => CalendarEvent[]): Promise<boolean> {
  if (!reload()) {
    await warn("loadFailed", { file: FILE });
    return false;
  }
  if (target !== null && !events.some(e => same(e, target))) {
    render();
    await warn("conflict");
    return false;
  }
  const list = edit(events);
  if (!save(list)) {
    await warn("saveFailed");
    return false;
  }
  events = list;
  revision = kingy.revision();
  render();
  return true;
}

type Range = "one" | "following" | "all";

// どの回に当てはめるか。やめたら null
async function askRange(key: string, event: CalendarEvent, ranges: Range[]): Promise<Range | null> {
  const { button } = await ask({
    text: t(key, { name: nameOf(event) }), icon: "warning",
    buttons: [...ranges.map((range: Range): Choice => ({ label: t(range), value: range })), { label: t("cancel"), value: "" }],
  });
  return button === "" ? null : button as Range;
}

async function remove(target: Occurrence): Promise<boolean> {
  const { event } = target;
  let range: Range | null = "all";
  if (event.repeat === "none") {
    const { button } = await ask({
      text: t("askDelete", { name: nameOf(event) }), icon: "warning",
      buttons: [{ label: t("delete"), value: "all" }, { label: t("cancel"), value: "" }],
    });
    if (button === "") return false;
  } else {
    range = await askRange("askDeleteRepeat", event, ["one", "following", "all"]);
  }
  if (range === null) return false;
  return change(event, list => {
    if (range === "one") return removeOne(list, target);
    if (range === "following") return removeFollowing(list, target);
    return list.filter(e => e.id !== event.id);
  });
}

// ---- 表示 ----
let view: "month" | "week" = localStorage.getItem("view") === "week" ? "week" : "month";
let now = today();
let selected = now;
let hour = 9; // 週の表示で選んでいる時刻
let shown = toYmd(now); // 表示している月

const WEEKEND: Record<number, string> = { 0: " sun", 6: " sat" };

const weekStart = (day: number): number => day - weekday(day);

function dayClass(day: number): string {
  if (kingy.language === "ja" && holiday(day) !== null) return " holiday";
  return WEEKEND[weekday(day)] ?? "";
}

function holidayName(day: number): HTMLElement | null {
  const name = kingy.language === "ja" ? holiday(day) : null;
  return name === null ? null : make("span", "holiday-name", name);
}

function hint(o: Occurrence): string {
  const e = o.event;
  return e.allDay ? nameOf(e) : `${formatTime(e.startTime)} ${nameOf(e)}`;
}

// day は、この箱を置く日
function eventBox(o: Occurrence, day: number, text: string): HTMLElement {
  const box = make("div", "event", text);
  box.dataset.from = String(o.start);
  box.dataset.to = String(o.start + (timed(o.event) ? o.event.end - o.event.start : span(o.event)));
  box.tabIndex = 0;
  box.title = hint(o);
  box.addEventListener("mousedown", (e: MouseEvent) => {
    e.stopPropagation();
    select(day);
  });
  box.addEventListener("dblclick", (e: MouseEvent) => e.stopPropagation());
  box.addEventListener("click", () => openEditor(o));
  box.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter") openEditor(o);
    else if (e.key === "Delete") void remove(o);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return box;
}

interface Bar { o: Occurrence; from: number; to: number; lane: number } // from・to は週の中の位置（0〜6）

// 1 週間の予定を、重ならない行に分ける
function lanes(list: Occurrence[], first: number): Bar[] {
  const ends: number[] = [];
  return list.map((o: Occurrence): Bar => {
    const from = Math.max(0, o.start - first);
    const to = Math.min(6, o.start + span(o.event) - first);
    let lane = ends.findIndex((end: number): boolean => end < from);
    if (lane < 0) lane = ends.length;
    ends[lane] = to;
    return { o, from, to, lane };
  });
}

const inWeek = (list: Occurrence[], first: number): Occurrence[] =>
  list.filter(o => o.start <= first + 6 && o.start + span(o.event) >= first);

function barBox({ o, from, to, lane }: Bar, first: number, lefts: number[], top: number): HTMLElement {
  const box = eventBox(o, first + from, hint(o));
  if (o.start < first) box.classList.add("before");
  if (o.start + span(o.event) > first + 6) box.classList.add("after");
  return place(box, lefts[from] + 2, top + lane * LANE, lefts[to + 1] - lefts[from] - 5, LANE - 2);
}

// 幅を 7 日に分けた、左端の位置（最後は右端）
function columns(left: number, width: number): number[] {
  return Array.from({ length: 8 }, (_: unknown, i: number): number => left + Math.round(width * i / 7));
}

const weekColumns = (): number[] => columns(GUTTER, $("scroll").clientWidth - GUTTER - SCROLLBAR);

function renderMonth(): void {
  const body = $("weeks");
  const lefts = columns(0, body.clientWidth);
  $("names").replaceChildren(...DAYS.map((name: string, i: number): HTMLElement =>
    place(make("div", `name${WEEKEND[i] ?? ""}`, name), lefts[i], 0, lefts[i + 1] - lefts[i], 19)));

  const start = weekStart(toDay(shown.y, shown.m, 1));
  const count = Math.ceil((toDay(shown.y, shown.m, monthLength(shown.y, shown.m)) - start + 1) / 7);
  const all = occurrences(events, start, start + count * 7 - 1);
  const nodes: HTMLElement[] = [];
  for (let w = 0; w < count; w++) {
    const first = start + w * 7;
    const top = Math.round(body.clientHeight * w / count);
    const height = Math.round(body.clientHeight * (w + 1) / count) - top;
    for (let i = 0; i < 7; i++) {
      const day = first + i;
      const { m, d } = toYmd(day);
      const cell = make("div", `cell${dayClass(day)}${m === shown.m ? "" : " other"}${day === now ? " today" : ""}`);
      cell.dataset.day = String(day);
      const head = make("div", "top");
      head.append(make("span", "num", m === shown.m || d > 1 ? String(d) : `${m}/${d}`));
      const name = holidayName(day);
      if (name) head.append(name);
      cell.append(head);
      cell.addEventListener("mousedown", () => select(day));
      cell.addEventListener("dblclick", () => openEditor(null));
      nodes.push(place(cell, lefts[i], top, lefts[i + 1] - lefts[i], height));
    }

    // 入りきらない日は、最後の行を「他 n 件」にする
    const room = Math.max(1, Math.floor((height - 21) / LANE));
    const bars = lanes(inWeek(all, first), first);
    const full = Array.from({ length: 7 }, (_: unknown, i: number): boolean => bars.some(bar => bar.from <= i && bar.to >= i && bar.lane >= room));
    const hidden = Array.from({ length: 7 }, (): number => 0);
    for (const bar of bars) {
      const covered = full.slice(bar.from, bar.to + 1);
      if (bar.lane < room - 1 || bar.lane === room - 1 && !covered.includes(true)) {
        nodes.push(barBox(bar, first, lefts, top + 20));
      } else {
        for (let i = bar.from; i <= bar.to; i++) hidden[i]++;
      }
    }
    hidden.forEach((n: number, i: number) => {
      if (n === 0) return;
      const more = make("div", "more", t("more", { n }));
      more.tabIndex = 0;
      more.dataset.from = more.dataset.to = String(first + i);
      const open = (): void => {
        selected = first + i;
        setView("week");
      };
      more.addEventListener("dblclick", (e: MouseEvent) => e.stopPropagation());
      more.addEventListener("click", open);
      more.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        open();
      });
      nodes.push(place(more, lefts[i] + 2, top + 20 + (room - 1) * LANE, lefts[i + 1] - lefts[i] - 5, LANE - 2));
    });
  }
  body.replaceChildren(...nodes);
}

interface Block { o: Occurrence; day: number; from: number; to: number; column: number; columns: number } // from・to は 0:00 からの分

// 1 日の予定を、時間の重なるものどうしで横に並べる
function blocks(list: Occurrence[], day: number, index: number): Block[] {
  const parts = list.flatMap((o: Occurrence): Block[] => {
    const from = Math.max(0, (o.start - day) * 1440 + o.event.startTime);
    const to = Math.min(1440, (o.start - day) * 1440 + o.event.startTime + length(o.event));
    return from < 1440 && (to > from || to === from && o.start === day) ? [{ o, day: index, from, to: Math.max(to, from + 30), column: 0, columns: 1 }] : [];
  }).sort((a: Block, b: Block): number => a.from - b.from || b.to - a.to);
  let group: Block[] = [];
  let ends: number[] = [];
  const close = (): void => {
    for (const block of group) block.columns = ends.length;
    group = [];
    ends = [];
  };
  for (const block of parts) {
    if (ends.every((end: number): boolean => end <= block.from)) close();
    const free = ends.findIndex((end: number): boolean => end <= block.from);
    block.column = free < 0 ? ends.length : free;
    ends[block.column] = block.to;
    group.push(block);
  }
  close();
  return parts;
}

function renderWeek(): void {
  const first = weekStart(selected);
  // 前の日から続く予定も入れる
  const all = occurrences(events, first - 1, first + 6);
  const lefts = weekColumns();
  const week = Array.from({ length: 7 }, (_: unknown, i: number): number => first + i);

  $("heads").replaceChildren(...week.map((day: number, i: number): HTMLElement => {
    const head = make("div", `head${dayClass(day)}${day === now ? " today" : ""}`);
    head.dataset.day = String(day);
    const top = make("div", "top");
    top.append(make("span", "num", String(toYmd(day).d)), make("span", "", DAYS[i]));
    head.append(top);
    const name = holidayName(day);
    if (name) {
      name.style.display = "block";
      head.append(name);
    }
    head.addEventListener("mousedown", () => select(day));
    return place(head, lefts[i], 0, lefts[i + 1] - lefts[i], 35);
  }));

  const bars = lanes(inWeek(all.filter(o => !timed(o.event)), first), first);
  const rows = bars.reduce((max: number, bar: Bar): number => Math.max(max, bar.lane + 1), 1);
  $("bands").style.height = `${Math.min(rows, BANDS) * LANE + 4}px`;
  $("bands-body").style.height = `${rows * LANE + 3}px`;
  $("bands-body").replaceChildren(
    ...week.map((day: number, i: number): HTMLElement => {
      const cell = place(make("div", "band-day"), lefts[i], 0, lefts[i + 1] - lefts[i], rows * LANE + 3);
      cell.addEventListener("mousedown", () => select(day));
      cell.addEventListener("dblclick", () => openEditor(null, true));
      return cell;
    }),
    ...bars.map((bar: Bar): HTMLElement => barBox(bar, first, lefts, 2)),
  );

  const nodes: HTMLElement[] = [];
  for (let h = 0; h < 24; h++) {
    const line = make("div", "hour");
    line.style.top = `${h * HOUR}px`;
    line.append(make("span", "", `${h}:00`));
    nodes.push(line);
  }
  week.forEach((day: number, i: number) => {
    const width = lefts[i + 1] - lefts[i];
    const column = place(make("div", "column"), lefts[i], 0, width, 24 * HOUR);
    column.addEventListener("mousedown", (e: MouseEvent) => {
      select(day, Math.max(0, Math.min(23, Math.floor((e.clientY - $("hours").getBoundingClientRect().top) / HOUR))));
    });
    column.addEventListener("dblclick", () => openEditor(null));
    nodes.push(column);
  });
  const slot = make("div", "");
  slot.id = "slot";
  nodes.push(slot);
  week.forEach((day: number, i: number) => {
    const width = lefts[i + 1] - lefts[i] - 3;
    for (const block of blocks(all.filter(o => timed(o.event)), day, i)) {
      const box = eventBox(block.o, day, "");
      const height = Math.max((block.to - block.from) * HOUR / 60, 17);
      const { event } = block.o;
      if (height >= 32) box.append(make("div", "", nameOf(event)), make("div", "", `${formatTime(event.startTime)} - ${formatTime(event.endTime)}`));
      else box.textContent = hint(block.o);
      const left = Math.round(width * block.column / block.columns);
      const top = Math.min(block.from * HOUR / 60, 24 * HOUR - height);
      nodes.push(place(box, lefts[i] + 2 + left, top, Math.round(width * (block.column + 1) / block.columns) - left - 1, height));
    }
  });
  if (now >= first && now <= first + 6) {
    const line = make("div", "");
    line.id = "now";
    nodes.push(line);
  }
  $("hours").replaceChildren(...nodes);
  placeNow();
}

function placeNow(): void {
  const line = document.getElementById("now");
  if (!line) return;
  const lefts = weekColumns();
  const time = new Date();
  const i = weekday(now);
  place(line, lefts[i] + 1, Math.round((time.getHours() * 60 + time.getMinutes()) * HOUR / 60), lefts[i + 1] - lefts[i] - 1, 2);
}

function renderSelection(): void {
  for (const e of Array.from(document.querySelectorAll(view === "month" ? ".cell" : ".head")) as HTMLElement[]) {
    e.classList.toggle("sel", e.dataset.day === String(selected));
  }
  if (view === "month") return;
  const lefts = weekColumns();
  const i = weekday(selected);
  place($("slot"), lefts[i], hour * HOUR, lefts[i + 1] - lefts[i] + 1, HOUR);
}

function render(): void {
  const inside = $("view").contains(document.activeElement);
  $("month").hidden = view !== "month";
  $("week").hidden = view !== "week";
  $("month-view").classList.toggle("on", view === "month");
  $("week-view").classList.toggle("on", view === "week");
  if (view === "month") {
    $("caption").textContent = t("month", { y: shown.y, m: shown.m });
    renderMonth();
  } else {
    const [a, b] = [toYmd(weekStart(selected)), toYmd(weekStart(selected) + 6)];
    $("caption").textContent = t(a.y === b.y ? "week" : "weekYears", { y: a.y, m: a.m, d: a.d, y2: b.y, m2: b.m, d2: b.d });
    renderWeek();
  }
  renderSelection();
  if (inside && $("veil").hidden) $("view").focus();
}

// ---- 移動 ----
// 表示している範囲の日を選ぶ
function select(day: number, at = hour): void {
  selected = day;
  hour = at;
  renderSelection();
}

// 日を選んで、その日が見える所へ移る
function go(day: number): void {
  const same = view === "month" ? toYmd(day).y === shown.y && toYmd(day).m === shown.m : weekStart(day) === weekStart(selected);
  selected = day;
  shown = toYmd(day);
  if (same) renderSelection();
  else render();
}

function step(by: number): void {
  if (view === "week") return go(selected + by * 7);
  const n = shown.y * 12 + shown.m - 1 + by;
  const [y, m] = [Math.floor(n / 12), n % 12 + 1];
  go(toDay(y, m, Math.min(toYmd(selected).d, monthLength(y, m))));
}

function showHour(): void {
  const scroll = $("scroll");
  if (hour * HOUR < scroll.scrollTop) scroll.scrollTop = hour * HOUR;
  else if ((hour + 1) * HOUR > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = (hour + 1) * HOUR - scroll.clientHeight;
}

function setView(next: "month" | "week"): void {
  if (view === next) return;
  view = next;
  shown = toYmd(selected);
  localStorage.setItem("view", view);
  render();
  if (view === "week") $("scroll").scrollTop = 7 * HOUR;
  $("view").focus();
}

function goToday(): void {
  now = today();
  selected = now;
  shown = toYmd(now);
  render();
}

async function goTo(): Promise<void> {
  const { button, text } = await ask({
    title: t("goto"), text: t("date"), field: formatDay(selected),
    buttons: [{ label: t("ok"), value: "ok" }, { label: t("cancel"), value: "" }],
  });
  if (button !== "ok") return;
  const day = parseDay(text);
  if (day === null) return warn("badDate");
  go(day);
  $("view").focus();
}

// ---- 編集 ----
let editing: Occurrence | null = null; // 編集している予定。追加なら null
let original = "";                     // 開いたときの入力
let gap = 60;                          // 開始から終了まで（分）。開始を変えると、終了もこれだけ離して動かす
const INPUTS = ["name", "start-day", "start-time", "end-day", "end-time", "until", "memo", "repeat"];

const typed = (): string => JSON.stringify([($("all-day") as Check).checked, ...INPUTS.map(id => field(id).value)]);

// 日と時刻の欄を、分で読む。正しくなければ null
function read(which: "start" | "end"): number | null {
  const day = parseDay(field(`${which}-day`).value);
  const time = ($("all-day") as Check).checked ? 0 : parseTime(field(`${which}-time`).value);
  return day === null || time === null ? null : day * 1440 + time;
}

function setEnd(at: number): void {
  field("end-day").value = formatDay(Math.floor(at / 1440));
  if (!($("all-day") as Check).checked) field("end-time").value = formatTime(at % 1440);
}

function measure(): void {
  const [start, end] = [read("start"), read("end")];
  if (start !== null && end !== null && end >= start) gap = end - start;
}

function renderEditor(): void {
  const allDay = ($("all-day") as Check).checked;
  $("start-time").hidden = $("end-time").hidden = allDay;
  $("until-row").hidden = field("repeat").value === "none";
  for (const id of ["start", "end", "until"]) {
    const day = parseDay(field(id === "until" ? id : `${id}-day`).value);
    $(`${id}-weekday`).textContent = day === null ? "" : `(${DAYS[weekday(day)]})`;
  }
}

function openEditor(target: Occurrence | null, allDay = view === "month"): void {
  if (asking || !$("veil").hidden) return;
  editing = target;
  const e = target?.event;
  const start = target?.start ?? selected;
  const from = e && !e.allDay ? e.startTime : (view === "week" && !e ? hour : 9) * 60; // 終日でも、時刻を付けたときのために入れておく
  const to = e && !e.allDay ? e.endTime : (from + 60) % 1440;
  const end = e ? start + e.end - e.start : start + (!allDay && from + 60 >= 1440 ? 1 : 0);
  $("editor-caption").textContent = t(target ? "editTitle" : "addTitle");
  field("name").value = e?.title ?? "";
  ($("all-day") as Check).checked = e ? e.allDay : allDay;
  field("start-day").value = formatDay(start);
  field("start-time").value = formatTime(from);
  field("end-day").value = formatDay(end);
  field("end-time").value = formatTime(to);
  field("repeat").value = e?.repeat ?? "none";
  field("until").value = e?.until != null ? formatDay(e.until) : "";
  field("memo").value = e?.memo ?? "";
  $("delete").hidden = target === null;
  measure();
  renderEditor();
  original = typed();
  $("veil").hidden = false;
  $("name").focus();
}

function closeEditor(): void {
  $("veil").hidden = true;
  $("view").focus();
}

async function saveEditor(): Promise<void> {
  if (asking) return;
  const allDay = ($("all-day") as Check).checked;
  for (const which of ["start", "end"]) {
    if (parseDay(field(`${which}-day`).value) === null) return warn("badDate");
    if (!allDay && parseTime(field(`${which}-time`).value) === null) return warn("badTime");
  }
  const [start, end] = [read("start") as number, read("end") as number];
  if (end < start) return warn("badOrder");
  const last = field("until").value.trim();
  const repeat = field("repeat").value as Repeat;
  if (repeat !== "none" && last !== "" && parseDay(last) === null) return warn("badDate");

  const target = editing;
  if (target !== null && typed() === original) return closeEditor();
  const until = repeat === "none" || last === "" ? null : parseDay(last);
  let range: Range | null = "all";
  if (target !== null && target.event.repeat !== "none") {
    const { event } = target;
    // 種類を変えると日の並びが変わるので、前の回は残す。種類や終了日の変更は、1 回だけには当てはめられない
    const ranges: Range[] = repeat !== event.repeat ? ["following"] : until !== event.until ? ["following", "all"] : ["one", "following", "all"];
    range = await askRange("askSave", event, ranges);
    if (range === null) return;
  }
  const made: CalendarEvent = {
    id: 0, title: field("name").value.trim(), memo: field("memo").value, allDay,
    start: Math.floor(start / 1440), startTime: start % 1440, end: Math.floor(end / 1440), endTime: end % 1440,
    repeat: range === "one" ? "none" : repeat, monthDay: toYmd(Math.floor(start / 1440)).d, until: range === "one" ? null : until, skip: [],
  };
  // 変えていない終了日は、動かした日に合わせてずらす
  if (made.until !== null && made.until < made.start && made.until !== target?.event.until) return warn("badUntil");
  if (tooLong(made)) return warn("tooLong");
  const ok = await change(target && target.event, list => {
    if (target === null) return [...list, { ...made, id: freshId(list) }];
    return (range === "one" ? changeOne : range === "following" ? changeFollowing : changeAll)(list, target, made);
  });
  if (!ok) return;
  closeEditor();
  go(made.start);
  if (allDay) return;
  hour = Math.floor(made.startTime / 60);
  renderSelection();
  if (view === "week") showHour();
}

async function deleteEditing(): Promise<void> {
  if (!asking && editing !== null && await remove(editing)) closeEditor();
}

for (const id of ["start-day", "start-time"]) {
  field(id).addEventListener("input", () => {
    const start = read("start");
    if (start !== null) setEnd(start + gap);
    renderEditor();
  });
}
for (const id of ["end-day", "end-time"]) {
  field(id).addEventListener("input", () => {
    measure();
    renderEditor();
  });
}
field("until").addEventListener("input", renderEditor);
$("repeat").addEventListener("change", () => {
  renderEditor();
  $(field("repeat").value === "none" ? "memo" : "until").focus();
});
$("all-day").addEventListener("change", () => {
  const allDay = ($("all-day") as Check).checked;
  const [first, last] = [parseDay(field("start-day").value), parseDay(field("end-day").value)];
  if (allDay && first !== null && last !== null && last > first && parseTime(field("end-time").value) === 0) field("end-day").value = formatDay(last - 1);
  gap = allDay ? 0 : 60;
  const [start, end] = [read("start"), read("end")];
  if (start !== null && end !== null && end < start) setEnd(start + gap);
  measure();
  renderEditor();
});
for (const id of INPUTS) $(id).addEventListener("submit", () => void saveEditor());
$("save").addEventListener("click", () => void saveEditor());
$("cancel").addEventListener("click", closeEditor);
$("editor-x").addEventListener("click", closeEditor);
$("delete").addEventListener("click", () => void deleteEditing());

// ---- 入力 ----
const TOOLS: Record<string, () => void> = {
  prev: () => step(-1),
  next: () => step(1),
  goto: () => void goTo(),
  "month-view": () => setView("month"),
  "week-view": () => setView("week"),
};
for (const id of Object.keys(TOOLS)) {
  $(id).addEventListener("click", () => {
    TOOLS[id]();
    if (!asking) $("view").focus();
  });
  $(id).addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    TOOLS[id]();
  });
}
$("prev").title = t("prev");
$("next").title = t("next");
$("goto").title = t("goto");
$("today").addEventListener("click", () => {
  goToday();
  $("view").focus();
});
$("add").addEventListener("click", () => openEditor(null));

const VIEW_KEYS: Record<string, () => void> = {
  ArrowLeft: () => go(selected - 1),
  ArrowRight: () => go(selected + 1),
  ArrowUp: () => {
    if (view === "month") return go(selected - 7);
    select(selected, Math.max(0, hour - 1));
    showHour();
  },
  ArrowDown: () => {
    if (view === "month") return go(selected + 7);
    select(selected, Math.min(23, hour + 1));
    showHour();
  },
  PageUp: () => step(-1),
  PageDown: () => step(1),
  Home: goToday,
  Enter: () => openEditor(null),
};
$("view").addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.ctrlKey || e.altKey || !VIEW_KEYS[e.key]) return;
  e.preventDefault();
  VIEW_KEYS[e.key]();
});

// Tab で移る所。編集中は編集画面の中だけ、ほかはツールバー、表示、選んでいる日の予定
function focusStops(): HTMLElement[] {
  if (!$("veil").hidden) return Array.from(document.querySelectorAll("#editor k-field, #editor k-checkbox, #editor k-select, #editor k-textarea, #editor k-button")) as HTMLElement[];
  return (Array.from(document.querySelectorAll("#toolbar k-button, #toolbar .tool, #view, #view .event, #view .more")) as HTMLElement[])
    .filter(e => e.dataset.from === undefined || Number(e.dataset.from) <= selected && Number(e.dataset.to) >= selected);
}

function moveFocus(by: number): void {
  const stops = focusStops().filter(e => e.offsetWidth > 0);
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const from = at < 0 && $("veil").hidden ? stops.indexOf($("view")) : at;
  const to = stops[(from + by + stops.length) % stops.length];
  to.focus();
  if (to.classList.contains("event")) to.scrollIntoView({ block: "nearest" });
}

document.addEventListener("keydown", (e: KeyboardEvent) => {
  if (asking) return;
  if (e.key === "Tab") moveFocus(e.shiftKey ? -1 : 1);
  else if (!$("veil").hidden) {
    if (e.key === "Escape") {
      if (e.target === $("repeat")) return; // 開いている選択肢を閉じるのは部品に任せる
      closeEditor();
    } else if (e.ctrlKey && e.key.toLowerCase() === "s") void saveEditor();
    else return;
  } else if (e.ctrlKey && e.key.toLowerCase() === "n") openEditor(null);
  else if (e.ctrlKey && e.key.toLowerCase() === "g") void goTo();
  else return;
  e.preventDefault();
});

window.addEventListener("beforeunload", (e: Event) => {
  if ($("veil").hidden || typed() === original) return;
  e.preventDefault();
  if (asking) return;
  void ask({ text: t("askClose"), icon: "warning", buttons: [{ label: t("close"), value: "close" }, { label: t("cancel"), value: "" }] })
    .then(({ button }: { button: string }) => {
      if (button === "close") kingy.exit();
    });
});

window.addEventListener("resize", render);

// 日付が変わったときと、ほかのウィンドウで予定が変わったときに描き直す
setInterval(() => {
  const day = today();
  let changed = day !== now;
  if (changed && selected === now) {
    selected = day;
    shown = toYmd(day);
  }
  now = day;
  if (kingy.revision() !== revision) {
    const before = JSON.stringify(events);
    reload();
    changed ||= JSON.stringify(events) !== before;
  }
  if (changed) render();
  else placeNow();
}, 1000);

const loaded = reload();
render();
$("scroll").scrollTop = 7 * HOUR;
$("view").focus();
if (!loaded) void warn("loadFailed", { file: FILE });
