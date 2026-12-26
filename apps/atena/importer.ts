// CSV の列ごとに読み込み先を選ぶ画面
import { newBook } from "./book.ts";
import { TARGETS, guess, hasTitles, planOf, read, type Plan, type Reading, type Target } from "./columns.ts";
import { drawCard, measure } from "./draw.ts";
import { layout } from "./layout.ts";
import { $, busy, make, t, type List } from "./ui.ts";

const CARD_WIDTH = 196;
const list = document.getElementById("import-to") as List;

let rows: string[][] = [];
let targets: Target[] = [];
let titled = false;
let plan: Plan;
let at = 0; // 例に出している行
let chosen: HTMLElement | null = null; // 読み込み先を選んでいる列
let readings: Reading[] = [];
let answer: ((readings: Reading[] | null) => void) | null = null;

const records = (): string[][] => (titled ? rows.slice(1) : rows);

function drawColumns(): void {
  targets = guess(rows, titled);
  const data = records();
  $("import-rows").replaceChildren(...targets.flatMap((_, i) => {
    if (!data.some(row => row[i])) return [];
    const line = make("div", "column");
    line.dataset.at = String(i);
    line.append(make("span", "", (titled && rows[0][i]) || t("column", { n: i + 1 })), make("span"), make("span"));
    return [line];
  }));
  select(lines()[0] ?? null);
}

const lines = (): HTMLElement[] => Array.from($("import-rows").children) as HTMLElement[];

function select(line: HTMLElement | null): void {
  chosen?.classList.remove("sel");
  chosen = line;
  line?.classList.add("sel");
  line?.scrollIntoView({ block: "nearest" });
  list.selected = line === null ? -1 : TARGETS.indexOf(targets[Number(line.dataset.at)]);
}

// 読み込み先が変わった
function update(): void {
  plan = planOf(targets, titled ? rows[0] : null);
  for (const line of lines()) {
    const target = targets[Number(line.dataset.at)];
    line.children[2].textContent = target === "" ? "" : t(`to_${target}`);
  }
  readings = records().map(row => read(row, plan)).filter(reading => reading !== null) as Reading[];
  $("import-count").textContent = t("importCount", { n: readings.length });
  $("import-ok").disabled = readings.length === 0;
  drawExample();
}

function drawExample(): void {
  const data = records();
  at = Math.max(0, Math.min(at, data.length - 1));
  for (const line of lines()) line.children[1].textContent = data[at][Number(line.dataset.at)] ?? "";
  const person = data.length > 0 ? read(data[at], plan)?.person ?? null : null;
  drawCard($("import-card") as unknown as HTMLCanvasElement, layout(person, newBook(), measure), CARD_WIDTH);
  $("import-at").textContent = `${data.length > 0 ? at + 1 : 0} / ${data.length}`;
  $("import-prev").disabled = at === 0;
  $("import-next").disabled = at >= data.length - 1;
}

// 取り消したら null
export function chooseColumns(table: string[][]): Promise<Reading[] | null> {
  return new Promise(resolve => {
    busy.count++;
    rows = table;
    titled = $("import-titled").checked = hasTitles(rows);
    at = 0;
    $("import-veil").className = "veil open";
    drawColumns();
    update();
    $("import-rows").focus();
    answer = result => {
      $("import-veil").className = "veil";
      answer = null;
      busy.count--;
      resolve(result);
    };
  });
}

export const importing = (): boolean => answer !== null;
export function acceptImport(): void {
  if (!$("import-ok").disabled) answer?.(readings);
}
export const cancelImport = (): void => answer?.(null);

function step(by: number): void {
  at += by;
  drawExample();
}

list.replaceChildren(...TARGETS.map(target => make("k-item", "", t(`to_${target || "none"}`))));
list.addEventListener("change", () => {
  if (chosen === null || list.selected < 0) return;
  targets[Number(chosen.dataset.at)] = TARGETS[list.selected];
  update();
});
$("import-rows").addEventListener("mousedown", (e: MouseEvent) => {
  const line = (e.target as HTMLElement).closest(".column") as HTMLElement | null;
  if (line) select(line);
});
$("import-rows").addEventListener("keydown", (e: KeyboardEvent) => {
  const all = lines();
  const now = chosen === null ? -1 : all.indexOf(chosen);
  const to: Record<string, number> = { ArrowUp: Math.max(0, now - 1), ArrowDown: Math.min(all.length - 1, now + 1), Home: 0, End: all.length - 1 };
  if (e.ctrlKey || e.altKey || !(e.key in to) || all.length === 0) return;
  select(all[to[e.key]]);
  e.preventDefault();
});
$("import-titled").addEventListener("change", () => {
  titled = $("import-titled").checked;
  drawColumns();
  update();
});
$("import-prev").addEventListener("click", () => step(-1));
$("import-next").addEventListener("click", () => step(1));
$("import-ok").addEventListener("click", acceptImport);
$("import-cancel").addEventListener("click", cancelImport);
$("import-x").addEventListener("click", cancelImport);
