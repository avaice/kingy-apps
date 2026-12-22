// 画面の部品と、Kingy の API
export type Vars = Record<string, string | number>;
export interface Entry { name: string; dir: boolean }
export interface Choice { label: string; value: string }
export interface Field extends HTMLElement { value: string }
export interface List extends HTMLElement { selected: number }
export interface Check extends HTMLElement { checked: boolean }
export type MenuItem = { label: string; key?: string; off?: boolean; on?: boolean; run: () => void } | "-";

declare const kingy: {
  t(key: string, vars?: Vars): string;
  readBytes(path: string): Uint8Array | null;
  writeFile(path: string, data: Uint8Array): boolean;
  readDir(path: string): Entry[] | null;
  createDir(path: string): boolean;
  drives(): { path: string; label: string }[];
  size(path: string): number | null;
  language: string;
  argument: string | null;
  exit(): void;
  dialog(options: { title?: string; text?: string; icon?: string; field?: string; buttons: Choice[] }): Promise<{ button: string; text: string }>;
};
export const os = kingy;

export const t = (key: string, vars?: Vars): string => kingy.t(key, vars);

export function $(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

export function make(tag: string, cls: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ダイアログが開いているか、読み書きの途中。closed は閉じたあとに呼ばれる
export const busy = { count: 0, closed: (): void => {} };

export async function hold<T>(run: () => Promise<T>): Promise<T> {
  closeMenu();
  busy.count++;
  try {
    return await run();
  } finally {
    if (--busy.count === 0) busy.closed();
  }
}

// buttons の最後は、閉じたときの答え（キャンセル）
export async function message(text: string, buttons: Choice[] = [{ label: t("ok"), value: "" }]): Promise<string> {
  return hold(async () => (await kingy.dialog({ title: t("title"), text, icon: "warning", buttons })).button);
}

// 一行の入力。取り消したら null
export async function ask(title: string, text: string, field: string): Promise<string | null> {
  const answer = await hold(() => kingy.dialog({ title: title.replace("...", ""), text, field, buttons: [{ label: t("ok"), value: "ok" }, { label: t("cancel"), value: "" }] }));
  return answer.button === "ok" ? answer.text : null;
}

// ---- メニュー ----
const popup = $("popup");
export const menu = { owner: "", items: [] as HTMLElement[], at: -1 };

export function closeMenu(): void {
  popup.className = "";
  popup.replaceChildren();
  menu.owner = "";
  menu.items = [];
  menu.at = -1;
  for (const e of Array.from(document.querySelectorAll(".menu.open, .drop.open"))) e.classList.remove("open");
}

function open(x: number, y: number, owner: string): void {
  menu.owner = owner;
  popup.classList.add("open");
  popup.style.left = `${Math.max(0, Math.min(x, window.innerWidth - popup.offsetWidth))}px`;
  popup.style.top = `${Math.max(0, Math.min(y, window.innerHeight - popup.offsetHeight))}px`;
}

export function showMenu(x: number, y: number, entries: MenuItem[], owner: string): void {
  closeMenu();
  popup.replaceChildren(...entries.map((entry): HTMLElement => {
    if (entry === "-") return make("div", "rule");
    const item = make("div", `item${entry.off ? " off" : ""}${entry.on ? " on" : ""}`, entry.label);
    if (entry.key) item.append(make("kbd", "", entry.key));
    item.addEventListener("click", () => {
      if (entry.off) return;
      closeMenu();
      entry.run();
    });
    if (!entry.off) menu.items.push(item);
    return item;
  }));
  open(x, y, owner);
}

// メニューと同じ所に、別の中身を出す
export function showPanel(x: number, y: number, owner: string, cls: string, ...nodes: HTMLElement[]): void {
  closeMenu();
  popup.className = cls;
  popup.replaceChildren(...nodes);
  open(x, y, owner);
}

// 開いているメニューのキー操作。使ったキーなら true
export function menuKey(key: string): boolean {
  if (menu.owner === "") return false;
  if (key === "Escape") {
    closeMenu();
    return true;
  }
  if (menu.items.length === 0) return false;
  if (key === "ArrowDown" || key === "ArrowUp") {
    menu.items[menu.at]?.classList.remove("at");
    const n = menu.items.length;
    menu.at = key === "ArrowDown" ? (menu.at + 1) % n : (menu.at <= 0 ? n : menu.at) - 1;
    menu.items[menu.at].classList.add("at");
  } else if (key === "Enter") menu.items[menu.at]?.click();
  else return false;
  return true;
}

document.addEventListener("mousedown", (e: MouseEvent) => {
  if (menu.owner !== "" && !popup.contains(e.target as Node)) closeMenu();
});
