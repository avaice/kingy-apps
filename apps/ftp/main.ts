import { FtpError, lost, Session } from "./ftp.ts";
import { joinLocal, listLocal, parentLocal, removeLocal, validLocal, type LocalItem } from "./local.ts";
import type { Item } from "./names.ts";
import { Pane } from "./pane.ts";
import { cancel, chooseServer, choosing, keep, type Server } from "./servers.ts";
import { joinRemote, parentRemote, removeRemote, Transfer, type Choice, type Result } from "./transfer.ts";
import { $, ask, busy, closeMenu, formatSize, icon, make, menuKey, menuOwner, message, os, short, showMenu, t, type MenuItem, type Progress } from "./ui.ts";

const STOP_MS = 5000;
const DOWNLOADS = "downloads"; // WebTraveler の保存先と同じ

let session: Session | null = null;
let server: Server | null = null;
let working = false; // サーバーの返事を待っている。この間は、サーバーに次の操作をしない
let transfer: Transfer | null = null;
let job: Promise<unknown> = Promise.resolve(); // 進行中の転送
let state = ""; // ステータスバーに出す、進行中の操作

// ---- 一覧 ----
const local = new Pane<LocalItem>("local", false, {
  go: path => void goLocal(path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")),
  up: () => void upLocal(),
  open: item => (item.dir ? void goLocal(item.path) : void upload()),
  menu: (x, y) => showMenu(x, y, paneMenu(), "context"),
  active: () => activate(local),
  changed: renderBar,
  size: item => os.size(item.path),
  drag: (e, items) => startDrag(e, items, remote, upload),
  icon: item => (/^[^/]+:$/.test(item.path) ? "usb-drive" : item.dir ? "folder" : "file"),
});
const remote = new Pane<Item>("remote", true, {
  go: path => void goRemote(path || "/"),
  up: () => void upRemote(),
  open: item => void openRemote(item),
  menu: (x, y) => showMenu(x, y, paneMenu(), "context"),
  active: () => activate(remote),
  changed: renderBar,
  drag: (e, items) => startDrag(e, items, local, download),
  icon: item => (item.dir ? "folder" : item.link ? "link" : "file"),
});
let active: Pane<LocalItem> | Pane<Item> = local;

function activate(pane: typeof active): void {
  active = pane;
  local.activate(pane === local);
  remote.activate(pane === remote);
  renderBar();
}

async function goLocal(path: string, keepNames: string[] = []): Promise<boolean> {
  const items = listLocal(path);
  if (items === null) {
    await message(t("openFailed"));
    local.reset();
    return false;
  }
  local.show(path, items, keepNames);
  return true;
}

async function upLocal(): Promise<void> {
  const { path } = local;
  if (path !== "") await goLocal(parentLocal(path), [path.slice(path.lastIndexOf("/") + 1)]);
}

function refreshLocal(): void {
  const items = listLocal(local.path);
  if (items) local.show(local.path, items, local.selected.map(item => item.name));
  else void goLocal("");
}

// ---- サーバー ----
const ready = (): boolean => session !== null && !working;

function errorText(e: unknown): string {
  if (!(e instanceof FtpError)) throw e;
  return e.detail ? `${t(e.message)}\n${e.detail.slice(0, 200)}` : t(e.message);
}

// サーバーとのやりとりを 1 つ行う。失敗したら知らせて false
async function work(label: string, run: (s: Session) => Promise<void>): Promise<boolean> {
  if (!session || working) return false;
  const now = session;
  working = true;
  state = label;
  renderBar();
  let failure = "";
  try {
    await run(now);
  } catch (e) {
    if (session === now) failure = errorText(e); // 切断した後の失敗は知らせない
  } finally {
    if (session === now) {
      working = false;
      state = "";
      renderBar();
    }
  }
  if (session !== now) return false;
  if (failure) await message(failure);
  return !failure;
}

async function show(s: Session, path: string, keepNames: string[] = []): Promise<void> {
  const items = await s.list(path);
  if (session === s) remote.show(path, items, keepNames);
}

async function goRemote(path: string, keepNames: string[] = []): Promise<void> {
  if (!ready()) return remote.reset();
  const full = path.startsWith("/") ? path : joinRemote(remote.path, path);
  const clean = full.length > 1 ? full.replace(/\/+$/, "") || "/" : full;
  if (!await work(t("loading"), s => show(s, clean, keepNames))) remote.reset();
}

async function upRemote(): Promise<void> {
  const { path } = remote;
  if (ready() && path !== "/") await goRemote(parentRemote(path), [path.slice(path.lastIndexOf("/") + 1)]);
}

async function openRemote(item: Item): Promise<void> {
  const path = joinRemote(remote.path, item.name);
  if (item.dir) return goRemote(path);
  if (!item.link) return download();
  let dir = false;
  if (!await work(t("loading"), async s => {
    dir = await s.isDir(path);
    if (dir) await show(s, path);
  }) || dir) return;
  await download();
}

async function connect(): Promise<void> {
  if (working && session === null) return;
  let chosen = await chooseServer();
  if (chosen === null) return;
  if (transfer && !await confirmStop()) return;
  await disconnect();
  let plain = false; // この接続だけ、暗号化しない
  for (;;) {
    const login: Server = plain ? { ...chosen, security: "none" } : chosen;
    const s = new Session(login);
    working = true;
    state = t("connecting", { name: chosen.host });
    session = s;
    remote.empty("");
    renderBar();
    try {
      await s.open();
      if (session !== s) return s.end(); // 待つ間に切断した
      server = login;
      await show(s, s.home);
      if (session !== s) return;
      working = false;
      state = "";
      activate(remote);
      await keep(chosen);
      return;
    } catch (e) {
      if (session !== s) return;
      await disconnect();
      if (!(e instanceof FtpError)) throw e;
      if (e.certificate) {
        const known = chosen.certificate !== "";
        const print = (e.certificate.toUpperCase().match(/.{1,32}/g) ?? []).map(half => (half.match(/../g) ?? []).join(":")).join("\n");
        if (await message(`${t(known ? "certificateChanged" : "badCertificate")}\nSHA-256:\n${print}`, [{ label: t("trust"), value: "yes" }, { label: t("cancel"), value: "" }], 1) !== "yes") return;
        chosen.certificate = e.certificate;
      } else if (e.message === "noTls") {
        if (await message(t("noTls"), [{ label: t("connectButton"), value: "yes" }, { label: t("cancel"), value: "" }], 1) !== "yes") return;
        plain = true;
      } else {
        await message(errorText(e));
        chosen = await chooseServer();
        if (chosen === null) return;
        plain = false;
      }
    }
  }
}

async function disconnect(): Promise<void> {
  const old = session;
  if (transfer) {
    // 途中までのファイルを片付けるのを待つ
    transfer.stop();
    await Promise.race([job, new Promise(resolve => setTimeout(resolve, STOP_MS))]);
    if (session !== old) return;
  }
  session = server = null;
  working = false;
  state = "";
  old?.end();
  remote.empty(t("notConnected"));
  renderBar();
}

// ---- 転送 ----
async function confirmStop(): Promise<boolean> {
  return await message(t("stopTransfer"), [{ label: t("stop"), value: "yes" }, { label: t("cancel"), value: "" }], 1) === "yes";
}

async function confirmOverwrite(name: string): Promise<Choice> {
  const choices = [{ label: t("overwrite"), value: "yes" }, { label: t("overwriteAll"), value: "all" }, { label: t("skip"), value: "skip" }, { label: t("skipAll"), value: "skipAll" }, { label: t("stop"), value: "stop" }];
  return await message(t("askOverwrite", { name: short(name) }), choices) as Choice;
}

// 転送の後に知らせること。多ければ始めだけ
async function report(key: string, lines: string[]): Promise<void> {
  if (lines.length) await message([t(key, { n: lines.length }), ...lines.slice(0, 5), ...(lines.length > 5 ? ["…"] : [])].join("\n"));
}

async function run(start: (transfer: Transfer) => Promise<Result>): Promise<void> {
  let result: Result | null = null;
  await (job = work(t("transferring"), async s => {
    const now = transfer = new Transfer(s, confirmOverwrite);
    const timer = setInterval(renderJob, 250);
    speed = { time: performance.now(), done: 0, rate: 0 };
    renderJob();
    try {
      result = await start(now);
      if (result.error !== null) throw result.error;
    } finally {
      clearInterval(timer);
      if (transfer === now) transfer = null;
      renderJob();
      refreshLocal();
    }
    if (session === s) await show(s, remote.path, remote.selected.map(item => item.name));
  }));
  const done = result as Result | null;
  if (!done) return;
  await report("someFailed", done.failed.filter(({ error }) => error !== done.error).map(({ name, error }) => `${short(name)}: ${t(error.message)} ${error.detail.slice(0, 60)}`));
  await report("broken", done.broken.map(short));
  await report("renamed", done.renamed.map(({ from, to }) => `${short(from)} → ${short(to)}`));
}

async function download(): Promise<void> {
  const items = remote.selected;
  if (!ready() || items.length === 0) return;
  const [from, to] = [remote.path, local.path];
  await run(async now => {
    // リンクは、指し先がフォルダなら中身を受け取る
    const found: Item[] = [];
    for (const item of items) found.push(item.link && session ? { ...item, dir: await session.isDir(joinRemote(from, item.name)) } : item);
    return now.download(found, from, to);
  });
}

async function upload(): Promise<void> {
  const items = local.selected;
  if (!ready() || items.length === 0) return;
  await run(now => now.upload(items.map(item => (/^[^/]+:$/.test(item.path) ? { ...item, name: item.path.slice(0, -1) } : item)), remote.path));
}

let speed = { time: 0, done: 0, rate: 0 };

function renderJob(): void {
  $("job").className = transfer ? "open" : "";
  if (!transfer) return;
  const { name, file, files, done, total } = transfer.progress;
  const now = performance.now();
  if (now - speed.time >= 1000) speed = { time: now, done, rate: Math.max(0, done - speed.done) * 1000 / (now - speed.time) };
  $("job-name").textContent = files ? `${file} / ${files} ${name}` : t("scanning");
  const bar = $("job-bar") as Progress;
  bar.max = 1000;
  bar.value = total ? Math.min(1000, Math.floor(done * 1000 / total)) : 0;
  $("job-text").textContent = files ? `${formatSize(done)} / ${formatSize(total)}${speed.rate ? ` (${formatSize(speed.rate)}/s)` : ""}` : "";
}

// ---- ファイルの操作 ----
async function askName(title: string, field: string, valid: (name: string) => boolean): Promise<string | null> {
  const name = (await ask(title, t("nameLabel"), field))?.trim();
  if (!name || name === field) return null;
  if (valid(name)) return name;
  await message(t("badName"));
  return null;
}

const validRemote = (name: string): boolean => name !== "." && name !== ".." && !/[/\x00-\x1f]/.test(name);

async function newFolder(): Promise<void> {
  if (active === remote) {
    if (!ready()) return;
    const name = await askName(t("newFolder"), "", validRemote);
    if (name) await work(t("creating"), async s => {
      await s.createDir(joinRemote(remote.path, name));
      await show(s, remote.path, [name]);
    });
    return;
  }
  const name = await askName(t("newFolder"), "", validLocal);
  if (!name) return;
  const path = joinLocal(local.path, name);
  if (os.size(path) !== null || os.readDir(path) !== null) await message(t("nameUsed"));
  else if (!os.createDir(path)) await message(t("createFailed"));
  else await goLocal(local.path, [name]);
}

async function rename(): Promise<void> {
  const [item] = remote.selected;
  if (!ready() || !item) return;
  const name = await askName(t("rename"), item.name, validRemote);
  if (!name) return;
  if (remote.items.some(e => e.name === name)) return void await message(t("nameUsed"));
  await work(t("renaming"), async s => {
    await s.rename(joinRemote(remote.path, item.name), joinRemote(remote.path, name));
    await show(s, remote.path, [name]);
  });
}

async function remove(): Promise<void> {
  const items = active.selected;
  if (items.length === 0 || (active === remote ? !ready() : local.selected.some(item => item.path.endsWith(":")))) return;
  const pane = active;
  const question = items.length === 1 ? t("deleteOne", { name: short(items[0].name) }) : t("deleteMany", { n: items.length });
  if (await message(question, [{ label: t("delete"), value: "yes" }, { label: t("cancel"), value: "" }], 1) !== "yes") return;
  if (pane === local) {
    const failed = (items as LocalItem[]).filter(item => !removeLocal(item.path, item.dir));
    refreshLocal();
    if (failed.length) await message(t("deleteFailed"));
    return;
  }
  await work(t("deleting"), async s => {
    try {
      for (const item of items) await removeRemote(s, joinRemote(remote.path, item.name), item.dir);
    } catch (e) {
      if (!lost(e)) await show(s, remote.path);
      throw e;
    }
    await show(s, remote.path);
  });
}

function refresh(): void {
  refreshLocal();
  if (ready()) void goRemote(remote.path, remote.selected.map(item => item.name));
}

// ---- ドラッグ ----
function startDrag(start: MouseEvent, items: Item[], to: typeof active, drop: () => Promise<void>): void {
  const ghost = $("ghost");
  let on = false;
  const over = (e: MouseEvent): boolean => ready() && to.root.contains(document.elementFromPoint(e.clientX, e.clientY));
  const move = (e: MouseEvent): void => {
    if (!on && Math.abs(e.clientX - start.clientX) < 4 && Math.abs(e.clientY - start.clientY) < 4) return;
    if (!on) {
      on = true;
      ghost.replaceChildren(icon(items[0].dir ? "folder" : "file"), items.length === 1 ? items[0].name : t("items", { n: items.length }));
      ghost.style.display = "flex";
    }
    ghost.style.left = `${e.clientX + 12}px`;
    ghost.style.top = `${e.clientY + 12}px`;
    to.root.classList.toggle("drop", over(e));
  };
  const up = (e: MouseEvent): void => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    ghost.style.display = "none";
    to.root.classList.remove("drop");
    if (on && over(e)) void drop();
  };
  if (items.length === 0) return;
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}

