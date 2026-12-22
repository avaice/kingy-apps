// 開く・名前を付けて保存
import { $, busy, closeMenu, make, message, os, t, type Entry, type Field, type List } from "./ui.ts";

const HOME = "documents"; // 初めて保存するときのフォルダ
const NAME_MAX = 32;
const BOOKS = /\.(xlsx|xlsm|csv|tsv|txt)$/i;

const veil = $("file-veil");
const list = $("file-list") as List;
const field = $("file-field") as Field;
const kind = $("file-kind") as Field;
let folder = "";
let entries: (Entry & { path: string })[] = [];
let answer: ((file: string | null) => void) | null = null;
let saving = false;

export const parent = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
export const extension = (path: string): string => /\.([^.\/]*)$/.exec(path)?.[1].toLowerCase() ?? "";
const join = (dir: string, name: string): string => (dir === "" ? name : `${dir}/${name}`);

function enter(dir: string): boolean {
  const found = os.readDir(dir);
  if (found === null) return false;
  folder = dir;
  const key = (e: Entry): string => (e.dir ? "0" : "1") + e.name.toLowerCase();
  entries = found.filter(e => e.dir || BOOKS.test(e.name)).sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)).map(e => ({ ...e, path: join(dir, e.name) }));
  if (dir === "") entries.unshift(...os.drives().map(drive => ({ name: `${drive.label || t("usbDrive")} (${drive.path})`, dir: true, path: drive.path })));
  const names = dir.split("/").filter(Boolean);
  $("file-path").textContent = (names[0]?.endsWith(":") ? names : [t("userSpace"), ...names]).join("\\");
  $("file-up").className = dir === "" ? "tool off" : "tool";
  list.replaceChildren(...entries.map(e => make("k-item", "", e.dir ? `${e.name}/` : e.name)));
  list.selected = -1;
  return true;
}

// path は開いているファイル。選んだファイルか、取り消したら null
export function chooseFile(save: boolean, path: string | null): Promise<string | null> {
  return new Promise(resolve => {
    closeMenu();
    busy.count++;
    saving = save;
    $("file-cap").textContent = t(save ? "saveTitle" : "openTitle");
    $("file-ok").textContent = t(save ? "saveButton" : "openButton");
    $("file-type").style.display = save ? "" : "none";
    if (!enter(path !== null ? parent(path) : os.readDir(HOME) !== null || save && os.createDir(HOME) ? HOME : "")) enter("");
    kind.value = path !== null && ["csv", "tsv"].includes(extension(path)) ? extension(path) : "xlsx";
    field.value = save && path !== null ? baseName(path).replace(/\.(xlsm|txt)$/i, `.${kind.value}`) : "";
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
  if (!saving) {
    if (!hit) return void await message(t("noFile"));
    return answer?.(hit.path);
  }
  const name = ["xlsx", "csv", "tsv"].includes(extension(typed)) ? typed : `${typed}.${kind.value}`;
  if (!validName(name)) return void await message(t("badName"));
  const target = join(folder, name);
  if (os.size(target) !== null && await message(t("overwrite", { name }), [{ label: t("ok"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return;
  answer?.(target);
}

export function fileKey(key: string): void {
  if (key === "Escape") answer?.(null);
}
export const choosing = (): boolean => answer !== null;

$("file-label").textContent = t("fileName");
$("file-type-label").textContent = t("fileType");
$("file-cancel").textContent = t("cancel");
kind.replaceChildren(...["xlsx", "csv", "tsv"].map(value => {
  const option = make("option", "", t(`type_${value}`));
  option.setAttribute("value", value);
  return option;
}));
kind.addEventListener("change", () => {
  field.value = field.value.replace(/\.(xlsx|csv|tsv)$/i, `.${kind.value}`);
});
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
$("file-cancel").addEventListener("click", () => answer?.(null));
$("file-x").addEventListener("click", () => answer?.(null));
$("file-up").addEventListener("click", () => {
  if (folder !== "") enter(parent(folder));
});
