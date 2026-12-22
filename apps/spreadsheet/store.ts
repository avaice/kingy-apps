// ブックを開く・保存する
import { BASE, Book, Sheet, type Style } from "./book.ts";
import { book, editor, engine, reset, view } from "./app.ts";
import { decodeText, encodeText, readCsv, separatorOf, writeCsv, type Encoding } from "./csv.ts";
import { baseName, chooseFile, extension } from "./files.ts";
import { fitCols, fitted } from "./ops.ts";
import { address, quoteSheet } from "./refs.ts";
import { hold, message, os, t } from "./ui.ts";
import { LockedFile, readXlsx, writeXlsx, type Loss } from "./xlsx.ts";

const TEXTS = ["csv", "tsv", "txt"];

export const file = { path: null as string | null, busy: "" };
let saved = 0;
let losses = new Set<Loss>();
let source: { encoding: Encoding; separator: string; newline: string } | null = null; // 開いた CSV の形
let agreed = false; // 失われるものがあっても、この形で保存すると決めた
let redraw = (): void => {};
export const watch = (run: () => void): void => {
  redraw = run;
};

export const dirty = (): boolean => book.state !== saved;
export const title = (): string => (file.path === null ? t("untitled") : baseName(file.path));

let last = 0;
async function tick(): Promise<void> {
  if (Date.now() - last < 40) return;
  await new Promise(resolve => setTimeout(resolve, 0));
  last = Date.now();
}

// 長くかかる処理の間、状態を表示する
async function during<T>(text: string, run: () => Promise<T>): Promise<T> {
  file.busy = text;
  redraw();
  last = 0;
  try {
    return await hold(async () => {
      await tick();
      return run();
    });
  } finally {
    file.busy = "";
    redraw();
  }
}

async function start(path: string | null, sheets: Sheet[], styles: Style[], names: Map<string, string>, active: number, calculated: boolean): Promise<void> {
  editor.cancel();
  book.load(sheets, styles, names);
  await engine.load(calculated, tick);
  for (const sheet of sheets) sheet.heights = fitted(book, sheet, 0, sheet.extent.r) ?? sheet.heights;
  file.path = path;
  saved = book.state;
  agreed = false;
  reset(sheets[active]?.hidden === false ? sheets[active] : sheets.find(sheet => !sheet.hidden) ?? sheets[0]);
}

export async function blank(): Promise<void> {
  losses = new Set();
  source = null;
  await start(null, [new Sheet("Sheet1")], [BASE], new Map(), 0, false);
}

// 計算できない数式があれば知らせる
async function warn(): Promise<void> {
  const { stale } = engine;
  if (stale.length === 0) return;
  const cells = stale.slice(0, 5).map(({ sheet, r, c }) => `${quoteSheet(sheet.name)}!${address(r, c)}`);
  if (stale.length > 5) cells.push(t("others", { count: stale.length - 5 }));
  await message(t("stale", { list: cells.join(t("comma")) }));
}

export async function load(path: string): Promise<boolean> {
  const done = await during(t("loading"), async () => {
    let problem = "loadFailed";
    try {
      const bytes = os.readBytes(path);
      if (bytes === null) throw new Error("unreadable");
      if (TEXTS.includes(extension(path))) {
        const { text, encoding } = decodeText(bytes);
        const separator = extension(path) === "tsv" ? "\t" : separatorOf(text);
        const reading = new Book(() => null, () => {});
        const sheet = new Sheet("Sheet1");
        problem = "tooLarge";
        if (!await readCsv(reading, sheet, text, separator, tick)) throw new Error("too large");
        fitCols(reading, sheet);
        losses = new Set();
        source = { encoding, separator, newline: text.includes("\n") && !text.includes("\r\n") ? "\n" : "\r\n" };
        await start(path, [sheet], reading.styles, new Map(), 0, false);
      } else {
        const opened = await readXlsx(bytes, tick);
        losses = opened.losses;
        source = null;
        await start(path, opened.sheets, opened.styles, opened.names, opened.active, true);
      }
      return true;
    } catch (e) {
      await message(t(e instanceof LockedFile ? "locked" : problem));
      return false;
    }
  });
  if (done) await warn();
  return done;
}

