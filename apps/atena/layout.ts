// 宛名面の字の並び。長さは mm、位置ははがきの左上から
import { zipDigits, type Book, type Options, type Person, type Sender } from "./book.ts";

export const WIDTH = 100;
export const HEIGHT = 148;

// 字の向き。canvas の変形（a, b, c, d）
export const FORMS = {
  upright: [1, 0, 0, 1],
  transposed: [0, 1, 1, 0], // 縦と横を入れ替える（ー など）
  turned: [0, 1, -1, 0], // 右に 90 度回す（英単語など）
};
export type Form = keyof typeof FORMS;

export interface Glyph { text: string; x: number; y: number; size: number; form: Form } // x・y は字の枠の中心
interface Cell { text: string; form: Form; advance: number; dx: number; dy: number; scale: number } // 長さは字の大きさに対する比

// 横幅（字の大きさに対する比）を返す
export type Measure = (text: string) => number;

// 郵便番号の枠（JIS S 5506）。左上から [x, y, 幅, 高さ]
const ZIP_STEPS = [0, 7, 14, 21.6, 28.4, 35.2, 42];
export const ZIP_FRAMES = ZIP_STEPS.map(step => [44.3 + step, 12, 5.7, 8]);
// 差出人の枠は規格がない。年賀はがきに合わせる
const FROM_ZIP_STEPS = [0, 4, 8, 13, 17, 21, 25];
export const FROM_ZIP_FRAMES = FROM_ZIP_STEPS.map(step => [5.4 + step, 123.3, 4, 6.5]);
const ZIP_SIZE = 6.4;
const FROM_ZIP_SIZE = 4.4;

const ADDRESS = { right: 86, top: 28, bottom: 136, size: 5 };
const ORG = { top: 34, bottom: 136, size: 4.4 };
const NAME = { x: 50, top: 42, bottom: 128, sizes: [9.5, 8.6, 7.6, 6.6], length: 72 };
const POST = { top: 34, size: 4.2 };
const FROM = { x: 19, width: 26, top: 58, bottom: 117, address: 3, company: 3.2, name: 4.4, length: 34 };
const GAP = 0.4; // 姓と名の間
const HONOR_GAP = 0.6;
const LOOSE = 0.4; // 短い名前の字間を広げる上限

const VERTICAL: Record<string, string> = {
  "（": "︵", "）": "︶", "(": "︵", ")": "︶", "「": "﹁", "」": "﹂", "『": "﹃", "』": "﹄", "【": "︻", "】": "︼", "〔": "︹", "〕": "︺",
  "［": "﹇", "］": "﹈", "[": "﹇", "]": "﹈", "｛": "︷", "｝": "︸", "《": "︽", "》": "︾", "〈": "︿", "〉": "﹀", "、": "︑", "。": "︒", "，": "︐", "…": "︙", "‥": "︰",
};
const TRANSPOSED = "ー〜～：＝‐‑–—―−－-~=:";
const SMALL = "ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ";
const KANJI = "〇一二三四五六七八九";
// 番地をつなぐ線。長音は、数字の間だけ（「タワー3号」の長音は変えない）
const HYPHENS = /(?<=\d)[-－−‐‑–—―]|[-－−‐‑–—―](?=\d)|(?<=\d)ー(?=\d)/g;

const cell = (text: string, form: Form = "upright", advance = 1, scale = 1, dx = 0, dy = 0): Cell => ({ text, form, advance, scale, dx, dy });

function word(text: string, measure: Measure): Cell[] {
  return Array.from(text).map(c => cell(c, "turned", measure(c)));
}

// 縦書きの 1 行。kanji なら、数字を漢数字にする
export function line(text: string, kanji: boolean, measure: Measure): Cell[] {
  const plain = text.trim()
    .replace(/[\u{fe00}-\u{fe0f}\u{e0100}-\u{e01ef}]/gu, "") // 異体字の指定。内蔵のフォントに字がない
    .replace(/[！-～]/g, c => ("（），：＝［］｛｝～－".includes(c) ? c : String.fromCharCode(c.charCodeAt(0) - 0xfee0)))
    .replace(HYPHENS, "−")
    .replace(/\s+/g, " ");
  const out: Cell[] = [];
  for (const part of plain.match(/\d+|[A-Za-z][A-Za-z.,'&-]*(?: [A-Za-z][A-Za-z.,'&-]*)*|[^]/gu) ?? []) {
    if (/^\d/.test(part)) {
      if (kanji) out.push(...Array.from(part).map(c => cell(KANJI[Number(c)])));
      else if (part.length === 2) out.push(cell(part, "upright", 1, 0.85));
      else out.push(...Array.from(part).map(c => cell(c, "upright", 0.9)));
    } else if (/[a-z]/.test(part) && part.length > 1) out.push(...word(part, measure));
    else if (/^[A-Z]/.test(part)) out.push(...Array.from(part).map(c => (c === " " ? cell("", "upright", 0.4) : cell(c, "upright", 0.95))));
    else if (part === " ") out.push(cell("", "upright", 0.5));
    else if (part === "−") out.push(cell(part, "transposed", 0.7));
    else if (VERTICAL[part]) out.push(cell(VERTICAL[part]));
    else if (TRANSPOSED.includes(part)) out.push(cell(part, "transposed"));
    else if (SMALL.includes(part)) out.push(cell(part, "upright", 1, 1, 0.1, -0.11));
    else out.push(cell(part));
  }
  return out;
}

