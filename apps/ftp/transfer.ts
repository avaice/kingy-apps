// ファイルとフォルダの転送
import { again, FtpError, lost, type Session } from "./ftp.ts";
import type { Item } from "./names.ts";
import { FILE_MAX, freeSpace, joinLocal, localName, parentLocal, tooLong, type LocalItem } from "./local.ts";
import { os } from "./ui.ts";

const CHUNK = 1 << 18; // ファイルを一度に読み書きする大きさ

export interface Task { from: string; to: string; name: string; size: number }
export type Choice = "yes" | "all" | "skip" | "stop";

export interface Progress {
  name: string; // 今のファイル。調べている間は空
  file: number; // 何番目か
  files: number;
  done: number; // バイト数
  total: number;
}

export interface Result { failed: { name: string; error: FtpError }[]; renamed: number; stopped: boolean }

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
  #all = false;
  #agreed: Task | null = null; // 上書きしてよいと言われたもの。やり直すときに、もう一度聞かない
  #stopped = false;
  #result: Result = { failed: [], renamed: 0, stopped: false };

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

  // work が中止されたら、そこまでの結果を返す
  async #finish(work: () => Promise<void>): Promise<Result> {
    try {
      await work();
    } catch (e) {
      if (!this.#stopped) throw e;
      this.#result.stopped = true;
    }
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

  // 上書きしてよいか。だめなら飛ばす
  async #allowed(task: Task): Promise<boolean> {
    if (this.#all || this.#agreed === task) return true;
    const choice = await this.#confirm(task.name);
    if (choice === "stop") this.#stopped = true;
    this.#check();
    this.#all = choice === "all";
    if (choice !== "skip") this.#agreed = task;
    return choice !== "skip";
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
      if (name !== item.name) this.#result.renamed++;
      const task = { from: joinRemote(from, item.name), to: joinLocal(to, name), name: item.name, size: item.size ?? 0 };
      try {
        if (tooLong(task.to)) throw new FtpError("pathTooLong");
        if (item.dir) {
          const inside = await this.#session.list(task.from);
          if (os.readDir(task.to) === null && !os.createDir(task.to)) throw new FtpError("saveFailed");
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
    if (old && !await this.#allowed(task)) return;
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
      await this.#session.download(task.from, async part => {
        size += part.length;
        if (size > FILE_MAX) throw new FtpError("tooLarge");
        parts.push(part);
        held += part.length;
        if (held >= CHUNK) flush();
        this.progress.done += part.length;
      });
      flush();
      if (task.size > 0 && size < task.size) throw new FtpError("incomplete");
    } catch (e) {
      os.remove(path);
      throw e;
    }
    if (old) await this.#replace(path, task.to, size);
  }

  // 受け取り終えた part を target に写して消す。写せなければ part を残す
  async #replace(part: string, target: string, size: number): Promise<void> {
    if (!os.writeFile(target, new Uint8Array(0))) throw new FtpError("saveFailed", part);
    for (let at = 0; at < size; at += CHUNK) {
      const data = os.readBytes(part, at, CHUNK);
      if (data === null || data.length === 0 || !os.appendFile(target, data)) throw new FtpError("saveFailed", part);
      await new Promise(resolve => setTimeout(resolve, 0)); // 画面を止めない
    }
    os.remove(part);
  }

  // ---- アップロード ----
  upload(items: LocalItem[], to: string): Promise<Result> {
    return this.#finish(async () => {
      const tasks: (Task & { old: boolean })[] = [];
      await this.#gather(items, to, await this.#session.list(to), tasks);
      await this.#run(tasks, task => this.#send(task as Task & { old: boolean }));
    });
  }

  // items を to に送る仕事を集める。there は、to に今あるもの
  async #gather(items: LocalItem[], to: string, there: Item[], tasks: (Task & { old: boolean })[]): Promise<void> {
    for (const item of items) {
      this.#check();
      const target = joinRemote(to, item.name);
      const same = there.find(e => e.name === item.name);
      try {
        if (item.dir) {
          if (same && !same.dir && !same.link) throw new FtpError("isFile");
          if (!same) await this.#session.createDir(target);
          const inside = (os.readDir(item.path) ?? []).map(e => ({ ...item, name: e.name, dir: e.dir, path: joinLocal(item.path, e.name) }));
          await this.#gather(inside, target, same ? await this.#session.list(target) : [], tasks);
        } else {
          const size = os.size(item.path);
          if (size === null) throw new FtpError("readFailed");
          if (same?.dir) throw new FtpError("isFolder");
          tasks.push({ from: item.path, to: target, name: item.name, size, old: same !== undefined });
        }
      } catch (e) {
        this.#fail(item.name, e);
        if (lost(e)) throw e;
      }
    }
  }

  async #send(task: Task & { old: boolean }): Promise<void> {
    if (task.old && !await this.#allowed(task)) return;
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
    } catch (e) {
      // 途中までのファイルを、サーバーに残さない
      if (started && !task.old) await this.#session.remove(task.to, false).catch(() => {});
      throw e;
    }
  }
}

// サーバーの path を消す。フォルダなら中身ごと
export async function removeRemote(session: Session, path: string, dir: boolean): Promise<void> {
  if (dir) for (const e of await session.list(path)) await removeRemote(session, joinRemote(path, e.name), e.dir);
  await session.remove(path, dir);
}