const lost = (): string => [...losses].map(loss => t(loss)).join(t("comma"));

// CSV にすると失われるものがあるか
function onlyValues(): boolean {
  const { sheet } = view;
  if (sheet.merges.length || book.sheets.some(other => other !== sheet && other.extent.r >= 0)) return false;
  const plain = book.styles.map(style => JSON.stringify({ ...style, format: "", quote: false }) === JSON.stringify(BASE));
  for (const row of sheet.rows.values()) for (const cell of row.values()) if (cell.f !== undefined || !plain[cell.s]) return false;
  return true;
}

// told は、消えるものをもう示したとき
async function write(path: string, told: boolean): Promise<boolean> {
  const kind = extension(path);
  const text = TEXTS.includes(kind);
  let agree = agreed && path === file.path;
  if (text && !agree && !onlyValues()) {
    if (await message(t("csvLoss"), [{ label: t("doSave"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return false;
    agree = true;
  }
  if (!text && losses.size && !told) {
    if (await message(t("xlsxDrop", { list: lost() }), [{ label: t("doSave"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return false;
  }
  const { state } = book;
  return during(t("saving"), async () => {
    try {
      let bytes: Uint8Array | null, form: typeof source = null;
      if (text) {
        const separator = source && path === file.path ? source.separator : kind === "tsv" ? "\t" : ",";
        let encoding = source?.encoding ?? "utf-8-bom";
        const newline = source?.newline ?? "\r\n";
        const content = writeCsv(book, view.sheet, separator, newline);
        bytes = encodeText(content, encoding);
        if (bytes === null) {
          if (await message(t("notShiftJis"), [{ label: t("doSave"), value: "yes" }, { label: t("cancel"), value: "" }]) !== "yes") return false;
          encoding = "utf-8-bom";
          bytes = encodeText(content, encoding) as Uint8Array;
        }
        form = { encoding, separator, newline };
      } else {
        bytes = await writeXlsx(book, engine, book.sheets.indexOf(view.sheet), os.language === "ja" ? "游ゴシック" : "Calibri", tick);
      }
      if (!os.writeFile(path, bytes)) throw new Error("unwritable");
      source = form;
      if (!text) losses = new Set();
    } catch {
      await message(t("saveFailed"));
      return false;
    }
    file.path = path;
    saved = state;
    agreed = agree;
    return true;
  });
}

export async function saveAs(told = false): Promise<boolean> {
  if (!await editor.commit()) return false;
  const path = await chooseFile(true, file.path);
  return path !== null && await write(path, told);
}

export async function save(): Promise<boolean> {
  if (!await editor.commit()) return false;
  if (file.path === null || extension(file.path) === "xlsm") return saveAs();
  if (losses.size && !TEXTS.includes(extension(file.path))) {
    const answer = await message(t("xlsxLoss", { list: lost() }), [{ label: t("saveOther"), value: "other" }, { label: t("saveOver"), value: "yes" }, { label: t("cancel"), value: "" }]);
    if (answer === "other") return saveAs(true);
    if (answer !== "yes") return false;
  }
  return write(file.path, true);
}

// 変更があれば、どうするか聞く。続けてよければ true
async function settle(): Promise<boolean> {
  if (!await editor.commit()) return false;
  if (!dirty()) return true;
  const answer = await message(t("askSave", { name: title() }), [{ label: t("doSave"), value: "save" }, { label: t("dontSave"), value: "discard" }, { label: t("cancel"), value: "" }]);
  return answer === "save" ? save() : answer === "discard";
}

export async function newBook(): Promise<void> {
  if (await settle()) await blank();
}

export async function openBook(): Promise<void> {
  if (!await settle()) return;
  const path = await chooseFile(false, file.path);
  if (path !== null) await load(path);
}

export async function exit(): Promise<void> {
  if (await settle()) os.exit();
}
