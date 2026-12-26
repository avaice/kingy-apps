// CSV の列を、宛先の項目に当てはめる
import { HONORS, JOINTS, fullName, narrow, newPerson, zipDigits, type Person } from "./book.ts";

// 列の読み込み先。"" は読み込まない。同じ項目にした列はつなげる
export const TARGETS = [
  "", "zip", "address1", "address2", "name", "family", "given", "honor", "company", "dept", "post",
  "joint0", "honor0", "joint1", "honor1", "joint2", "honor2", "workZip", "workAddress1", "workAddress2",
] as const;
export type Target = typeof TARGETS[number];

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
  titles.forEach((title, i) => { out[i] = targetOf(title); });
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

function zipOf(text: string): string {
  const digits = zipDigits(text);
  return /^\d{5,6}$/.test(narrow(text)) ? digits.padStart(7, "0") : digits; // 表計算ソフトで、先頭の 0 が消えたもの
}

// 建物が続けて書かれていれば分ける
function splitAddress(first: string, second: string): [string, string] {
  const [line, ...rest] = first.split(/\s*[\r\n]+\s*/);
  const tail = [...rest, ...second.split(/\s*[\r\n]+\s*/)].filter(Boolean).join(" ");
  if (tail !== "") return [line, tail];
  const building = /(?<=[\d０-９]|番地|号)[ 　]+(?![\d０-９\-－−ー‐]|丁目|番|号|条|の)/.exec(line);
  return building ? [line.slice(0, building.index), line.slice(building.index + building[0].length)] : [line, ""];
}

export interface Reading { person: Person; dropped: boolean } // dropped: 入りきらない連名があった

// 1 行を宛先にする。名前も会社も住所もなければ null
export function read(row: string[], targets: Target[], titles: string[] | null): Reading | null {
  const cells = (target: Target): string[] => targets
    .map((to, i) => ({ to, text: row[i] ?? "", rank: titles === null ? 2 : rankOf(titles[i] ?? "") ?? 2 }))
    .filter(cell => cell.to === target && cell.text !== "")
    .sort((a, b) => a.rank - b.rank)
    .map(cell => cell.text);
  const words = (target: Target): string => cells(target).join(" ").replace(/\s+/g, " ").trim();
  const address = (one: Target, two: Target): [string, string] => splitAddress(cells(one).reduce((a, b) => (a === "" ? b : glue(a, b)), ""), cells(two).join(" "));

  const p = newPerson();
  const home = address("address1", "address2");
  const work = address("workAddress1", "workAddress2");
  const atWork = home.join("") === "" && work.join("") !== "";
  [p.address1, p.address2] = atWork ? work : home;
  p.zip = zipOf(atWork ? words("workZip") : words("zip") || (home.join("") === "" ? words("workZip") : ""));
  // 会社の住所が別にあれば、自宅あてに会社名は付けない
  if (atWork || home.join("") === "" || !targets.includes("workAddress1") && !targets.includes("workAddress2")) {
    p.company = words("company");
    p.dept = words("dept");
    p.post = words("post");
  }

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
  p.honor = honor || (fullName(p) === "" && p.company !== "" ? HONORS[1] : HONORS[0]);

  const joints = Array.from({ length: JOINTS }, (_, i) => words(`joint${i}` as Target).split(/ ?[、，,;／\/] ?/).filter(Boolean).map(text => {
    const [first, ...rest] = text.replace(/様$/, "").trim().split(" ");
    return { name: [...(first === p.family && rest.length > 0 ? [] : [first]), ...rest].join(" "), honor: words(`honor${i}` as Target) || HONORS[0] };
  })).flat().filter(joint => joint.name !== "" && joint.name !== p.family);
  joints.slice(0, JOINTS).forEach((joint, i) => { p.joints[i] = joint; });

  return fullName(p) + p.company + p.address1 + p.address2 === "" ? null : { person: p, dropped: joints.length > JOINTS };
}

export const keyOf = (p: Person): string => [p.family + p.given, p.company, zipDigits(p.zip), p.address1 + p.address2].join("\n").normalize("NFKC").replace(/ /g, "");
