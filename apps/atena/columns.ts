// CSV の列を、宛先の項目に当てはめる
import { addressOf } from "./zip.ts";
import { HONORS, JOINTS, fullName, isBlank, narrow, newPerson, zipDigits, type Person } from "./book.ts";

// 列の読み込み先。"" は読み込まない。同じ項目にした列はつなげる
export const TARGETS = [
  "", "zip", "address1", "address2", "name", "family", "given", "honor", "company", "dept", "post",
  "joint0", "honor0", "joint1", "honor1", "joint2", "honor2", "workZip", "workAddress1", "workAddress2",
] as const;
export type Target = typeof TARGETS[number];

// 書き出す CSV の見出し。targetOf が見分けられるもの
const TITLES = ["郵便番号", "住所1", "住所2", "会社名", "部署", "役職", "姓", "名", "敬称", ...Array.from({ length: JOINTS }, (_, i) => [`連名${i + 1}`, `連名${i + 1}敬称`]).flat()];
const NO_HONOR = "なし"; // 敬称を付けないことを表す
const PREFECTURE = /^(北海道|東京都|京都府|大阪府|.{2,3}県)/;
const ZIP = /^〒?\s*\d{3}[-－−ー‐]?\d{4}$/;

const plain = (title: string): string => title.normalize("NFKC").toLowerCase().replace(/[\s_\-‐:・()\[\]{}"'*.]/g, "");

const IGNORED = /フリガナ|ふりがな|カナ|かな|読み|よみ|phonetic|旧姓|表示用|リスト|電話|携帯|tel|phone|fax|mail|メール|url|web|誕生|birthday|label|ラベル|メモ|備考|note|country|国名|国\/|pobox|私書箱|middle|ミドル|prefix|suffix|地区コード|5桁|formatted|その他|other|^address[2-9]\D/;

function targetOf(title: string): Target {
  const n = plain(title);
  if (n === "" || IGNORED.test(n)) return "";
  const joint = (at: number, honor: boolean): Target => (at < JOINTS ? (`${honor ? "honor" : "joint"}${at}` as Target) : "");
  const numbered = /^(?:自宅)?連名(?:敬称|の敬称)?(\d*)/.exec(n);
  if (numbered) return joint(Math.max(1, Number(numbered[1])) - 1, n.includes("敬称"));
  if (n.startsWith("配偶者")) return n === "配偶者名" || n === "配偶者敬称" ? joint(0, n.endsWith("敬称")) : "";
  const child = /^子供?(\d)(名|敬称)$/.exec(n);
  if (child) return joint(Number(child[1]), child[2] === "敬称");
  const honor = /^敬称(\d*)$/.exec(n);
  if (honor) return honor[1] === "" ? "honor" : joint(Number(honor[1]) - 1, true);

  const work = /会社|勤務|所属|法人|business|work|office|company/.test(n);
  if (/郵便|〒|zip|postal|postcode/.test(n)) return work ? "workZip" : "zip";
  if (/建物|マンション|ビル名|方書|extended|building/.test(n)) return work ? "workAddress2" : "address2";
  if (rankOf(title) !== null) return work ? "workAddress1" : "address1";
  if (/住所|所在地|address/.test(n)) return /[2-9]$/.test(n) ? (work ? "workAddress2" : "address2") : work ? "workAddress1" : "address1";
  if (/部署|部課|department|^所属\d/.test(n)) return "dept";
  if (/役職|jobtitle|organizationtitle|organization1title/.test(n)) return "post";
  if (/^(氏名|お?名前|宛名)?(姓|苗字|名字)$|^(lastname|familyname|surname)$/.test(n)) return "family";
  if (/^(氏名|お?名前|宛名)?名$|^(firstname|givenname)$/.test(n)) return "given";
  if (/^(氏名|お?名前|姓名|宛名|name|fullname|displayname)$/.test(n)) return "name";
  if (/^(会社名?|勤務先名?|法人名|団体名|所属)(会社欄)?$|^(company|companyname|organization|organizationname|organization1name)$/.test(n)) return "company";
  return "";
}

// 住所の中での順番。番地が都道府県より前にある CSV があるため
function rankOf(title: string): number | null {
  const n = plain(title);
  return /都道府県|県名|region|state|province/.test(n) ? 0 : /市区町村|市町村|city/.test(n) ? 1 : /番地|町域|丁目|street/.test(n) ? 2 : null;
}

// 1 行目が見出しか
export function hasTitles(rows: string[][]): boolean {
  return rows[0].some(cell => targetOf(cell) !== "") && !rows[0].some(cell => ZIP.test(cell) || PREFECTURE.test(cell) && !/^都道府県/.test(cell));
}

// 見出しから、なければ中身から、読み込み先を決める
export function guess(rows: string[][], titled: boolean): Target[] {
  const width = Math.max(...rows.map(row => row.length));
  const out: Target[] = Array(width).fill("");
  if (!titled) {
    const most = (at: number, test: RegExp): boolean => {
      const cells = rows.map(row => row[at] ?? "").filter(Boolean);
      return cells.length > 0 && cells.filter(cell => test.test(cell)).length > cells.length / 2;
    };
    for (let i = 0; i < width; i++) {
      const target: Target = most(i, ZIP) ? "zip" : most(i, PREFECTURE) ? "address1" : most(i, new RegExp(`^(${HONORS.filter(Boolean).join("|")})$`)) ? "honor" : "";
      if (!out.includes(target)) out[i] = target;
    }
    return out;
  }
  const titles = rows[0];
  // 使っていない列は当てはめない
  titles.forEach((title, i) => { out[i] = rows.some((row, r) => r > 0 && row[i]) ? targetOf(title) : ""; });
  const split = out.includes("family") || out.includes("given");
  titles.forEach((title, i) => {
    const n = plain(title);
    if (out[i] === "name" && split) out[i] = "";
    if (/^(自宅)?連名\d*姓名/.test(n) && titles.some(other => plain(other) === n.replace("姓名", "名"))) out[i] = "";
    if (/^(work)?zip$/i.test(out[i]) && out.indexOf(out[i]) < i) out[i] = "";
  });
  return out;
}

// 英数字どうしの間だけ、空白を入れる
const glue = (a: string, b: string): string => (/[\w０-９Ａ-Ｚａ-ｚ.,]$/.test(a) && /^[\w０-９Ａ-Ｚａ-ｚ]/.test(b) ? `${a} ${b}` : a + b);

const honorFrom = (text: string, usual: string): string => (text === NO_HONOR ? "" : text || usual);

function zipOf(text: string): string {
  const digits = zipDigits(text);
  return /^\d{5,6}$/.test(narrow(text)) ? digits.padStart(7, "0") : digits; // 表計算ソフトで、先頭の 0 が消えたもの
}

// 建物が続けて書かれていれば分ける
function splitAddress(first: string, second: string): [string, string] {
  const [line, ...rest] = first.split(/\s*[\r\n]+\s*/);
  const tail = [...rest, ...second.split(/\s*[\r\n]+\s*/)].filter(Boolean).join(" ");
  if (tail !== "") return [line, tail];
  // 番地から始まる住所（英語の書き方）は分けない
  const building = /(?<=[^\d０-９\-－−ー‐\s].*(?:[\d０-９]|番地|号))[ 　]+(?![\d０-９\-－−ー‐]|丁目|番|号|条|の)/.exec(line);
  return building ? [line.slice(0, building.index), line.slice(building.index + building[0].length)] : [line, ""];
}

// 項目ごとの、列の番号
export interface Plan {
  own: boolean; // このアプリが書き出した CSV。中身を直さずに読む
  columns: Map<Target, number[]>;
  parts: Set<number>; // 連名の姓だけ、名だけの列
  extra: { at: number; work: boolean }[]; // 読み込まない、4 人目からの連名の列
}

export function planOf(targets: Target[], titles: string[] | null): Plan {
  const plan: Plan = { own: titles !== null && titles.join() === TITLES.join(), columns: new Map(), parts: new Set(), extra: [] };
  const ranks = targets.map((_, i) => (titles === null ? 2 : rankOf(titles[i] ?? "") ?? 2));
  targets.forEach((target, i) => {
    const n = plain(titles?.[i] ?? "");
    if (target !== "") plan.columns.set(target, [...(plan.columns.get(target) ?? []), i]);
    else if (/^(自宅|会社)?連名([4-9]|\d\d)/.test(n) && !n.includes("敬称")) plan.extra.push({ at: i, work: n.includes("会社") });
    if (/連名\d*の?(姓(?!名)|名)/.test(n)) plan.parts.add(i);
  });
  for (const at of plan.columns.values()) at.sort((a, b) => ranks[a] - ranks[b]);
  return plan;
}

// 「・」は、外国人の名前の区切りでなければ分ける
const splitNames = (text: string): string[] => text.split(/[、，,;／\/\r\n]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])/).map(name => name.trim()).filter(Boolean);

