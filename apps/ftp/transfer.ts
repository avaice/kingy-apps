// ファイルとフォルダの転送
import { again, FtpError, lost, type Session } from "./ftp.ts";
import type { Item } from "./names.ts";
import { baseLocal, FILE_MAX, freeSpace, joinLocal, localName, parentLocal, tooLong, type LocalItem } from "./local.ts";
import { os } from "./ui.ts";

const CHUNK = 1 << 18; // ファイルを一度に読み書きする大きさ

interface Upload extends Task { old: string | null } // old は、上書きするファイルの名前
export interface Task { from: string; to: string; name: string; size: number }
export type Choice = "yes" | "all" | "skip" | "skipAll" | "stop";

export interface Progress {
  name: string; // 今のファイル。調べている間は空
  file: number; // 何番目か
  files: number;
  done: number; // バイト数
  total: number;
}

export interface Result {
  failed: { name: string; error: FtpError }[];
  renamed: { from: string; to: string }[]; // 使えない名前だったので、変えて保存したもの
  broken: string[]; // 上書きの途中で終わった、サーバーのファイル
  error: unknown; // 途中で続けられなくなった理由（なければ null）
}

export const joinRemote = (dir: string, name: string): string => (dir.endsWith("/") ? dir + name : `${dir}/${name}`);
export function parentRemote(path: string): string {
  return path.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";
}

// 上書きするときに、受け取り終わるまで置いておくファイル
function partName(target: string): string {
  for (let n = 1; ; n++) {
    const path = joinLocal(parentLocal(target), `ftp${n}.part`);
    if (os.size(path) === null) return path;
  }
}

export class Transfer {
  progress: Progress = { name: "", file: 0, files: 0, done: 0, total: 0 };
  #session: Session;
  #confirm: (name: string) => Promise<Choice>;
  #all: Choice | null = null; // 残りの全部への答え
  #agreed: Task | null = null; // 上書きしてよいと言われたもの。やり直すときに、もう一度聞かない
  #stopped = false;
  #broken = new Set<string>();
  #result: Result = { failed: [], renamed: [], broken: [], error: null };

  // confirm は、同じ名前のファイルがあるときに聞く
  constructor(session: Session, confirm: (name: string) => Promise<Choice>) {
    this.#session = session;
    this.#confirm = confirm;
  }

  stop(): void {
    this.#stopped = true;
    this.#session.stop();
  }

  #check(): void {
    if (this.#stopped) throw new FtpError("stopped");
  }

  #fail(name: string, e: unknown): void {
    if (this.#stopped || !(e instanceof FtpError)) throw e;
    this.#result.failed.push({ name, error: e });
  }

  // 途中で終わっても、そこまでの結果を返す
  async #finish(work: () => Promise<void>): Promise<Result> {
    try {
      await work();
    } catch (e) {
      if (!this.#stopped) this.#result.error = e;
    }
    this.#result.broken = [...this.#broken];
    return this.#result;
  }

