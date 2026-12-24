// サーバーの一覧と、接続のダイアログ
import { $, busy, closeMenu, make, message, os, short, t, type Check, type Field, type List, type Select } from "./ui.ts";
import type { Login, Security } from "./ftp.ts";
import type { Charset } from "./names.ts";

const DIR = "appdata/ftp";
const FILE = `${DIR}/servers.json`;
const PORTS: Record<Security, number> = { explicit: 21, implicit: 990, none: 21 };

export interface Server extends Login { save: boolean } // save はパスワードも保存するか

const veil = $("server-veil");
const list = $("server-list") as List;
const host = $("f-host") as Field;
const port = $("f-port") as Field;
const security = $("f-security") as Select;
const user = $("f-user") as Field;
const password = $("f-password") as HTMLInputElement;
const save = $("f-save") as Check;
const charset = $("f-charset") as Select;

let servers: Server[] = load();
let current = -1; // 一覧で選んでいるもの。新しいサーバーなら -1
let answer: ((server: Server | null) => void) | null = null;

function blank(): Server {
  return { host: "", port: 21, security: "explicit", user: "", password: "", charset: "auto", certificate: "", save: false };
}

function load(): Server[] {
  try {
    const found = JSON.parse(os.readFile(FILE) ?? "[]");
    if (!Array.isArray(found)) return [];
    return found.filter(s => s && typeof s.host === "string" && Number.isInteger(s.port)).map(s => {
      const text = (v: unknown): string => (typeof v === "string" ? v : "");
      return {
        host: s.host, port: s.port, user: text(s.user), password: text(s.password), certificate: text(s.certificate), save: s.save === true,
        security: s.security in PORTS ? s.security : "explicit", charset: ["utf-8", "shift_jis"].includes(s.charset) ? s.charset : "auto",
      };
    });
  } catch {
    return [];
  }
}

function store(): boolean {
  os.createDir("appdata");
  os.createDir(DIR);
  return os.writeFile(FILE, JSON.stringify(servers.map(s => ({ ...s, password: s.save ? s.password : "" })), null, 1));
}

const label = (s: Server): string => `${s.user ? `${s.user}@` : ""}${s.host}${s.port === PORTS[s.security] ? "" : `:${s.port}`}`;

function show(): void {
  const s = servers[current] ?? blank();
  list.replaceChildren(...servers.map(each => make("k-item", "", label(each))));
  list.selected = current;
  host.value = s.host;
  port.value = String(s.port);
  security.value = s.security;
  user.value = s.user;
  password.value = s.password;
  save.checked = s.save;
  charset.value = s.charset;
  ($("server-delete") as HTMLElement & { disabled: boolean }).disabled = current < 0;
}

async function reject(field: Field, key: string): Promise<null> {
  await message(t(key));
  field.focus();
  return null;
}

function plain(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

// 入力したサーバー。使えなければ知らせて null
async function read(): Promise<Server | null> {
  // ftp://user:password@host:21/ の形で貼り付けられたら、それぞれの欄に分ける
  const parts = /^(?:ftps?:\/\/)?(?:([^\s/:@]*)(?::([^\s/@]*))?@)?([^\s/:@]+)(?::(\d*))?(?:\/.*)?$/i.exec(host.value.trim());
  if (!parts) return reject(host, "badHost");
  const name = host.value = parts[3];
  if (parts[1]) user.value = plain(parts[1]);
  if (parts[2]) password.value = plain(parts[2]);
  if (parts[4]) port.value = parts[4];
  const number = /^\d{1,5}$/.test(port.value.trim()) ? Number(port.value) : 0;
  if (number < 1 || number > 65535) return reject(port, "badPort");
  const old = servers[current];
  const same = old && old.host === name && old.port === number;
  return {
    host: name, port: number, security: security.value as Security, user: user.value.trim(), password: password.value,
    charset: charset.value as Charset, certificate: same ? old.certificate : "", save: save.checked,
  };
}

// サーバーを選んでもらう。取り消したら null
export function chooseServer(): Promise<Server | null> {
  return new Promise(resolve => {
    closeMenu();
    busy.count++;
    if (current < 0 && servers.length) current = 0;
    show();
    veil.className = "veil open";
    host.focus();
    answer = server => {
      veil.className = "veil";
      answer = null;
      busy.count--;
      (document.activeElement as HTMLElement | null)?.blur();
      resolve(server);
    };
  });
}

// つながった設定を覚える
export async function keep(server: Server): Promise<void> {
  const at = servers.findIndex(s => s === server);
  if (at < 0) servers.unshift(server);
  current = servers.indexOf(server);
  if (!store()) await message(t("saveServersFailed"));
}

async function accept(): Promise<void> {
  const server = await read();
  if (server === null) return;
  if (current >= 0) servers[current] = server;
  else current = servers.push(server) - 1;
  answer?.(server);
}

export const choosing = (): boolean => answer !== null;
export const cancel = (): void => answer?.(null);

for (const [select, options] of [
  [security, [["explicit", "securityExplicit"], ["implicit", "securityImplicit"], ["none", "securityNone"]]],
  [charset, [["auto", "charsetAuto"], ["utf-8", "UTF-8"], ["shift_jis", "Shift_JIS"]]],
] as [Select, string[][]][]) {
  select.append(...options.map(([value, key]) => {
    const option = make("option", "", t(key));
    option.setAttribute("value", value);
    return option;
  }));
}
for (const id of ["host", "port", "security", "user", "password", "charset"]) $(`l-${id}`).textContent = t(id);
save.textContent = t("savePassword");
$("server-cap").textContent = t("connectTitle");
$("server-new").textContent = t("new");
$("server-delete").textContent = t("delete");
$("server-ok").textContent = t("connectButton");
$("server-cancel").textContent = t("cancel");

list.addEventListener("change", () => {
  current = list.selected;
  show();
});
list.addEventListener("open", accept);
// ポートが既定のままなら、暗号化の種類に合わせる
security.addEventListener("change", () => {
  if (Object.values(PORTS).includes(Number(port.value))) port.value = String(PORTS[security.value as Security]);
});
for (const field of [host, port, user]) field.addEventListener("submit", accept);
password.addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key === "Enter") accept();
});
$("server-new").addEventListener("click", () => {
  current = -1;
  show();
  host.focus();
});
$("server-delete").addEventListener("click", async () => {
  const server = servers[current];
  if (!server || await message(t("deleteServer", { name: short(label(server)) }), [{ label: t("delete"), value: "yes" }, { label: t("cancel"), value: "" }], 1) !== "yes") return;
  servers = servers.filter(s => s !== server);
  current = Math.min(current, servers.length - 1);
  if (!store()) await message(t("saveServersFailed"));
  show();
});
$("server-ok").addEventListener("click", accept);
$("server-cancel").addEventListener("click", cancel);
$("server-x").addEventListener("click", cancel);
