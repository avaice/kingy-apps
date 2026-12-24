// 街の表示。#map に街と車を、#over に選んでいる所を描く
import type { Plan } from "./build.ts";
import { type Fields, trouble, within } from "./sim.ts";
import { building, car, emptyLot, grassTile, HALF_H, HALF_W, roadTile, setScale, sign, type Sprite, TALLEST, trees, waterTile, ZONE } from "./sprites.ts";
import { AVENUE, FACTORY, HOME, isLot, isRoad, KINDS, neighbors, NONE, PARK, ROAD, SHOP, type Town, TREE, WATER } from "./town.ts";
import { crowd, delay } from "./traffic.ts";
import { $ } from "./ui.ts";

const map = $("map") as HTMLCanvasElement;
const over = $("over") as HTMLCanvasElement;
const back = document.createElement("canvas"); // 車のいない街
const mini = $("mini") as HTMLCanvasElement;
const context = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => canvas.getContext("2d") as CanvasRenderingContext2D;
const patch = document.createElement("canvas"); // 一部だけを描き直すときの下書き
const front = context(map), top = context(over), base = context(back), small = context(mini), draft = context(patch);

export const ZOOMS = [0.5, 1, 2];
const OUTSIDE = "#d4d4d4", GRASS_COLOR = "#a3cf8b";

export interface Point { x: number; y: number }
interface Rect { x: number; y: number; w: number; h: number }

export type Overlay = "" | "smoke" | "traffic" | "mood";
// 重ねる色。下限の低い順
export const SCALES: Record<Exclude<Overlay, "">, [from: number, color: string][]> = {
  smoke: [[8, "#ded0e4"], [15, "#c3a2cf"], [25, "#a06ab0"], [40, "#783a8c"]],
  traffic: [[0, "#58b06a"], [0.5, "#e8c84a"], [1, "#ea8a34"], [1.5, "#d0382a"]],
  mood: [[0, "#d0382a"], [30, "#ea8a34"], [45, "#e8c84a"], [60, "#9acb62"], [75, "#3f9f55"]],
};

export const view = {
  town: null as unknown as Town,
  fields: null as unknown as Fields,
  zoom: 1,
  center: { x: 0, y: 0 } as Point, // 画面の中央に来る所（拡大率 1 の画素）
  plan: null as Plan | null, // 建てようとしているもの
  cursor: -1, // 選んでいるマス
  overlay: "" as Overlay, // 街に重ねて見せるもの
};

const scale = (): number => view.zoom * devicePixelRatio;
// 街の (0, 0) の、画面の上での位置（画素）
const origin = (): Point => ({ x: Math.round(map.width / 2 - view.center.x * scale()), y: Math.round(map.height / 2 - view.center.y * scale()) });

// 見た目の違いを決める、マスごとの決まった数
function seed(i: number): number {
  let n = Math.imul(i + 1, 0x9e3779b1);
  n ^= n >>> 15;
  n = Math.imul(n, 0x85ebca6b);
  return (n ^ n >>> 13) >>> 8;
}

// つながる向き。neighbors と違い、端でも位置が変わらないようにする
function links(i: number, joined: (n: number) => boolean): number {
  const { size } = view.town, x = i % size;
  return (i >= size && joined(i - size) ? 1 : 0) | (x < size - 1 && joined(i + 1) ? 2 : 0)
    | (i < size * (size - 1) && joined(i + size) ? 4 : 0) | (x > 0 && joined(i - 1) ? 8 : 0);
}

// ---- 街 ----
function groundOf(i: number): Sprite | null {
  const { terrain, kind, level } = view.town;
  if (isRoad(kind[i])) return roadTile(links(i, n => isRoad(kind[n])), terrain[i] === WATER, kind[i] === AVENUE);
  if (terrain[i] === WATER) return waterTile(seed(i), links(i, n => terrain[n] !== WATER));
  if (isLot(kind[i]) && level[i] === 0) return emptyLot(kind[i]);
  return seed(i) % 3 === 0 ? null : grassTile(seed(i));
}

