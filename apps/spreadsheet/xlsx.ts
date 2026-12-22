// xlsx の読み書き
import { BASE, Book, Sheet, type Cell, type Style } from "./book.ts";
import type { Engine } from "./calc.ts";
import { functions, lazy } from "./functions.ts";
import { isDate } from "./format.ts";
import { address, colName, COLS, outside, readRef, rectName, ROWS, translate, type Rect } from "./refs.ts";
import { plainRefs, readTable, type Table } from "./tables.ts";
import { CellError, errorOf, serial, VALUE, type Value } from "./values.ts";
import { attribute, child, children, encode, flag, get, Reader, tree, unescape, type Element } from "./xml.ts";
import { Archive, Packer, type Tick } from "./zip.ts";

// 読んだファイルにあって、保存すると消えるもの。strings/ のキー
export type Loss = "lossObjects" | "lossConditional" | "lossValidation" | "lossComments" | "lossLinks" | "lossTables" | "lossRich" | "lossArrays" | "lossSpans" | "lossProtection" | "lossPivot" | "lossMacros" | "lossGroups" | "lossExternal" | "lossFilters";

export class LockedFile extends Error {}

const POINT = 4 / 3; // 1 ポイントの画素
const DIGIT = 7; // 列の幅の単位（数字 1 文字の画素）
const PAD = 5;
const SPREAD = 200000; // 配列数式を分ける、1 シートのセルの数の上限

const FORMATS: Record<number, string> = {
  1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: "¥#,##0;¥-#,##0", 6: "¥#,##0;[Red]¥-#,##0", 7: "¥#,##0.00;¥-#,##0.00", 8: "¥#,##0.00;[Red]¥-#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
  14: "yyyy/m/d", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "yyyy/m/d h:mm",
  27: "ge.m.d", 28: 'ggge"年"m"月"d"日"', 29: 'ggge"年"m"月"d"日"', 30: "m/d/yy", 31: 'yyyy"年"m"月"d"日"', 32: 'h"時"mm"分"', 33: 'h"時"mm"分"ss"秒"', 34: 'yyyy"年"m"月"', 35: 'm"月"d"日"', 36: "ge.m.d",
  37: "#,##0;-#,##0", 38: "#,##0;[Red]-#,##0", 39: "#,##0.00;-#,##0.00", 40: "#,##0.00;[Red]-#,##0.00", 41: '_ * #,##0_ ;_ * -#,##0_ ;_ * "-"_ ;_ @_ ', 42: '_ ¥* #,##0_ ;_ ¥* -#,##0_ ;_ ¥* "-"_ ;_ @_ ', 43: '_ * #,##0.00_ ;_ * -#,##0.00_ ;_ * "-"??_ ;_ @_ ', 44: '_ ¥* #,##0.00_ ;_ ¥* -#,##0.00_ ;_ ¥* "-"??_ ;_ @_ ',
  45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@", 50: "ge.m.d", 51: 'ggge"年"m"月"d"日"', 52: 'yyyy"年"m"月"', 53: 'm"月"d"日"', 54: 'ggge"年"m"月"d"日"', 55: 'yyyy"年"m"月"', 56: 'm"月"d"日"', 57: "ge.m.d", 58: 'ggge"年"m"月"d"日"',
};
const INDEXED = ("000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF "
  + "000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333").split(" ");
const THEME = ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47", "0563C1", "954F72"];

// 新しい関数の名前に付ける印。付いていないと Excel が読めない
const MODERN = new Set(("CONCAT TEXTJOIN IFS SWITCH MAXIFS MINIFS XLOOKUP XMATCH IFNA XOR DAYS ISOWEEKNUM NUMBERVALUE UNICHAR UNICODE FORMULATEXT ISFORMULA SHEET SHEETS BASE DECIMAL COMBINA CEILING.MATH FLOOR.MATH "
  + "STDEV.S STDEV.P VAR.S VAR.P MODE.SNGL PERCENTILE.INC PERCENTILE.EXC QUARTILE.INC QUARTILE.EXC PERCENTRANK.INC RANK.EQ RANK.AVG FORECAST.LINEAR CEILING.PRECISE FLOOR.PRECISE").split(" "));
