import { HOME, HONORS, JOINTS, fullName, load, makeHome, narrow, newBook, newPerson, outdated, parseOffset, save, zipDigits, type Book, type Options, type Person } from "./book.ts";
import { drawCard, measure } from "./draw.ts";
import { cancelFile, chooseFile, choosing } from "./files.ts";
import { HEIGHT, WIDTH, layout } from "./layout.ts";
import { makePdf } from "./pdf.ts";
import { $, busy, make, message, os, t } from "./ui.ts";

const SAVE_MS = 400; // 入力が止まってから保存するまで
const PARTY = ["zip", "address1", "address2", "company", "family", "given"] as const;
const OFFSETS = ["right", "down", "zipRight", "zipDown"] as const;

let book: Book = newBook();
let chosen: Person | null = null; // 編集している宛先
let shown: Person[] = []; // 検索に合う宛先
let timer = 0;
let unsaved = false;
let failed = false; // 保存できず、もう知らせた
let making = false;
let revision = os.revision();

// ---- 保存 ----
function flush(): boolean {
  clearTimeout(timer);
  if (!unsaved) return true;
  if (outdated()) {
    if (busy.count === 0) void askOverwrite();
    return false;
  }
  unsaved = !save(book);
  if (unsaved && !failed) void message(t("saveFailed"));
  failed = unsaved;
  return !unsaved;
}

// ほかのウィンドウが先に保存していた
async function askOverwrite(): Promise<void> {
  const answer = await message(t("askOverwrite"), [{ label: t("overwriteYes"), value: "overwrite" }, { label: t("reload"), value: "reload" }, { label: t("cancel"), value: "" }]);
  if (answer === "overwrite") {
    unsaved = !save(book);
    if (unsaved) await message(t("saveFailed"));
  } else if (answer === "reload") {
    const next = load();
    if (next === null) return void await message(t("loadFailed"));
    unsaved = false;
    show(next, book.people.indexOf(chosen as Person));
  }
}

function changed(): void {
  unsaved = true;
  clearTimeout(timer);
  timer = setTimeout(flush, SAVE_MS);
  drawPreview();
}

// ---- 一覧 ----
const labelOf = (p: Person): string => fullName(p) || p.company.trim() || p.joints.find(joint => joint.name.trim() !== "")?.name.trim() || t("unnamed");

function drawPeople(): void {
  const words = narrow($("search").value).toLowerCase().split(/\s+/).filter(Boolean);
  shown = book.people.filter(p => {
    const text = narrow([p.family + p.given, p.company, p.dept, p.address1, p.address2, zipDigits(p.zip), ...p.joints.map(joint => joint.name)].join("\n")).toLowerCase();
    return words.every(word => text.includes(word));
  });
  $("rows").replaceChildren(...shown.map((p, i) => {
    const row = make("div", p === chosen ? "person sel" : "person");
    const check = document.createElement("k-checkbox") as HTMLElement & { checked: boolean };
    check.setAttribute("tabindex", "-1");
    check.checked = p.print;
    check.addEventListener("change", () => {
      p.print = check.checked;
      changed();
      drawCounts();
    });
    row.dataset.at = String(i);
    row.append(check, make("span", "", labelOf(p)));
    return row;
  }));
  drawCounts();
}

const rowOf = (p: Person | null): HTMLElement | null => (p === null || !shown.includes(p) ? null : $("rows").children[shown.indexOf(p)] as HTMLElement);

function drawCounts(): void {
  const count = book.people.filter(p => p.print).length;
  $("s-count").textContent = t("count", { n: book.people.length });
  $("s-chosen").textContent = t("chosen", { n: count });
  $("all").checked = shown.length > 0 && shown.every(p => p.print);
  $("all").disabled = shown.length === 0;
  $("delete").disabled = chosen === null;
  $("print").disabled = $("save-pdf").disabled = count === 0 || making;
}

function choose(p: Person | null): void {
  rowOf(chosen)?.classList.remove("sel");
  chosen = p;
  const row = rowOf(p);
  row?.classList.add("sel");
  row?.scrollIntoView({ block: "nearest" });
  fillPerson();
  drawCounts();
  drawPreview();
}

function add(): void {
  const p = newPerson();
  book.people.push(p);
  $("search").value = "";
  drawPeople();
  choose(p);
  select("to");
  $("to-zip").focus();
  changed();
}

async function remove(): Promise<void> {
  const target = chosen;
  if (target === null) return;
  const yes = await message(t("deleteText", { name: labelOf(target) }), [{ label: t("delete"), value: "yes" }, { label: t("cancel"), value: "" }]);
  if (yes !== "yes") return;
  const next = shown[shown.indexOf(target) + 1] ?? shown[shown.indexOf(target) - 1] ?? null;
  book.people = book.people.filter(p => p !== target);
  chosen = null;
  drawPeople();
  choose(next);
  changed();
  $("rows").focus();
}