// 地面の上に立つもの。車を描くたびに調べるので、変わるまで覚えておく
let things: (Sprite | null | undefined)[] = [];

function objectOf(i: number): Sprite | null {
  const known = things[i];
  return known === undefined ? things[i] = findObject(i) : known;
}

// 大きな建物は、奥のマスだけが持つ
function findObject(i: number): Sprite | null {
  const { terrain, kind, level, origin } = view.town;
  if (kind[i] === NONE) return terrain[i] === TREE ? trees(seed(i)) : null;
  if (isRoad(kind[i]) || origin[i] !== i || isLot(kind[i]) && level[i] === 0) return null;
  return building(kind[i], level[i], seed(i));
}

// 奥から s 番目の斜めの列にあるマス。x は画面での位置（マスの半分の幅を 1 とする）
function row(s: number, from: number, to: number, run: (i: number, x: number) => void): void {
  const { size } = view.town;
  const first = Math.max(from, -s, s - 2 * (size - 1)), last = Math.min(to, s, 2 * (size - 1) - s);
  for (let d = first + (first + s & 1); d <= last; d += 2) run((s - d) / 2 * size + (s + d) / 2, d);
}

// 大きな建物は、真ん中の列で描くと前後が正しくなる
function objects(s: number, from: number, to: number, run: (sprite: Sprite, x: number, s: number) => void): void {
  const { kind } = view.town;
  row(s - 1, from - 1, to + 1, (i, x) => {
    const sprite = objectOf(i);
    if (sprite && KINDS[kind[i]].size === 2) run(sprite, x, s - 1);
  });
  row(s, from, to, (i, x) => {
    const sprite = objectOf(i);
    if (sprite && KINDS[kind[i]].size === 1) run(sprite, x, s);
  });
}

// 画面の r の範囲を、c の左上に描く
function drawTown(c: CanvasRenderingContext2D, r: Rect): void {
  const { town, fields } = view, o = origin(), w = HALF_W * scale(), h = HALF_H * scale(), last = 2 * (town.size - 1);
  c.fillStyle = OUTSIDE;
  c.fillRect(0, 0, r.w, r.h);
  o.x -= r.x;
  o.y -= r.y;
  c.fillStyle = GRASS_COLOR;
  c.beginPath();
  c.moveTo(o.x, o.y);
  c.lineTo(o.x + town.size * w, o.y + town.size * h);
  c.lineTo(o.x, o.y + town.size * h * 2);
  c.lineTo(o.x - town.size * w, o.y + town.size * h);
  c.fill();
  const from = Math.floor(-o.x / w) - 1, to = Math.ceil((r.w - o.x) / w) + 1;
  const first = Math.max(0, Math.floor(-o.y / h) - 2), bottom = (r.h - o.y) / h;
  const put = (sprite: Sprite, x: number, s: number): void => c.drawImage(sprite.image, Math.round(o.x + x * w) + sprite.x, Math.round(o.y + s * h) + sprite.y);
  for (let s = first; s <= Math.min(last, bottom); s++) {
    row(s, from, to, (i, x) => {
      const sprite = groundOf(i);
      if (sprite) put(sprite, x, s);
    });
  }
  const signs: [Sprite, number, number][] = [];
  for (let s = first - 1; s <= Math.min(last + 1, bottom + TALLEST / HALF_H); s++) {
    if (s < 0) continue;
    objects(s, from, to, (sprite, x, s) => put(sprite, x, s));
    row(s, from, to, (i, x) => {
      if (town.kind[i] === NONE || isRoad(town.kind[i]) || town.kind[i] === PARK || town.origin[i] !== i) return;
      const why = trouble(town, fields, i);
      if (why) signs.push([sign(why), x, s + KINDS[town.kind[i]].size]);
    });
  }
  for (const [sprite, x, s] of signs) put(sprite, x, s);
}