const long = (cells: Cell[]): number => cells.reduce((sum, c) => sum + c.advance, 0);

function put(cells: Cell[], x: number, top: number, size: number, gap = 0): Glyph[] {
  const out: Glyph[] = [];
  let at = top;
  for (const c of cells) {
    if (c.text !== "") out.push({ text: c.text, x: x + c.dx * size, y: at + (c.advance / 2 + c.dy) * size, size: size * c.scale, form: c.form });
    at += (c.advance + gap) * size;
  }
  return out;
}

const latin = (cells: Cell[]): boolean => cells.some(c => c.form === "turned"); // 英単語の字間は広げない

// length（字の大きさに対する比）に広げて置く。1 文字なら中央
function spread(cells: Cell[], x: number, top: number, size: number, length: number, gap: number): Glyph[] {
  if (latin(cells)) return put(cells, x, top, size);
  const spare = length - long(cells);
  if (cells.length === 1) return put(cells, x, top + (spare / 2) * size, size);
  return put(cells, x, top, size, cells.length > 1 ? Math.max(spare / (cells.length - 1), 0) : gap);
}

interface Name { family: string; given: string; honor: string }

function jointName(text: string, honor: string): Name {
  const [first, ...rest] = text.trim().split(/\s+/);
  return rest.length > 0 ? { family: first, given: rest.join(" "), honor } : { family: "", given: first, honor };
}

// 名前を右から並べる。姓・名・敬称の頭をそろえ、1 文字違う名は長いほうに広げる
function names(list: Name[], measure: Measure, box: { x: number; pitch: number; top: number; bottom: number; size: number; length: number; end: boolean }): Glyph[] {
  const rows = list.map(name => ({ family: line(name.family, false, measure), given: line(name.given, false, measure), honor: line(name.honor, false, measure) }));
  const most = (key: "family" | "given" | "honor"): number => Math.max(...rows.map(row => long(row[key])));
  const count = (key: "family" | "given" | "honor"): number => Math.max(0, Math.max(...rows.map(row => row[key].length)) - 1);
  const [family, given, honor] = [most("family"), most("given"), most("honor")];
  const between = family > 0 && given > 0 ? GAP : 0;
  const before = honor > 0 ? HONOR_GAP : 0;
  const total = family + between + given + before + honor;
  const size = Math.min(box.size, (box.bottom - box.top) / total);
  const loose = rows.some(row => latin(row.family) || latin(row.given)) ? 0 : LOOSE;
  const gaps = count("family") + count("given") + (family > 0 && given > 0 ? 1 : 0) + (honor > 0 ? 1 : 0);
  const gap = gaps === 0 ? 0 : Math.max(0, Math.min(loose, (box.length / size - total) / gaps));
  const familyLength = family + count("family") * gap;
  const givenAt = familyLength + (between > 0 ? between + gap : 0);
  const givenLength = given + count("given") * gap;
  const honorAt = givenAt + givenLength + (before > 0 ? before + gap : 0);
  const top = box.end ? box.bottom - (honorAt + honor) * size : box.top;
  return rows.flatMap((row, i) => {
    const x = box.x - i * box.pitch;
    return [
      ...spread(row.family, x, top, size, familyLength, gap),
      ...spread(row.given, x, top + givenAt * size, size, givenLength, gap),
      ...put(row.honor, x, top + honorAt * size, size),
    ];
  });
}

const zip = (text: string, frames: number[][], size: number): Glyph[] =>
  Array.from(zipDigits(text)).map((c, i) => ({ text: c, x: frames[i][0] + frames[i][2] / 2, y: frames[i][1] + frames[i][3] / 2, size, form: "upright" }));

