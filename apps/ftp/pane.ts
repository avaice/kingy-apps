// ファイルの一覧（左が Kingy、右がサーバー）
import { $, formatSize, icon, make, t, type Field } from "./ui.ts";
import type { Item } from "./names.ts";

const ROW = 20;

export interface Hooks<T extends Item> {
  go(path: string): void; // パスの欄で Enter
  up(): void;
  open(item: T): void; // ダブルクリックか Enter
  menu(x: number, y: number): void;
  active(): void; // この一覧に操作が移った
  changed(): void; // 選択が変わった
  size?(item: T): number | null; // 大きさを、見えてから調べる
  drag(e: MouseEvent, items: T[]): void;
  icon(item: T): string;
}

export class Pane<T extends Item> {
  root: HTMLElement;
  path = "";
  items: T[] = [];
  #hooks: Hooks<T>;
  #field: Field;
  #head: HTMLElement;
  #scroll: HTMLElement;
  #rows: HTMLElement;
  #note: HTMLElement;
  #drawn: { row: HTMLElement; item: T; index: number }[] = [];
  #selected = new Set<T>();
  #cursor = -1;
  #anchor = -1;
  #click = { item: null as T | null, time: 0 };
  #time: boolean;

  constructor(id: string, time: boolean, hooks: Hooks<T>) {
    this.root = $(id);
    this.#hooks = hooks;
    this.#time = time;
    const where = make("div", "where");
    this.#field = make("k-field", "") as Field;
    this.#field.addEventListener("submit", () => hooks.go(this.#field.value.trim()));
    const up = make("div", "tool");
    up.append(icon("up"));
    up.setAttribute("title", t("up"));
    up.addEventListener("click", () => hooks.up());
    where.append(icon(id === "local" ? "user-space" : "server"), this.#field, up);
    const list = make("div", "list");
    const head = this.#head = make("div", "head");
    head.append(make("div", "c name", t("name")), make("div", "c size", t("size")));
    if (time) head.append(make("div", "c time", t("time")));
    this.#scroll = make("div", "scroll");
    this.#rows = make("div", "rows");
    this.#note = make("div", "note");
    this.#scroll.append(this.#rows);
    list.append(head, this.#scroll, this.#note);
    this.root.append(where, list);
    this.root.addEventListener("mousedown", () => hooks.active());
    this.#field.addEventListener("focus", () => hooks.active());
    this.#scroll.addEventListener("scroll", () => this.#draw());
    this.#scroll.addEventListener("mousedown", (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".row-file") || e.offsetX >= this.#scroll.clientWidth) return;
      this.#pick([]);
    });
    this.#scroll.addEventListener("contextmenu", (e: MouseEvent) => {
      e.preventDefault();
      hooks.menu(e.clientX, e.clientY);
    });
    window.addEventListener("resize", () => this.#draw());
  }

  get selected(): T[] {
    return this.items.filter(item => this.#selected.has(item));
  }

  // フォルダの中身を出す。keep なら、同じ名前のものを選んだままにする
  show(path: string, items: T[], keep: string[] = []): void {
    const same = path === this.path;
    const key = (item: Item): string => (item.dir ? "0" : "1") + item.name.toLowerCase();
    this.items = items.map(item => [key(item), item] as [string, T]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(pair => pair[1]);
    this.path = path;
    this.#field.value = path;
    this.#note.textContent = "";
    this.#rows.style.height = `${items.length * ROW}px`;
    if (!same) this.#scroll.scrollTop = 0;
    const names = new Set(keep);
    this.#selected = new Set(this.items.filter(item => names.has(item.name)));
    this.#cursor = this.#anchor = this.items.findIndex(item => this.#selected.has(item));
    if (this.#cursor >= 0) this.#reveal();
    this.#draw();
    this.#hooks.changed();
  }

  // 一覧の代わりに出す文
  empty(note: string): void {
    this.show("", []);
    this.#note.textContent = note;
  }

  // 書きかけのパスを、今のフォルダに戻す
  reset(): void {
    this.#field.value = this.path;
  }

  activate(on: boolean): void {
    this.root.classList.toggle("on", on);
  }

  selectAll(): void {
    this.#pick(this.items);
  }

  #pick(items: T[]): void {
    this.#selected = new Set(items);
    this.#mark();
    this.#hooks.changed();
  }

  #reveal(): void {
    const top = this.#cursor * ROW;
    const height = this.#scroll.clientHeight;
    if (top < this.#scroll.scrollTop) this.#scroll.scrollTop = top;
    else if (top + ROW > this.#scroll.scrollTop + height) this.#scroll.scrollTop = top + ROW - height;
  }

  #select(index: number, shift: boolean, ctrl: boolean): void {
    const item = this.items[index];
    if (!item) return;
    this.#cursor = index;
    if (shift && this.#anchor >= 0) {
      const [a, b] = this.#anchor < index ? [this.#anchor, index] : [index, this.#anchor];
      this.#pick([...(ctrl ? this.selected : []), ...this.items.slice(a, b + 1)]);
    } else {
      this.#anchor = index;
      const picked = this.#selected.has(item);
      this.#pick(!ctrl ? [item] : picked ? this.selected.filter(e => e !== item) : [...this.selected, item]);
    }
    this.#reveal();
  }

  // 選択を、出ている行に映す。行を作り直すと、押している途中の行が消えて contextmenu が届かない
  #mark(): void {
    for (const { row, item, index } of this.#drawn) {
      row.className = `row-file${this.#selected.has(item) ? " sel" : ""}${index === this.#cursor ? " cursor" : ""}`;
    }
  }

  // 見えている行だけを作る
  #draw(): void {
    const top = this.#scroll.scrollTop;
    this.#head.classList.toggle("bar", this.items.length * ROW > this.#scroll.clientHeight); // スクロールバーの分を空ける
    const first = Math.max(0, Math.floor(top / ROW));
    const last = Math.min(this.items.length, Math.ceil((top + this.#scroll.clientHeight) / ROW));
    this.#drawn = this.items.slice(first, last).map((item, i) => ({ row: this.#row(item, first + i), item, index: first + i }));
    this.#mark();
    this.#rows.replaceChildren(...this.#drawn.map(({ row }) => row));
  }

  #row(item: T, index: number): HTMLElement {
    const row = make("div", "row-file");
    row.style.top = `${index * ROW}px`;
    const name = make("div", "c name");
    name.append(icon(this.#hooks.icon(item)), make("span", "", item.name));
    if (item.size === null && !item.dir && this.#hooks.size) item.size = this.#hooks.size(item);
    row.append(name, make("div", "c size", item.size === null || item.dir ? "" : formatSize(item.size)));
    if (this.#time) row.append(make("div", "c time", item.time));
    row.addEventListener("mousedown", (e: MouseEvent) => this.#down(item, index, e));
    return row;
  }

  #down(item: T, index: number, e: MouseEvent): void {
    const picked = this.#selected.has(item);
    if (e.button === 2) {
      if (!picked) this.#select(index, false, false);
      return;
    }
    const now = Date.now();
    const again = this.#click.item === item && now - this.#click.time < 500 && !e.shiftKey && !e.ctrlKey;
    this.#click = again ? { item: null, time: 0 } : { item, time: now };
    if (again) {
      this.#select(index, false, false);
      this.#hooks.open(item);
      return;
    }
    // 選択中の行は、ドラッグしなかったときに、離してから選び直す
    if (picked && !e.shiftKey && !e.ctrlKey) {
      const { clientX, clientY } = e;
      document.addEventListener("mouseup", (up: MouseEvent) => {
        if (Math.abs(up.clientX - clientX) < 4 && Math.abs(up.clientY - clientY) < 4 && this.items[index] === item) this.#select(index, false, false);
      }, { once: true });
    } else {
      this.#select(index, e.shiftKey, e.ctrlKey);
    }
    this.#hooks.drag(e, this.selected);
  }

  // 使ったキーなら true
  key(e: KeyboardEvent): boolean {
    const page = Math.max(1, Math.floor(this.#scroll.clientHeight / ROW) - 1);
    const steps: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, PageUp: -page, PageDown: page, Home: -Infinity, End: Infinity };
    if (e.key in steps) {
      const at = this.#cursor < 0 && steps[e.key] > 0 && e.key !== "End" ? 0 : this.#cursor + steps[e.key];
      this.#select(Math.max(0, Math.min(this.items.length - 1, at)), e.shiftKey, false);
    } else if (e.key === "Enter") {
      const item = this.items[this.#cursor];
      if (item && this.#selected.has(item)) this.#hooks.open(item);
    } else if (e.key === "Backspace") {
      this.#hooks.up();
    } else return false;
    return true;
  }
}