const fromFile = (f: string): string => (f.includes("_xl") ? outside(f, part => part.replace(/_xlfn\.(?:_xlws\.)?([A-Z][A-Z0-9.]*)(?=\()/gi, (all, name) => (functions.has(name.toUpperCase()) || lazy.has(name.toUpperCase()) ? name : all))) : f);
const toFile = (f: string): string => outside(f, part => part.replace(/(?<![\w.])([A-Z][A-Z0-9.]*)(?=\()/gi, (all, name) => (MODERN.has(name.toUpperCase()) ? `_xlfn.${name.toUpperCase()}` : all)));

// ---- 読む ----
function tinted(hex: string, tint: number): string {
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  if (tint === 0) return `#${hex.toLowerCase()}`;
  const high = Math.max(...rgb), low = Math.min(...rgb);
  let l = (high + low) / 2;
  const s = high === low ? 0 : l > 0.5 ? (high - low) / (2 - high - low) : (high - low) / (high + low);
  const h = high === low ? 0 : (high === rgb[0] ? (rgb[1] - rgb[2]) / (high - low) + 6 : high === rgb[1] ? (rgb[2] - rgb[0]) / (high - low) + 2 : (rgb[0] - rgb[1]) / (high - low) + 4) / 6 % 1;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const channel = (t: number): string => {
    t = (t + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(h + 1 / 3)}${channel(h)}${channel(h - 1 / 3)}`;
}

type Color = (node: Element | undefined) => string;

function colorsOf(root: Element | undefined, theme: string[]): Color {
  const custom = children(child(root, "colors", "indexedColors"), "rgbColor").map(c => (get(c, "rgb") ?? "").slice(-6));
  return node => {
    if (node === undefined || flag(get(node, "auto"))) return "";
    const tint = Number(get(node, "tint") ?? 0);
    const rgb = get(node, "rgb"), number = get(node, "theme"), indexed = get(node, "indexed");
    if (rgb) return tinted(rgb.slice(-6).padStart(6, "0"), tint);
    if (number !== undefined) return tinted(theme[Number(number)] ?? "000000", tint);
    const hex = indexed === undefined ? undefined : custom[Number(indexed)] ?? INDEXED[Number(indexed)];
    return hex ? tinted(hex, tint) : "";
  };
}

const ALIGN = ["horizontal", "vertical", "textRotation", "shrinkToFit", "justifyLastLine", "readingOrder"]; // 画面に出せないときも、書き戻すもの

function readStyles(root: Element | undefined, color: Color): Style[] {
  const on = (node: Element | undefined): boolean => node !== undefined && !["0", "false", "none"].includes(get(node, "val") ?? "1");
  const fonts = children(child(root, "fonts"), "font").map(font => ({
    font: get(child(font, "name"), "val") ?? "", size: Number(get(child(font, "sz"), "val") ?? 11),
    bold: on(child(font, "b")), italic: on(child(font, "i")), under: on(child(font, "u")), strike: on(child(font, "strike")), color: color(child(font, "color")),
  }));
  const fills = children(child(root, "fills"), "fill").map(fill => {
    const pattern = child(fill, "patternFill");
    if (pattern) return ["none", undefined].includes(get(pattern, "patternType")) ? "" : color(child(pattern, "fgColor")) || color(child(pattern, "bgColor"));
    return color(child(fill, "gradientFill", "stop", "color"));
  });
  const borders = children(child(root, "borders"), "border").map(border => {
    const side = (...names: string[]): string => {
      const node = names.map(name => child(border, name)).find(n => n);
      const kind = get(node, "style");
      return kind && kind !== "none" ? `${kind} ${color(child(node, "color")) || "#000000"}` : "";
    };
    const slant = side("diagonal"), up = flag(get(border, "diagonalUp")), down = flag(get(border, "diagonalDown"));
    return { left: side("left", "start"), right: side("right", "end"), top: side("top"), bottom: side("bottom"), diagonal: slant && (up || down) ? `${up ? "u" : ""}${down ? "d" : ""} ${slant}` : "" };
  });
  const formats = new Map<number, string>(children(child(root, "numFmts"), "numFmt").map(f => [Number(get(f, "numFmtId")), get(f, "formatCode") ?? ""]));
  return children(child(root, "cellXfs"), "xf").map(xf => {
    const id = Number(get(xf, "numFmtId") ?? 0);
    const align = child(xf, "alignment");
    const h = get(align, "horizontal") ?? "", v = get(align, "vertical");
    const format = formats.get(id) ?? FORMATS[id] ?? "";
    const plain = ["", "general", "left", "right", "center", "top", "bottom", "0", "false"];
    const kept = ALIGN.map(name => [name, get(align, name) ?? ""]).filter(([, value]) => !plain.includes(value)).filter(([name, value]) => name !== "vertical" || value !== "center");
    return {
      ...BASE, ...fonts[Number(get(xf, "fontId") ?? 0)], ...borders[Number(get(xf, "borderId") ?? 0)],
      fill: fills[Number(get(xf, "fillId") ?? 0)] ?? "",
      h: h === "left" || h === "right" ? h : h.startsWith("center") ? "center" : "",
      v: v === "top" ? "top" : v === "center" ? "middle" : "",
      wrap: flag(get(align, "wrapText")), indent: Number(get(align, "indent") ?? 0),
      format: /^general$/i.test(format) ? "" : format,
      quote: flag(get(xf, "quotePrefix")),
      align: kept.map(([name, value]) => ` ${name}="${encode(value)}"`).join(""),
    } as Style;
  });
}

function rectOf(text: string | undefined): Rect | null {
  const found = text ? readRef(text, 0) : null;
  return found && { r1: found.ref.r1, c1: found.ref.c1, r2: found.ref.r2, c2: found.ref.c2 };
}

function cellAt(name: string): [number, number] {
  let c = 0, i = 0;
  for (; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code < 65) break;
    c = c * 26 + (code & 31);
  }
  return [Number(name.slice(i)) - 1, c - 1];
}

const KEPT = ["printOptions", "pageMargins", "pageSetup", "headerFooter", "rowBreaks", "colBreaks"]; // 中身を見ずに、そのまま書き戻す

class SheetReader {
  sheet: Sheet;
  losses: Set<Loss>;
  #shared: string[];
  #styles: number[];
  #dates: boolean[] | null; // 1904 年から数えるファイルで、日付の書式か
  #master = new Map<string, { r: number; c: number; f: string }>();
  #r = -1;
  #c = -1;
  #kind = "n";
  #s = 0;
  #value = "";
  #formula: { text: string; shared: string; array: Rect | null } | null = null;
  #into: "" | "v" | "f" | "t" = "";
  #cell = false;
  #column = -1;
  #phonetic = false;
  #views = false; // ユーザー設定のビューの中
  #arrays: { rect: Rect; f: string }[] = [];
  #color: Color;
  #formulas: (f: string, r: number) => string; // ファイルの数式を、このアプリの形に直す

  constructor(sheet: Sheet, shared: string[], styles: number[], dates: boolean[] | null, losses: Set<Loss>, color: Color, formulas: (f: string, r: number) => string) {
    this.sheet = sheet;
    this.#shared = shared;
    this.#styles = styles;
    this.#dates = dates;
    this.losses = losses;
    this.#color = color;
    this.#formulas = formulas;
  }

  text(text: string): void {
    if (this.#into === "f") (this.#formula as { text: string }).text += text;
    else if (this.#into) this.#value += text;
  }

  open(name: string, a: string): void {
    const { sheet } = this;
    if (this.#views) return;
    switch (name) {
      case "customSheetViews":
        this.#views = true;
        return;
      case "tabColor":
        sheet.tab = this.#color({ name, attributes: a, children: [], text: "" });
        return;
      case "pageSetUpPr":
        sheet.fit = flag(attribute(a, "fitToPage"));
        return;
      case "row": {
        this.#r = Number(attribute(a, "r") ?? this.#r + 2) - 1;
        this.#c = -1;
        const height = attribute(a, "ht"), style = attribute(a, "s");
        if (height !== undefined) sheet.heights.set(this.#r, { h: Math.round(Number(height) * POINT), fixed: flag(attribute(a, "customHeight")) });
        if (flag(attribute(a, "hidden"))) sheet.hiddenRows.add(this.#r);
        if (style !== undefined && flag(attribute(a, "customFormat"))) sheet.rowStyles.set(this.#r, this.#styles[Number(style)] ?? 0);
        if (Number(attribute(a, "outlineLevel") ?? 0) > 0) this.losses.add("lossGroups");
        return;
      }
      case "c": {
        const at = attribute(a, "r");
        if (at === undefined) this.#c++;
        else [this.#r, this.#c] = cellAt(at);
        this.#kind = attribute(a, "t") ?? "n";
        this.#s = Number(attribute(a, "s") ?? 0);
        this.#value = "";
        this.#formula = null;
        this.#cell = true;
        return;
      }
      case "v":
        this.#into = "v";
        return;
      case "rPh":
        this.#phonetic = true;
        return;
      case "t":
        if (this.#cell && !this.#phonetic) this.#into = "t";
        return;
      case "f": {
        if (!this.#cell) return;
        const kind = attribute(a, "t");
        if (kind === "dataTable") {
          this.losses.add("lossArrays");
          return;
        }
        this.#formula = { text: "", shared: kind === "shared" ? attribute(a, "si") ?? "" : "", array: kind === "array" ? rectOf(attribute(a, "ref")) ?? { r1: this.#r, c1: this.#c, r2: this.#r, c2: this.#c } : null };
        this.#into = "f";
        return;
      }
      case "col": {
        const from = Number(attribute(a, "min")) - 1, to = Math.min(COLS, Number(attribute(a, "max"))) - 1;
        const width = attribute(a, "width"), style = this.#styles[Number(attribute(a, "style") ?? 0)] ?? 0, hidden = flag(attribute(a, "hidden"));
        if (Number(attribute(a, "outlineLevel") ?? 0) > 0) this.losses.add("lossGroups");
        for (let c = from; c <= to; c++) {
          if (width !== undefined) sheet.widths.set(c, Math.max(1, Math.round(Number(width) * DIGIT)));
          if (style !== 0) sheet.colStyles.set(c, style);
          if (hidden) sheet.hiddenCols.add(c);
        }
        return;
      }
      case "sheetFormatPr": {
        const height = attribute(a, "defaultRowHeight"), width = attribute(a, "defaultColWidth"), base = attribute(a, "baseColWidth");
        if (height !== undefined) sheet.height = Math.max(1, Math.round(Number(height) * POINT));
        if (width !== undefined) sheet.width = Math.max(1, Math.round(Number(width) * DIGIT));
        else if (base !== undefined) sheet.width = Math.ceil((Number(base) * DIGIT + PAD) / 8) * 8;
        return;
      }
      case "sheetView":
        if (attribute(a, "showGridLines") === "0") sheet.gridlines = false;
        for (const key of ["zoomScale", "zoomScaleNormal", "showZeros", "showFormulas", "showRowColHeaders", "rightToLeft"]) {
          const value = attribute(a, key);
          if (value !== undefined) sheet.viewing += ` ${key}="${encode(value)}"`;
        }
        return;
      case "pane":
        if (/^frozen/.test(attribute(a, "state") ?? "")) sheet.frozen = { r: Number(attribute(a, "ySplit") ?? 0), c: Number(attribute(a, "xSplit") ?? 0) };
        return;
      case "mergeCell": {
        const rect = rectOf(attribute(a, "ref"));
        if (rect) sheet.merges.push(rect);
        return;
      }
      case "autoFilter": {
        const rect = rectOf(attribute(a, "ref"));
        if (rect) sheet.filter = { ...rect, shown: new Map() };
        return;
      }
      case "filterColumn":
        this.#column = (sheet.filter?.c1 ?? 0) + Number(attribute(a, "colId"));
        return;
      case "filters":
        sheet.filter?.shown.set(this.#column, new Set(flag(attribute(a, "blank")) ? [""] : []));
        return;
      case "filter":
        sheet.filter?.shown.get(this.#column)?.add(attribute(a, "val") ?? "");
        return;
      case "dateGroupItem": case "customFilters": case "top10": case "dynamicFilter": case "colorFilter": case "iconFilter": // 隠れた行だけを引き継ぐ
        sheet.filter?.shown.delete(this.#column);
        this.losses.add("lossFilters");
        return;
      case "picture": case "sparklineGroups": case "oleObjects": case "controls":
        this.losses.add("lossObjects");
        return;
      case "conditionalFormatting":
        this.losses.add("lossConditional");
        return;
      case "dataValidations":
        this.losses.add("lossValidation");
        return;
      case "hyperlinks":
        this.losses.add("lossLinks");
        return;
      case "tableParts":
        this.losses.add("lossTables");
        return;
      case "sheetProtection": case "protectedRanges":
        if (name !== "sheetProtection" || flag(attribute(a, "sheet"))) this.losses.add("lossProtection");
        return;
    }
    if (KEPT.includes(name) || name === "brk") sheet.extra += `<${name}${a.replace(/\s[\w]+:id="[^"]*"/g, "")}>`;
    else if (sheet.extra && /^(odd|even|first)(Header|Footer)$/.test(name)) {
      sheet.extra += `<${name}>`;
      this.#value = "";
      this.#into = "v";
    }
  }

  close(name: string): void {
    if (this.#views) {
      this.#views = name !== "customSheetViews";
      return;
    }
    if (name === "c") return this.#finish();
    if (name === "rPh") this.#phonetic = false;
    if (name === "v" || name === "t" || name === "f") this.#into = "";
    else if (KEPT.includes(name) || name === "brk") this.sheet.extra += `</${name}>`;
    else if (/^(odd|even|first)(Header|Footer)$/.test(name)) {
      this.sheet.extra += `${this.#value.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</${name}>`;
      this.#into = "";
    }
  }

  #finish(): void {
    this.#cell = false;
    const r = this.#r, c = this.#c, text = this.#value;
    if (r < 0 || c < 0 || r >= ROWS || c >= COLS) return;
    let v: Value = null;
    switch (this.#kind) {
      case "s": v = this.#shared[Number(text)] ?? ""; break;
      case "str": case "inlineStr": v = unescape(text); break;
      case "b": v = text === "1" || text === "true"; break;
      case "e": v = errorOf(text) ?? VALUE; break;
      case "d": {
        const m = /^(\d+)-(\d+)-(\d+)(?:T(\d+):(\d+)(?::([\d.]+))?)?/.exec(text);
        v = m ? serial(Number(m[1]), Number(m[2]), Number(m[3])) + (Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) / 86400 : text;
        break;
      }
      default:
        if (text !== "") v = Number(text) + (this.#dates?.[this.#s] ? 1462 : 0);
    }
    const s = this.#styles[this.#s] ?? 0;
    const cell: Cell = { v, s };
    const formula = this.#formula;
    if (formula !== null) {
      let f = this.#formulas(formula.text, r);
      if (formula.shared !== "") {
        const master = this.#master.get(formula.shared);
        if (f !== "") this.#master.set(formula.shared, { r, c, f });
        else if (master) f = translate(master.f, r - master.r, c - master.c);
      }
      if (f !== "") {
        cell.f = f;
        if (formula.array) {
          cell.array = true;
          if (formula.array.r2 > formula.array.r1 || formula.array.c2 > formula.array.c1) this.#arrays.push({ rect: formula.array, f });
        }
      }
    }
    if (v !== null || cell.f !== undefined || s !== (this.sheet.rowStyles.get(r) ?? this.sheet.colStyles.get(c) ?? 0)) this.sheet.place(r, c, cell);
  }

  // すべて読んだ後
  done(): void {
    const { sheet } = this;
    let left = SPREAD;
    for (const { rect, f } of this.#arrays) {
      const h = rect.r2 - rect.r1 + 1, w = rect.c2 - rect.c1 + 1;
      if (h * w > left) {
        this.losses.add("lossSpans");
        continue;
      }
      left -= h * w;
      if ([...sheet.cells(rect)].some(([r, c, cell]) => cell.f !== undefined && (r !== rect.r1 || c !== rect.c1))) continue;
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          const old = sheet.get(rect.r1 + r, rect.c1 + c);
          sheet.place(rect.r1 + r, rect.c1 + c, { v: old?.v ?? null, s: old?.s ?? sheet.styleAt(rect.r1 + r, rect.c1 + c), f, array: true, span: { r, c, h, w } });
        }
      }
    }
    // 絞り込みで隠れた行は、解除したら戻るようにする
    const { filter } = sheet;
    if (filter && this.#column >= 0) {
      for (const r of [...sheet.hiddenRows]) {
        if (r <= filter.r1 || r > filter.r2) continue;
        sheet.hiddenRows.delete(r);
        sheet.filtered.add(r);
      }
    }
  }
}

export interface Opened { sheets: Sheet[]; styles: Style[]; names: Map<string, string>; active: number; losses: Set<Loss> }

const folder = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);
function resolve(base: string, target: string): string {
  if (target[0] === "/") return target.slice(1);
  const out = base.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") out.pop();
    else if (part !== ".") out.push(part);
  }
  return out.join("/");
}

