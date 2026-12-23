// FTP（RFC 959）と FTPS（RFC 4217）。データの接続は、いつもこちらからつなぐ（EPSV・PASV）
import { decode, decodeList, encode, isUtf8, parseList, type Charset, type Item } from "./names.ts";

export interface Connection {
  read(): Promise<Uint8Array | null>;
  write(data: Uint8Array): Promise<void>;
  startTls(options?: { host?: string; certificate?: string }): Promise<void>;
  close(): void;
}

declare const kingy: {
  connect(host: string, port: number, options?: { tls?: boolean; certificate?: string }): Promise<Connection>;
};

// explicit はつないだ後に AUTH TLS で、implicit は初めから暗号化する
export type Security = "explicit" | "implicit" | "none";

export interface Login {
  host: string;
  port: number;
  security: Security;
  user: string;
  password: string;
  charset: Charset;
  certificate: string; // ユーザーが信頼した証明書の SHA-256
}

// message は strings のキー。detail はサーバーの返事
export class FtpError extends Error {
  detail: string;
  certificate: string;
  constructor(key: string, detail = "", certificate = "") {
    super(key);
    this.detail = detail;
    this.certificate = certificate;
  }
}

interface Reply { code: number; text: string; lines: string[] }

const REPLY_MS = 60000;
const ABORT_MS = 2000; // 中止した後の返事を待つ時間
const IDLE_MS = 20000; // これより長く使っていなければ、切られていないか確かめる
const LINE_MAX = 1 << 16;
const PART = 1 << 16; // 一度に送る大きさ

// つながりを使い続けられない失敗
const LOST = ["connectionLost", "timeout"];
export const lost = (e: unknown): boolean => e instanceof FtpError && LOST.includes(e.message);

// データの接続だけの失敗。TLS のセッションの再開を求めるサーバーは、再開できなかった接続を断る。
// 断られた接続でも再開のための情報は届くので、もう一度つなげば通る。つながらないとき（detail がない）は、やり直さない
const NO_DATA = [425, 522];
export const again = (e: unknown): boolean => e instanceof FtpError && e.message === "noData" && e.detail !== "";

function refusal({ code, text }: Reply): FtpError {
  return new FtpError(NO_DATA.includes(code) ? "noData" : "refused", text || String(code));
}

function connectError(e: unknown): FtpError {
  const { message, certificate } = e as Error & { certificate?: string };
  const keys: Record<string, string> = { address: "noAddress", connection: "noConnection", certificate: "badCertificate", tls: "tlsFailed" };
  return e instanceof FtpError ? e : new FtpError(keys[message] ?? "noConnection", "", certificate ?? "");
}

export class Session {
  login: Login;
  home = "/";
  #control: Connection | null = null;
  #data: Connection | null = null;
  #rest = new Uint8Array(0); // 届いて、まだ読んでいない返事
  #charset: Charset;
  #features = new Set<string>();
  #passive = false; // EPSV が使えない
  #used = 0;
  #stopped = false;
  #ended = false; // もうつなぎ直さない
  #turn: Promise<unknown> = Promise.resolve();

  constructor(login: Login) {
    this.login = login;
    this.#charset = login.charset;
  }

  // ---- 命令と返事 ----
  async #line(limit: number): Promise<string> {
    for (;;) {
      const end = this.#rest.indexOf(10);
      if (end >= 0) {
        const line = this.#rest.subarray(0, end);
        this.#rest = this.#rest.slice(end + 1);
        return this.#text(line).replace(/\r$/, "");
      }
      if (this.#rest.length > LINE_MAX) this.#lose("connectionLost");
      const data = await this.#wait(this.#control?.read() ?? Promise.resolve(null), limit).catch(e => this.#lose(e instanceof FtpError ? e.message : "connectionLost"));
      if (data === null) return this.#lose("connectionLost");
      const joined = new Uint8Array(this.#rest.length + data.length);
      joined.set(this.#rest);
      joined.set(data, this.#rest.length);
      this.#rest = joined;
    }
  }

  // limit ミリ秒より長くかかれば例外にする
  #wait<T>(work: Promise<T>, limit: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new FtpError("timeout")), limit);
      work.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  #lose(key: string): never {
    this.close();
    throw new FtpError(key);
  }

  #text(bytes: Uint8Array): string {
    const { charset } = this.login;
    return decode(bytes, charset === "auto" ? (isUtf8(bytes) ? "utf-8" : "shift_jis") : charset);
  }

  // 自動なら、ファイル名に多いほうの文字コードで命令を送る
  #listText(bytes: Uint8Array): string {
    if (this.login.charset !== "auto") return this.#text(bytes);
    const { text, charset } = decodeList(bytes);
    if (charset !== null) this.#charset = charset;
    return text;
  }

