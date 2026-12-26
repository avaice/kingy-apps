// 住所録と設定を、appdata/atena/book.json に保存する
import { os } from "./ui.ts";

export const JOINTS = 3; // 連名の人数
export const HONORS = ["様", "御中", "先生", "殿", ""];

export interface Joint { name: string; honor: string } // 姓が違うときは「姓 名」
interface Party { zip: string; address1: string; address2: string; company: string; family: string; given: string }
export interface Person extends Party { dept: string; post: string; honor: string; joints: Joint[]; print: boolean }
export interface Sender extends Party { joints: string[]; print: boolean }
export interface Options { mincho: boolean; kanji: boolean; size: number; right: number; down: number; zipRight: number; zipDown: number } // 大きさは %、位置は mm
export interface Book { people: Person[]; sender: Sender; options: Options }

export const HOME = "appdata/atena";
const FILE = `${HOME}/book.json`;
const PART = `${HOME}/book.part`; // 書き終えてから、FILE と置き換える
const OFFSET_MAX = 30;
const SIZES = [50, 150];

const party = (): Party => ({ zip: "", address1: "", address2: "", company: "", family: "", given: "" });
export const newPerson = (): Person => ({ ...party(), dept: "", post: "", honor: HONORS[0], joints: Array.from({ length: JOINTS }, () => ({ name: "", honor: HONORS[0] })), print: true });
export const newBook = (): Book => ({
  people: [], sender: { ...party(), joints: Array(JOINTS).fill(""), print: true },
  options: { mincho: false, kanji: true, size: 100, right: 0, down: 0, zipRight: 0, zipDown: 0 },
});

export const fullName = (p: Party): string => [p.family, p.given].map(name => name.trim()).filter(Boolean).join(" ");

const digit = (c: string): string => String.fromCharCode(c.charCodeAt(0) - 0xfee0);
export const narrow = (text: string): string => text.replace(/[０-９]/g, digit);
export const zipDigits = (text: string): string => narrow(text).replace(/\D/g, "").slice(0, 7);

function parseNumber(text: string): number | null {
  const typed = narrow(text).replace(/[－−ー]/g, "-").replace(/．/g, ".").trim();
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(typed) ? Number(typed) : null;
}

// 入力された mm。使えなければ null
export function parseOffset(text: string): number | null {
  const value = text.trim() === "" ? 0 : parseNumber(text);
  return value !== null && Math.abs(value) <= OFFSET_MAX ? value : null;
}

// 入力された %。使えなければ null
export function parseSize(text: string): number | null {
  const value = parseNumber(text);
  return value !== null && value >= SIZES[0] && value <= SIZES[1] ? value : null;
}

const written = (p: Party, more: string[]): boolean => zipDigits(p.zip) + [p.address1, p.address2, p.company, p.family, p.given, ...more].join("").trim() !== "";

export const isBlank = (p: Person): boolean => !written(p, [p.dept, ...p.joints.map(joint => joint.name)]);

// 印刷する宛先。何も書かれないはがきになるものは除く
export function printed({ people, sender }: Book): Person[] {
  const signed = sender.print && written(sender, sender.joints);
  return people.filter(p => p.print && (signed || !isBlank(p)));
}

// 形が合わなければ例外。知らない項目は捨てる
function fit<T>(value: unknown, model: T): T {
  if (Array.isArray(model)) {
    if (!Array.isArray(value)) throw new Error("format");
    return model.map((item, i) => (value[i] === undefined ? item : fit(value[i], item))) as T;
  }
  if (typeof model === "object" && model !== null) {
    if (typeof value !== "object" || value === null) throw new Error("format");
    const from = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries(model).map(([key, item]) => [key, from[key] === undefined ? item : fit(from[key], item)])) as T;
  }
  if (typeof value !== typeof model) throw new Error("format");
  return value as T;
}

let last: string | null = null; // 最後に読み書きした中身

// ほかのウィンドウが書き換えたか
export const outdated = (): boolean => os.readFile(FILE) !== last;

// 読めなければ null
export function load(): Book | null {
  const text = os.readFile(FILE);
  if (text === null) {
    if (os.size(FILE) !== null) return null;
    last = null;
    return newBook();
  }
  try {
    const { people, ...rest } = JSON.parse(text);
    if (!Array.isArray(people)) return null;
    const { sender, options } = fit(rest, newBook());
    const book = { people: people.map(person => fit(person, newPerson())), sender, options };
    last = text;
    return book;
  } catch {
    return null;
  }
}

export function makeHome(): boolean {
  return os.readDir(HOME) !== null || os.createDir(HOME);
}

export function save(book: Book): boolean {
  const text = JSON.stringify(book);
  if (!makeHome() || !os.writeFile(PART, text) || !os.rename(PART, FILE)) return false;
  last = text;
  return true;
}
