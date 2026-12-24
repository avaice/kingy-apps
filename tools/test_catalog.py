#!/usr/bin/env python3
"""catalog.py の試験。Kingy のツールの代わりに、中身をつなげるだけのものを使う"""
import hashlib
import http.server
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.parse import unquote

KEY = subprocess.run(["openssl", "genpkey", "-algorithm", "ED25519"], check=True, capture_output=True, text=True).stdout
SOURCE = Path(__file__).resolve().parent / "catalog.py"
PACK = """#!/usr/bin/env python3
import pathlib, sys
root = pathlib.Path(sys.argv[1])
files = sorted(p for p in root.rglob("*") if p.is_file() and p.name != "test.json")
pathlib.Path(sys.argv[2]).write_bytes(b"".join(str(p.relative_to(root)).encode() + p.read_bytes() for p in files))
"""
SDK = """#!/usr/bin/env python3
import shutil, sys
shutil.copyfile(sys.argv[2], sys.argv[6])
"""


def png(width, height):
    return b"\x89PNG\r\n\x1a\n" + struct.pack(">I4sII", 13, b"IHDR", width, height)


def kpkg(name, arch, body=b"", version=6):
    """アプリだけの .kpkg（kingy/crates/kpkg）"""
    header = bytearray(112)
    header[:5] = b"KNGY" + bytes([version])
    header[8:16] = struct.pack("<Q", 0x40000000 if arch == "x86" else 0x8000000000)
    header[16] = 3
    header[24:28] = b"Game"
    app = bytes(header) + body
    table = 18 + len(name) + 11
    return struct.pack("<4sBBIII", b"KPKG", 1, len(name), table, table + len(app), 1) + name.encode() + struct.pack("<BHII", 0, 0, table, len(app)) + app


class CatalogTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "repo"
        subprocess.run(["git", "init", "-q", "--bare", self.root.parent / "origin"], check=True)
        subprocess.run(["git", "init", "-q", self.root], check=True)
        self.git("remote", "add", "origin", "../origin")
        self.write("kingy/webapps/memo/app.json", "{}")
        self.format(6)
        for name, script in (("pack", PACK), ("kingy-sdk", SDK)):
            self.write(f"build/tools/{name}", script)
            (self.root / "build/tools" / name).chmod(0o755)
        self.write(".gitignore", "/build\n")
        self.published = (404, b"")
        self.releases = {}
        self.signature = b""
        self.key = KEY
        test = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                status, data = (200, test.releases[unquote(self.path)]) if unquote(self.path) in test.releases else test.published
                if self.path.split("?")[0].endswith(".sig"):
                    status, data = (200, test.signature) if test.signature else (404, b"")
                self.send_response(status)
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *_):
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
        self.url = f"http://127.0.0.1:{server.server_port}/catalog.json"
        source = SOURCE.read_text(encoding="utf-8")
        self.write("tools/catalog.py", source.replace('GITHUB = "https://github.com"', f'GITHUB = "http://127.0.0.1:{server.server_port}"'))

    def git(self, *args):
        config = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"]
        subprocess.run(["git", *config, *args], cwd=self.root, check=True, capture_output=True)

    def write(self, path, data):
        path = self.root / path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data if isinstance(data, bytes) else data.encode())

    def format(self, number):
        self.write("kingy/crates/package/src/lib.rs", f"pub const VERSION: u8 = {number};\n")

    def app(self, name, **store):
        store = {"version": "1.0", "category": "game", "description": {"en": "A", "ja": "あ"}} | store
        self.write(f"apps/{name}/app.json", json.dumps({"name": {"en": name}, "icon": "icon.png", "permissions": ["Read"]}))
        self.write(f"apps/{name}/store.json", json.dumps(store))
        self.write(f"apps/{name}/icon.png", png(32, 32))
        self.write(f"apps/{name}/screenshots/1.png", png(640, 480))
        self.write(f"apps/{name}/index.html", name)
        self.write(f"apps/{name}/test.json", "{}")

    def external(self, name, tag, **files):
        """ほかのリポジトリのリリースに files（CPU: .kpkg の中身）を置き、それを指すアプリを作る"""
        packages = {}
        for arch, data in files.items():
            self.releases[f"/x/{name}/releases/download/{tag}/{arch}.kpkg"] = data
            packages[arch] = {"file": f"{arch}.kpkg", "sha256": hashlib.sha256(data).hexdigest()}
        store = {"version": "1.0", "category": "game", "description": {"en": "A", "ja": "あ"}}
        store["source"] = {"repository": f"x/{name}", "tag": tag, "packages": packages}
        self.write(f"apps/{name}/store.json", json.dumps(store))
        self.write(f"apps/{name}/icon.png", png(32, 32))
        return store

    def run_tool(self, *args):
        env = {key: value for key, value in os.environ.items() if key != "GITHUB_OUTPUT" and "proxy" not in key.lower()}
        env["GITHUB_REPOSITORY"] = "o/r"
        env["CATALOG_KEY"] = self.key
        return subprocess.run([sys.executable, "tools/catalog.py", *args], cwd=self.root, env=env, capture_output=True, text=True)

    def publish(self, *options, deploy=True):
        """公開して、(カタログの {ID: 行}, 新しく作ったタグ) を返す"""
        self.git("add", "-A")
        self.git("commit", "-qm", "test", "--allow-empty")
        for args in (["plan", "--url", self.url, *options], ["build"], ["sign"]):
            result = self.run_tool(*args)
            self.assertEqual(result.returncode, 0, result.stderr)
        tags = sorted(path.name for path in (self.root / "build/packages").iterdir())
        for tag in tags:
            self.git("tag", tag)
            self.git("push", "-q", "origin", tag)
        data = (self.root / "build/site/catalog.json").read_bytes()
        if deploy:
            self.published = (200, data)
            self.signature = (self.root / "build/site/catalog.json.sig").read_bytes()
        catalog = json.loads(data)
        self.assertTrue(all("package" in entry for entry in catalog["apps"]))
        self.assertTrue(all("packages" in entry for entry in catalog["native"]))
        return {entry["id"]: entry for entry in catalog["apps"] + catalog["native"]}, tags

    def assert_stops(self, message):
        result = self.run_tool("plan", "--url", self.url)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(message, result.stderr)

    def test_only_changed_apps_are_rebuilt(self):
        self.app("a")
        self.app("b")
        first, tags = self.publish()
        self.assertEqual(tags, ["a-1", "b-1"])
        self.assertEqual(first["a"]["package"]["url"], "https://github.com/o/r/releases/download/a-1/a.kpkg")
        self.write("apps/a/index.html", "new")
        second, tags = self.publish()
        self.assertEqual(tags, ["a-2"])
        self.assertEqual(second["a"]["build"], 2)
        self.assertEqual(second["b"], first["b"])
        self.assertTrue((self.root / "build/site" / second["b"]["icon"]).is_file())
        self.assertTrue((self.root / "build/site" / second["b"]["screenshots"][0]).is_file())
        self.assertEqual(self.publish(), (second, []))

    def test_store_only_change_keeps_the_package(self):
        self.app("a")
        first, _ = self.publish()
        self.app("a", version="1.1")
        self.write("apps/a/test.json", '{"steps": []}')
        second, tags = self.publish()
        self.assertEqual(tags, [])
        self.assertEqual(second["a"]["version"], "1.1")
        self.assertEqual((second["a"]["build"], second["a"]["package"]), (first["a"]["build"], first["a"]["package"]))

    def test_failed_deploy_is_caught_up(self):
        self.app("a")
        self.publish()
        self.write("apps/a/index.html", "2")
        self.publish(deploy=False)
        self.app("b")
        catalog, tags = self.publish()
        self.assertEqual(tags, ["a-3", "b-1"])
        self.assertEqual(catalog["a"]["build"], 3)

    def test_removed_app_does_not_restart_numbers(self):
        self.app("a")
        self.app("b")
        self.publish()
        shutil.rmtree(self.root / "apps/a")
        catalog, _ = self.publish()
        self.assertEqual(list(catalog), ["b"])
        self.app("a")
        self.assertEqual(self.publish()[1], ["a-2"])

    def test_new_package_format_rebuilds_all(self):
        self.app("a")
        self.publish()
        self.format(7)
        self.git("commit", "-qam", "test")
        self.assertIn("作り直す: a", self.run_tool("plan", "--url", self.url).stdout)

    def test_stops_when_the_catalog_is_unreadable(self):
        self.app("a")
        self.publish()
        good = self.published
        for published in [(500, b""), (200, b"<html>"), (200, b'{"format": 2, "apps": []}'), (200, b'{"format": 1}'), (200, b'{"format": 1, "apps": [{"id": "a"}]}')]:
            self.published = published
            self.assert_stops("catalog.json")
        self.published = (404, b"")
        self.assert_stops("公開したことがあるのに")
        self.assertEqual(self.publish("--initial")[1], ["a-2"])
        self.published = good
        self.url = "http://127.0.0.1:1/catalog.json"
        self.assert_stops("catalog.json")

    def test_signature(self):
        self.published = (200, b'{"format": 1, "apps": []}')  # 署名を始める前の、空のカタログ
        self.app("a")
        self.publish()
        self.published = (200, self.published[1].replace(b'"build": 1', b'"build": 9'))
        self.assert_stops("署名が合いません")
        self.signature = b""
        self.assert_stops("署名が合いません")
        self.write("apps/a/index.html", "new")
        catalog, tags = self.publish("--initial")
        self.assertEqual((catalog["a"]["build"], tags), (2, ["a-2"]))
        self.key = ""
        self.assert_stops("CATALOG_KEY がありません")

    def test_server_runs_during_the_test(self):
        self.app("a")
        self.write("apps/a/test/server.py", """import http.server
server = http.server.HTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler)
open("port", "w").write(str(server.server_port))
print("ready", flush=True)
server.serve_forever()
""")
        self.write("build/tools/apprun", """#!/usr/bin/env python3
import socket
socket.create_connection(("127.0.0.1", int(open("port").read())))
""")
        (self.root / "build/tools/apprun").chmod(0o755)
        result = self.run_tool("test", "a")
        self.assertEqual(result.returncode, 0, result.stderr)
        with self.assertRaises(ConnectionRefusedError):
            socket.create_connection(("127.0.0.1", int((self.root / "port").read_text())))
        self.write("apps/a/test/server.py", "")
        self.assertIn("を動かせません", self.run_tool("test", "a").stderr)

    def test_external_app(self):
        small, large = kpkg("game", "x86"), kpkg("game", "x86_64", bytes(9 << 20))
        self.app("a")
        self.external("game", "v1", x86=small, x86_64=large)
        first, tags = self.publish()
        self.assertEqual(tags, ["a-1", "game-1"])
        self.assertEqual(self.run_tool("test", "game").returncode, 0)
        game = first["game"]
        self.assertEqual((game["build"], game["name"], game["permissions"]), (1, {"en": "Game", "ja": "Game"}, ["Read", "Write"]))
        package = game["packages"]["x86_64"]
        self.assertEqual(package["url"], "https://github.com/o/r/releases/download/game-1/game_x86_64.kpkg")
        self.assertEqual((package["size"], package["format"]), (len(large), 6))
        self.assertEqual(package["chunks"], [hashlib.sha256(large[at:at + package["chunk"]]).hexdigest() for at in range(0, len(large), package["chunk"])])
        self.assertEqual((self.root / "build/packages/game-1/game_x86.kpkg").read_bytes(), small)
        # 作り直すのは、中身が変わったときだけ
        self.format(7)
        self.releases.clear()
        second, tags = self.publish()
        self.assertEqual((second["game"], tags), (game, []))
        self.external("game", "v1.1", x86=small, x86_64=large)
        third, tags = self.publish()
        self.assertEqual((third["game"]["build"], third["game"]["packages"], tags), (1, game["packages"], []))
        self.external("game", "v2", x86=small, x86_64=kpkg("game", "x86_64"))
        fourth, tags = self.publish()
        self.assertEqual((fourth["game"]["build"], tags), (2, ["game-2"]))

    def test_removed_source_uses_the_copy(self):
        self.external("game", "game/v1+1", x86=kpkg("game", "x86"))
        first, _ = self.publish()
        self.external("game", "v2", x86=kpkg("game", "x86", b"2"))
        self.publish()
        self.external("game", "game/v1+1", x86=kpkg("game", "x86"))
        copy = "/o/r/releases/download/game-1/game_x86.kpkg"
        self.releases = {copy: kpkg("game", "x86"), "/o/r/releases/download/game-2/game_x86.kpkg": kpkg("game", "x86", b"2")}
        result = self.run_tool("test", "game")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("::warning::game", result.stdout)
        catalog, tags = self.publish("--initial")
        self.assertEqual((catalog["game"]["packages"]["x86"]["sha256"], tags), (first["game"]["packages"]["x86"]["sha256"], ["game-3"]))
        del self.releases[copy]
        self.assertIn("/x/game/releases/download/game/v1%2B1/x86.kpkg", self.run_tool("test", "game").stderr)

    def test_external_package_format(self):
        self.git("commit", "-qm", "base", "--allow-empty")
        self.external("game", "v1", x86=kpkg("game", "x86", version=5))
        self.git("add", "-A")
        self.git("commit", "-qm", "test")
        self.assertIn("読み込めない形式", self.run_tool("test", "game", "--base", "HEAD^1").stderr)
        self.git("commit", "-qm", "test", "--allow-empty")
        for args in (["--base", "HEAD^1"], []):
            result = self.run_tool("test", "game", *args)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("::warning::game", result.stdout)

    def test_external_package_is_checked(self):
        good = kpkg("game", "x86")
        for data, message in [
            (kpkg("other", "x86"), "識別名が other"),
            (kpkg("game", "x86_64"), "x86 のアプリではありません"),
            (good + b"x", "Kingy のパッケージではありません"),
            (good[:30], "壊れています"),
            (b"", "壊れています"),
        ]:
            self.external("game", "v1", x86=data)
            self.assertIn(message, self.run_tool("test", "game").stderr)
        store = self.external("game", "v1", x86=good)
        self.assertEqual(self.run_tool("test", "game").returncode, 0)
        self.releases = {path: kpkg("game", "x86", b"x") for path in self.releases}
        self.assertIn("sha256 が違います", self.run_tool("test", "game").stderr)
        for broken in ({"tag": "../v1"}, {"tag": "v1/"}, {"tag": "v 1"}, {"repository": "x"}, {"packages": {}}, {"packages": {"arm": store["source"]["packages"]["x86"]}}, {"packages": {"x86": {"file": "a.kpkg"}}}, {"extra": 1}):
            self.write("apps/game/store.json", json.dumps(store | {"source": store["source"] | broken}))
            self.assertIn("apps/game", self.run_tool("check").stderr, broken)

    def test_check(self):
        self.app("good")
        self.assertEqual(self.run_tool("check").returncode, 0)
        self.app("memo")
        self.app("Upper")
        self.app("category", category="x")
        self.app("version", version=1)
        self.app("japanese", description={"ja": "あ"})
        self.app("unknown", verson="1.0")
        self.app("icon")
        self.write("apps/icon/icon.png", png(16, 16))
        self.app("untested")
        (self.root / "apps/untested/test.json").unlink()
        errors = self.run_tool("check").stderr
        for app in ("memo", "Upper", "category", "version", "japanese", "unknown", "icon", "untested"):
            self.assertIn(f"apps/{app}", errors)
        self.assertNotIn("apps/good", errors)


if __name__ == "__main__":
    unittest.main()
