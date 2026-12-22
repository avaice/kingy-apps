// 図を canvas に描く。画面と画像の書き出しで使う
import { CENTER, NORMAL, type Box } from "./layout.ts";

export interface Rect { x: number; y: number; w: number; h: number }

const LINE = "#9c9c9c";
const INK = "#222222";
export const ACCENT = "#1375bf";
export const KNOB = 6; // 折りたたみボタンの半径

const channels = (color: string): number[] => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));

// 塗った色に合う、線の色
function shade(color: string): string {
  return `rgb(${channels(color).map(v => Math.round(v * 0.62)).join(",")})`;
}

function inkOn(color: string): string {
  const [r, g, b] = channels(color);
  return r * 0.3 + g * 0.59 + b * 0.11 < 128 ? "#ffffff" : INK;
}

// 線の色は、色を付けたトピックから先の枝に続く
function lineColor(box: Box): string {
  for (let b: Box | null = box; b !== null && b.parent !== null; b = b.parent) if (b.topic.color !== "") return shade(b.topic.color);
  return LINE;
}

// 折りたたみボタンの中心。なければ null
export function knobOf(box: Box): { x: number; y: number } | null {
  if (box.side === null || box.topic.children.length === 0) return null;
  return { x: box.side === "right" ? box.x + box.w + KNOB + 1 : box.x - KNOB - 1, y: box.y + box.h / 2 };
}

export function bounds(boxes: Iterable<Box>): Rect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function path(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}

function drawLink(c: CanvasRenderingContext2D, from: Box, to: Box): void {
  const right = to.side === "right";
  const [x1, y1] = [right ? from.x + from.w : from.x, from.y + from.h / 2];
  const [x2, y2] = [right ? to.x : to.x + to.w, to.y + to.h / 2];
  const middle = (x1 + x2) / 2;
  c.beginPath();
  c.moveTo(x1, y1);
  c.bezierCurveTo(middle, y1, middle, y2, x2, y2);
  c.strokeStyle = lineColor(to);
  c.lineWidth = 1.5;
  c.stroke();
}

export function drawTopic(c: CanvasRenderingContext2D, box: Box, hot: boolean): void {
  const center = box.parent === null;
  const style = center ? CENTER : NORMAL;
  const { topic, x, y, w, h } = box;
  path(c, x + 0.5, y + 0.5, w - 1, h - 1, center ? 4 : 3);
  const fill = topic.color || (center ? ACCENT : "#ffffff");
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = hot ? ACCENT : center && topic.color === "" ? shade(ACCENT) : lineColor(box);
  c.lineWidth = 1;
  c.stroke();
  c.fillStyle = inkOn(fill);
  c.font = style.font;
  box.lines.forEach((line, i) => c.fillText(line, x + style.padX, y + style.padY + i * style.line + (style.line + style.size) / 2 - 2));
}

function drawKnob(c: CanvasRenderingContext2D, box: Box, hot: boolean): void {
  const at = knobOf(box);
  if (at === null) return;
  c.beginPath();
  c.arc(at.x, at.y, KNOB - 0.5, 0, Math.PI * 2);
  c.fillStyle = hot ? "#d6ecff" : "#ffffff";
  c.fill();
  c.strokeStyle = hot ? ACCENT : LINE;
  c.lineWidth = 1;
  c.stroke();
  c.beginPath();
  c.moveTo(at.x - 3, at.y);
  c.lineTo(at.x + 3, at.y);
  if (box.topic.folded) {
    c.moveTo(at.x, at.y - 3);
    c.lineTo(at.x, at.y + 3);
  }
  c.strokeStyle = "#4a505b";
  c.stroke();
}

export interface Marks { selected?: number; hot?: number; hotKnob?: number; hidden?: number }

// area に掛かるものだけを描く
export function draw(c: CanvasRenderingContext2D, boxes: Map<number, Box>, area: Rect, marks: Marks = {}): void {
  const meets = (x1: number, y1: number, x2: number, y2: number): boolean => x2 >= area.x && x1 <= area.x + area.w && y2 >= area.y && y1 <= area.y + area.h;
  for (const box of boxes.values()) {
    const { parent } = box;
    if (parent && meets(Math.min(box.x, parent.x), Math.min(box.y, parent.y), Math.max(box.x + box.w, parent.x + parent.w), Math.max(box.y + box.h, parent.y + parent.h))) drawLink(c, parent, box);
  }
  for (const box of boxes.values()) {
    if (!meets(box.x - KNOB * 3, box.y - 4, box.x + box.w + KNOB * 3, box.y + box.h + 4)) continue;
    const { id } = box.topic;
    drawKnob(c, box, id === marks.hotKnob);
    if (id === marks.hidden) continue;
    drawTopic(c, box, id === marks.hot);
    if (id === marks.selected) {
      path(c, box.x - 2, box.y - 2, box.w + 4, box.h + 4, 5);
      c.strokeStyle = ACCENT;
      c.lineWidth = 2;
      c.stroke();
    }
  }
}