  // データの接続とのやりとり。止まったままなら、つなぎ直す
  #flow<T>(work: Promise<T>): Promise<T> {
    return this.#wait(work, REPLY_MS).catch(e => (e instanceof FtpError ? this.#lose(e.message) : Promise.reject(e)));
  }

  async #reply(limit = REPLY_MS): Promise<Reply> {
    const lines = [await this.#line(limit)];
    const code = lines[0].slice(0, 3);
    if (!/^[1-5]\d\d$/.test(code)) this.#lose("notFtp");
    if (lines[0][3] === "-") while (!lines[lines.length - 1].startsWith(`${code} `)) lines.push(await this.#line(limit));
    const text = lines[lines.length - 1].slice(4).trim();
    if (code === "421") {
      this.close();
      throw new FtpError("connectionLost", text);
    }
    this.#used = Date.now();
    return { code: Number(code), text, lines };
  }

  async #send(command: string): Promise<Reply> {
    const line = encode(command, this.#charset);
    if (line === null || /[\r\n\0]/.test(command)) throw new FtpError("badName");
    if (!this.#control) throw new FtpError("connectionLost");
    const bytes = new Uint8Array(line.length + 2);
    bytes.set(line);
    bytes.set([13, 10], line.length);
    await this.#control.write(bytes).catch(() => this.#lose("connectionLost"));
    return this.#reply();
  }

  // 成功（2xx）でなければ例外
  async #ask(command: string, key: string): Promise<Reply> {
    const reply = await this.#send(command);
    if (reply.code < 200 || reply.code >= 300) throw new FtpError(key, reply.text);
    return reply;
  }

  // 命令が混ざらないように、1 つずつ行う。長く使っていなければ、つながっているか確かめて、切れていればつなぎ直す
  #inTurn<T>(run: () => Promise<T>): Promise<T> {
    const work = this.#turn.then(async () => {
      if (this.#control && Date.now() - this.#used > IDLE_MS) await this.#send("NOOP").catch(() => this.close());
      if (this.#ended) throw new FtpError("connectionLost");
      if (!this.#control) await this.#open();
      return run();
    });
    this.#turn = work.catch(() => {});
    return work;
  }

  // ---- 接続 ----
  open(): Promise<void> {
    return this.#inTurn(async () => {});
  }

  close(): void {
    this.#data?.close();
    this.#control?.close();
    this.#data = this.#control = null;
    this.#rest = new Uint8Array(0);
  }

  // 切断する
  end(): void {
    this.#ended = true;
    this.close();
  }

  get connected(): boolean {
    return this.#control !== null;
  }

  async #open(): Promise<void> {
    const { host, port, security, user, password, certificate } = this.login;
    this.#features.clear();
    this.#passive = false;
    this.#control = await kingy.connect(host, port, { tls: security === "implicit", certificate }).catch(e => {
      throw connectError(e);
    });
    try {
      let greeting = await this.#reply();
      while (greeting.code < 200) greeting = await this.#reply();
      if (greeting.code >= 300) throw new FtpError("refused", greeting.text);
      if (security === "explicit") {
        const auth = await this.#send("AUTH TLS");
        if (auth.code !== 234) throw new FtpError("noTls", auth.text);
        if (this.#rest.length) throw new FtpError("tlsFailed"); // 暗号化の前に、返事の続きを紛れ込ませていないか
        await this.#control.startTls({ certificate }).catch(e => {
          throw connectError(e);
        });
      }
      let reply = await this.#send(`USER ${user || "anonymous"}`);
      if (reply.code === 331) reply = await this.#send(`PASS ${user ? password : "anonymous@"}`);
      if (reply.code < 200 || reply.code >= 300) throw new FtpError("loginFailed", reply.text);
      if (security !== "none") {
        await this.#ask("PBSZ 0", "tlsFailed");
        await this.#ask("PROT P", "tlsFailed");
      }
      const features = await this.#send("FEAT");
      if (features.code === 211) for (const line of features.lines.slice(1, -1)) this.#features.add(line.trim().split(" ")[0].toUpperCase());
      if (this.#features.has("UTF8") && this.login.charset !== "shift_jis") await this.#send("OPTS UTF8 ON");
      await this.#ask("TYPE I", "refused");
      const where = /"((?:[^"]|"")*)"/.exec((await this.#send("PWD")).text);
      this.home = where ? where[1].replace(/""/g, '"') : "/";
    } catch (e) {
      this.close();
      throw e;
    }
  }

  // ---- データの接続 ----
  async #address(): Promise<number> {
    if (!this.#passive) {
      const reply = await this.#send("EPSV");
      const port = reply.code === 229 ? Number(/\((.)\1\1(\d+)\1\)/.exec(reply.text)?.[2]) : 0;
      if (port > 0) return port;
      this.#passive = true;
    }
    const reply = await this.#ask("PASV", "noData");
    const numbers = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(reply.text);
    if (!numbers) throw new FtpError("noData", reply.text);
    return Number(numbers[5]) * 256 + Number(numbers[6]);
  }

  // command でやりとりするデータの接続を開き、use に渡す。use が終わったら閉じて、終わりの返事を待つ。
  // 長い転送の間に、命令の接続だけが切られることがある。whole が true（最後まで受け取った）なら、返事がなくてもよい
  async #transfer(command: string, use: (data: Connection) => Promise<void>, whole = () => false): Promise<void> {
    const { host, security, certificate } = this.login;
    const port = await this.#address();
    // 返事に書かれた IP アドレスは、ルーターの内側のものだったりするので使わない
    const data = await kingy.connect(host, port).catch(() => {
      throw new FtpError("noData");
    });
    this.#data = data;
    let failure: unknown = null;
    try {
      const start = await this.#send(command);
      if (start.code >= 200) throw refusal(start);
      try {
        if (security !== "none") await data.startTls({ host, certificate });
        await use(data);
      } catch (e) {
        failure = e; // FtpError でなければ、理由は終わりの返事に書かれている
      }
    } finally {
      data.close();
      this.#data = null;
    }
    const ending = await this.#reply(this.#stopped ? ABORT_MS : REPLY_MS).catch(e => {
      if (this.#stopped || failure instanceof FtpError || (failure === null && whole())) return null; // 次に使うときにつなぎ直す
      throw e;
    });
    this.#check();
    if (failure instanceof FtpError) throw failure;
    if (ending && ending.code >= 300) throw refusal(ending);
    if (failure) throw new FtpError("noData");
  }

  #check(): void {
    if (this.#stopped) throw new FtpError("stopped");
  }

  // ---- 操作 ----
  list(path: string): Promise<Item[]> {
    this.#stopped = false;
    return this.#inTurn(async () => {
      this.#check(); // つなぎ直す間に中止した
      await this.#ask(`CWD ${path}`, "openFailed");
      const facts = this.#features.has("MLST") || this.#features.has("MLSD");
      let parts: Uint8Array[] = [];
      const receive = (): Promise<void> => {
        parts = [];
        return this.#transfer(facts ? "MLSD" : "LIST", async data => {
          for (let part = await this.#flow(data.read()); part !== null; part = await this.#flow(data.read())) parts.push(part);
        });
      };
      await receive().catch(e => {
        if (!again(e)) throw e;
        return receive();
      });
      const { items, unknown } = parseList(this.#listText(new Uint8Array(await new Blob(parts).arrayBuffer())), facts);
      if (unknown !== null) throw new FtpError("badList", unknown);
      return items;
    });
  }

  isDir(path: string): Promise<boolean> {
    return this.#inTurn(async () => (await this.#send(`CWD ${path}`)).code < 300);
  }

  // 届いた分を output に渡す。size はファイルの大きさ（分からなければ 0）
  download(path: string, size: number, output: (part: Uint8Array) => void): Promise<void> {
    this.#stopped = false;
    let got = 0;
    return this.#inTurn(async () => {
      this.#check();
      await this.#transfer(`RETR ${path}`, async data => {
        for (let part = await this.#flow(data.read()); part !== null && !this.#stopped; part = await this.#flow(data.read())) {
          got += part.length;
          output(part);
        }
      }, () => got > 0 && got === size);
    });
  }

  // input が返すものを、null になるまで送る
  upload(path: string, input: () => Uint8Array | null, sent: (bytes: number) => void): Promise<void> {
    this.#stopped = false;
    return this.#inTurn(async () => {
      this.#check();
      await this.#transfer(`STOR ${path}`, async data => {
        for (let chunk = input(); chunk !== null; chunk = input()) {
          for (let at = 0; at < chunk.length; at += PART) {
            const part = chunk.subarray(at, at + PART);
            await this.#flow(data.write(part));
            if (this.#stopped) return;
            sent(part.length);
          }
        }
      });
    });
  }

  // 進行中のやりとりをやめる。download と upload は stopped の例外になる
  stop(): void {
    this.#stopped = true;
    this.#data?.close();
  }

  // ファイルの大きさ。分からなければ null
  size(path: string): Promise<number | null> {
    return this.#inTurn(async () => {
      const { code, text } = await this.#send(`SIZE ${path}`);
      return code === 213 && /^\d+$/.test(text) ? Number(text) : null;
    });
  }

  createDir(path: string): Promise<void> {
    return this.#inTurn(async () => void await this.#ask(`MKD ${path}`, "createFailed"));
  }

  remove(path: string, dir: boolean): Promise<void> {
    return this.#inTurn(async () => void await this.#ask(`${dir ? "RMD" : "DELE"} ${path}`, "deleteFailed"));
  }

  rename(from: string, to: string): Promise<void> {
    return this.#inTurn(async () => {
      const reply = await this.#send(`RNFR ${from}`);
      if (reply.code !== 350) throw new FtpError("renameFailed", reply.text);
      await this.#ask(`RNTO ${to}`, "renameFailed");
    });
  }
}