async function relations(zip: Archive, path: string): Promise<Map<string, { kind: string; target: string; outside: boolean }>> {
  const xml = await zip.text(`${folder(path)}_rels/${path.slice(folder(path).length)}.rels`);
  return new Map(children(child(tree(xml ?? ""), "Relationships"), "Relationship").map(node => [
    get(node, "Id") ?? "", { kind: (get(node, "Type") ?? "").replace(/.*\//, ""), target: resolve(path, get(node, "Target") ?? ""), outside: get(node, "TargetMode") === "External" },
  ]));
}

export async function readXlsx(bytes: Uint8Array, tick: Tick): Promise<Opened> {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new LockedFile();
  const zip = new Archive(bytes);
  const losses = new Set<Loss>();
  const main = [...(await relations(zip, "")).values()].find(r => r.kind === "officeDocument")?.target ?? "xl/workbook.xml";
  const source = await zip.text(main);
  if (source === null) throw new Error("no workbook");
  const workbook = child(tree(source), "workbook");
  const links = await relations(zip, main);
  const part = (kind: string): string => [...links.values()].find(r => r.kind === kind)?.target ?? "";

  const themeRoot = child(tree(await zip.text(part("theme")) ?? ""), "theme", "themeElements", "clrScheme");
  // テーマの色は、並びの先頭の 2 組が入れ替わっている
  const order = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
  const theme = order.map((name, i) => {
    const node = child(themeRoot, name)?.children[0];
    return (get(node, "lastClr") ?? get(node, "val"))?.match(/^[0-9a-f]{6}$/i)?.[0] ?? THEME[i];
  });
  const looks = child(tree(await zip.text(part("styles")) ?? ""), "styleSheet");
  const color = colorsOf(looks, theme);
  const read = readStyles(looks, color);
  if (read.length === 0) read.push(BASE);
  const styles: Style[] = [], ids = new Map<string, number>();
  const map = read.map(style => {
    const key = JSON.stringify(style);
    let id = ids.get(key);
    if (id === undefined) {
      ids.set(key, id = styles.length);
      styles.push(style);
    }
    return id;
  });
  const dates = flag(get(child(workbook, "workbookPr"), "date1904")) ? read.map(style => isDate(style.format)) : null;

  // 文字列
  const shared: string[] = [];
  let item = "", within = false, phonetic = false, runs = 0;
  const strings = new Reader({
    open: name => {
      if (name === "si") [item, runs] = ["", 0];
      else if (name === "rPh") phonetic = true;
      else if (name === "t") within = !phonetic;
      else if (name === "r" && ++runs > 1) losses.add("lossRich");
    },
    close: name => {
      if (name === "si") shared.push(unescape(item));
      else if (name === "rPh") phonetic = false;
      else if (name === "t") within = false;
    },
    text: text => {
      if (within) item += text;
    },
  });
  let decoder = new TextDecoder();
  if (await zip.read(part("sharedStrings"), async data => {
    strings.push(decoder.decode(data, { stream: true }));
    await tick();
  })) strings.push(decoder.decode(), true);

  const sheets: Sheet[] = [];
  const places: (Sheet | null)[] = [];
  const paths = new Map<Sheet, string>();
  const tables = new Map<string, Table>();
  for (const node of children(child(workbook, "sheets"), "sheet")) {
    const link = links.get(get(node, "id") ?? "");
    if (link === undefined || link.kind !== "worksheet") {
      if (link) losses.add("lossObjects");
      places.push(null);
      continue;
    }
    const sheet = new Sheet(get(node, "name") ?? `Sheet${sheets.length + 1}`);
    sheet.hidden = (get(node, "state") ?? "visible") !== "visible";
    places.push(sheet);
    sheets.push(sheet);
    paths.set(sheet, link.target);
    for (const other of (await relations(zip, link.target)).values()) {
      if (/comments?$/i.test(other.kind)) losses.add("lossComments");
      if (/^pivotTable/.test(other.kind)) losses.add("lossPivot");
      if (other.kind === "drawing" && /<(?:\w+:)?(?:pic|graphicFrame|sp|cxnSp|grpSp)[\s>]/.test(await zip.text(other.target) ?? "")) losses.add("lossObjects");
      if (other.kind !== "table") continue;
      const root = tree(await zip.text(other.target) ?? "");
      const rect = rectOf(get(child(root, "table"), "ref"));
      if (rect) for (const [name, table] of readTable(root, sheet.name, rect)) tables.set(name, table);
    }
  }
  for (const [sheet, path] of paths) {
    const handler = new SheetReader(sheet, shared, map, dates, losses, color, (f, r) => plainRefs(fromFile(f), tables, sheet.name, r));
    const reader = new Reader(handler);
    decoder = new TextDecoder();
    const found = await zip.read(path, async data => {
      reader.push(decoder.decode(data, { stream: true }));
      await tick();
    });
    if (!found) throw new Error("no sheet");
    reader.push(decoder.decode(), true);
    handler.done();
  }
  if (sheets.length === 0) throw new Error("no sheets");
  if (sheets.every(s => s.hidden)) sheets[0].hidden = false;
  for (const { kind } of links.values()) {
    if (kind === "vbaProject") losses.add("lossMacros");
    if (kind === "externalLink") losses.add("lossExternal");
  }
  if (flag(get(child(workbook, "workbookProtection"), "lockStructure"))) losses.add("lossProtection");

  const names = new Map<string, string>();
  for (const node of children(child(workbook, "definedNames"), "definedName")) {
    const name = get(node, "name") ?? "";
    // シートごとの名前（印刷範囲など）は、名前の後ろにシートの番号を付けて持つ
    const local = get(node, "localSheetId");
    if (name === "_xlnm._FilterDatabase") continue;
    const sheet = local === undefined ? undefined : places[Number(local)];
    if (local !== undefined && !sheet) continue;
    names.set(name.toUpperCase() + (sheet ? `@${sheets.indexOf(sheet)}` : ""), plainRefs(fromFile(node.text), tables, "", -1));
  }
  const tab = places[Number(get(child(workbook, "bookViews", "workbookView"), "activeTab") ?? 0)];
  const active = tab && !tab.hidden ? sheets.indexOf(tab) : sheets.findIndex(s => !s.hidden);
  return { sheets, styles, names, active, losses };
}

// ---- 書く ----
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function writeStyles(book: Book, font: string): string {
  const table = (): { list: string[]; id: (xml: string) => number } => {
    const list: string[] = [], ids = new Map<string, number>();
    return { list, id: xml => {
      let id = ids.get(xml);
      if (id === undefined) {
        ids.set(xml, id = list.length);
        list.push(xml);
      }
      return id;
    } };
  };
  const fonts = table(), fills = table(), borders = table(), formats = new Map<string, number>();
  fills.id('<fill><patternFill patternType="none"/></fill>');
  fills.id('<fill><patternFill patternType="gray125"/></fill>');
  borders.id("<border><left/><right/><top/><bottom/><diagonal/></border>");
  const rgb = (color: string): string => `rgb="FF${color.slice(1).toUpperCase()}"`;
  const known = new Map(Object.entries(FORMATS).filter(([id]) => [1, 2, 3, 4, 9, 10, 11, 14, 20, 21, 22, 49].includes(Number(id))).map(([id, code]) => [code, Number(id)]));
  const xfs = book.styles.map(s => {
    const fontId = fonts.id(`<font>${s.bold ? "<b/>" : ""}${s.italic ? "<i/>" : ""}${s.strike ? "<strike/>" : ""}${s.under ? "<u/>" : ""}<sz val="${s.size}"/>${s.color ? `<color ${rgb(s.color)}/>` : ""}<name val="${encode(s.font || font)}"/></font>`);
    const fillId = s.fill ? fills.id(`<fill><patternFill patternType="solid"><fgColor ${rgb(s.fill)}/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (name: string, value: string): string => {
      if (value === "") return `<${name}/>`;
      const [kind, color] = value.split(" ");
      return `<${name} style="${kind}"><color ${rgb(color)}/></${name}>`;
    };
    const [turn, ...rest] = s.diagonal.split(" ");
    const line = rest.join(" ");
    const borderId = borders.id(`<border${turn.includes("u") ? ' diagonalUp="1"' : ""}${turn.includes("d") ? ' diagonalDown="1"' : ""}>${side("left", s.left)}${side("right", s.right)}${side("top", s.top)}${side("bottom", s.bottom)}${side("diagonal", line)}</border>`);
    let format = 0;
    if (s.format !== "") {
      format = known.get(s.format) ?? formats.get(s.format) ?? 164 + formats.size;
      if (format >= 164) formats.set(s.format, format);
    }
    const h = s.h === "center" && s.align.includes("centerContinuous") ? "centerContinuous" : s.h;
    const align = `${h ? ` horizontal="${h}"` : ""}${s.v ? ` vertical="${s.v === "middle" ? "center" : s.v}"` : ""}${s.wrap ? ' wrapText="1"' : ""}${s.indent ? ` indent="${s.indent}"` : ""}${(s.align.match(/ \w+="[^"]*"/g) ?? []).filter(text => !(s.h && text.startsWith(" horizontal")) && !(s.v && text.startsWith(" vertical"))).join("")}`;
    return `<xf numFmtId="${format}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${format ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}${fillId ? ' applyFill="1"' : ""}${borderId ? ' applyBorder="1"' : ""}${s.quote ? ' quotePrefix="1"' : ""}${align ? ` applyAlignment="1"><alignment${align}/></xf>` : "/>"}`;
  });
  const block = (name: string, list: string[]): string => `<${name} count="${list.length}">${list.join("")}</${name}>`;
  const custom = [...formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${encode(code)}"/>`);
  return `${HEAD}<styleSheet ${MAIN}>${custom.length ? block("numFmts", custom) : ""}${block("fonts", fonts.list)}${block("fills", fills.list)}${block("borders", borders.list)}`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${block("cellXfs", xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

const PIECE = 1 << 16;

function* writeSheet(book: Book, engine: Engine, sheet: Sheet, active: boolean, strings: Map<string, number>): Generator<string> {
  const { frozen } = sheet;
  let out = `${HEAD}<worksheet ${MAIN} xmlns:r="${REL}">`;
  if (sheet.tab || sheet.fit) out += `<sheetPr>${sheet.tab ? `<tabColor rgb="FF${sheet.tab.slice(1).toUpperCase()}"/>` : ""}${sheet.fit ? '<pageSetUpPr fitToPage="1"/>' : ""}</sheetPr>`;
  out += `<sheetViews><sheetView${sheet.viewing}${sheet.gridlines ? "" : ' showGridLines="0"'}${active ? ' tabSelected="1"' : ""} workbookViewId="0">`;
  if (frozen.r || frozen.c) {
    const pane = frozen.r && frozen.c ? "bottomRight" : frozen.r ? "bottomLeft" : "topRight";
    out += `<pane${frozen.c ? ` xSplit="${frozen.c}"` : ""}${frozen.r ? ` ySplit="${frozen.r}"` : ""} topLeftCell="${address(frozen.r, frozen.c)}" activePane="${pane}" state="frozen"/><selection pane="${pane}"/>`;
  }
  const width = (px: number): number => Math.round(px / DIGIT * 100) / 100;
  const height = (px: number): number => Math.round(px / POINT * 100) / 100;
  out += `</sheetView></sheetViews><sheetFormatPr defaultColWidth="${width(sheet.width)}" defaultRowHeight="${height(sheet.height)}" customHeight="1"/>`;
  // 同じ設定の続く列を、1 つにまとめる
  const cols = [...new Set([...sheet.widths.keys(), ...sheet.colStyles.keys(), ...sheet.hiddenCols])].sort((a, b) => a - b);
  let list = "";
  for (let i = 0; i < cols.length;) {
    const describe = (c: number): string => `width="${width(sheet.widths.get(c) ?? sheet.width)}"${sheet.colStyles.get(c) ? ` style="${sheet.colStyles.get(c)}"` : ""}${sheet.hiddenCols.has(c) ? ' hidden="1"' : ""}${sheet.widths.has(c) ? ' customWidth="1"' : ""}`;
    const text = describe(cols[i]);
    let j = i + 1;
    while (j < cols.length && cols[j] === cols[j - 1] + 1 && describe(cols[j]) === text) j++;
    list += `<col min="${cols[i] + 1}" max="${cols[j - 1] + 1}" ${text}/>`;
    i = j;
  }
  if (list) out += `<cols>${list}</cols>`;
  out += "<sheetData>";
  const rows = [...new Set([...sheet.rows.keys(), ...sheet.heights.keys(), ...sheet.rowStyles.keys(), ...sheet.hiddenRows, ...sheet.filtered])].sort((a, b) => a - b);
  for (const r of rows) {
    const cells = sheet.rows.get(r), size = sheet.heights.get(r), style = sheet.rowStyles.get(r);
    if (!cells?.size && !size && style === undefined && !sheet.rowHidden(r)) continue;
    out += `<row r="${r + 1}"${style !== undefined ? ` s="${style}" customFormat="1"` : ""}${size ? ` ht="${height(size.h)}"${size.fixed ? ' customHeight="1"' : ""}` : ""}${sheet.rowHidden(r) ? ' hidden="1"' : ""}>`;
    if (cells) {
      for (const c of [...cells.keys()].sort((a, b) => a - b)) {
        const cell = cells.get(c) as Cell;
        const { v } = cell;
        let kind = "", value = "";
        if (typeof v === "number") value = String(v);
        else if (typeof v === "boolean") [kind, value] = [' t="b"', v ? "1" : "0"];
        else if (v instanceof CellError) [kind, value] = [' t="e"', errorOf(v.text) === v && v.text !== "#CIRC!" ? v.text : "#VALUE!"];
        else if (typeof v === "string") {
          if (cell.f !== undefined) [kind, value] = [' t="str"', encode(v)];
          else {
            let id = strings.get(v);
            if (id === undefined) strings.set(v, id = strings.size);
            [kind, value] = [' t="s"', String(id)];
          }
        }
        out += `<c r="${colName(c)}${r + 1}"${cell.s ? ` s="${cell.s}"` : ""}${kind}`;
        if (cell.f === undefined && value === "" && v === null) out += "/>";
        else {
          const array = cell.array || engine.spreads(sheet, r, c), { span } = cell;
          const ref = rectName({ r1: r, c1: c, r2: r + (span?.h ?? 1) - 1, c2: c + (span?.w ?? 1) - 1 });
          out += `>${cell.f === undefined || span?.r || span?.c ? "" : `<f${array ? ` t="array" ref="${ref}"` : ""}>${encode(toFile(cell.f))}</f>`}${v === null ? "" : `<v>${value}</v>`}</c>`;
        }
        if (out.length > PIECE) {
          yield out;
          out = "";
        }
      }
    }
    out += "</row>";
  }
  out += "</sheetData>";
  const { filter } = sheet;
  if (filter) {
    out += `<autoFilter ref="${rectName(filter)}">`;
    for (const [c, shown] of [...filter.shown].sort((a, b) => a[0] - b[0])) {
      out += `<filterColumn colId="${c - filter.c1}"><filters${shown.has("") ? ' blank="1"' : ""}>${[...shown].filter(v => v !== "").map(v => `<filter val="${encode(v)}"/>`).join("")}</filters></filterColumn>`;
    }
    out += "</autoFilter>";
  }
  if (sheet.merges.length) out += `<mergeCells count="${sheet.merges.length}">${sheet.merges.map(m => `<mergeCell ref="${rectName(m)}"/>`).join("")}</mergeCells>`;
  yield `${out}${sheet.extra}</worksheet>`;
}

export async function writeXlsx(book: Book, engine: Engine, active: number, font: string, tick: Tick): Promise<Uint8Array> {
  const zip = new Packer();
  const strings = new Map<string, number>();
  const { sheets } = book;
  const add = (name: string, xml: string): Promise<void> => zip.add(name, [xml], tick);
  const type = (path: string, kind: string): string => `<Override PartName="/xl/${path}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
  await add("[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + `${type("workbook", "sheet.main")}${sheets.map((_, i) => type(`worksheets/sheet${i + 1}`, "worksheet")).join("")}${type("styles", "styles")}${type("sharedStrings", "sharedStrings")}</Types>`);
  const rels = (list: [string, string][]): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([kind, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${kind}" Target="${target}"/>`).join("")}</Relationships>`;
  await add("_rels/.rels", rels([["officeDocument", "xl/workbook.xml"]]));
  await add("xl/_rels/workbook.xml.rels", rels([...sheets.map((_, i): [string, string] => ["worksheet", `worksheets/sheet${i + 1}.xml`]), ["styles", "styles.xml"], ["sharedStrings", "sharedStrings.xml"]]));
  const names = [...book.names].map(([name, f]) => {
    const [, plain, local] = /^(.*?)(?:@(\d+))?$/.exec(name) as RegExpExecArray;
    const text = plain.startsWith("_XLNM.") ? `_xlnm.${{ PRINT_AREA: "Print_Area", PRINT_TITLES: "Print_Titles" }[plain.slice(6)] ?? plain.slice(6)}` : plain;
    return `<definedName name="${encode(text)}"${local === undefined ? "" : ` localSheetId="${local}"`}>${encode(toFile(f))}</definedName>`;
  });
  sheets.forEach((sheet, i) => {
    if (sheet.filter) names.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${encode(sheet.name.replace(/'/g, "''"))}'!${rectName(sheet.filter).replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}</definedName>`);
  });
  await add("xl/workbook.xml", `${HEAD}<workbook ${MAIN} xmlns:r="${REL}"><bookViews><workbookView activeTab="${active}"/></bookViews><sheets>`
    + `${sheets.map((sheet, i) => `<sheet name="${encode(sheet.name)}" sheetId="${i + 1}"${sheet.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets>${names.length ? `<definedNames>${names.join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  await add("xl/styles.xml", writeStyles(book, font));
  for (let i = 0; i < sheets.length; i++) await zip.add(`xl/worksheets/sheet${i + 1}.xml`, writeSheet(book, engine, sheets[i], i === active, strings), tick);
  const texts = function* (): Generator<string> {
    let out = `${HEAD}<sst ${MAIN} uniqueCount="${strings.size}">`;
    for (const text of strings.keys()) {
      out += `<si><t xml:space="preserve">${encode(text)}</t></si>`;
      if (out.length > PIECE) {
        yield out;
        out = "";
      }
    }
    yield `${out}</sst>`;
  };
  await zip.add("xl/sharedStrings.xml", texts(), tick);
  return zip.finish();
}
