// 文字の幅と、セルの中の折り返し
import type { Style } from "./book.ts";

const context = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
const widths = new Map<string, Map<string, number>>();

// 11 ポイントを、画面のほかの文字と同じ 12px にする
export const fontSize = (style: Style): number => Math.max(1, Math.round(style.size * 12 / 11));
export const lineHeight = (style: Style): number => Math.ceil(fontSize(style) * 4 / 3);

function table(style: Style): Map<string, number> {
  const font = `${style.italic ? "italic " : ""}${style.bold ? "bold " : ""}${fontSize(style)}px sans-serif`;
  let map = widths.get(font);
  if (map === undefined) widths.set(font, map = new Map());
  if (context.font !== font) context.font = font;
  return map;
}

function charWidth(map: Map<string, number>, ch: string): number {
  let width = map.get(ch);
  if (width === undefined) map.set(ch, width = context.measureText(ch).width);
  return width;
}

export function textWidth(text: string, style: Style): number {
  const map = table(style);
  let width = 0;
  for (const ch of text) width += charWidth(map, ch);
  return width;
}

// 幅 limit で折り返したときの行の数。英単語の途中では折り返さない
export function countLines(text: string, style: Style, limit: number): number {
  const map = table(style);
  let lines = 0;
  for (const line of text.split("\n")) {
    lines++;
    let x = 0, word = 0; // word は最後の折り返せる所からの幅
    for (const ch of line) {
      const width = charWidth(map, ch);
      word = /[!-~]/.test(ch) ? word + width : 0;
      if (x + width > limit && ch !== " " && x > 0) {
        lines++;
        x = word > 0 && word <= limit ? word : width;
        if (word > limit) word = width;
      } else x += width;
    }
  }
  return lines;
}
