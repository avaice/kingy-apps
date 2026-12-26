// PDF と CSV の保存先と、読み込む CSV を選ぶ
import { $, busy, make, message, os, t, type Entry, type List } from "./ui.ts";

const START = "documents"; // 最初に開くフォルダ
const NAME_MAX = 255;
const TABLES = /\.(csv|tsv|txt)$/i;

const list = document.getElementById("file-list") as List;
let folder = START;
let extension: string | null = null; // 保存するときの拡張子。読み込むなら null
let entries: (Entry & { path: string })[] = [];
let answer: ((file: string | null) => void) | null = null;

const parent = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const join = (dir: string, name: string): string => (dir === "" ? name : `${dir}/${name}`);
const matches = (name: string): boolean => (extension === null ? TABLES.test(name) : name.toLowerCase().endsWith(extension));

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

// name は保存する名前。null なら、読み込むファイルを選ぶ。取り消したら null
export function chooseFile(name: string | null): Promise<string | null> {
  return new Promise(resolve => {
    busy.count++;
    extension = name === null ? null : name.slice(name.lastIndexOf("."));
    $("file-title").textContent = t(extension === null ? "importTitle" : extension === ".csv" ? "exportTitle" : "saveTitle");
    $("file-ok").textContent = t(extension === null ? "openButton" : "saveButton");
    if (!enter(folder) && !(os.createDir(START) && enter(START))) enter("");
    $("file-field").value = name ?? "";
    $("file-veil").className = "veil open";
    $("file-field").focus();
    answer = file => {
      $("file-veil").className = "veil";
      answer = null;
      busy.count--;
      resolve(file);
    };
  });
}

function validName(name: string): boolean {
  return name.length <= NAME_MAX && !/[\u0000-\u001f\\/:*?"<>|]|^ |[ .]$/.test(name);
}

async function confirm(): Promise<void> {
  const typed = $("file-field").value.trim();
  if (typed === "") return;
  const hit = entries.find(e => (e.dir || extension === null) && e.name.toLowerCase() === typed.toLowerCase());
  if (hit?.dir) {
    enter(hit.path);
    $("file-field").value = "";
    return;
  }
  if (extension === null) return hit ? answer?.(hit.path) : void await message(t("noFile"));
  const name = matches(typed) ? typed : typed + extension;
  if (!validName(name)) return void await message(t("badName"));
  const target = join(folder, name);
  if (os.size(target) !== null && await message(t("overwrite", { name }), [{ label: t("ok"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return;
  answer?.(target);
}

export const choosing = (): boolean => answer !== null;
export const cancelFile = (): void => answer?.(null);

list.addEventListener("change", () => {
  const entry = entries[list.selected];
  if (entry && !entry.dir) $("file-field").value = entry.name;
});
list.addEventListener("open", () => {
  const entry = entries[list.selected];
  if (entry?.dir) enter(entry.path);
  else if (entry) {
    $("file-field").value = entry.name;
    void confirm();
  }
});
$("file-field").addEventListener("submit", () => void confirm());
$("file-ok").addEventListener("click", () => void confirm());
$("file-cancel").addEventListener("click", cancelFile);
$("file-x").addEventListener("click", cancelFile);
$("file-up").addEventListener("click", () => {
  if (folder !== "") enter(parent(folder));
});
