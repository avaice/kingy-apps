// 開く・名前を付けて保存
import { $, busy, closeMenu, make, message, os, t, type Entry, type Field, type List } from "./ui.ts";

const HOME = "documents"; // 初めて保存するときのフォルダ
const NAME_MAX = 32;

const veil = $("file-veil");
const list = $("file-list") as List;
const field = $("file-field") as Field;
let folder = "";
let entries: (Entry & { path: string })[] = [];
let answer: ((file: string | null) => void) | null = null;
let saving = false;
let extension = "";

const parent = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const join = (dir: string, name: string): string => (dir === "" ? name : `${dir}/${name}`);
const matches = (name: string): boolean => name.toLowerCase().endsWith(extension);

function enter(dir: string): boolean {
  const found = os.readDir(dir);
  if (found === null) return false;
  folder = dir;
  const key = (e: Entry): string => (e.dir ? "0" : "1") + e.name.toLowerCase();
  entries = found.filter(e => e.dir || matches(e.name)).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)).map(e => ({ ...e, path: join(dir, e.name) }));
  if (dir === "") entries.unshift(...os.drives().map(drive => ({ name: `${drive.label || t("usbDrive")} (${drive.path})`, dir: true, path: drive.path })));
  const names = dir.split("/").filter(Boolean);
  $("file-path").textContent = (names[0]?.endsWith(":") ? names : [t("userSpace"), ...names]).join("\\");
  $("file-up").className = dir === "" ? "tool off" : "tool";
  list.replaceChildren(...entries.map(e => make("k-item", "", e.dir ? `${e.name}/` : e.name)));
  list.selected = -1;
  return true;
}

// ext は ".mm" のような拡張子、path は開いているファイル、name はファイル名の案。選んだファイルか、取り消したら null
export function chooseFile(caption: string, save: boolean, ext: string, path: string | null, name = ""): Promise<string | null> {
  return new Promise(resolve => {
    closeMenu();
    busy.count++;
    saving = save;
    extension = ext;
    $("file-cap").textContent = caption;
    $("file-ok").textContent = t(save ? "saveButton" : "openButton");
    if (!enter(path !== null ? parent(path) : os.readDir(HOME) !== null || save && os.createDir(HOME) ? HOME : "")) enter("");
    field.value = name.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, " ").trim().slice(0, NAME_MAX - ext.length).replace(/[\ud800-\udbff]$|[ .]+$/g, "");
    veil.className = "veil open";
    field.focus();
    answer = file => {
      veil.className = "veil";
      answer = null;
      field.blur();
      resolve(file);
      if (--busy.count === 0) busy.closed();
    };
  });
}

function validName(name: string): boolean {
  return name.length > 0 && name.length <= NAME_MAX && !/[\u0000-\u001f\\/:*?"<>|]|^ |[ .]$/.test(name);
}

async function confirm(): Promise<void> {
  const typed = field.value.trim();
  if (typed === "") return;
  const hit = entries.find(e => e.name.toLowerCase() === typed.toLowerCase());
  if (hit?.dir) {
    enter(hit.path);
    field.value = "";
    return;
  }
  const name = matches(typed) ? typed : typed + extension;
  if (!saving) {
    const file = entries.find(e => !e.dir && e.name.toLowerCase() === name.toLowerCase());
    return file ? answer?.(file.path) : void await message(t("noFile"));
  }
  if (!validName(name)) return void await message(t("badName"));
  const target = join(folder, name);
  if (os.size(target) !== null && await message(t("overwrite", { name }), [{ label: t("ok"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return;
  answer?.(target);
}

export const choosing = (): boolean => answer !== null;
export const cancelFile = (): void => answer?.(null);

$("file-label").textContent = t("fileName");
$("file-cancel").textContent = t("cancel");
list.addEventListener("change", () => {
  const entry = entries[list.selected];
  if (entry && !entry.dir) field.value = entry.name;
});
list.addEventListener("open", () => {
  const entry = entries[list.selected];
  if (entry?.dir) enter(entry.path);
  else if (entry) {
    field.value = entry.name;
    void confirm();
  }
});
field.addEventListener("submit", () => void confirm());
$("file-ok").addEventListener("click", () => void confirm());
$("file-cancel").addEventListener("click", cancelFile);
$("file-x").addEventListener("click", cancelFile);
$("file-up").addEventListener("click", () => {
  if (folder !== "") enter(parent(folder));
});
