// 宛名面を PDF にする。字は型抜きの絵にして 1 度だけ入れ、使う所で大きさと向きを変える
import { fillGlyph, isMincho } from "./draw.ts";
import { FORMS, HEIGHT, WIDTH, type Glyph } from "./layout.ts";

const EM = 240; // 絵の、字の大きさ（画素）。いちばん大きい字で約 640 dpi
const BOX = 288; // 絵の大きさ。字の枠からはみ出す分を足す
const POINT = 72 / 25.4;

const stencils = new Map<string, Uint8Array>(); // 縮めた絵。次に作るときも使う
const encoder = new TextEncoder();
const ascii = (text: string): Uint8Array => encoder.encode(text);
const pt = (value: number): string => (value * POINT).toFixed(3);

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 1 画素 1 ビットの型。1 の所を塗る
function stencil(c: CanvasRenderingContext2D, text: string): Uint8Array {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, BOX, BOX);
  c.translate(BOX / 2, BOX / 2);
  fillGlyph(c, text, EM);
  const pixels = new Uint32Array(c.getImageData(0, 0, BOX, BOX).data.buffer);
  const out = new Uint8Array((BOX * BOX) / 8);
  for (let i = 0; i < pixels.length; i++) if (pixels[i] >>> 31) out[i >> 3] |= 128 >> (i & 7);
  return out;
}

export type Progress = (page: number) => void;

export async function makePdf(pages: Glyph[][], progress: Progress): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = BOX;
  const c = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;

  const objects: Uint8Array[] = []; // n 番目が、番号 n + 1
  const add = (body: Uint8Array): number => objects.push(body);
  const stream = (dict: string, data: Uint8Array): number => add(join([ascii(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, ascii("\nendstream")]));
  const reserve = (): number => add(new Uint8Array(0));
  const [catalog, tree] = [reserve(), reserve()];
  const face = isMincho() ? "明" : "";
  const shapes = new Map<string, number>();
  const kids: number[] = [];

  for (const [index, glyphs] of pages.entries()) {
    progress(index + 1);
    await new Promise(resolve => setTimeout(resolve, 0)); // 描く間も、画面を動かす
    const used = new Set<number>();
    let content = "";
    for (const g of glyphs) {
      let shape = shapes.get(g.text);
      if (shape === undefined) {
        const data = stencils.get(face + g.text) ?? await deflate(stencil(c, g.text));
        stencils.set(face + g.text, data);
        shape = stream(`/Type /XObject /Subtype /Image /Width ${BOX} /Height ${BOX} /ImageMask true /Decode [1 0] /Filter /FlateDecode`, data);
        shapes.set(g.text, shape);
      }
      used.add(shape);
      // 絵は 1×1 の正方形に、上下を逆にした座標で置かれる
      const side = (g.size * BOX) / EM;
      const [a, b, cc, d] = FORMS[g.form].map((value, i) => value * side * (i === 1 || i === 2 ? -1 : 1));
      content += `q ${pt(a)} ${pt(b)} ${pt(cc)} ${pt(d)} ${pt(g.x - (a + cc) / 2)} ${pt(HEIGHT - g.y - (b + d) / 2)} cm /G${shape} Do Q\n`;
    }
    const body = stream("/Filter /FlateDecode", await deflate(ascii(`0 g\n${content}`)));
    const names = Array.from(used, shape => `/G${shape} ${shape} 0 R`).join(" ");
    kids.push(add(ascii(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${pt(WIDTH)} ${pt(HEIGHT)}] /Resources << /XObject << ${names} >> >> /Contents ${body} 0 R >>`)));
  }
  objects[catalog - 1] = ascii(`<< /Type /Catalog /Pages ${tree} 0 R /ViewerPreferences << /PrintScaling /None >> >>`);
  objects[tree - 1] = ascii(`<< /Type /Pages /Kids [${kids.map(kid => `${kid} 0 R`).join(" ")}] /Count ${kids.length} >>`);

  const parts = [ascii("%PDF-1.6\n%"), new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 10])];
  let at = parts[0].length + parts[1].length;
  const offsets = objects.map((body, i) => {
    const start = at;
    const [head, tail] = [ascii(`${i + 1} 0 obj\n`), ascii("\nendobj\n")];
    parts.push(head, body, tail);
    at += head.length + body.length + tail.length;
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  parts.push(ascii(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return join(parts);
}