// ---- 入力欄 ----
function fillPerson(): void {
  for (const e of Array.from(document.querySelectorAll("[data-panel=to] k-field, [data-panel=to] k-select"))) (e as HTMLElement & { disabled: boolean }).disabled = chosen === null;
  const p = chosen ?? newPerson();
  for (const key of [...PARTY, "dept", "post", "honor"] as const) $(`to-${key}`).value = p[key];
  p.joints.forEach((joint, i) => {
    $(`to-joint${i}`).value = joint.name;
    $(`to-honor${i}`).value = joint.honor;
  });
}

function fillShared(): void {
  $("from-print").checked = book.sender.print;
  for (const key of PARTY) $(`from-${key}`).value = book.sender[key];
  book.sender.joints.forEach((name, i) => { $(`from-joint${i}`).value = name; });
  $("numbers").value = book.options.kanji ? "kanji" : "arabic";
  for (const key of OFFSETS) $(key).value = String(book.options[key]);
}

function person(id: string, event: string, set: (p: Person, value: string) => void): void {
  $(id).addEventListener(event, () => {
    if (chosen === null) return;
    set(chosen, $(id).value);
    const name = rowOf(chosen)?.querySelector("span");
    if (name) name.textContent = labelOf(chosen);
    changed();
  });
}

function shared(id: string, event: string, set: (value: string) => void): void {
  $(id).addEventListener(event, () => {
    set($(id).value);
    changed();
  });
}

for (const id of ["to-honor", ...Array.from({ length: JOINTS }, (_, i) => `to-honor${i}`)]) {
  $(id).replaceChildren(...HONORS.map(honor => {
    const option = make("option", "", honor || t("none"));
    option.setAttribute("value", honor);
    return option;
  }));
}
for (const key of [...PARTY, "dept", "post"] as const) person(`to-${key}`, "input", (p, value) => { p[key] = value; });
person("to-honor", "change", (p, value) => { p.honor = value; });
for (let i = 0; i < JOINTS; i++) {
  person(`to-joint${i}`, "input", (p, value) => { p.joints[i].name = value; });
  person(`to-honor${i}`, "change", (p, value) => { p.joints[i].honor = value; });
  shared(`from-joint${i}`, "input", value => { book.sender.joints[i] = value; });
}
for (const key of PARTY) shared(`from-${key}`, "input", value => { book.sender[key] = value; });
shared("from-print", "change", () => { book.sender.print = $("from-print").checked; });
shared("numbers", "change", value => { book.options.kanji = value === "kanji"; });
for (const key of OFFSETS) {
  shared(key, "input", value => { book.options[key as keyof Options & typeof key] = parseOffset(value) ?? book.options[key]; });
  $(key).addEventListener("blur", () => { $(key).value = String(book.options[key]); }); // 数でなければ戻す
}

// ---- タブ ----
const tabs = Array.from(document.querySelectorAll(".tab")) as HTMLElement[];

function select(name: string): void {
  for (const tab of tabs) {
    tab.className = tab.dataset.tab === name ? "tab on" : "tab";
    tab.tabIndex = tab.dataset.tab === name ? 0 : -1;
  }
  for (const panel of Array.from(document.querySelectorAll(".panel")) as HTMLElement[]) panel.className = panel.dataset.panel === name ? "panel on" : "panel";
}

for (const tab of tabs) {
  tab.textContent = t(tab.dataset.tab as string);
  tab.addEventListener("mousedown", () => select(tab.dataset.tab as string));
  tab.addEventListener("keydown", (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (by === 0) return;
    e.preventDefault();
    moveTab(by);
  });
}

// ---- 宛名面 ----
function drawPreview(): void {
  const [width, height] = [$("preview").clientWidth - 2, $("preview").clientHeight - 2];
  drawCard($("card") as unknown as HTMLCanvasElement, layout(chosen, book, measure), Math.floor(Math.min(width, (height * WIDTH) / HEIGHT)));
}

// path に PDF を書く
async function writePdf(path: string): Promise<boolean> {
  const pages = book.people.filter(p => p.print).map(p => layout(p, book, measure));
  making = true;
  drawCounts();
  try {
    const data = await makePdf(pages, n => { $("s-state").textContent = t("making", { n, all: pages.length }); });
    if (os.writeFile(path, data)) return true;
  } finally {
    making = false;
    $("s-state").textContent = "";
    drawCounts();
  }
  await message(t("saveFailed"));
  return false;
}

async function print(): Promise<void> {
  if ($("print").disabled) return;
  flush();
  const path = `${HOME}/${t("pdfName")}.pdf`;
  makeHome();
  if (await writePdf(path) && !os.launch("print", path)) await message(t("noPrint"));
}

