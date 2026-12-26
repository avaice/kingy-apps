"""はがき宛名の郵便番号データ（apps/atena/zipdata.js）を作る
python3 tools/atena_zip.py <postaldata.db>

postaldata.db は PyPI の posuto に入っている、日本郵便の郵便番号データ（著作権の主張なし、配布自由）を整えたもの。
出力の行: 「=100」番号の上 3 桁、「+東京都千代田区」市区町村、「0005丸の内」下 4 桁と町名。
1 つの番号に町や市区町村がいくつもあれば、共通する所だけを書く。ビルの番号は、町名までを書く"""
import json
import re
import sqlite3
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "apps/atena/zipdata.js"


def town(record):
    name = record["neighborhood"]
    if "地割" in name + (record["note"] or "") or re.search("[〜、]", name):
        name = re.sub("第?[0-9０-９].*", "", name)  # 番地の範囲
    return "" if re.search("[〜、（）]|の次に.*場合$", name) else name


def is_building(record):
    return "階" in (record["note"] or "")


# 市区町村ごとの町名
def towns_of(records):
    towns = {}
    for r in records:
        names = towns.setdefault((r["prefecture"], r["city"]), set())
        if not is_building(r) and town(r):
            names.add(town(r))
    return towns


def place_of(record, towns):
    area, name = (record["prefecture"], record["city"]), town(record)
    names = towns[area]
    if is_building(record):
        name = max((n for n in names if name.startswith(n)), key=len, default="")
    # 村の全体が 1 つの番号のときは、町名に村の名前が入っている
    if names == {name} and area[1].endswith(name):
        name = ""
    return *area, name


def common(records, all_towns):
    towns = {place_of(r, all_towns) for r in records}
    prefecture, city, name = next(iter(towns))
    if len(towns) == 1:
        return prefecture + city, name
    if len({t[:2] for t in towns}) == 1:
        return prefecture + city, ""
    return (prefecture if len({t[0] for t in towns}) == 1 else ""), ""


def main():
    lines, head, area = [], None, None
    rows = []
    for code, data in sqlite3.connect(sys.argv[1]).execute("SELECT code, data FROM postal_data ORDER BY code"):
        record = json.loads(data)
        rows.append((code, [record, *record["alternates"]]))
    towns = towns_of(r for _, records in rows for r in records)
    for code, records in rows:
        place, name = common(records, towns)
        if place == "":
            continue
        if code[:3] != head:
            head, area = code[:3], None
            lines.append(f"={head}")
        if place != area:
            area = place
            lines.append(f"+{area}")
        lines.append(code[3:] + name)
    OUT.write_text("export default `\n" + "\n".join(lines) + "\n`;\n", encoding="utf-8")
    print(f"{OUT}: {len(lines)} 行、{OUT.stat().st_size} バイト")


main()