// ---- 車 ----
interface Car { from: Point; at: number; to: number; way: number; step: number; color: number; drawn: Rect | null }
let cars: Car[] = [];
const CAR_MAX = 100, LANE = 0.17, CAR_SPEED = 1.1; // 1 秒に進むマス数

// 車の動きは街の育ち方と関係ないので、街の乱数は使わない
let dice = 1;
function chance(): number {
  dice = Math.imul(dice, 48271) >>> 0 || 1;
  return dice / 2 ** 32;
}

// 左側を走る
function lane(tile: number, way: number): Point {
  const { size } = view.town;
  const [u, v] = way === 1 ? [1, 0] : way === -1 ? [-1, 0] : [0, Math.sign(way)];
  return { x: tile % size + 0.5 + v * LANE, y: Math.floor(tile / size) + 0.5 - u * LANE };
}

function turn(car: Car): boolean {
  const { fields, town: { size, kind } } = view;
  if (!isRoad(kind[car.to])) return false;
  const ways = neighbors(size, car.to).filter(n => isRoad(kind[n]));
  if (ways.length === 0) return false;
  const forward = ways.filter(n => n !== car.at), open = forward.length > 0 ? forward : ways;
  // 人の多い道ほど選ばれる
  let left = chance() * open.reduce((sum, n) => sum + 5 + fields.load[n], 0);
  const next = open.find(n => (left -= 5 + fields.load[n]) < 0) ?? open[0];
  car.from = lane(car.to, car.way);
  car.way = next - car.to;
  car.at = car.to;
  car.to = next;
  car.step %= 1;
  return true;
}

// 人口に合わせて車を増やし、道路のなくなった車を消す
function traffic(): void {
  const { town, fields } = view;
  const count = Math.min(CAR_MAX, Math.floor(fields.people / 20));
  if (cars.length > count) cars.length = count;
  for (let tries = 0; cars.length < count && tries < 60; tries++) {
    const at = Math.floor(chance() * town.kind.length);
    if (!isRoad(town.kind[at]) || chance() > 0.1 + crowd(town, fields, at)) continue;
    const car: Car = { from: { x: 0, y: 0 }, at: -1, to: at, way: 1, step: 0, color: Math.floor(chance() * 6), drawn: null };
    if (turn(car)) cars.push(car);
  }
}

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function erase(car: Car): void {
  if (car.drawn) front.putImageData(base.getImageData(car.drawn.x, car.drawn.y, car.drawn.w, car.drawn.h), car.drawn.x, car.drawn.y);
  car.drawn = null;
}

function sizePatch(w: number, h: number): void {
  patch.width = w; // 中身も消える
  patch.height = h;
}

function drawCars(): void {
  const { town } = view, o = origin(), w = HALF_W * scale(), h = HALF_H * scale();
  const screen = { x: 0, y: 0, w: map.width, h: map.height };
  cars.forEach(erase);
  // 奥の車から描く
  const placed = cars.map(it => {
    const to = lane(it.to, it.way);
    const u = it.from.x + (to.x - it.from.x) * it.step, v = it.from.y + (to.y - it.from.y) * it.step;
    return { it, u, v };
  }).sort((a, b) => a.u + a.v - b.u - b.v);
  for (const { it, u, v } of placed) {
    const sprite = car(it.color, Math.abs(it.way) === 1);
    const x = Math.round(o.x + (u - v) * w), y = Math.round(o.y + (u + v) * h);
    const r = { x: x - Math.ceil(w * 0.3), y: y - Math.ceil(h * 0.75), w: Math.ceil(w * 0.6), h: Math.ceil(h * 1.05) };
    if (!overlaps(r, screen)) continue;
    sizePatch(r.w, r.h);
    draft.drawImage(sprite.image, x + sprite.x - r.x, y + sprite.y - r.y);
    // 手前の建物で隠す
    const from = Math.floor((r.x - o.x) / w) - 1, to = Math.ceil((r.x + r.w - o.x) / w) + 1;
    const start = Math.floor(u) + Math.floor(v) + 1, last = Math.min(2 * town.size - 1, (r.y + r.h - o.y + TALLEST * scale()) / h);
    for (let s = start; s <= last; s++) {
      objects(s, from, to, (thing, tx, ts) => {
        if (o.y + ts * h + thing.y >= r.y + r.h) return;
        const at = { x: Math.round(o.x + tx * w) + thing.x, y: Math.round(o.y + ts * h) + thing.y, w: thing.image.width, h: thing.image.height };
        if (overlaps(at, r)) draft.drawImage(thing.image, at.x - r.x, at.y - r.y);
      });
    }
    front.drawImage(patch, r.x, r.y);
    it.drawn = r;
  }
}