export interface Reading { person: Person; filled: boolean; dropped: boolean } // filled: 住所がなく、郵便番号から補った。dropped: 入りきらない連名があった

// 1 行を宛先にする。名前も会社も住所もなければ null
export function read(row: string[], plan: Plan): Reading | null {
  const cells = (target: Target): string[] => (plan.columns.get(target) ?? []).map(i => row[i] ?? "").filter(Boolean);
  const words = (target: Target): string => cells(target).join(" ").replace(/\s+/g, " ").trim();
  const address = (one: Target, two: Target): [string, string] => {
    const [first, second] = [cells(one).reduce((a, b) => (a === "" ? b : glue(a, b)), ""), cells(two).join(" ")];
    return plan.own ? [first, second] : splitAddress(first, second);
  };

  const p = newPerson();
  let honor = words("honor");
  let name = words("name");
  const ending = /(?:様|御中| 先生| 殿)$/.exec(name);
  if (ending) {
    name = name.slice(0, ending.index).trim();
    honor ||= ending[0].trim();
  }
  const [family, ...given] = name.split(" ");
  p.family = words("family") || family;
  p.given = words("given") || given.join(" ");

  const home = address("address1", "address2");
  const work = address("workAddress1", "workAddress2");
  const noHome = home.join("") === "";
  const atWork = noHome && work.join("") !== "";
  [p.address1, p.address2] = atWork ? work : home;
  p.zip = zipOf(atWork ? words("workZip") : words("zip") || (noHome ? words("workZip") : ""));
  // 会社の住所が別にあれば、自宅あてに会社名は付けない
  if (noHome || fullName(p) === "" || !plan.columns.has("workAddress1") && !plan.columns.has("workAddress2")) {
    p.company = words("company");
    p.dept = words("dept");
    p.post = words("post");
  }
  p.honor = honorFrom(honor, fullName(p) === "" && p.company !== "" ? HONORS[1] : HONORS[0]);

  const joints = Array.from({ length: JOINTS }, (_, i) => {
    const at = (plan.columns.get(`joint${i}` as Target) ?? []).filter(at => row[at]);
    if (plan.own) return at.map(at => ({ name: row[at], honor: honorFrom(words(`honor${i}` as Target), HONORS[0]) }));
    const parts = at.filter(at => plan.parts.has(at)).map(at => row[at]).join(" ");
    return [parts, ...at.filter(at => !plan.parts.has(at)).map(at => row[at])].flatMap(splitNames).map(text => {
      const [first, ...rest] = text.replace(/様$/, "").trim().split(/\s+/);
      return { name: [...(first === p.family && rest.length > 0 ? [] : [first]), ...rest].join(" "), honor: honorFrom(words(`honor${i}` as Target), HONORS[0]) };
    });
  }).flat().filter(joint => joint.name !== "" && (plan.own || joint.name !== p.family));
  joints.slice(0, JOINTS).forEach((joint, i) => { p.joints[i] = joint; });

  if (fullName(p) + p.company + p.address1 + p.address2 === "") return null;
  const found = p.address1 + p.address2 === "" ? addressOf(p.zip) : "";
  p.address1 ||= found;
  return { person: p, filled: found !== "", dropped: joints.length > JOINTS || plan.extra.some(({ at, work }) => row[at] && (!work || atWork)) };
}