// ---- メニューとツールバー ----
interface Command { icon?: string; key?: string; off(): boolean; run(): void }
const none = (): boolean => active.selected.length === 0;
const commands: Record<string, Command> = {
  connect: { icon: "connect", key: "Ctrl+N", off: () => false, run: () => void connect() },
  disconnect: { icon: "disconnect", key: "Ctrl+Shift+D", off: () => session === null, run: () => void leave() },
  exit: { off: () => false, run: () => void quit() },
  upload: { icon: "upload", key: "Ctrl+U", off: () => !ready() || local.selected.length === 0, run: () => void upload() },
  download: { icon: "download", key: "Ctrl+D", off: () => !ready() || remote.selected.length === 0, run: () => void download() },
  stop: { key: "Esc", off: () => transfer === null, run: () => transfer?.stop() },
  newFolder: { icon: "new-folder", key: "Ctrl+Shift+N", off: () => active === remote && !ready(), run: () => void newFolder() },
  rename: { key: "F2", off: () => active === local || !ready() || remote.selected.length !== 1, run: () => void rename() },
  delete: { icon: "delete", key: "Delete", off: () => none() || (active === remote && !ready()), run: () => void remove() },
  selectAll: { key: "Ctrl+A", off: () => active.items.length === 0, run: () => active.selectAll() },
  refresh: { icon: "refresh", key: "F5", off: () => false, run: refresh },
};
const TOOLS = ["connect", "disconnect", "-", "upload", "download", "-", "newFolder", "delete", "-", "refresh"];
const MENUS: Record<string, string[]> = {
  server: ["connect", "disconnect", "-", "exit"],
  edit: ["newFolder", "rename", "delete", "-", "selectAll", "refresh"],
  transfer: ["upload", "download", "-", "stop"],
};

