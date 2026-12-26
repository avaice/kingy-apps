import { HOME, HONORS, JOINTS, fullName, load, makeHome, narrow, newBook, newPerson, outdated, parseOffset, parseSize, printed, save, zipDigits, type Book, type Person, type Sender } from "./book.ts";
import { freshOf, rowsOf } from "./columns.ts";
import { decodeText, makeCsv, parseCsv } from "./csv.ts";
import { drawCard, measure, setFace } from "./draw.ts";
import { cancelFile, chooseFile, choosing } from "./files.ts";
import { acceptImport, cancelImport, chooseColumns, importing } from "./importer.ts";
import { HEIGHT, WIDTH, layout } from "./layout.ts";
import { makePdf } from "./pdf.ts";
import { addressOf, loadZip } from "./zip.ts";
import { $, busy, make, message, os, t } from "./ui.ts";

const SAVE_MS = 400; // 入力が止まってから保存するまで
const PARTY = ["zip", "address1", "address2", "company", "family", "given"] as const;
const NUMBERS = { size: parseSize, right: parseOffset, down: parseOffset, zipRight: parseOffset, zipDown: parseOffset };
const NUMBER_KEYS = Object.keys(NUMBERS) as (keyof typeof NUMBERS)[];

let book: Book = newBook();
let chosen: Person | null = null; // 編集している宛先
let shown: Person[] = []; // 検索に合う宛先
let timer = 0;
let unsaved = false;
let failed = false; // 保存できず、もう知らせた
let making = false;
let imported = new Set<Person>(); // 直前に CSV から加えた宛先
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
  drawCounts();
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
    row.dataset.at = String(i);
    row.append(make("div", p.print ? "box on" : "box"), make("span", "", labelOf(p))); // k-checkbox は、スクロールすると一覧の外にも描かれる
    return row;
  }));
  drawCounts();
}

const rowOf = (p: Person | null): HTMLElement | null => (p === null || !shown.includes(p) ? null : $("rows").children[shown.indexOf(p)] as HTMLElement);

function toggle(p: Person): void {
  p.print = !p.print;
  const box = rowOf(p)?.querySelector(".box");
  if (box) box.className = p.print ? "box on" : "box";
  changed();
}

