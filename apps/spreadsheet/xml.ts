// xlsx の中の XML を読む
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decode(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, number, name) => (name ? NAMED[name] ?? all : String.fromCodePoint(parseInt(hex ?? number, hex ? 16 : 10))));
}

// XML に書けない文字は、xlsx の決まりの _x000D_ の形にする
export function encode(text: string): string {
  if (!/[&<>"\r\u0000-\u0008\u000b-\u001f\ufffe\uffff]|_x/.test(text)) return text;
  return text.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/[\r\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, ch => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`);
}

export const unescape = (text: string): string => (text.includes("_x") ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : text);

// 名前空間の接頭辞を除いた、属性の値
export function attribute(source: string, name: string): string | undefined {
  for (let at = source.indexOf(name); at >= 0; at = source.indexOf(name, at + 1)) {
    const before = source.charCodeAt(at - 1);
    if (at > 0 && before > 32 && before !== 58) continue;
    let i = at + name.length;
    while (source.charCodeAt(i) <= 32) i++;
    if (source[i] !== "=") continue;
    i++;
    while (source.charCodeAt(i) <= 32) i++;
    const end = source.indexOf(source[i], i + 1);
    if (end >= 0) return decode(source.slice(i + 1, end));
  }
  return undefined;
}

// 開始タグ、終了タグ、文字を順に渡す。XML は切れ切れに渡してよい
export interface Handler { open(name: string, attributes: string): void; close(name: string): void; text(text: string): void }

export class Reader {
  #rest = "";
  #handler: Handler;

  constructor(handler: Handler) {
    this.#handler = handler;
  }

  push(text: string, last = false): void {
    const all = this.#rest + text;
    let at = 0;
    for (;;) {
      const from = all.indexOf("<", at);
      if (from < 0) break;
      if (from > at) this.#text(all.slice(at, from));
      at = from;
      const end = this.#tag(all, from);
      if (end < 0) break; // 途中で切れたタグは、次に回す
      at = end;
    }
    this.#rest = all.slice(at);
    if (last && this.#rest !== "" && this.#rest[0] !== "<") this.#text(this.#rest);
  }

  #text(text: string): void {
    this.#handler.text(decode(text));
  }

  // from の < から始まるタグを読み、その次の位置を返す。終わりがなければ -1
  #tag(all: string, from: number): number {
    const handler = this.#handler;
    const kind = all.charCodeAt(from + 1);
    if (kind === 33 || kind === 63) {
      if (all.length < from + 9) return -1;
      const data = all.startsWith("<![CDATA[", from);
      const close = data ? "]]>" : all.startsWith("<!--", from) ? "-->" : ">";
      const end = all.indexOf(close, from + 2);
      if (end < 0) return -1;
      if (data) handler.text(all.slice(from + 9, end));
      return end + close.length;
    }
    let end = all.indexOf(">", from);
    if (end < 0) return -1;
    if (kind === 47) {
      const name = all.slice(from + 2, end).trimEnd();
      handler.close(name.slice(name.indexOf(":") + 1));
      return end + 1;
    }
    let inside = all.slice(from + 1, end);
    // 属性の値の中の > は、タグの終わりではない
    for (let i = 0; i < inside.length;) {
      const double = inside.indexOf('"', i), one = inside.indexOf("'", i);
      if (double < 0 && one < 0) break;
      const quote = one < 0 || double >= 0 && double < one ? double : one;
      const shut = inside.indexOf(inside[quote], quote + 1);
      if (shut >= 0) i = shut + 1;
      else {
        end = all.indexOf(">", end + 1);
        if (end < 0) return -1;
        inside = all.slice(from + 1, end);
      }
    }
    const empty = inside[inside.length - 1] === "/";
    const space = inside.search(/[\s\/]/);
    const full = space < 0 ? inside : inside.slice(0, space);
    const name = full.slice(full.indexOf(":") + 1);
    handler.open(name, space < 0 ? "" : inside.slice(space, empty ? -1 : undefined));
    if (empty) handler.close(name);
    return end + 1;
  }
}

export interface Element { name: string; attributes: string; children: Element[]; text: string }

export function tree(xml: string): Element {
  const root: Element = { name: "", attributes: "", children: [], text: "" };
  const stack = [root];
  new Reader({
    open: (name, attributes) => {
      const node = { name, attributes, children: [], text: "" };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
    },
    close: () => {
      if (stack.length > 1) stack.pop();
    },
    text: text => {
      stack[stack.length - 1].text += text;
    },
  }).push(xml, true);
  return root;
}

export const child = (node: Element | undefined, ...path: string[]): Element | undefined => path.reduce((at, name) => at?.children.find(c => c.name === name), node);
export const children = (node: Element | undefined, name: string): Element[] => node?.children.filter(c => c.name === name) ?? [];
export const get = (node: Element | undefined, name: string): string | undefined => (node ? attribute(node.attributes, name) : undefined);
export const flag = (value: string | undefined): boolean => value === "1" || value === "true";