// 書き出す表
export function rowsOf(people: Person[]): string[][] {
  const honorOf = (honor: string): string => honor || NO_HONOR;
  return [TITLES, ...people.filter(p => !isBlank(p)).map(p => [
    zipDigits(p.zip).replace(/^(\d{3})(\d{4})$/, "$1-$2"), p.address1, p.address2, p.company, p.dept, p.post, p.family, p.given, honorOf(p.honor),
    ...p.joints.flatMap(({ name, honor }) => (name.trim() === "" ? ["", ""] : [name, honorOf(honor)])),
  ])];
}

const join = (parts: string[]): string => parts.join("\n").normalize("NFKC").replace(/ /g, "");
const nameKey = (p: Person): string => join([p.family + p.given, p.company, fullName(p) === "" ? p.dept : "", zipDigits(p.zip)]);
const keyOf = (p: Person): string => `${nameKey(p)}\n${join([p.address1 + p.address2])}`;

// people にまだないもの。住所を補ったものは、住所を比べない
export function freshOf(readings: Reading[], people: Person[]): Reading[] {
  const names = new Set(people.map(nameKey));
  const known = new Set(people.map(keyOf));
  return readings.filter(({ person, filled }) => {
    const key = keyOf(person);
    return !(filled && names.has(nameKey(person))) && !known.has(key) && known.add(key);
  });
}
