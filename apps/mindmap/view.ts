// 図の表示。スクロールするのは中身のない #space で、図は見えている分だけを #paper に描く
import { ACCENT, bounds, draw, drawTopic, KNOB, knobOf, type Marks, type Rect } from "./draw.ts";
import type { Box } from "./layout.ts";
import { $ } from "./ui.ts";

const paper = $("paper") as HTMLCanvasElement;
const scroll = $("scroll");
const c = paper.getContext("2d") as CanvasRenderingContext2D;
export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

export interface Point { x: number; y: number }
// ドラッグしているトピックと、落とす所
export interface Drag { box: Box; at: Point; line: Rect | null; target: Box | null }

export const view = {
  boxes: new Map<number, Box>(),
  marks: {} as Marks,
  drag: null as Drag | null,
  zoom: 1,
  width: 0,
  height: 0,
  moved: (): void => {}, // 図がスクロールか拡大で動いた
};

let offset: Point = { x: 0, y: 0 }; // スクロールする面の上での、図の (0, 0) の位置
let waiting = false;

export const toScreen = (p: Point): Point => ({ x: p.x * view.zoom + offset.x - scroll.scrollLeft, y: p.y * view.zoom + offset.y - scroll.scrollTop });
export const toMap = (p: Point): Point => ({ x: (p.x + scroll.scrollLeft - offset.x) / view.zoom, y: (p.y + scroll.scrollTop - offset.y) / view.zoom });

export function pointOf(e: MouseEvent): Point {
  const { left, top } = scroll.getBoundingClientRect();
  return { x: e.clientX - left, y: e.clientY - top };
}

// 図の map の位置が、画面の screen に来るようにする
function hold(map: Point, screen: Point): void {
  const area = bounds(view.boxes.values());
  const { width, height, zoom } = view;
  // どの端も画面の中央まで動かせるように、周りを画面の半分ずつ空ける
  offset = { x: Math.round(width / 2 - area.x * zoom), y: Math.round(height / 2 - area.y * zoom) };
  $("space").style.width = `${Math.round(area.w * zoom + width)}px`;
  $("space").style.height = `${Math.round(area.h * zoom + height)}px`;
  scroll.scrollLeft = Math.round(map.x * zoom + offset.x - screen.x);
  scroll.scrollTop = Math.round(map.y * zoom + offset.y - screen.y);
  queue();
}

// 中心のトピックを動かさずに、図を差し替える
export function setBoxes(boxes: Map<number, Box>): void {
  const at = toScreen({ x: 0, y: 0 });
  view.boxes = boxes;
  hold({ x: 0, y: 0 }, at);
}

// 全体が入るなら全体を、入らないなら中心のトピックを、画面の中央に置く
export function center(): void {
  const { x, y, w, h } = bounds(view.boxes.values());
  const fits = w * view.zoom <= view.width - 48 && h * view.zoom <= view.height - 48;
  hold(fits ? { x: x + w / 2, y: y + h / 2 } : { x: 0, y: 0 }, { x: Math.round(view.width / 2), y: Math.round(view.height / 2) });
}

export function setZoom(zoom: number, at: Point = { x: view.width / 2, y: view.height / 2 }): void {
  const map = toMap(at);
  view.zoom = zoom;
  hold(map, at);
}

export function resize(): void {
  const middle = toMap({ x: view.width / 2, y: view.height / 2 });
  view.width = $("body").clientWidth;
  view.height = $("body").clientHeight;
  paper.width = Math.round(view.width * devicePixelRatio);
  paper.height = Math.round(view.height * devicePixelRatio);
  paper.style.width = `${view.width}px`;
  paper.style.height = `${view.height}px`;
  hold(middle, { x: view.width / 2, y: view.height / 2 });
}

export function scrollBy(x: number, y: number): void {
  scroll.scrollLeft += x;
  scroll.scrollTop += y;
}

export function reveal(box: Box): void {
  const { x, y } = toScreen(box);
  const [w, h] = [box.w * view.zoom, box.h * view.zoom];
  const need = (from: number, size: number, room: number): number => (from < 24 || size > room - 48 ? from - 24 : Math.max(0, from + size + 24 - room));
  scrollBy(Math.round(need(x, w, view.width)), Math.round(need(y, h, view.height)));
}

export function boxAt(p: Point, pad = 0): Box | null {
  for (const box of view.boxes.values()) {
    if (p.x >= box.x && p.x < box.x + box.w && p.y >= box.y - pad && p.y < box.y + box.h + pad) return box;
  }
  return null;
}

export function knobAt(p: Point): Box | null {
  for (const box of view.boxes.values()) {
    const at = knobOf(box);
    if (at && Math.abs(p.x - at.x) <= KNOB + 1 && Math.abs(p.y - at.y) <= KNOB + 1) return box;
  }
  return null;
}

export function queue(): void {
  if (waiting) return;
  waiting = true;
  requestAnimationFrame(render);
}

function render(): void {
  waiting = false;
  const { width, height, zoom, drag } = view;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, paper.width, paper.height);
  const at = toScreen({ x: 0, y: 0 });
  const scale = zoom * devicePixelRatio;
  c.setTransform(scale, 0, 0, scale, Math.round(at.x * devicePixelRatio), Math.round(at.y * devicePixelRatio));
  draw(c, view.boxes, { ...toMap({ x: 0, y: 0 }), w: width / zoom, h: height / zoom }, view.marks);
  if (drag === null) return;
  c.globalAlpha = 0.6;
  drawTopic(c, { ...drag.box, x: drag.at.x, y: drag.at.y }, true);
  c.globalAlpha = 1;
  c.strokeStyle = ACCENT;
  c.lineWidth = 2;
  if (drag.line) {
    c.beginPath();
    c.moveTo(drag.line.x, drag.line.y);
    c.lineTo(drag.line.x + drag.line.w, drag.line.y + drag.line.h);
    c.stroke();
  } else if (drag.target) {
    const { x, y, w, h } = drag.target;
    c.strokeRect(x - 2, y - 2, w + 4, h + 4);
  }
}

scroll.addEventListener("scroll", () => {
  view.moved();
  queue();
});
