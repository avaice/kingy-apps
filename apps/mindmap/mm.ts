// FreeMind のファイル（.mm）。Freeplane や XMind でも開ける
import { clean, topic, type Topic } from "./tree.ts";

export interface MindMap {
  root: Topic;
  attributes: string; // map 要素の属性
  rest: string; // map 要素の、node 以外の子要素
}

const OWN = new Set(["TEXT", "BACKGROUND_COLOR", "FOLDED", "POSITION"]);

const escape = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "&#xa;").replace(/\t/g, "&#x9;");

const attribute = (name: string, value: string): string => ` ${name}="${escape(value)}"`;

const others = (e: Element, own: Set<string>): string =>
  Array.from(e.attributes).filter(a => !own.has(a.name)).map(a => attribute(a.name, a.value)).join("");

const elements = (e: Element, name: string): Element[] => Array.from(e.children).filter(c => c.nodeName === name);

// 書式付きの文字から、段落ごとの文字を取り出す
function plain(rich: Element): string {
  const blocks = Array.from(rich.querySelectorAll("p, li, h1, h2, h3, td, pre"));
  const texts = blocks.filter(b => !blocks.some(other => other !== b && b.contains(other))).map(b => b.textContent ?? "");
  return (texts.length > 0 ? texts : [rich.textContent ?? ""]).map(s => s.replace(/\s+/g, " ").trim()).filter(s => s !== "").join("\n");
}

function read(e: Element, depth: number): Topic {
  const rich = elements(e, "richcontent").find(c => c.getAttribute("TYPE") === "NODE");
  const color = e.getAttribute("BACKGROUND_COLOR") ?? "";
  const known = /^#[0-9a-f]{6}$/i.test(color);
  const text = e.getAttribute("TEXT");
  const serializer = new XMLSerializer();
  const children: Topic[] = [];
  let rest = "";
  for (const child of Array.from(e.children)) {
    if (child.nodeName === "node") children.push(read(child, depth + 1));
    else if (child !== rich) rest += serializer.serializeToString(child) + "\n";
  }
  return topic(clean(rich ? plain(rich) : text ?? ""), {
    color: known ? color.toLowerCase() : "",
    folded: depth > 0 && children.length > 0 && e.getAttribute("FOLDED") === "true",
    side: /left/.test(e.getAttribute("POSITION") ?? "") ? "left" : "right",
    children,
    attributes: others(e, OWN) + (color !== "" && !known ? attribute("BACKGROUND_COLOR", color) : ""),
    rich: rich ? serializer.serializeToString(rich) + "\n" : "",
    rest,
  });
}

// 読めなければ null
export function parse(text: string): MindMap | null {
  const map = new DOMParser().parseFromString(text.replace(/^\ufeff/, ""), "application/xml").documentElement;
  const root = map?.nodeName === "map" ? elements(map, "node")[0] : undefined;
  if (!map || !root) return null;
  const serializer = new XMLSerializer();
  return {
    root: read(root, 0),
    attributes: others(map, new Set()),
    rest: Array.from(map.children).filter(c => c.nodeName !== "node").map(c => serializer.serializeToString(c) + "\n").join(""),
  };
}

export function serialize(map: MindMap): string {
  const out = [`<map${map.attributes || attribute("version", "1.0.1")}>\n`, map.rest];
  const write = (t: Topic, depth: number): void => {
    out.push("<node");
    if (t.rich === "") out.push(attribute("TEXT", t.text));
    if (t.color !== "") out.push(attribute("BACKGROUND_COLOR", t.color));
    if (t.folded) out.push(attribute("FOLDED", "true"));
    if (depth === 1) out.push(attribute("POSITION", t.side));
    out.push(t.attributes);
    if (t.rich === "" && t.rest === "" && t.children.length === 0) return void out.push("/>\n");
    out.push(">\n", t.rich, t.rest);
    for (const child of t.children) write(child, depth + 1);
    out.push("</node>\n");
  };
  write(map.root, 0);
  out.push("</map>\n");
  // FreeMind と同じく、ASCII だけで書く
  return out.join("").replace(/[^\u0000-\u007e]/gu, c => `&#x${(c.codePointAt(0) as number).toString(16)};`);
}