export function drive(ms: number): void {
  for (const it of cars) it.step += ms / 1000 * CAR_SPEED / delay(view.town, view.fields, it.to);
  cars = cars.filter(it => {
    if (it.step < 1 || turn(it)) return true;
    erase(it);
    return false;
  });
  traffic();
  drawCars();
}

// ---- 選んでいる所 ----
function diamonds(tiles: Iterable<number>, fill: string, stroke = ""): void {
  const { size } = view.town, o = origin(), w = HALF_W * scale(), h = HALF_H * scale();
  top.beginPath();
  for (const i of tiles) {
    const x = i % size, y = Math.floor(i / size), sx = o.x + (x - y) * w, sy = o.y + (x + y) * h;
    if (sx < -w || sx > over.width + w || sy < -2 * h || sy > over.height) continue;
    top.moveTo(sx, sy);
    top.lineTo(sx + w, sy + h);
    top.lineTo(sx, sy + 2 * h);
    top.lineTo(sx - w, sy + h);
    top.closePath();
  }
  top.fillStyle = fill;
  top.fill();
  if (stroke === "") return;
  top.strokeStyle = stroke;
  top.lineWidth = Math.max(1.5, scale() * 1.5);
  top.stroke();
}

// 重ねて見せる値。見せるものがなければ -1
function amount(i: number): number {
  const { town, fields, overlay } = view;
  if (overlay === "smoke") return fields.smoke[i];
  if (overlay === "traffic") return fields.load[i] > 0 ? crowd(town, fields, i) : -1;
  return town.kind[i] === HOME && town.level[i] > 0 ? fields.mood.homes[i] : -1;
}

function drawOver(): void {
  const { town, fields } = view, made = view.plan;
  top.clearRect(0, 0, over.width, over.height);
  if (view.overlay !== "") {
    const scale = SCALES[view.overlay], tiles = scale.map((): number[] => []);
    for (let i = 0; i < town.kind.length; i++) {
      const value = amount(i);
      let at = scale.length - 1;
      while (at >= 0 && !(value >= scale[at][0])) at--;
      if (at >= 0) tiles[at].push(i);
    }
    top.globalAlpha = 0.65;
    tiles.forEach((list, at) => diamonds(list, scale[at][1]));
    top.globalAlpha = 1;
  }
  if (made && typeof made.tool === "number" && KINDS[made.tool].radius > 0) {
    // いま届いている所と、置くと届く所
    const { cover, radius, size } = KINDS[made.tool];
    const now: number[] = [], next: number[] = [];
    for (let i = 0; i < fields.cover.length; i++) if (fields.cover[i] & cover) now.push(i);
    diamonds(now, "rgba(40,120,220,0.28)");
    if (made.good.length > 0) within(town.size, made.good[0], size, radius, i => { if (!(fields.cover[i] & cover)) next.push(i); });
    diamonds(next, "rgba(255,255,255,0.45)");
  }
  if (!made || made.tool === "look") {
    if (view.cursor >= 0) diamonds([view.cursor], "rgba(255,255,255,0.35)", "#ffffff");
    return;
  }
  const bad = made.poor || made.tool === "clear";
  const color = typeof made.tool === "number" ? ZONE[made.tool] ?? "#ffffff" : "#4caf50";
  top.globalAlpha = 0.6;
  diamonds(made.good, bad ? "#e04a3a" : color, bad ? "#a82a1e" : "#ffffff");
  diamonds(made.bad, "#e04a3a", "#a82a1e");
  top.globalAlpha = 1;
  if (made.good.length === 0 && made.bad.length === 0 && view.cursor >= 0) diamonds([view.cursor], "rgba(255,255,255,0.35)", "#ffffff");
  // 置く建物を透かして見せる
  if (typeof made.tool === "number" && made.good.length > 0 && !isLot(made.tool) && !isRoad(made.tool)) {
    const i = made.good[0], x = i % town.size, y = Math.floor(i / town.size), o = origin(), sprite = building(made.tool, 0, 0);
    top.globalAlpha = made.poor ? 0.4 : 0.8;
    top.drawImage(sprite.image, Math.round(o.x + (x - y) * HALF_W * scale()) + sprite.x, Math.round(o.y + (x + y) * HALF_H * scale()) + sprite.y);
    top.globalAlpha = 1;
  }
}