  async #run(tasks: Task[], move: (task: Task) => Promise<void>): Promise<void> {
    this.progress = { name: "", file: 0, files: tasks.length, done: 0, total: tasks.reduce((sum, task) => sum + task.size, 0) };
    let base = 0;
    for (const task of tasks) {
      this.#check();
      this.progress.name = task.name;
      this.progress.file++;
      try {
        await move(task).catch(e => {
          if (this.#stopped || !(lost(e) || again(e))) throw e;
          this.progress.done = base;
          return move(task); // 切れていれば、つなぎ直してからになる
        });
      } catch (e) {
        this.#fail(task.name, e);
        if (!this.#session.connected) throw e; // つなぎ直せなかった
      }
      base += task.size;
      this.progress.done = base;
    }
  }

  // name に上書きしてよいか。だめなら飛ばす
  async #allowed(task: Task, name: string): Promise<boolean> {
    if (this.#agreed === task) return true;
    const choice = this.#all ?? await this.#confirm(name);
    if (choice === "stop") this.#stopped = true;
    this.#check();
    if (choice === "all" || choice === "skipAll") this.#all = choice;
    const yes = choice === "yes" || choice === "all";
    if (yes) this.#agreed = task;
    return yes;
  }

  // ---- ダウンロード ----
  download(items: Item[], from: string, to: string): Promise<Result> {
    return this.#finish(async () => {
      const tasks: Task[] = [];
      await this.#collect(items, from, to, tasks);
      const total = tasks.reduce((sum, task) => sum + task.size, 0);
      const free = freeSpace(to);
      if (free !== null && total > free) throw new FtpError("noSpace");
      await this.#run(tasks, task => this.#receive(task));
    });
  }

  // items を from のフォルダから to に受け取る仕事を集める。フォルダはここで作る
  async #collect(items: Item[], from: string, to: string, tasks: Task[]): Promise<void> {
    const taken = new Set<string>(); // このフォルダで使った名前。Kingy は大文字と小文字を区別しない
    for (const item of items) {
      this.#check();
      let name = localName(item.name);
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = localName(item.name, n);
      taken.add(name.toLowerCase());
      const task = { from: joinRemote(from, item.name), to: joinLocal(to, name), name: item.name, size: item.size ?? 0 };
      try {
        if (tooLong(task.to)) throw new FtpError("pathTooLong");
        if (item.dir) {
          const inside = await this.#session.list(task.from);
          if (os.readDir(task.to) === null && !os.createDir(task.to)) throw new FtpError("saveFailed");
          this.#saved(task);
          await this.#collect(inside, task.from, task.to, tasks);
        } else {
          if (task.size > FILE_MAX) throw new FtpError("tooLarge");
          tasks.push(task);
        }
      } catch (e) {
        this.#fail(item.name, e);
        if (lost(e)) throw e;
      }
    }
  }

  async #receive(task: Task): Promise<void> {
    const old = os.size(task.to) !== null;
    if (os.readDir(task.to) !== null) throw new FtpError("isFolder");
    if (old && !await this.#allowed(task, baseLocal(task.to))) return;
    const path = old ? partName(task.to) : task.to;
    let parts: Uint8Array[] = [];
    let held = 0;
    let size = 0;
    const flush = (): void => {
      const data = parts.length === 1 ? parts[0] : new Uint8Array(held);
      if (parts.length > 1) {
        let at = 0;
        for (const part of parts) {
          data.set(part, at);
          at += part.length;
        }
      }
      if (held > 0 && !os.appendFile(path, data)) throw new FtpError("saveFailed");
      parts = [];
      held = 0;
    };
    if (!os.writeFile(path, new Uint8Array(0))) throw new FtpError("saveFailed");
    try {
      await this.#session.download(task.from, task.size, part => {
        size += part.length;
        if (size > FILE_MAX) throw new FtpError("tooLarge");
        parts.push(part);
        held += part.length;
        if (held >= CHUNK) flush();
        this.progress.done += part.length;
      });
      flush();
      if (task.size > 0 && size < task.size) throw new FtpError("incomplete");
      if (old && !os.rename(path, task.to)) throw new FtpError("saveFailed");
    } catch (e) {
      os.remove(path);
      throw e;
    }
    this.#saved(task);
  }

  // 保存できたものの名前が変わっていれば、結果に残す
  #saved(task: Task): void {
    const name = baseLocal(task.to);
    if (name !== task.name) this.#result.renamed.push({ from: task.name, to: name });
  }

  // ---- アップロード ----
  upload(items: LocalItem[], to: string): Promise<Result> {
    return this.#finish(async () => {
      const tasks: Upload[] = [];
      await this.#gather(items, to, await this.#session.list(to), tasks);
      await this.#run(tasks, task => this.#send(task as Upload));
    });
  }

  // items を to に送る仕事を集める。there は、to に今あるもの
  async #gather(items: LocalItem[], to: string, there: Item[], tasks: Upload[]): Promise<void> {
    const exact = new Map(there.map(e => [e.name, e]));
    // 大文字と小文字を区別しないサーバーでは、違いがそれだけのものも同じ名前になる
    const folded = new Map(there.map(e => [e.name.toLowerCase(), e]));
    for (const item of items) {
      this.#check();
      const target = joinRemote(to, item.name);
      const same = exact.get(item.name);
      const like = same ?? folded.get(item.name.toLowerCase());
      try {
        if (item.dir) {
          if (same && !same.dir && !same.link) throw new FtpError("isFile");
          let found = same !== undefined;
          if (!same) await this.#session.createDir(target).catch(e => {
            if (lost(e) || !like?.dir) throw e;
            found = true;
          });
          const inside = (os.readDir(item.path) ?? []).map(e => ({ ...item, name: e.name, dir: e.dir, path: joinLocal(item.path, e.name) }));
          await this.#gather(inside, target, found ? await this.#session.list(target) : [], tasks);
        } else {
          const size = os.size(item.path);
          if (size === null) throw new FtpError("readFailed");
          if (same?.dir) throw new FtpError("isFolder");
          tasks.push({ from: item.path, to: target, name: item.name, size, old: like?.name ?? null });
        }
      } catch (e) {
        this.#fail(item.name, e);
        if (lost(e)) throw e;
      }
    }
  }

  async #send(task: Upload): Promise<void> {
    if (task.old !== null && !await this.#allowed(task, task.old)) return;
    let at = 0;
    let broken = false;
    let started = false;
    const input = (): Uint8Array | null => {
      started = true;
      if (at >= task.size) return null;
      const data = os.readBytes(task.from, at, Math.min(CHUNK, task.size - at));
      if (data === null || data.length === 0) {
        broken = true;
        return null;
      }
      at += data.length;
      return data;
    };
    try {
      await this.#session.upload(task.to, input, bytes => {
        this.progress.done += bytes;
      });
      if (broken) throw new FtpError("readFailed");
      this.#broken.delete(task.to);
    } catch (e) {
      // 長い転送の間に命令の接続だけが切られると、送り終えていても返事が届かない
      if (started && lost(e) && !this.#stopped && at >= task.size && await this.#session.size(task.to).catch(() => null) === task.size) return;
      // 途中までのファイルを、サーバーに残さない
      if (started && task.old === null) await this.#session.remove(task.to, false).catch(() => {});
      else if (started) this.#broken.add(task.to);
      throw e;
    }
  }
}

// サーバーの path を消す。フォルダなら中身ごと
export async function removeRemote(session: Session, path: string, dir: boolean): Promise<void> {
  if (dir) {
    // フォルダを指すリンクを、フォルダとして返すサーバーがある。中身より先に、リンクだけを消せるか試す
    const link = await session.remove(path, false).then(() => true, e => {
      if (lost(e)) throw e;
      return false;
    });
    if (link) return;
    for (const e of await session.list(path)) await removeRemote(session, joinRemote(path, e.name), e.dir);
  }
  await session.remove(path, dir);
}
