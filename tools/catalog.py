#!/usr/bin/env python3
"""アプリの検査と、カタログ・パッケージの作成（docs/catalog.md）

  catalog.py check                       すべてのアプリの形を調べる
  catalog.py changed <ref>               <ref> から変わったアプリの ID を出す
  catalog.py test <id>... [--base <ref>] test.json を流す。ほかのリポジトリのアプリは、パッケージを調べる。
                                         <ref> から source を変えたアプリは、今の Kingy で動く形式でなければ不合格にする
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
import urllib.parse
import urllib.request
from pathlib import Path

FORMAT = 1
CATEGORIES = ["game", "tool", "office", "media", "internet", "education", "developer"]
LANGUAGES = ["en", "ja"]
ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}")
VERSION = re.compile(r"\d+(\.\d+)*")
TAG = re.compile(r"refs/tags/(.+)-(\d+)")
STORE_KEYS = {"version", "category", "description", "min_kingy", "source"}
ARCHES = ["x86", "x86_64"]
PERMISSIONS = ["Read", "Write", "External"]
CHUNK = 8 << 20  # アプリストアは、この大きさずつハッシュを確かめる
GITHUB = "https://github.com"
STORE_FILES = ["store.json", "screenshots"]  # パッケージに入れないもの

APPS = Path("apps")
KINGY = Path("kingy")
OUT = Path("build")
TOOLS = OUT / "tools"
PLAN = OUT / "plan.json"
PACKAGES = OUT / "packages"
EXTERNAL = OUT / "external"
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


def check_source(where, source):
    keys = {"repository": r"[\w.-]+/[\w.-]+", "tag": r"(?!.*\.\.)[\w.+-]+(/[\w.+-]+)*", "file": r"[\w.+-]+\.kpkg", "sha256": r"[0-9a-f]{64}"}

    def valid(value, *names):
        return isinstance(value, dict) and all(isinstance(value.get(name), str) and re.fullmatch(keys[name], value[name], re.A) for name in names)

    if not isinstance(source, dict) or sorted(source) != ["packages", "repository", "tag"]:
        raise Error(f"{where}: source には repository・tag・packages が必要")
    for name in ("repository", "tag"):
        if not valid(source, name):
            raise Error(f"{where}: {name} に使えない文字があります")
    packages = source["packages"]
    if not isinstance(packages, dict) or not packages or packages.keys() - set(ARCHES):
        raise Error(f"{where}: packages は {', '.join(ARCHES)} ごとに書く")
    if not all(valid(package, "file", "sha256") and len(package) == 2 for package in packages.values()):
        raise Error(f"{where}: packages には file（英数字と _ . + - で、最後は .kpkg）と sha256 が必要")


def load(app):
    """アプリの情報を読んで調べる。ほかのリポジトリのアプリでは、app.json の代わりに None を返す。
    app.json の細かい検査はパッケージを作るときにされる"""
    folder = APPS / app
    if not ID.fullmatch(app):
        raise Error(f"{folder}: ID は英小文字・数字・_・- で 32 文字まで（先頭は英小文字か数字）")
    if any((KINGY / place / app).exists() for place in ("webapps", "apps")):
        raise Error(f"{folder}: Kingy に同じ名前のアプリがあります")
    store = read_json(folder / "store.json")
    external = "source" in store
    manifest = None if external else read_json(folder / "app.json")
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
    if external:
        check_source(where, store["source"])
    elif not isinstance(manifest.get("icon"), str):
        raise Error(f"{folder / 'app.json'}: icon が必要")
    icon = icon_path(app, manifest)
    if png_size(icon) != (32, 32):
        raise Error(f"{icon}: 32x32 ではありません")
    for path in screenshots(app):
        png_size(path)
    if not external and not (folder / "test.json").is_file():
        raise Error(f"{folder / 'test.json'} がありません")
    return manifest, store


def icon_path(app, manifest):
    return APPS / app / (manifest["icon"] if manifest else "icon.png")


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


# ---- ほかのリポジトリのアプリ ----

def inspect(path, app, arch):
    """.kpkg（kingy/crates/kpkg）の中のアプリのヘッダ（kingy/kernel/src/user.rs）を読み、カタログに載せる情報を返す"""
    try:
        with path.open("rb") as file:
            head = file.read(18)
            table, total = struct.unpack_from("<II", head, 6)
            name = file.read(head[5]).decode()
            kind, _, offset, size = struct.unpack("<BHII", file.read(11))
            file.seek(offset)
            header = file.read(112)
        entry, = struct.unpack_from("<Q", header, 8)
        names = [header[at:at + 32].split(b"\0")[0].decode() for at in (24, 56)]
    except (IndexError, struct.error, UnicodeDecodeError) as error:
        raise Error(f"{path}: パッケージが壊れています") from error
    if head[:4] != b"KPKG" or kind != 0 or total != path.stat().st_size or header[:4] != b"KNGY" or not names[0]:
        raise Error(f"{path}: Kingy のパッケージではありません")
    if name != app:
        raise Error(f"{path}: 識別名が {name} です。フォルダの名前と同じにする")
    # ネイティブアプリの起動する番地は、x86_64 だけ 4GB より後ろ。HTML アプリ（2）は、どちらでも動く
    if header[5] != 2 and (entry >= 1 << 32) != (arch == "x86_64"):
        raise Error(f"{path}: {arch} のアプリではありません")
    return {
        "name": {"en": names[0], "ja": names[1] or names[0]},
        "permissions": [permission for bit, permission in enumerate(PERMISSIONS) if header[16] >> bit & 1],
        "format": header[4],
    }


def mirrors(app, name):
    """公開したときにこのリポジトリのリリースへ写したファイルの URL。新しい順"""
    repository = os.environ.get("GITHUB_REPOSITORY", "avaice/kingy-apps")
    builds = sorted((build for other, build in release_tags() if other == app), reverse=True)
    return [f"{GITHUB}/{repository}/releases/download/{app}-{build}/{name}" for build in builds]


def download_package(url, path, sha256):
    try:
        with urllib.request.urlopen(url, timeout=30) as response, path.open("wb") as file:
            shutil.copyfileobj(response, file, 1 << 20)
    except OSError as error:
        raise Error(f"{url}: {error}") from error
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != sha256:
            raise Error(f"{url}: sha256 が違います")


def fetch_external(app, source):
    """リリースの .kpkg を取り、{CPU: (ファイル, inspect の結果)} を返す"""
    files = {}
    for arch, package in sorted(source["packages"].items()):
        path = EXTERNAL / app / f"{app}_{arch}.kpkg"
        path.parent.mkdir(parents=True, exist_ok=True)
        url = f"{GITHUB}/{source['repository']}/releases/download/{urllib.parse.quote(source['tag'])}/{urllib.parse.quote(package['file'])}"
        try:
            download_package(url, path, package["sha256"])
        except Error as error:
            # 元のリリースが消えても、写したものがあれば続ける
            for mirror in mirrors(app, path.name):
                with contextlib.suppress(Error):
                    download_package(mirror, path, package["sha256"])
                    print(f"::warning::{app}: 写したものを使います（{error}）")
                    break
            else:
                raise error
        files[arch] = path, inspect(path, app, arch)
    first, *others = [(info["name"], info["permissions"]) for _, info in files.values()]
    if any(other != first for other in others):
        raise Error(f"{app}: CPU によって、名前か権限が違います")
    return files


def source_changed(app, source, base):
    result = subprocess.run(["git", "show", f"{base}:apps/{app}/store.json"], capture_output=True, text=True)
    return result.returncode != 0 or json.loads(result.stdout).get("source") != source


def test_external(app, source, base):
    files = fetch_external(app, source)
    if all(info["format"] == package_format() for _, info in files.values()):
        return
    message = f"{app}: 今の Kingy が読み込めない形式の .kpkg です"
    if base and source_changed(app, source, base):
        raise Error(message)
    # Kingy を新しくしただけなら、止めない
    print(f"::warning::{message}")


def run_test(app, base):
    print(f"test: {app}", flush=True)
    _, store = load(app)
    if "source" in store:
        test_external(app, store["source"], base)
        return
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
        entries = catalog["apps"] + catalog.get("native", [])
        for entry in entries:
            entry["id"], entry["tree"], entry["build"] + 0
            for package in entry["packages"].values() if "packages" in entry else [entry["package"]]:
                package["url"], package["sha256"], package["format"]
    except (AttributeError, KeyError, TypeError) as error:
        raise Error(f"{url}: カタログが壊れています") from error
    # 前の値を写して署名するので、署名の合わないものは使わない
    if entries and not valid:
        raise Error(f"{url}: カタログの署名が合いません")
    return catalog


def release_tags():
    """これまでに公開した (アプリ, ビルド番号)"""
    matches = (TAG.fullmatch(line.split("\t")[1]) for line in git("ls-remote", "--tags", "--refs", "origin").splitlines())
    return [(match[1], int(match[2])) for match in matches if match]


def released():
    """これまでに使ったビルド番号の最大。アプリを消して作り直しても、番号は戻らない"""
    builds = {}
    for app, build in release_tags():
        builds[app] = max(builds.get(app, 0), build)
    return builds


def plan(url, initial):
    check()
    builds = released()
    catalog = fetch(url, initial)
    if catalog is None and builds and not initial:
        raise Error(f"{url}: 公開したことがあるのに、カタログがありません")
    previous = {entry["id"]: entry for entry in catalog["apps"] + catalog.get("native", [])} if catalog else {}
    form = package_format()
    now = trees("HEAD")
    changed = [app for app, tree in sorted(now.items()) if app not in previous or previous[app]["tree"] != tree or previous[app].get("package", {}).get("format", form) != form]
    OUT.mkdir(exist_ok=True)
    PLAN.write_text(json.dumps({"changed": changed, "previous": previous, "builds": builds}))
    print("作り直す:", " ".join(changed) or "なし")
    if output := os.environ.get("GITHUB_OUTPUT"):
        with open(output, "a", encoding="utf-8") as file:
            file.write(f"changed={' '.join(changed)}\n")


def next_build(previous, used):
    return max(previous["build"] if previous else 0, used) + 1


def release_url(tag, name):
    return f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/releases/download/{tag}/{name}"


def package(app, previous, used):
    """.kpkg を作り、(ビルド番号, パッケージの情報) を返す"""
    app_file, kpkg = OUT / "stage" / f"{app}.bin", OUT / "stage" / f"{app}.kpkg"
    subprocess.run([TOOLS / "pack", stage(app), app_file], check=True)
    subprocess.run([TOOLS / "kingy-sdk", "package", app_file, "--name", app, "--out", kpkg], check=True)
    data = kpkg.read_bytes()
    sha256 = hashlib.sha256(data).hexdigest()
    # 説明文やテストだけの変更では、パッケージは変わらない
    if previous and previous.get("package", {}).get("sha256") == sha256:
        return previous["build"], previous["package"]
    build = next_build(previous, used)
    tag = f"{app}-{build}"
    (PACKAGES / tag).mkdir(parents=True)
    shutil.move(kpkg, PACKAGES / tag / f"{app}.kpkg")
    return build, {"url": release_url(tag, f"{app}.kpkg"), "size": len(data), "sha256": sha256, "format": package_format()}


def external_package(app, source, previous, used):
    """ほかのリポジトリの .kpkg をこのリポジトリのリリースに写し、カタログの build・name・permissions・packages を返す"""
    files = fetch_external(app, source)
    _, info = next(iter(files.values()))
    result = {"name": info["name"], "permissions": info["permissions"]}
    old = previous.get("packages", {}) if previous else {}
    if {arch: package["sha256"] for arch, package in old.items()} == {arch: package["sha256"] for arch, package in source["packages"].items()}:
        return result | {"build": previous["build"], "packages": old}
    build = next_build(previous, used)
    tag = f"{app}-{build}"
    (PACKAGES / tag).mkdir(parents=True)
    packages = {}
    for arch, (path, info) in files.items():
        with path.open("rb") as file:
            chunks = [hashlib.sha256(data).hexdigest() for data in iter(lambda: file.read(CHUNK), b"")]
        packages[arch] = {
            "url": release_url(tag, path.name),
            "size": path.stat().st_size,
            "sha256": source["packages"][arch]["sha256"],
            "format": info["format"],
            "chunk": CHUNK,
            "chunks": chunks,
        }
        shutil.move(path, PACKAGES / tag / path.name)
    return result | {"build": build, "packages": packages}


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
    entries, native = [], []
    for app, tree in sorted(trees("HEAD").items()):
        manifest, store = load(app)
        previous = state["previous"].get(app)
        changed, used = app in state["changed"], state["builds"].get(app, 0)
        if manifest is None:
            info = external_package(app, store["source"], previous, used) if changed else {key: previous[key] for key in ("build", "name", "permissions", "packages")}
        else:
            number, file = package(app, previous, used) if changed else (previous["build"], previous["package"])
            info = {"build": number, "name": manifest["name"], "permissions": manifest.get("permissions", []), "package": file}
        entry = {"id": app, "version": store["version"]}
        if "min_kingy" in store:
            entry["min_kingy"] = store["min_kingy"]
        (entries if manifest else native).append(entry | info | {
            "description": store["description"],
            "category": store["category"],
            "icon": publish_file(app, icon_path(app, manifest), "icon.png"),
            "screenshots": [publish_file(app, path, f"screenshots/{path.name}") for path in screenshots(app)],
            "tree": tree,
        })
    catalog = {"format": FORMAT, "apps": entries, "native": native}
    (SITE / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check")
    test = commands.add_parser("test")
    test.add_argument("apps", nargs="+")
    test.add_argument("--base")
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
                run_test(app, args.base)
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