// ---- 全体の地図 ----
const MINI_COLORS: Record<number, number[]> = { [ROAD]: [95, 100, 108], [AVENUE]: [70, 74, 82], [HOME]: [76, 175, 80], [SHOP]: [63, 143, 216], [FACTORY]: [224, 165, 46] };
const picture = document.createElement("canvas"); // 1 マス 1 画素
let pictured = false;

function paintPicture(): void {
  const { town } = view, { size } = town;
  picture.width = picture.height = size;
  const c = context(picture), data = c.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const k = town.kind[i];
    let color = k !== NONE ? MINI_COLORS[k] ?? [217, 80, 60] : town.terrain[i] === WATER ? [111, 177, 220] : town.terrain[i] === TREE ? [110, 165, 95] : [163, 207, 139];
    if (isLot(k) && town.level[i] === 0) color = color.map(v => Math.round(v * 0.45 + 140));
    data.data.set(color, i * 4);
    data.data[i * 4 + 3] = 255;
  }
  c.putImageData(data, 0, 0);
  pictured = true;
}

function drawMini(): void {
  const { size } = view.town, w = mini.width, h = mini.height;
  if (!pictured) paintPicture();
  small.setTransform(1, 0, 0, 1, 0, 0);
  small.clearRect(0, 0, w, h);
  small.setTransform(w / 2 / size, h / 2 / size, -w / 2 / size, h / 2 / size, w / 2, 0);
  small.drawImage(picture, 0, 0);
  small.setTransform(1, 0, 0, 1, 0, 0);
  const k = w / (size * HALF_W * 2), s = scale(); // 地図の 1 画素あたり
  const [vw, vh] = [map.width / s * k, map.height / s * k];
  small.strokeStyle = "#222222";
  small.lineWidth = devicePixelRatio;
  small.strokeRect(w / 2 + view.center.x * k - vw / 2, view.center.y * k - vh / 2, vw, vh);
}

export function lookFromMini(e: MouseEvent): void {
  const { left, top, width } = mini.getBoundingClientRect();
  const k = view.town.size * HALF_W * 2 / width;
  moveTo({ x: (e.clientX - left - width / 2) * k, y: (e.clientY - top) * k });
}

// ---- 描き直し ----
let drawn: Point | null = null; // back に描いたときの、街の (0, 0) の位置。描き直すなら null
let waiting = false, all = false, marked = false, mapped = false, mapping = 0;
let tiles: number[] = [];

function wait(): void {
  if (waiting) return;
  waiting = true;
  requestAnimationFrame(render);
}

// 画面を動かしたか、拡大したとき
function redrawView(): void {
  all = true;
  wait();
}

