#!/usr/bin/env python3
"""アプリの検査と、カタログ・パッケージの作成（docs/catalog.md）

  catalog.py check                       すべてのアプリの形を調べる
  catalog.py changed <ref>               <ref> から変わったアプリの ID を出す
  catalog.py test <id>...                test.json を流す
  catalog.py plan --url <URL> [--initial] 公開中のカタログと比べて、作り直すアプリを決める
  catalog.py build                       plan で決めたアプリの .kpkg と、公開するサイトを作る
  catalog.py sign                        サイトのカタログに署名する
plan と sign には、環境変数 CATALOG_KEY に署名の秘密鍵（PEM）が要る
"""
import argparse
import contextlib
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

FORMAT = 1
CATEGORIES = ["game", "tool", "office", "media", "internet", "education", "developer"]
LANGUAGES = ["en", "ja"]
ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}")
VERSION = re.compile(r"\d+(\.\d+)*")
TAG = re.compile(r"refs/tags/(.+)-(\d+)")
STORE_KEYS = {"version", "category", "description", "min_kingy"}
STORE_FILES = ["store.json", "screenshots"]  # パッケージに入れないもの

APPS = Path("apps")
KINGY = Path("kingy")
OUT = Path("build")
TOOLS = OUT / "tools"
PLAN = OUT / "plan.json"
PACKAGES = OUT / "packages"
SITE = OUT / "site"


class Error(Exception):
    pass


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def app_ids():
    return sorted(path.name for path in APPS.iterdir() if path.is_dir()) if APPS.is_dir() else []


def trees(ref):
    """コミットにあるアプリごとの、フォルダの中身のハッシュ"""
    lines = git("ls-tree", ref, "apps/").splitlines()
    entries = [re.fullmatch(r"\d+ (\w+) (\w+)\tapps/(.+)", line).groups() for line in lines]
    return {name: sha for kind, sha, name in entries if kind == "tree"}


def package_format():
    """Kingy が読み込めるアプリの形式の番号"""
    source = (KINGY / "crates/package/src/lib.rs").read_text(encoding="utf-8")
    return int(re.search(r"^pub const VERSION: u8 = (\d+);", source, re.M).group(1))


# ---- 検査 ----

def read_json(path):
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise Error(f"{path}: {error}") from error
    if not isinstance(value, dict):
        raise Error(f"{path}: オブジェクトではありません")
    return value


def png_size(path):
    try:
        head = path.read_bytes()[:24]
    except OSError as error:
        raise Error(f"{path}: {error}") from error
    if len(head) < 24 or not head.startswith(b"\x89PNG\r\n\x1a\n") or head[12:16] != b"IHDR":
        raise Error(f"{path}: PNG ではありません")
    return struct.unpack(">II", head[16:24])


def screenshots(app):
    folder = APPS / app / "screenshots"
    return sorted(path for path in folder.iterdir() if not path.name.startswith(".")) if folder.is_dir() else []


def load(app):
    """アプリの情報を読んで調べる。app.json の細かい検査はパッケージを作るときにされる"""
    folder = APPS / app
    if not ID.fullmatch(app):
        raise Error(f"{folder}: ID は英小文字・数字・_・- で 32 文字まで（先頭は英小文字か数字）")
    if any((KINGY / place / app).exists() for place in ("webapps", "apps")):
        raise Error(f"{folder}: Kingy に同じ名前のアプリがあります")
    manifest = read_json(folder / "app.json")
    store = read_json(folder / "store.json")
    where = folder / "store.json"
    if unknown := sorted(store.keys() - STORE_KEYS):
        raise Error(f"{where}: 知らない項目 {', '.join(unknown)}")
    for key in ("version", "min_kingy"):
        if (key == "version" or key in store) and not (isinstance(store.get(key), str) and VERSION.fullmatch(store[key])):
            raise Error(f'{where}: {key} は "1.0" のような文字列')
    if store.get("category") not in CATEGORIES:
        raise Error(f"{where}: category は {', '.join(CATEGORIES)} のどれか")
    description = store.get("description")
    if not isinstance(description, dict) or sorted(description) != LANGUAGES or not all(isinstance(text, str) and text.strip() for text in description.values()):
        raise Error(f"{where}: description には en と ja が必要")
    if not isinstance(manifest.get("icon"), str):
        raise Error(f"{folder / 'app.json'}: icon が必要")
    icon = folder / manifest["icon"]
    if png_size(icon) != (32, 32):
        raise Error(f"{icon}: 32x32 ではありません")
    for path in screenshots(app):
        png_size(path)
    if not (folder / "test.json").is_file():
        raise Error(f"{folder / 'test.json'} がありません")
    return manifest, store


