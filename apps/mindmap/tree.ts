// トピックの木。中身は書き換えず、変えた所から根までを作り直す（元に戻すときは、前の根に戻すだけで済む）
export type Side = "left" | "right";

export interface Topic {
  readonly id: number;
  readonly text: string;
  readonly color: string; // "#rrggbb" か ""
  readonly folded: boolean;
  readonly side: Side; // 中心のすぐ下のトピックだけで使う
  readonly children: readonly Topic[];
  // このアプリで扱わないものを、保存するときに消さないように持っておく
  readonly attributes: string; // 属性（ID、LINK など）
  readonly rich: string; // 書式付きの文字。文字を変えたら捨てる
  readonly rest: string; // node 以外の子要素（アイコン、ノートなど）
}

let last = 0;

export function topic(text: string, fields: Partial<Topic> = {}): Topic {
  return { text, color: "", folded: false, side: "right", children: [], attributes: "", rich: "", rest: "", ...fields, id: ++last };
}

// id のトピックを edit の結果に替える
export function change(root: Topic, id: number, edit: (t: Topic) => Topic): Topic {
  if (root.id === id) return edit(root);
  for (let i = 0; i < root.children.length; i++) {
    const next = change(root.children[i], id, edit);
    if (next !== root.children[i]) return { ...root, children: root.children.with(i, next) };
  }
  return root;
}

// id のトピックを先頭、根を最後にした並び。なければ空
export function lineage(root: Topic, id: number): Topic[] {
  if (root.id === id) return [root];
  for (const child of root.children) {
    const found = lineage(child, id);
    if (found.length > 0) {
      found.push(root);
      return found;
    }
  }
  return [];
}

export function insert(root: Topic, parent: number, index: number, topics: readonly Topic[]): Topic {
  return change(root, parent, t => ({ ...t, folded: false, children: t.children.toSpliced(index, 0, ...topics) }));
}

export function remove(root: Topic, id: number): Topic {
  const parent = lineage(root, id)[1];
  return parent ? change(root, parent.id, t => ({ ...t, children: t.children.filter(c => c.id !== id) })) : root;
}

export function setFolded(root: Topic, folded: boolean): Topic {
  const walk = (t: Topic): Topic => (t.children.length === 0 ? t : { ...t, folded, children: t.children.map(walk) });
  return { ...root, children: root.children.map(walk) };
}

export function* all(root: Topic): Iterable<Topic> {
  yield root;
  for (const child of root.children) yield* all(child);
}

export function count(root: Topic): number {
  return root.children.reduce((n, child) => n + count(child), 1);
}

// 貼り付けるための写し。ID は 1 つのファイルで重ねられない
export function copy(t: Topic): Topic {
  return topic(t.text, { ...t, attributes: t.attributes.replace(/ ID="[^"]*"/, ""), children: t.children.map(copy) });
}

// ---- 字下げした文字との変換 ----
export function toOutline(t: Topic, depth = 0): string {
  return "\t".repeat(depth) + t.text.replace(/\s*\n\s*/g, " ") + "\n" + t.children.map(child => toOutline(child, depth + 1)).join("");
}

export function fromOutline(text: string): Topic[] {
  interface Line { indent: number; text: string; children: Line[] }
  const top: Line = { indent: -1, text: "", children: [] };
  const stack = [top];
  for (const line of text.split(/\r\n?|\n/)) {
    const body = line.trim().replace(/^(?:[-*+•]\s+|・\s*)/, "");
    if (body === "") continue;
    const space = line.slice(0, line.length - line.trimStart().length);
    const indent = Array.from(space).reduce((n, c) => (c === "\t" ? n - n % 4 + 4 : c === "\u3000" ? n + 2 : n + 1), 0);
    while (stack[stack.length - 1].indent >= indent) stack.pop();
    const item: Line = { indent, text: clean(body), children: [] };
    stack[stack.length - 1].children.push(item);
    stack.push(item);
  }
  const build = (line: Line): Topic => topic(line.text, { children: line.children.map(build) });
  return top.children.map(build);
}

// XML に書けない文字を落とす
export function clean(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]|[\ud800-\udfff]/gu, "");
}
