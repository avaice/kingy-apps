// 画面の部品と、Kingy の API
export type Vars = Record<string, string | number>;
export interface Entry { name: string; dir: boolean }
export interface Choice { label: string; value: string }
export interface Control extends HTMLElement { value: string; checked: boolean; disabled: boolean }
export interface List extends HTMLElement { selected: number }

declare const kingy: {
  t(key: string, vars?: Vars): string;
  readFile(path: string): string | null;
  readBytes(path: string): Uint8Array | null;
  writeFile(path: string, data: string | Uint8Array): boolean;
  readDir(path: string): Entry[] | null;
  createDir(path: string): boolean;
  rename(from: string, to: string): boolean;
  drives(): { path: string; label: string }[];
  size(path: string): number | null;
  revision(): string;
  launch(app: string, argument?: string): boolean;
  exit(): void;
  dialog(options: { title?: string; text?: string; icon?: string; buttons: Choice[] }): Promise<{ button: string; text: string }>;
};
export const os = kingy;

export const t = (key: string, vars?: Vars): string => kingy.t(key, vars);
export const $ = (id: string): Control => document.getElementById(id) as Control;

export function make(tag: string, cls = "", text = ""): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

// ダイアログが開いているか
export const busy = { count: 0 };

// buttons の最後は、閉じたときの答え（キャンセル）
export async function message(text: string, buttons: Choice[] = [{ label: t("ok"), value: "" }]): Promise<string> {
  busy.count++;
  try {
    return (await kingy.dialog({ title: t("title"), text, icon: "warning", buttons })).button;
  } finally {
    busy.count--;
  }
}
