// 色と、絞り込む値を選ぶパネル
import { book, refresh, view } from "./app.ts";
import { setFilter, sortBy } from "./actions.ts";
import { filterValues } from "./ops.ts";
import { closeMenu, make, showPanel, t, type Check, type Field } from "./ui.ts";

const LIMIT = 300; // 一度に並べる値の数

const BASES = ["#000000", "#7f8790", "#c00000", "#e8590c", "#f2b705", "#4c9a2a", "#128365", "#1375bf", "#2f4b9b", "#7841b4"];
const mix = (color: string, to: number, rate: number): string => `#${[1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - rate) + to * rate).toString(16).padStart(2, "0")).join("")}`;
const COLORS = [
  ["#ffffff", "#f2f2f2", "#d9d9d9", "#bfbfbf", "#a6a6a6", "#7f7f7f", "#595959", "#404040", "#262626", "#000000"],
  ...[0.8, 0.6, 0.3].map(rate => BASES.map(color => mix(color, 255, rate))),
  BASES,
  BASES.map(color => mix(color, 0, 0.35)),
];

export function pickColor(from: HTMLElement, none: string, now: string, pick: (color: string) => void): void {
  const box = from.getBoundingClientRect();
  const choose = (color: string) => (): void => {
    closeMenu();
    pick(color);
  };
  const clear = make("div", "none", none);
  clear.addEventListener("click", choose(""));
  const palette = make("div", "palette");
  for (const color of COLORS.flat()) {
    const swatch = make("div", color === now ? "swatch on" : "swatch");
    swatch.style.backgroundColor = color;
    swatch.addEventListener("click", choose(color));
    palette.append(swatch);
  }
  showPanel(box.left, box.bottom + 2, from.id, "colors", clear, palette);
  from.classList.add("open");
}

export function pickValues(c: number): void {
  const { sheet } = view;
  const { filter } = sheet;
  if (filter === null) return;
  const values = filterValues(book, sheet, filter, c);
  const old = filter.shown.get(c);
  const on = new Set(old ? values.filter(value => old.has(value)) : values);
  const row = (icon: string, text: string, off: boolean, run: () => void): HTMLElement => {
    const item = make("div", off ? "item off" : "item", text);
    if (icon) item.style.backgroundImage = `url(icons/${icon}.svg)`;
    item.addEventListener("click", () => {
      if (off) return;
      closeMenu();
      run();
    });
    return item;
  };
  const search = make("k-field", "") as Field;
  search.id = "choose-text";
  search.setAttribute("placeholder", t("search"));
  const list = make("div", "");
  list.id = "choose-list";
  const found = (): string[] => values.filter(value => value.toLowerCase().includes(search.value.toLowerCase()));

  const draw = (): void => {
    const some = found();
    const all = make("k-checkbox", "", t("selectAll")) as Check;
    all.checked = some.every(value => on.has(value));
    all.addEventListener("change", () => {
      for (const value of some) all.checked ? on.add(value) : on.delete(value);
      draw();
    });
    const nodes = [all, ...some.slice(0, LIMIT).map(value => {
      const check = make("k-checkbox", "", value === "" ? t("blank") : value.replace(/\s+/g, " ")) as Check;
      check.checked = on.has(value);
      check.addEventListener("change", () => {
        check.checked ? on.add(value) : on.delete(value);
        all.checked = some.every(value => on.has(value));
      });
      return check;
    })];
    if (some.length > LIMIT) nodes.push(make("div", "more", t("moreValues", { count: some.length - LIMIT })) as Check);
    list.replaceChildren(...nodes);
  };
  search.addEventListener("input", draw);
  const apply = (): void => {
    // 検索しているときは、見つかった中で選んだものだけにする
    const some = search.value === "" ? values : found();
    const shown = new Set(some.filter(value => on.has(value)));
    if (shown.size === 0) return;
    closeMenu();
    setFilter(c, shown.size === values.length ? null : shown);
  };
  search.addEventListener("submit", apply);
  const ok = make("k-button", "", t("ok")), cancel = make("k-button", "", t("cancel"));
  ok.id = "choose-ok";
  ok.addEventListener("click", apply);
  cancel.addEventListener("click", () => {
    closeMenu();
    refresh();
  });
  const buttons = make("div", "choose-buttons");
  buttons.append(ok, cancel);
  draw();
  const box = view.place({ r1: filter.r1, r2: filter.r1, c1: c, c2: c }), grid = view.el.getBoundingClientRect();
  showPanel(grid.left + box.x + box.w - 240, grid.top + box.y + box.h, "filter", "choose",
    row("up", t("sortUp"), false, () => void sortBy(false, c)), row("down", t("sortDown"), false, () => void sortBy(true, c)), row("", t("clearFilter"), old === undefined, () => setFilter(c, null)),
    make("div", "rule"), search, list, buttons);
}
