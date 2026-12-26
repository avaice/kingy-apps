// 郵便番号から住所を引く。データは tools/atena_zip.py が作る
const parts = new Map<string, string>(); // 番号の上 3 桁 → その番号の行
let loading: Promise<void> | null = null;

async function read(): Promise<void> {
  const text: string = (await import("./zipdata.js")).default;
  for (const part of text.trimEnd().split("\n=").slice(1)) parts.set(part.slice(0, 3), `${part.slice(3)}\n`);
}

// addressOf の前に待つ
export const loadZip = (): Promise<void> => loading ??= read();

// 7 桁の番号の住所。なければ ""
export function addressOf(zip: string): string {
  const part = zip.length === 7 ? parts.get(zip.slice(0, 3)) : undefined;
  if (part === undefined) return "";
  const at = part.indexOf(`\n${zip.slice(3)}`);
  if (at < 0) return "";
  const area = part.lastIndexOf("\n+", at);
  return part.slice(area + 2, part.indexOf("\n", area + 1)) + part.slice(at + 5, part.indexOf("\n", at + 1));
}
