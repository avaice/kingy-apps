// 郵便番号から住所を引く。データは tools/atena_zip.py が作る
let text = "";
let loading: Promise<void> | null = null;

// addressOf の前に待つ
export const loadZip = (): Promise<void> => loading ??= import("./zipdata.js").then(data => { text = data.default; });

// 7 桁の番号の住所。なければ ""
export function addressOf(zip: string): string {
  const head = zip.length === 7 ? text.indexOf(`\n=${zip.slice(0, 3)}\n`) : -1;
  if (head < 0) return "";
  const next = text.indexOf("\n=", head + 1);
  const part = text.slice(head, next < 0 ? text.length : next + 1);
  const at = part.indexOf(`\n${zip.slice(3)}`);
  if (at < 0) return "";
  const area = part.lastIndexOf("\n+", at);
  return part.slice(area + 2, part.indexOf("\n", area + 1)) + part.slice(at + 5, part.indexOf("\n", at + 1));
}