// 街が変わったとき
export function redraw(): void {
  const { kind } = view.town;
  cars = cars.filter(it => isRoad(kind[it.at]) && isRoad(kind[it.to]));
  things = [];
  pictured = false;
  drawn = null;
  redrawView();
}

export function redrawOver(): void {
  marked = true;
  wait();
}

export function redrawTiles(changed: number[]): void {
  for (const i of changed) things[i] = undefined;
  tiles.push(...changed);
  pictured = false;
  // 育つたびに全体の地図まで描くと重いので、1 秒ごとにまとめる
  mapping ||= window.setTimeout(() => {
    mapping = 0;
    mapped = true;
    wait();
  }, 1000);
  wait();
}

function drawPart(x: number, y: number, w: number, h: number): void {
  const r = { x: Math.max(0, x), y: Math.max(0, y), w: 0, h: 0 };
  r.w = Math.min(back.width, x + w) - r.x;
  r.h = Math.min(back.height, y + h) - r.y;
  if (r.w <= 0 || r.h <= 0) return;
  sizePatch(r.w, r.h);
  drawTown(draft, r);
  base.drawImage(patch, r.x, r.y);
  front.drawImage(patch, r.x, r.y);
}

// 画面を動かしただけなら、前の絵をずらして、新しく見える所だけを描く
function drawBack(): void {
  const o = origin(), { width: w, height: h } = back;
  const dx = drawn ? o.x - drawn.x : w, dy = drawn ? o.y - drawn.y : h;
  drawn = o;
  if (Math.abs(dx) >= w || Math.abs(dy) >= h) drawTown(base, { x: 0, y: 0, w, h });
  const image = base.getImageData(0, 0, w, h); // canvas どうしの drawImage より速い
  if (Math.abs(dx) >= w || Math.abs(dy) >= h) return front.putImageData(image, 0, 0);
  if (dx !== 0 || dy !== 0) base.putImageData(image, dx, dy);
  front.putImageData(image, dx, dy);
  if (dx !== 0) drawPart(dx > 0 ? 0 : w + dx, 0, Math.abs(dx), h);
  if (dy !== 0) drawPart(0, dy > 0 ? 0 : h + dy, w, Math.abs(dy));
}

function render(): void {
  waiting = false;
  if (setScale(scale())) {
    things = [];
    drawn = null;
  }
  // 変わった所が多ければ、全体を描くほうが速い
  if (all || tiles.length > 24) {
    if (tiles.length > 0) drawn = null;
    drawBack();
    for (const it of cars) it.drawn = null;
    drawCars();
    marked = mapped = true;
  } else if (tiles.length > 0) {
    const { size } = view.town, o = origin(), s = scale();
    for (const i of new Set(tiles)) {
      const x = Math.floor(o.x + (i % size - Math.floor(i / size) - 1) * HALF_W * s) - 2, y = Math.floor(o.y + (i % size + Math.floor(i / size)) * HALF_H * s - TALLEST * s) - 2;
      drawPart(x, y, Math.ceil(HALF_W * 2 * s) + 4, Math.ceil((TALLEST + HALF_H * 2 + 12) * s) + 4);
    }
    drawCars();
  }
  if (marked) drawOver();
  if (mapped) drawMini();
  all = marked = mapped = false;
  tiles = [];
}

// ---- 移動と拡大 ----
export function moveTo(p: Point): void {
  const { size } = view.town;
  view.center = { x: Math.max(-size * HALF_W, Math.min(size * HALF_W, p.x)), y: Math.max(0, Math.min(size * HALF_H * 2, p.y)) };
  redrawView();
}

export function moveBy(x: number, y: number): void {
  moveTo({ x: view.center.x + x / view.zoom, y: view.center.y + y / view.zoom });
}

export function pointOf(e: MouseEvent): Point {
  const { left, top } = over.getBoundingClientRect();
  return { x: e.clientX - left, y: e.clientY - top };
}