async function savePdf(): Promise<void> {
  if ($("save-pdf").disabled) return;
  const path = await chooseFile(`${t("pdfName")}.pdf`);
  if (path !== null) await writePdf(path);
}

// ---- 操作 ----
$("add").addEventListener("click", add);
$("delete").addEventListener("click", () => void remove());
$("print").addEventListener("click", () => void print());
$("save-pdf").addEventListener("click", () => void savePdf());
$("search").addEventListener("input", drawPeople);
$("all").addEventListener("change", () => {
  for (const p of shown) p.print = $("all").checked;
  drawPeople();
  changed();
});
$("rows").addEventListener("mousedown", (e: MouseEvent) => {
  const row = (e.target as HTMLElement).closest(".person") as HTMLElement | null;
  if (row) choose(shown[Number(row.dataset.at)]);
});
$("rows").addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.ctrlKey || e.altKey) return;
  // チェックボックスにフォーカスがあれば、その行を動かす
  const row = (e.target as HTMLElement).closest(".person") as HTMLElement | null;
  if (row && shown[Number(row.dataset.at)] !== chosen) choose(shown[Number(row.dataset.at)]);
  const at = chosen === null ? -1 : shown.indexOf(chosen);
  const to: Record<string, number> = { ArrowUp: Math.max(0, at - 1), ArrowDown: Math.min(shown.length - 1, at + 1), Home: 0, End: shown.length - 1 };
  if (e.key in to) {
    if (shown.length > 0) choose(shown[to[e.key]]);
  } else if (e.key === " " && at >= 0) {
    (rowOf(chosen)?.querySelector("k-checkbox") as HTMLElement & { checked: boolean }).checked = chosen!.print = !chosen!.print;
    drawCounts();
    changed();
  } else if (e.key === "Delete") void remove();
  else return;
  e.preventDefault();
});
// Tab で移る先に、一覧と選んでいるタブを入れ、行ごとのチェックボックスを除く
function moveFocus(by: number): void {
  const root = $(choosing() ? "file-veil" : "app");
  const stops = (Array.from(root.querySelectorAll("k-button, k-field, k-select, k-checkbox, k-list, #rows, .tab.on")) as (HTMLElement & { disabled?: boolean })[])
    .filter(e => e.offsetWidth > 0 && !e.disabled && !e.closest(".person"));
  const now = document.activeElement?.closest("#rows") ?? document.activeElement;
  const at = stops.indexOf(now as HTMLElement);
  stops[at < 0 && by < 0 ? stops.length - 1 : (at + by + stops.length) % stops.length].focus();
}

function moveTab(by: number): void {
  const at = tabs.findIndex(tab => tab.classList.contains("on"));
  const next = tabs[(at + by + tabs.length) % tabs.length];
  select(next.dataset.tab as string);
  next.focus();
}

document.addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key === "Tab" && !e.altKey) {
    if (!e.ctrlKey) moveFocus(e.shiftKey ? -1 : 1);
    else if (!choosing()) moveTab(e.shiftKey ? -1 : 1);
  } else if (choosing()) {
    if (e.key !== "Escape") return;
    cancelFile();
  } else if (busy.count > 0 || !e.ctrlKey) return;
  else if (e.key.toLowerCase() === "n") add();
  else if (e.key.toLowerCase() === "p") void print();
  else if (e.key.toLowerCase() === "f") $("search").focus();
  else if (e.key.toLowerCase() === "s") flush();
  else return;
  e.preventDefault();
});
window.addEventListener("resize", drawPreview);
window.addEventListener("beforeunload", (e: Event) => {
  if (!unsaved) return;
  unsaved = outdated() || !save(book);
  if (!unsaved) return;
  e.preventDefault();
  if (busy.count > 0) return;
  void message(t("askClose"), [{ label: t("close"), value: "close" }, { label: t("cancel"), value: "" }]).then(answer => {
    if (answer === "close") os.exit();
  });
});

function show(next: Book, at: number): void {
  book = next;
  chosen = null;
  fillShared();
  drawPeople();
  choose(book.people[Math.max(0, Math.min(at, book.people.length - 1))] ?? null);
}

// ほかのウィンドウで変わったら読み直す
setInterval(() => {
  if (unsaved || making || busy.count > 0 || os.revision() === revision) return;
  revision = os.revision();
  if (!outdated()) return;
  const next = load();
  if (next !== null) show(next, chosen === null ? 0 : book.people.indexOf(chosen));
}, 1000);

document.title = t("title");
for (const e of Array.from(document.querySelectorAll("[data-t]")) as HTMLElement[]) e.textContent = t(e.dataset.t as string);
select("to");
const loaded = load();
show(loaded ?? newBook(), 0);
$(book.people.length > 0 ? "rows" : "add").focus();
if (loaded === null) void message(t("loadFailed")).then(() => os.exit()); // 上書きして失わないよう、使わせない
