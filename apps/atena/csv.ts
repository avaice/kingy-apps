// CSV と TSV を読み書きする
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("shift_jis").decode(bytes);
  }
}

// 1 行目に多く出てくる区切り
function separatorOf(text: string): string {
  const line = text.slice(0, 10000).replace(/"(?:[^"]|"")*"/g, "").split(/[\r\n]/, 1)[0];
  const n = (ch: string): number => line.split(ch).length;
  return n("\t") > n(",") ? "\t" : n(";") > n(",") ? ";" : ",";
}

// 空の行は除く
export function parseCsv(text: string): string[][] {
  const separator = separatorOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let at = 0;
  while (at < text.length) {
    let field = "";
    if (text[at] === '"') {
      for (at++; at < text.length;) {
        const found = text.indexOf('"', at);
        const end = found < 0 ? text.length : found;
        field += text.slice(at, end);
        at = end + 1;
        if (text[at] !== '"') break;
        field += '"';
        at++;
      }
    }
    let end = at;
    while (end < text.length && text[end] !== separator && text[end] !== "\n" && text[end] !== "\r") end++;
    row.push((field + text.slice(at, end)).trim());
    at = end;
    if (text[at] === separator) {
      at++;
      continue;
    }
    if (text[at] === "\r") at++;
    if (text[at] === "\n") at++;
    if (row.some(Boolean)) rows.push(row);
    row = [];
  }
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

// 表計算ソフトが文字コードを見分けられるよう、BOM を付ける
export function makeCsv(rows: string[][]): string {
  const field = (text: string): string => (/[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return `\ufeff${rows.map(row => `${row.map(field).join(",")}\r\n`).join("")}`;
}