function drawCounts(): void {
  const count = printed(book).length;
  $("s-count").textContent = t("count", { n: book.people.length });
  $("s-chosen").textContent = t("chosen", { n: count });
  $("all").checked = shown.length > 0 && shown.every(p => p.print);
  $("all").disabled = shown.length === 0;
  $("delete").disabled = chosen === null;
  $("export").disabled = book.people.length === 0;
  $("undo-import").style.display = book.people.some(p => imported.has(p)) ? "" : "none";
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

// CSV から宛先を加える
async function importCsv(): Promise<void> {
  if (busy.count > 0) return;
  const path = await chooseFile(null);
  if (path === null) return;
  const bytes = os.readBytes(path);
  if (bytes === null) return void await message(t("noRead"));
  const rows = parseCsv(decodeText(bytes));
  if (rows.length === 0) return void await message(t("noRows"));
  await loadZip();
  const readings = await chooseColumns(rows);
  if (readings === null) return;
  const fresh = freshOf(readings, book.people);
  const notes = [];
  if (fresh.length < readings.length) notes.push(t("importKnown", { n: readings.length - fresh.length }));
  const dropped = fresh.filter(reading => reading.dropped).length;
  if (dropped > 0) notes.push(t("importDropped", { n: dropped }));
  if (fresh.length > 0) {
    imported = new Set(fresh.map(reading => reading.person));
    book.people.push(...imported);
    $("search").value = "";
    drawPeople();
    choose(fresh[0].person);
    changed();
  }
  $("rows").focus();
  if (notes.length > 0) await message([t("importAdded", { n: fresh.length }), ...notes].join("\n"));
}

async function exportCsv(): Promise<void> {
  if ($("export").disabled) return;
  const path = await chooseFile(`${t("title")}.csv`);
  if (path !== null && !os.writeFile(path, makeCsv(rowsOf(book.people)))) await message(t("saveFailed"));
}

async function undoImport(): Promise<void> {
  const rest = book.people.filter(p => !imported.has(p));
  const yes = await message(t("undoText", { n: book.people.length - rest.length }), [{ label: t("delete"), value: "yes" }, { label: t("cancel"), value: "" }]);
  if (yes !== "yes") return;
  imported = new Set();
  book.people = rest;
  chosen = null;
  drawPeople();
  choose(shown[0] ?? null);
  changed();
  $("rows").focus();
}

// ---- 入力欄 ----
function setHonor(id: string, honor: string): void {
  const select = $(id);
  const options = HONORS.includes(honor) ? HONORS : [...HONORS, honor]; // CSV から読んだ敬称
  if (select.children.length !== options.length || select.lastElementChild?.getAttribute("value") !== options[options.length - 1]) {
    select.replaceChildren(...options.map(value => {
      const option = make("option", "", value || t("none"));
      option.setAttribute("value", value);
      return option;
    }));
  }
  select.value = honor;
}

function fillPerson(): void {
  for (const e of Array.from(document.querySelectorAll("[data-panel=to] k-field, [data-panel=to] k-select"))) (e as HTMLElement & { disabled: boolean }).disabled = chosen === null;
  const p = chosen ?? newPerson();
  for (const key of [...PARTY, "dept", "post"] as const) $(`to-${key}`).value = p[key];
  setHonor("to-honor", p.honor);
  p.joints.forEach((joint, i) => {
    $(`to-joint${i}`).value = joint.name;
    setHonor(`to-honor${i}`, joint.honor);
  });
}

function fillShared(): void {
  $("from-print").checked = book.sender.print;
  for (const key of PARTY) $(`from-${key}`).value = book.sender[key];
  book.sender.joints.forEach((name, i) => { $(`from-joint${i}`).value = name; });
  $("face").value = book.options.mincho ? "mincho" : "gothic";
  $("numbers").value = book.options.kanji ? "kanji" : "arabic";
  for (const key of NUMBER_KEYS) $(key).value = String(book.options[key]);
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

for (const key of [...PARTY, "dept", "post"] as const) person(`to-${key}`, "input", (p, value) => { p[key] = value; });
person("to-honor", "change", (p, value) => { p.honor = value; });
for (let i = 0; i < JOINTS; i++) {
  person(`to-joint${i}`, "input", (p, value) => { p.joints[i].name = value; });
  person(`to-honor${i}`, "change", (p, value) => { p.joints[i].honor = value; });
  shared(`from-joint${i}`, "input", value => { book.sender.joints[i] = value; });
}
for (const key of PARTY) shared(`from-${key}`, "input", value => { book.sender[key] = value; });
shared("from-print", "change", () => { book.sender.print = $("from-print").checked; });
shared("face", "change", value => {
  book.options.mincho = value === "mincho";
  void applyFace();
});
shared("numbers", "change", value => { book.options.kanji = value === "kanji"; });
for (const key of NUMBER_KEYS) {
  shared(key, "input", value => { book.options[key] = NUMBERS[key](value) ?? book.options[key]; });
  $(key).addEventListener("blur", () => { $(key).value = String(book.options[key]); }); // 使えなければ戻す
}

// 7 桁そろったら、住所 1 が空か、前に補った住所のままのときだけ補う
function completeZip(side: string, get: () => Person | Sender | null): void {
  const filled = new WeakMap<Person | Sender, string>();
  // 読み込んだ CSV や保存した住所録で、前に補った住所も見分ける
  $(`${side}-zip`).addEventListener("focusin", async () => {
    const target = get();
    const [zip, address] = [zipDigits(target?.zip ?? ""), target?.address1 ?? ""];
    await loadZip();
    if (target !== null && address !== "" && address === addressOf(zip)) filled.set(target, address);
  });
  // Tab で入ると全部選ばれるので、続きを打てるように入れ直して、カーソルを後ろへ置く
  $(`${side}-address1`).addEventListener("focusin", () => {
    const target = get();
    if (target === null || target.address1 === "" || target.address1 !== filled.get(target)) return;
    const address = target.address1;
    $(`${side}-address1`).value = "";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (target.address1 !== address) { // 入れ直す前に打ったもの
        target.address1 = address + target.address1;
        changed();
      }
      if (get() === target) $(`${side}-address1`).value = target.address1;
    }));
  });
  $(`${side}-zip`).addEventListener("input", async () => {
    const target = get();
    if (target === null) return;
    const zip = zipDigits(target.zip);
    if (zip.length < 7) return;
    await loadZip();
    if (zipDigits(target.zip) !== zip || target.address1 !== "" && target.address1 !== filled.get(target)) return;
    const address = addressOf(zip);
    if (address === target.address1) return;
    filled.set(target, target.address1 = address);
    if (get() === target) $(`${side}-address1`).value = address;
    changed();
  });
}
completeZip("to", () => chosen);
completeZip("from", () => book.sender);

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