function recipient(p: Person, kanji: boolean, measure: Measure): Glyph[] {
  const out = zip(p.zip, ZIP_FRAMES, ZIP_SIZE);

  const addresses = [p.address1, p.address2].map(text => line(text, kanji, measure)).filter(cells => cells.length > 0);
  const size = Math.min(ADDRESS.size, ...addresses.map((cells, i) => (ADDRESS.bottom - ADDRESS.top) / (long(cells) + i)));
  addresses.forEach((cells, i) => out.push(...put(cells, ADDRESS.right - i * size * 1.35, ADDRESS.top + i * size, size)));

  // 名前がなければ、会社か部署を大きく書く
  const orgs = [p.company, p.dept].filter(text => text.trim() !== "");
  const list: Name[] = [];
  const given = p.family.trim() !== "" || p.given.trim() !== "";
  if (given) list.push({ family: p.family, given: p.given, honor: p.honor });
  list.push(...p.joints.filter(joint => joint.name.trim() !== "").map(joint => jointName(joint.name, joint.honor)));
  if (list.length === 0 && orgs.length > 0) list.push({ family: orgs.pop() as string, given: "", honor: p.honor });

  const lines = orgs.map(text => line(text, false, measure));
  const orgSize = Math.min(ORG.size, ...lines.map((cells, i) => (ORG.bottom - ORG.top) / (long(cells) + i)));
  let edge = ADDRESS.right - Math.max(0, addresses.length - 1) * size * 1.35 - size / 2; // 使った所の左端
  lines.forEach((cells, i) => {
    const x = edge - orgSize * 0.8;
    out.push(...put(cells, x, ORG.top + i * orgSize, orgSize));
    edge = x - orgSize / 2;
  });
  if (list.length === 0) return out;

  let top = NAME.top;
  const nameSize = NAME.sizes[list.length - 1];
  const pitch = nameSize * 1.2;
  const x = Math.min(NAME.x + ((list.length - 1) * pitch) / 2, edge - nameSize * 0.7);
  const post = given ? line(p.post, false, measure) : [];
  if (post.length > 0) {
    const postSize = Math.min(POST.size, 40 / long(post));
    out.push(...put(post, x, POST.top, postSize));
    top = Math.max(top, POST.top + (long(post) + 0.6) * postSize);
  }
  out.push(...names(list, measure, { x, pitch, top, bottom: NAME.bottom, size: nameSize, length: NAME.length, end: false }));
  return out;
}

function sender(p: Sender, options: Options, measure: Measure): Glyph[] {
  const out = zip(p.zip, FROM_ZIP_FRAMES, FROM_ZIP_SIZE).map(g => ({ ...g, x: g.x + options.zipRight, y: g.y + options.zipDown }));
  const list: Name[] = [];
  if (p.family.trim() !== "" || p.given.trim() !== "") list.push({ family: p.family, given: p.given, honor: "" });
  list.push(...p.joints.filter(name => name.trim() !== "").map(name => jointName(name, "")));

  const columns = [
    ...[p.address1, p.address2].map(text => ({ cells: line(text, options.kanji, measure), size: FROM.address })),
    { cells: line(p.company, false, measure), size: FROM.company },
  ].filter(({ cells }) => cells.length > 0);
  const widths = [...columns.map(({ size }) => size * 1.35), ...list.map(() => FROM.name * 1.25)];
  const total = widths.reduce((sum, width) => sum + width, 0);
  const shrink = Math.min(1, FROM.width / total);
  let right = FROM.x + (total * shrink) / 2;
  for (const { cells, size } of columns) {
    const width = size * 1.35 * shrink;
    const fitted = Math.min(size * shrink, (FROM.bottom - FROM.top) / long(cells));
    out.push(...put(cells, right - width / 2, FROM.bottom - long(cells) * fitted, fitted)); // 下をそろえる
    right -= width;
  }
  if (list.length > 0) {
    const pitch = FROM.name * 1.25 * shrink;
    out.push(...names(list, measure, { x: right - pitch / 2, pitch, top: FROM.top, bottom: FROM.bottom, size: FROM.name * shrink, length: FROM.length, end: true }));
  }
  return out;
}

export function layout(person: Person | null, book: Book, measure: Measure): Glyph[] {
  const { options } = book;
  const out = [
    ...(person === null ? [] : recipient(person, options.kanji, measure)),
    ...(book.sender.print ? sender(book.sender, options, measure) : []),
  ];
  // 大きさは、はがきの中心から変える
  const scale = options.size / 100;
  const from = (value: number, middle: number): number => middle + (value - middle) * scale;
  return out.map(g => ({ ...g, x: from(g.x, WIDTH / 2) + options.right, y: from(g.y, HEIGHT / 2) + options.down, size: g.size * scale }));
}
