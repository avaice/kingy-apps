// Kingy のファイル。パスは "" がユーザー領域、"usb1:" が USB メモリの一番上
import { os, t } from "./ui.ts";
import type { Item } from "./names.ts";

export const NAME_MAX = 255; // kernel/src/fat32.rs の NAME_LEN
const PATH_MAX = 1024; // UTF-8 のバイト数（kernel/src/syscall.rs の MAX_PATH）
export const FILE_MAX = 0xffffffff; // FAT32

export interface LocalItem extends Item { path: string }

export const joinLocal = (dir: string, name: string): string => (dir === "" ? name : `${dir}/${name}`);
export const parentLocal = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const baseLocal = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

// 読めなければ null。大きさは、見える分だけ後で調べる
export function listLocal(dir: string): LocalItem[] | null {
  const found = os.readDir(dir);
  if (found === null) return null;
  const items = found.map(e => ({ name: e.name, dir: e.dir, link: false, size: null, time: "", path: joinLocal(dir, e.name) }));
  if (dir !== "") return items;
  return [...os.drives().map(d => ({ name: `${d.label || t("usbDrive")} (${d.path})`, dir: true, link: false, size: null, time: "", path: d.path })), ...items];
}

// カーネルが受け付ける文字だけにする（fat32.rs の valid_name）
function clean(name: string): string {
  return name.replace(/[\x00-\x1f\x7f"*/:<>?\\|]/g, "_").replace(/^ +|[ .]+$/g, "") || "_";
}

export const validLocal = (name: string): boolean => name.length <= NAME_MAX && clean(name) === name;

// 保存するときの名前。使えない文字は _ にし、長ければ拡張子を残して縮める。n は、縮めた名前が重なったときの番号
export function localName(name: string, n = 1): string {
  const whole = clean(name);
  if (whole.length <= NAME_MAX && n === 1) return whole;
  const dot = whole.lastIndexOf(".");
  const end = (n > 1 ? ` ${n}` : "") + (dot > 0 && whole.length - dot <= 16 ? whole.slice(dot) : "");
  let base = "";
  for (const c of dot > 0 && end.includes(".") ? whole.slice(0, dot) : whole) {
    if (base.length + c.length + end.length > NAME_MAX) break;
    base += c;
  }
  return clean(base + end);
}

export const tooLong = (path: string): boolean => new TextEncoder().encode(path).length > PATH_MAX;

export function freeSpace(path: string): number | null {
  const storage = path.includes(":") ? null : os.system().storage;
  return storage ? (storage.total - storage.used) * 1024 : null;
}

export function removeLocal(path: string, dir: boolean): boolean {
  if (dir) for (const e of os.readDir(path) ?? []) if (!removeLocal(joinLocal(path, e.name), e.dir)) return false;
  return os.remove(path);
}