// 選んだ書体で描き直す
async function applyFace(): Promise<void> {
  const { options } = book;
  try {
    await setFace(options.mincho);
  } finally {
    if (options === book.options) drawPreview();
  }
}

// path に PDF を書く
async function writePdf(path: string): Promise<boolean> {
  await setFace(book.options.mincho);
  const pages = printed(book).map(p => layout(p, book, measure));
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
$("import").addEventListener("click", () => void importCsv());
$("export").addEventListener("click", () => void exportCsv());
$("undo-import").addEventListener("click", () => void undoImport());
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
$("rows").addEventListener("click", (e: MouseEvent) => {
  const target = e.target as HTMLElement;
  if (target.classList.contains("box")) toggle(shown[Number((target.parentElement as HTMLElement).dataset.at)]);
});
$("rows").addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.ctrlKey || e.altKey) return;
  const at = chosen === null ? -1 : shown.indexOf(chosen);
  const to: Record<string, number> = { ArrowUp: Math.max(0, at - 1), ArrowDown: Math.min(shown.length - 1, at + 1), Home: 0, End: shown.length - 1 };
  if (e.key in to) {
    if (shown.length > 0) choose(shown[to[e.key]]);
  } else if (e.key === " " && at >= 0) {
    toggle(chosen as Person);
  } else if (e.key === "Delete") void remove();
  else return;
  e.preventDefault();
});
// Tab で移る先に、一覧と選んでいるタブを入れる
function moveFocus(by: number): void {
  const root = $(choosing() ? "file-veil" : importing() ? "import-veil" : "app");
  const stops = (Array.from(root.querySelectorAll("k-button, k-field, k-select, k-checkbox, k-list, #rows, #import-rows, .tab.on")) as (HTMLElement & { disabled?: boolean })[])
    .filter(e => e.offsetWidth > 0 && !e.disabled);
  const now = document.activeElement?.closest("#rows, #import-rows") ?? document.activeElement;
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
    else if (!choosing() && !importing()) moveTab(e.shiftKey ? -1 : 1);
  } else if (choosing()) {
    if (e.key !== "Escape") return;
    cancelFile();
  } else if (importing()) {
    if (e.key === "Escape") cancelImport();
    else if (e.key === "Enter" && !/^K-(BUTTON|CHECKBOX)$/.test(document.activeElement?.tagName ?? "")) acceptImport();
    else return;
  } else if (busy.count > 0 || !e.ctrlKey) return;
  else if (e.key.toLowerCase() === "n") add();
  else if (e.key.toLowerCase() === "o") void importCsv();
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
  imported = new Set();
  chosen = null;
  fillShared();
  void applyFace();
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