def check():
    errors = []
    for app in app_ids():
        try:
            load(app)
        except Error as error:
            errors.append(str(error))
    if errors:
        raise Error("\n".join(errors))


def stage(app):
    """パッケージに入れるものだけを写す。フォルダ名がアプリの名前になる"""
    target = OUT / "stage" / app
    shutil.rmtree(target, ignore_errors=True)
    shutil.copytree(APPS / app, target, ignore=lambda folder, _: STORE_FILES if Path(folder) == APPS / app else [])
    return target


@contextlib.contextmanager
def test_server(folder):
    """test/server.py があれば、そのあいだ動かす。準備ができると 1 行出力する"""
    script = folder / "test/server.py"
    if not script.is_file():
        yield
        return
    with subprocess.Popen([sys.executable, script], stdout=subprocess.PIPE) as process:
        try:
            if not process.stdout.readline():
                raise Error(f"{script} を動かせません")
            yield
        finally:
            process.kill()


def run_test(app):
    print(f"test: {app}", flush=True)
    with test_server(APPS / app):
        result = subprocess.run([TOOLS / "apprun", stage(app), "--test", "--out", (OUT / "test" / app).resolve()])
    if result.returncode != 0:  # 期待値がない（77）のも不合格
        raise Error(f"{app}: テストに通りません（終了コード {result.returncode}）")


def changed_since(base):
    now, before = trees("HEAD"), trees(base)
    # Kingy を新しくしたときは、すべて試す
    everything = git("ls-tree", "HEAD", "kingy") != git("ls-tree", base, "kingy")
    return [app for app, tree in sorted(now.items()) if everything or before.get(app) != tree]


# ---- 署名 ----

def openssl(command, *options, **files):
    """鍵を一時ファイルに置いて openssl を動かす。files は「オプション名=中身」"""
    key = os.environ.get("CATALOG_KEY")
    if not key:
        raise Error("CATALOG_KEY がありません")
    with tempfile.TemporaryDirectory() as folder:
        args = []
        for name, data in {"inkey": key.strip().encode() + b"\n", **files}.items():
            path = Path(folder, name)
            path.touch(mode=0o600)
            path.write_bytes(data)
            args += [f"-{name}", path]
        return subprocess.run(["openssl", command, *options, *args], capture_output=True)


def sign(data):
    result = openssl("pkeyutl", "-sign", "-rawin", **{"in": data})
    if result.returncode != 0 or len(result.stdout) != 64:
        raise Error("署名できません。CATALOG_KEY は Ed25519 の秘密鍵（PEM）")
    return result.stdout


def signed(data, signature):
    return openssl("pkeyutl", "-verify", "-rawin", **{"in": data, "sigfile": signature}).returncode == 0


# ---- 公開 ----

def download(url):
    """404 なら None。ほかの失敗では止める"""
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.read()
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise Error(f"{url}: {error}") from error
    except OSError as error:
        raise Error(f"{url}: {error}") from error


def fetch(url, initial):
    """公開中のカタログ。まだない（404）ときだけ None。initial なら、署名の合わないものもないものとして扱う"""
    data = download(url)
    if data is None:
        return None
    path, *query = url.split("?", 1)
    signature = download("?".join([f"{path}.sig", *query]))
    valid = signature is not None and signed(data, signature)
    if not valid and initial:
        return None
    try:
        catalog = json.loads(data)
    except ValueError as error:
        raise Error(f"{url}: {error}") from error
    if not isinstance(catalog, dict) or catalog.get("format") != FORMAT:
        raise Error(f"{url}: カタログの形式が違います")
    try:
        for entry in catalog["apps"]:
            entry["id"], entry["tree"], entry["build"] + 0
            entry["package"]["url"], entry["package"]["sha256"], entry["package"]["format"]
    except (KeyError, TypeError) as error:
        raise Error(f"{url}: カタログが壊れています") from error
    # 前の値を写して署名するので、署名の合わないものは使わない
    if catalog["apps"] and not valid:
        raise Error(f"{url}: カタログの署名が合いません")
    return catalog