// 切断する。転送の途中なら、やめてよいか聞く
async function leave(): Promise<boolean> {
  if (transfer && !await confirmStop()) return false;
  await disconnect();
  return true;
}

async function quit(): Promise<void> {
  if (await leave()) os.exit();
}

function items(names: string[]): MenuItem[] {
  return names.map(name => {
    if (name === "-") return "-";
    const command = commands[name];
    return { label: t(name), key: command.key, off: command.off(), run: command.run };
  });
}

function paneMenu(): MenuItem[] {
  return items([active === local ? "upload" : "download", "-", "newFolder", ...(active === local ? [] : ["rename"]), "delete", "-", "selectAll", "refresh"]);
}

function openMenu(name: string): void {
  const button = $(`m-${name}`);
  const box = button.getBoundingClientRect();
  showMenu(box.left, box.bottom, items(MENUS[name]), name);
  button.classList.add("open");
}

for (const name of Object.keys(MENUS)) {
  const button = make("div", "menu", t(name));
  button.id = `m-${name}`;
  button.addEventListener("mousedown", (e: MouseEvent) => {
    e.stopPropagation();
    if (menuOwner() === name) closeMenu();
    else openMenu(name);
  });
  button.addEventListener("mouseenter", () => {
    if (menuOwner() !== "" && menuOwner() !== "context" && menuOwner() !== name) openMenu(name);
  });
  $("menubar").append(button);
}
for (const name of TOOLS) {
  if (name === "-") {
    $("toolbar").append(make("i", "sep"));
    continue;
  }
  const command = commands[name];
  const tool = make("div", "tool");
  tool.id = `t-${name}`;
  tool.setAttribute("title", t(name));
  const image = make("img", "icon");
  image.setAttribute("src", `icons/${command.icon}.svg`);
  image.setAttribute("alt", "");
  tool.append(image);
  tool.addEventListener("click", () => {
    if (!command.off()) command.run();
  });
  $("toolbar").append(tool);
}

