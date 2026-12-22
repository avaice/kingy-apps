// トピックの大きさと位置。中心のトピックの真ん中が (0, 0)
import type { Side, Topic } from "./tree.ts";

export interface Box {
  topic: Topic;
  parent: Box | null;
  side: Side | null; // 中心は null
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
}
export interface Size { w: number; h: number; lines: string[] }
export interface Style { font: string; size: number; line: number; padX: number; padY: number }

export const NORMAL: Style = { font: "12px sans-serif", size: 12, line: 16, padX: 8, padY: 4 };
export const CENTER: Style = { font: "600 14px sans-serif", size: 14, line: 20, padX: 16, padY: 8 };
export const TEXT_MAX = 260; // これより長い文字は折り返す
const GAP_X = 40;
const GAP_Y = 8;
const GAP_BRANCH = 16; // 中心のすぐ下のトピックの間

const ruler = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
const widths = new Map<string, Map<string, number>>();

// 文字ごとの幅を覚えておき、足して求める
function textWidth(text: string, font: string): number {
  let known = widths.get(font);
  if (!known) widths.set(font, known = new Map());
  let sum = 0;
  for (const c of text) {
    let w = known.get(c);
    if (w === undefined) {
      ruler.font = font;
      known.set(c, w = ruler.measureText(c).width);
    }
    sum += w;
  }
  return sum;
}

// 折り返せる所で分ける。日本語は 1 文字ごと、英語は単語ごと。句読点や閉じかっこは行の頭に置かない
const PIECE = /[\u2e80-\u{3ffff}][、。，．・：；？！」』）】〉》ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ]*|[^\s\u2e80-\u{3ffff}]+|\s+/gu;

function wrap(text: string, font: string): string[] {
  return text.split("\n").flatMap(line => {
    if (textWidth(line, font) <= TEXT_MAX) return [line];
    const lines: string[] = [];
    let now = "", width = 0;
    const next = (): void => {
      lines.push(now.trimEnd());
      now = "";
      width = 0;
    };
    for (const piece of line.match(PIECE) ?? []) {
      const w = textWidth(piece, font);
      if (width + w <= TEXT_MAX) {
        now += piece;
        width += w;
        continue;
      }
      if (now !== "") next();
      if (piece.trim() === "") continue;
      // 1 行に入らない長い単語は、文字で分ける
      for (const c of w > TEXT_MAX ? piece : [piece]) {
        const cw = textWidth(c, font);
        if (now !== "" && width + cw > TEXT_MAX) next();
        now += c;
        width += cw;
      }
    }
    if (now.trim() !== "" || lines.length === 0) next();
    return lines;
  });
}

export function sizeOf(text: string, style: Style): Size {
  const lines = wrap(text, style.font);
  const widest = lines.reduce((max, line) => Math.max(max, textWidth(line, style.font)), 0);
  return { lines, w: Math.max(Math.ceil(widest), 24) + style.padX * 2, h: lines.length * style.line + style.padY * 2 };
}

// 変わっていないトピックは作り直されないので、前の結果を使い回せる
const sizes = new WeakMap<Topic, Size>();
const heights = new WeakMap<Topic, number>();

function normalSize(t: Topic): Size {
  let size = sizes.get(t);
  if (!size) sizes.set(t, size = sizeOf(t.text, NORMAL));
  return size;
}

function stack(topics: readonly Topic[], gap: number): number {
  return topics.reduce((sum, t) => sum + height(t) + gap, -gap);
}

// 下のトピックも含めた高さ
function height(t: Topic): number {
  let h = heights.get(t);
  if (h === undefined) heights.set(t, h = t.folded || t.children.length === 0 ? normalSize(t).h : Math.max(normalSize(t).h, stack(t.children, GAP_Y)));
  return h;
}

// 中心のトピックに足すとき、低いほうの側を選ぶ
export function lighterSide(root: Topic): Side {
  const of = (side: Side): number => stack(root.children.filter(t => t.side === side), GAP_BRANCH);
  return of("left") < of("right") ? "left" : "right";
}

// 見えているトピックを、木の並びの順に並べる
export function layout(root: Topic): Map<number, Box> {
  const boxes = new Map<number, Box>();
  const place = (topics: readonly Topic[], parent: Box, side: Side, gap: number): void => {
    let top = Math.round(parent.y + parent.h / 2 - stack(topics, gap) / 2);
    for (const t of topics) {
      const { w, h, lines } = normalSize(t);
      const space = height(t);
      const box: Box = {
        topic: t, parent, side, depth: parent.depth + 1, w, h, lines,
        x: side === "right" ? parent.x + parent.w + GAP_X : parent.x - GAP_X - w,
        y: top + Math.round((space - h) / 2),
      };
      boxes.set(t.id, box);
      if (!t.folded) place(t.children, box, side, GAP_Y);
      top += space + gap;
    }
  };
  const size = sizeOf(root.text, CENTER);
  const center: Box = { topic: root, parent: null, side: null, depth: 0, x: -Math.round(size.w / 2), y: -size.h / 2, ...size };
  boxes.set(root.id, center);
  for (const side of ["right", "left"] as const) place(root.children.filter(t => t.side === side), center, side, GAP_BRANCH);
  return boxes;
}
