// 街の保存。appdata/town/ に、街ごとに 1 つのファイルを置く
import { parse, serialize, type Town } from "./town.ts";
import { os } from "./ui.ts";

const FOLDER = "appdata/town";
const EXT = ".town";
const NAME_MAX = 27; // 拡張子と合わせて 32 文字

export const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.town$/i, "");
const pathOf = (name: string): string => `${FOLDER}/${name}${EXT}`;
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);
const exists = (path: string): boolean => {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  return os.readDir(folderOf(path).replace(/\/$/, ""))?.some(e => e.name.toLowerCase() === name) ?? false;
};

export const validName = (name: string): boolean => name.length > 0 && name.length <= NAME_MAX && !/[\u0000-\u001f\\/:*?"<>|]|^ |[ .]$/.test(name);

// 同じ名前の街があれば、番号を付ける
export function freshPath(name: string): string {
  const taken = new Set(list().map(path => nameOf(path).toLowerCase()));
  let at = name;
  for (let n = 2; taken.has(at.toLowerCase()); n++) at = `${name.slice(0, NAME_MAX - 1 - String(n).length)} ${n}`;
  return pathOf(at);
}

export function list(): string[] {
  const names = (os.readDir(FOLDER) ?? []).filter(e => !e.dir && e.name.toLowerCase().endsWith(EXT)).map(e => e.name);
  return names.sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)).map(name => `${FOLDER}/${name}`);
}

let known: { path: string; text: string } | null = null; // 最後に読み書きした中身

export function load(path: string): Town | null {
  for (const file of [path, `${path}.bak`]) { // 書いている途中で電源が切れたら、.bak に残っている
    const text = os.readFile(file);
    const town = text === null ? null : parse(text);
    if (town) {
      known = { path, text: os.readFile(path) ?? "" };
      return town;
    }
  }
  return null;
}

function write(path: string, text: string): boolean {
  if (path.startsWith(FOLDER) && !os.readDir(FOLDER)) {
    os.createDir("appdata");
    if (!os.createDir(FOLDER)) return false;
  }
  if (!os.writeFile(`${path}.bak`, text) || !os.writeFile(path, text)) return false;
  os.remove(`${path}.bak`);
  return true;
}

// 保存した場所を返す。失敗したら null
export function save(town: Town, path: string): string | null {
  const text = serialize(town);
  let to = path;
  if (known?.path === path) {
    const now = os.readFile(path);
    if (now === text) return path;
    // 別のウィンドウが同じ街を進めていたら、上書きせずに別の街にする
    if (now !== null && now !== known.text) to = freshPath(nameOf(path));
  }
  if (!write(to, text)) return null;
  known = { path: to, text };
  return to;
}

export function remove(path: string): boolean {
  if (!os.remove(path)) return false;
  if (exists(`${path}.bak`)) os.remove(`${path}.bak`);
  return true;
}

// 新しい場所を返す。同じ名前があれば "exists"、失敗したら null
export function rename(town: Town, path: string, name: string): string | "exists" | null {
  const to = `${folderOf(path)}${name}${EXT}`;
  if (to === path) return path;
  if (to.toLowerCase() === path.toLowerCase()) { // 大文字と小文字だけの違いは、同じファイルとみなされるので、別の名前を経る
    const via = rename(town, path, `${name.slice(0, NAME_MAX - 1)}~`);
    return via === null || via === "exists" ? via : rename(town, via, name);
  }
  if (exists(to)) return "exists";
  if (save(town, to) === null) return null;
  remove(path);
  return to;
}

// ---- お題の星と、達成した記録。どの街でとったものも、1 つのファイルにまとめる ----
export interface Awards { stars: Record<string, number>; records: Record<string, number> }

const AWARDS = `${FOLDER}/awards.json`;
const awards: Awards = { stars: {}, records: {} };
let unsaved = false;

function merge(to: Record<string, number>, from: unknown): void {
  if (typeof from !== "object" || from === null) return;
  for (const [id, n] of Object.entries(from)) if (Number.isInteger(n) && n >= 0 && n <= 3) to[id] = Math.max(n, to[id] ?? 0);
}

// 別のウィンドウがとったものも合わせる
export function loadAwards(): Awards {
  for (const file of [`${AWARDS}.bak`, AWARDS]) {
    try {
      const data = JSON.parse(os.readFile(file) ?? "null") as Partial<Awards> | null;
      merge(awards.stars, data?.stars);
      merge(awards.records, data?.records);
    } catch { /* 書いている途中で電源が切れたファイル */ }
  }
  return awards;
}

export function addAwards(got: Partial<Awards>): void {
  merge(awards.stars, got.stars);
  merge(awards.records, got.records);
  unsaved = true;
}

// 書けなければ、次に呼ばれたときにまた書く
export function saveAwards(): void {
  if (unsaved) unsaved = !write(AWARDS, `${JSON.stringify(loadAwards(), null, 1)}\n`);
}
