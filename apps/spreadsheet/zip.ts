// xlsx の入れ物（ZIP）の読み書き。圧縮と CRC-32 は、標準の gzip に任せる
export type Tick = () => Promise<void>;

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const GZIP_HEAD = 10, GZIP_TAIL = 8;
const PIECE = 1 << 16;

interface Item { method: number; at: number; packed: number }

export class Archive {
  #bytes: Uint8Array;
  #view: DataView;
  #items = new Map<string, Item>();

  // ZIP として読めなければ例外
  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    const view = this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== END) end--;
    if (end < 0) throw new Error("not a zip");
    let at = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i-- > 0;) {
      if (view.getUint32(at, true) !== CENTRAL) throw new Error("broken zip");
      const length = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + length)).replace(/\\/g, "/").replace(/^\//, "");
      this.#items.set(name.toLowerCase(), { method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true) });
      at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  }

  get names(): string[] {
    return [...this.#items.keys()];
  }

  // 中身を、展開した順に少しずつ渡す。なければ false
  async read(name: string, take: (data: Uint8Array) => Promise<void> | void): Promise<boolean> {
    const item = this.#items.get(name.toLowerCase());
    if (item === undefined) return false;
    if (this.#view.getUint32(item.at, true) !== LOCAL) throw new Error("broken zip");
    const start = item.at + 30 + this.#view.getUint16(item.at + 26, true) + this.#view.getUint16(item.at + 28, true);
    const data = this.#bytes.subarray(start, start + item.packed);
    if (item.method === 0) {
      await take(data);
      return true;
    }
    if (item.method !== 8) throw new Error("unknown method");
    const stream = new DecompressionStream("deflate-raw");
    const writer = stream.writable.getWriter(), reader = stream.readable.getReader();
    const feed = async (): Promise<void> => {
      for (let i = 0; i < data.length; i += PIECE) await writer.write(data.subarray(i, i + PIECE));
      await writer.close();
    };
    const drain = async (): Promise<void> => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        await take(value);
      }
    };
    await Promise.all([feed(), drain()]);
    return true;
  }

  async text(name: string): Promise<string | null> {
    const decoder = new TextDecoder();
    let out = "";
    const found = await this.read(name, data => {
      out += decoder.decode(data, { stream: true });
    });
    return found ? out + decoder.decode() : null;
  }
}

function dosTime(d: Date): number {
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return ((date << 16) | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) >>> 0;
}

// 1 つずつ足して、最後にまとめる
export class Packer {
  #parts: Uint8Array[] = [];
  #central: Uint8Array[] = [];
  #size = 0;
  #time = dosTime(new Date());

  #put(data: Uint8Array): void {
    this.#parts.push(data);
    this.#size += data.length;
  }

  async add(name: string, pieces: Iterable<string>, tick: Tick): Promise<void> {
    const stream = new CompressionStream("gzip");
    const writer = stream.writable.getWriter(), reader = stream.readable.getReader();
    const encoder = new TextEncoder();
    let size = 0;
    const packed: Uint8Array[] = [];
    const feed = async (): Promise<void> => {
      for (const piece of pieces) {
        const data = encoder.encode(piece);
        size += data.length;
        await writer.write(data);
        await tick();
      }
      await writer.close();
    };
    const drain = async (): Promise<void> => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        packed.push(value);
      }
    };
    await Promise.all([feed(), drain()]);
    const gzip = join(packed);
    const body = gzip.subarray(GZIP_HEAD, gzip.length - GZIP_TAIL);
    const crc = new DataView(gzip.buffer).getUint32(gzip.length - GZIP_TAIL, true);
    const title = encoder.encode(name);
    const header = (length: number, at: number): { bytes: Uint8Array; view: DataView } => {
      const bytes = new Uint8Array(length + title.length), view = new DataView(bytes.buffer);
      view.setUint16(at, 20, true);
      view.setUint16(at + 4, 8, true);
      view.setUint32(at + 6, this.#time, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, body.length, true);
      view.setUint32(at + 18, size, true);
      view.setUint16(at + 22, title.length, true);
      bytes.set(title, length);
      return { bytes, view };
    };
    const central = header(46, 6);
    central.view.setUint32(0, CENTRAL, true);
    central.view.setUint16(4, 20, true);
    central.view.setUint32(42, this.#size, true);
    this.#central.push(central.bytes);
    const local = header(30, 4);
    local.view.setUint32(0, LOCAL, true);
    this.#put(local.bytes);
    this.#put(body);
  }

  finish(): Uint8Array {
    const at = this.#size;
    for (const entry of this.#central) this.#put(entry);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, END, true);
    end.setUint16(8, this.#central.length, true);
    end.setUint16(10, this.#central.length, true);
    end.setUint32(12, this.#size - at, true);
    end.setUint32(16, at, true);
    this.#put(new Uint8Array(end.buffer));
    return join(this.#parts);
  }
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