function renderBar(): void {
  for (const name of TOOLS) if (name !== "-") $(`t-${name}`).classList.toggle("off", commands[name].off());
  $("s-state").textContent = state || (server ? t(server.security === "none" ? "connectedPlain" : "connected", { name: server.host }) : t("notConnected"));
  const { selected } = active;
  // まだ大きさを調べていないファイルがあれば、合計は出さない
  const size = selected.every(item => item.dir || item.size !== null) ? selected.reduce((sum, item) => sum + (item.size ?? 0), 0) : 0;
  $("s-count").textContent = selected.length ? t("selected", { n: selected.length }) + (size ? ` (${formatSize(size)})` : "") : t("items", { n: active.items.length });
}

document.addEventListener("keydown", (e: KeyboardEvent) => {
  if (choosing() && busy.count === 1 && e.key === "Escape") {
    e.preventDefault();
    return cancel();
  }
  if (busy.count > 0) return;
  if (menuKey(e.key)) return e.preventDefault();
  if ((e.target as HTMLElement).tagName === "K-FIELD") return;
  const key = e.key === "Escape" ? "Esc" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const combo = `${e.ctrlKey ? "Ctrl+" : ""}${e.ctrlKey && e.shiftKey ? "Shift+" : ""}${key}`;
  const command = Object.values(commands).find(each => each.key === combo);
  if (command) {
    if (!command.off()) command.run();
  } else if (e.key === "Tab") activate(active === local ? remote : local);
  else if (e.ctrlKey || e.altKey || !active.key(e)) return;
  e.preventDefault();
});

window.addEventListener("beforeunload", (e: Event) => {
  if (!transfer) return session?.end();
  e.preventDefault();
  if (busy.count === 0) void quit();
});

document.title = t("title");
$("job-stop").textContent = t("stop");
$("job-stop").addEventListener("click", () => transfer?.stop());
void goLocal(os.readDir(DOWNLOADS) === null ? "" : DOWNLOADS);
remote.empty(t("notConnected"));
activate(local);
void connect();