def released():
    """これまでに使ったビルド番号の最大。アプリを消して作り直しても、番号は戻らない"""
    builds = {}
    for line in git("ls-remote", "--tags", "--refs", "origin").splitlines():
        if match := TAG.fullmatch(line.split("\t")[1]):
            app, build = match[1], int(match[2])
            builds[app] = max(builds.get(app, 0), build)
    return builds


def plan(url, initial):
    check()
    builds = released()
    catalog = fetch(url, initial)
    if catalog is None and builds and not initial:
        raise Error(f"{url}: 公開したことがあるのに、カタログがありません")
    previous = {entry["id"]: entry for entry in catalog["apps"]} if catalog else {}
    form = package_format()
    now = trees("HEAD")
    changed = [app for app, tree in sorted(now.items()) if app not in previous or previous[app]["tree"] != tree or previous[app]["package"]["format"] != form]
    OUT.mkdir(exist_ok=True)
    PLAN.write_text(json.dumps({"changed": changed, "previous": previous, "builds": builds}))
    print("作り直す:", " ".join(changed) or "なし")
    if output := os.environ.get("GITHUB_OUTPUT"):
        with open(output, "a", encoding="utf-8") as file:
            file.write(f"changed={' '.join(changed)}\n")


def package(app, previous, used):
    """.kpkg を作り、(ビルド番号, パッケージの情報) を返す"""
    app_file, kpkg = OUT / "stage" / f"{app}.bin", OUT / "stage" / f"{app}.kpkg"
    subprocess.run([TOOLS / "pack", stage(app), app_file], check=True)
    subprocess.run([TOOLS / "kingy-sdk", "package", app_file, "--name", app, "--out", kpkg], check=True)
    data = kpkg.read_bytes()
    sha256 = hashlib.sha256(data).hexdigest()
    # 説明文やテストだけの変更では、パッケージは変わらない
    if previous and previous["package"]["sha256"] == sha256:
        return previous["build"], previous["package"]
    build = max(previous["build"] if previous else 0, used) + 1
    tag = f"{app}-{build}"
    (PACKAGES / tag).mkdir(parents=True)
    shutil.move(kpkg, PACKAGES / tag / f"{app}.kpkg")
    url = f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/releases/download/{tag}/{app}.kpkg"
    return build, {"url": url, "size": len(data), "sha256": sha256, "format": package_format()}


def publish_file(app, source, name):
    path = f"apps/{app}/{name}"
    (SITE / path).parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, SITE / path)
    return path


def build_site():
    state = json.loads(PLAN.read_text())
    for folder in (PACKAGES, SITE):
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir()
    entries = []
    for app, tree in sorted(trees("HEAD").items()):
        manifest, store = load(app)
        previous = state["previous"].get(app)
        if app in state["changed"]:
            number, info = package(app, previous, state["builds"].get(app, 0))
        else:
            number, info = previous["build"], previous["package"]
        entry = {"id": app, "build": number, "version": store["version"]}
        if "min_kingy" in store:
            entry["min_kingy"] = store["min_kingy"]
        entries.append(entry | {
            "name": manifest["name"],
            "description": store["description"],
            "category": store["category"],
            "permissions": manifest.get("permissions", []),
            "icon": publish_file(app, APPS / app / manifest["icon"], "icon.png"),
            "screenshots": [publish_file(app, path, f"screenshots/{path.name}") for path in screenshots(app)],
            "package": info,
            "tree": tree,
        })
    catalog = {"format": FORMAT, "apps": entries}
    (SITE / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check")
    test = commands.add_parser("test")
    test.add_argument("apps", nargs="+")
    planning = commands.add_parser("plan")
    planning.add_argument("--url", required=True)
    planning.add_argument("--initial", action="store_true")
    commands.add_parser("build")
    commands.add_parser("sign")
    changed = commands.add_parser("changed")
    changed.add_argument("base")
    args = parser.parse_args()
    os.chdir(Path(__file__).resolve().parent.parent)
    try:
        if args.command == "check":
            check()
        elif args.command == "test":
            for app in args.apps:
                run_test(app)
        elif args.command == "changed":
            print(" ".join(changed_since(args.base)))
        elif args.command == "plan":
            plan(args.url, args.initial)
        elif args.command == "build":
            build_site()
        else:
            path = SITE / "catalog.json"
            path.with_name("catalog.json.sig").write_bytes(sign(path.read_bytes()))
    except Error as error:
        sys.exit(str(error))
    except subprocess.CalledProcessError as error:
        sys.exit(f"{error}\n{error.stderr or ''}")


if __name__ == "__main__":
    main()
