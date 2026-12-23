// 画面の部品と、Kingy の API
export type Vars = Record<string, string | number>;
export interface Entry { name: string; dir: boolean }
export interface Choice { label: string; value: string }
export interface Field extends HTMLElement { value: string }
export interface Select extends HTMLElement { value: string }
export interface List extends HTMLElement { selected: number }
export interface Check extends HTMLElement { checked: boolean }
export interface Progress extends HTMLElement { value: number; max: number }
export type MenuItem = { label: string; key?: string; off?: boolean; run: () => void } | "-";

declare const kingy: {
  t(key: string, vars?: Vars): string;
  readFile(path: string): string | null;
  readBytes(path: string, offset: number, length: number): Uint8Array | null;
  writeFile(path: string, data: string | Uint8Array): boolean;
  appendFile(path: string, data: Uint8Array): boolean;
  readDir(path: string): Entry[] | null;
  createDir(path: string): boolean;
  rename(from: string, to: string): boolean;
  remove(path: string): boolean;
  drives(): { path: string; label: string }[];
  size(path: string): number | null;
  system(): { storage: { used: number; total: number } | null };
  exit(): void;
  dialog(options: { title?: string; text?: string; icon?: string; field?: string; default?: number; buttons: Choice[] }): Promise<{ button: string; text: string }>;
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

export function icon(name: string): HTMLElement {
  const e = make("img", "icon");
  for (const [key, value] of Object.entries({ src: `icons/${name}-16.png`, width: "16", height: "16", alt: "" })) e.setAttribute(key, value);
  return e;
}

export function formatSize(bytes: number): string {
  const units = ["KB", "MB", "GB"];
  let n = bytes / 1024;
  let unit = 0;
  while (n >= 1000 && unit < units.length - 1) {
    n /= 1024;
    unit++;
  }
  return `${unit === 0 || n >= 100 ? Math.ceil(n) : n.toFixed(1)} ${units[unit]}`;
}

// ダイアログが開いているか
export const busy = { count: 0 };

async function hold<T>(run: () => Promise<T>): Promise<T> {
  closeMenu();
  busy.count++;
  try {
    return await run();
  } finally {
    busy.count--;
  }
}

// 長い名前は途中を省く
export const short = (name: string): string => (name.length > 40 ? `${name.slice(0, 24)}…${name.slice(-12)}` : name);

// ダイアログの文は折り返さないので、小さいウィンドウに収まる幅で改行する
const WIDTH = 60; // 半角の文字数
function wrap(line: string): string {
  const lines = [""];
  let used = 0;
  for (const word of line.match(/[!-~]+|[^!-~]/gu) ?? []) {
    const wide = /^[ -~]/.test(word) ? 1 : 2;
    if (used > 0 && used + Math.min(word.length * wide, WIDTH) > WIDTH) {
      lines.push("");
      used = 0;
      if (word === " ") continue;
    }
    for (const c of word) {
      if (used + wide > WIDTH) {
        lines.push("");
        used = 0;
      }
      lines[lines.length - 1] += c;
      used += wide;
    }
  }
  return lines.join("\n");
}

// buttons の最後は、閉じたときの答え（キャンセル）
export async function message(text: string, buttons: Choice[] = [{ label: t("ok"), value: "" }], first = 0): Promise<string> {
  return hold(async () => (await kingy.dialog({ title: t("title"), text: text.split("\n").map(wrap).join("\n"), icon: "warning", buttons, default: first })).button);
}

// 一行の入力。取り消したら null
export async function ask(title: string, text: string, field: string): Promise<string | null> {
  const answer = await hold(() => kingy.dialog({ title, text, field, buttons: [{ label: t("ok"), value: "ok" }, { label: t("cancel"), value: "" }] }));
  return answer.button === "ok" ? answer.text : null;
}

// ---- メニュー ----
const popup = $("popup");
const menu = { owner: "", items: [] as HTMLElement[], at: -1 };

export const menuOwner = (): string => menu.owner;

export function closeMenu(): void {
  popup.className = "";
  popup.replaceChildren();
  menu.owner = "";
  menu.items = [];
  menu.at = -1;
  for (const e of Array.from(document.querySelectorAll(".menu.open"))) e.classList.remove("open");
}

export function showMenu(x: number, y: number, entries: MenuItem[], owner: string): void {
  closeMenu();
  popup.replaceChildren(...entries.map((entry): HTMLElement => {
    if (entry === "-") return make("div", "rule");
    const item = make("div", `item${entry.off ? " off" : ""}`, entry.label);
    if (entry.key) item.append(make("kbd", "", entry.key));
    item.addEventListener("click", () => {
      if (entry.off) return;
      closeMenu();
      entry.run();
    });
    if (!entry.off) menu.items.push(item);
    return item;
  }));
  menu.owner = owner;
  popup.className = "open";
  popup.style.left = `${Math.max(0, Math.min(x, window.innerWidth - popup.offsetWidth))}px`;
  popup.style.top = `${Math.max(0, Math.min(y, window.innerHeight - popup.offsetHeight))}px`;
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