// p の所を動かさずに拡大する
export function setZoom(zoom: number, p: Point = { x: over.clientWidth / 2, y: over.clientHeight / 2 }): void {
  const [dx, dy] = [p.x - over.clientWidth / 2, p.y - over.clientHeight / 2];
  const at = { x: view.center.x + dx / view.zoom, y: view.center.y + dy / view.zoom };
  view.zoom = zoom;
  moveTo({ x: at.x - dx / zoom, y: at.y - dy / zoom });
}

// 画面の点にあるマス。街の外なら -1
export function tileAt(p: Point): number {
  const { size } = view.town;
  const x = (view.center.x + (p.x - over.clientWidth / 2) / view.zoom) / HALF_W, y = (view.center.y + (p.y - over.clientHeight / 2) / view.zoom) / HALF_H;
  const u = Math.floor((x + y) / 2), v = Math.floor((y - x) / 2);
  return u < 0 || v < 0 || u >= size || v >= size ? -1 : v * size + u;
}

export const middle = (): number => tileAt({ x: over.clientWidth / 2, y: over.clientHeight / 2 });

// マスが画面の端に近ければ、見える所まで動かす
export function reveal(i: number): void {
  const { size } = view.town, x = (i % size - Math.floor(i / size)) * HALF_W, y = (i % size + Math.floor(i / size) + 1) * HALF_H;
  const [w, h] = [over.clientWidth / 2 / view.zoom - HALF_W * 2, over.clientHeight / 2 / view.zoom - HALF_H * 3];
  const near = (at: number, center: number, half: number): number => (Math.abs(at - center) <= half ? center : at > center ? at - Math.max(0, half) : at + Math.max(0, half));
  const next = { x: near(x, view.center.x, w), y: near(y, view.center.y, h) };
  if (next.x !== view.center.x || next.y !== view.center.y) moveTo(next);
}

export function lookAt(i: number): void {
  const { size } = view.town;
  moveTo({ x: (i % size - Math.floor(i / size)) * HALF_W, y: (i % size + Math.floor(i / size) + 1) * HALF_H });
}

export function resize(): void {
  const ratio = devicePixelRatio, { clientWidth: w, clientHeight: h } = $("body");
  drawn = null;
  for (const canvas of [map, over, back]) {
    canvas.width = Math.max(1, Math.round(w * ratio));
    canvas.height = Math.max(1, Math.round(h * ratio));
  }
  for (const canvas of [map, over]) {
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }
  mini.width = Math.round(mini.clientWidth * ratio);
  mini.height = Math.round(mini.clientHeight * ratio);
  redrawView();
}

export function show(town: Town, fields: Fields): void {
  view.town = town;
  view.fields = fields;
  view.plan = null;
  view.cursor = -1;
  cars = [];
  redraw();
  // 街があればその真ん中、なければ地図の真ん中を見る
  let [x, y, n] = [0, 0, 0];
  for (let i = 0; i < town.kind.length; i++) {
    if (town.kind[i] === NONE) continue;
    x += i % town.size;
    y += Math.floor(i / town.size);
    n++;
  }
  lookAt(n > 0 ? Math.round(y / n) * town.size + Math.round(x / n) : openLand(town));
}

// 建てやすそうな、広く空いた所。地図の真ん中に近いほうを選ぶ
function openLand(town: Town): number {
  const { size, terrain } = town, half = size / 2;
  let best = 0, most = -Infinity;
  for (let y = 4; y < size - 4; y += 2) {
    for (let x = 4; x < size - 4; x += 2) {
      let score = -Math.hypot(x - half, y - half) * 1.5;
      within(size, y * size + x, 1, 7, i => { score += terrain[i] === WATER ? -1 : terrain[i] === TREE ? 0.5 : 1; });
      if (score > most) [best, most] = [y * size + x, score];
    }
  }
  return best;
}
