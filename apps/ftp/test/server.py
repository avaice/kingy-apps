"""テスト用の FTP サーバー。暗号化には対応しない。ログインするたびに、同じファイルをメモリに用意する
python3 server.py [ポート]"""
import socket
import socketserver
import sys

FILES = {
    "/index.html": "<h1>Kingy</h1>\n".encode(),
    "/お知らせ.txt": "こんにちは\n".encode(),
    "/photo.jpg": bytes(range(256)) * 6000,
    "/docs/guide.txt": b"guide\n",
    "/docs/old/2025.txt": b"2025\n",
}
DIRS = {"/", "/docs", "/docs/old", "/images"}


class Session(socketserver.StreamRequestHandler):
    def reply(self, text):
        self.wfile.write(f"{text}\r\n".encode())

    def data(self):
        connection, _ = self.passive.accept()
        self.passive.close()
        return connection

    def send(self, content):
        self.reply("150 OK")
        with self.data() as connection:
            connection.sendall(content)
        self.reply("226 OK")

    def path(self, name):
        path = name if name.startswith("/") else f"{self.cwd.rstrip('/')}/{name}"
        return path.rstrip("/") or "/"

    def handle(self):
        self.files, self.dirs, self.cwd, source = dict(FILES), set(DIRS), "/", None
        self.reply("220 Test")
        for line in self.rfile:
            command, _, argument = line.decode().rstrip("\r\n").partition(" ")
            path = self.path(argument)
            match command:
                case "USER":
                    self.reply("331 Password")
                case "PASS":
                    self.reply("230 OK" if argument == "secret" else "530 Login incorrect")
                case "FEAT":
                    self.wfile.write(b"211-Features\r\n UTF8\r\n MLST type*;size*;modify*;\r\n211 End\r\n")
                case "OPTS" | "TYPE" | "NOOP":
                    self.reply("200 OK")
                case "PWD":
                    self.reply(f'257 "{self.cwd}"')
                case "CWD" if path in self.dirs:
                    self.cwd = path
                    self.reply("250 OK")
                case "EPSV":
                    self.passive = socket.create_server(("127.0.0.1", 0))
                    self.reply(f"229 OK (|||{self.passive.getsockname()[1]}|)")
                case "MLSD":
                    lines = []
                    for name in sorted(self.dirs | self.files.keys()):
                        folder, _, base = name.rpartition("/")
                        if base and (folder or "/") == self.cwd:
                            facts = "type=dir" if name in self.dirs else f"type=file;size={len(self.files[name])}"
                            lines.append(f"{facts};modify=20261201093000; {base}\r\n")
                    self.send("".join(lines).encode())
                case "RETR" if path in self.files:
                    self.send(self.files[path])
                case "STOR":
                    self.reply("150 OK")
                    with self.data() as connection, connection.makefile("rb") as stream:
                        self.files[path] = stream.read()
                    self.reply("226 OK")
                case "MKD" if path not in self.dirs:
                    self.dirs.add(path)
                    self.reply(f'257 "{path}"')
                case "DELE" if path in self.files:
                    del self.files[path]
                    self.reply("250 OK")
                case "RMD" if path in self.dirs and not any(name.startswith(f"{path}/") for name in self.dirs | self.files.keys()):
                    self.dirs.remove(path)
                    self.reply("250 OK")
                case "RNFR" if path in self.files:
                    source = path
                    self.reply("350 OK")
                case "RNTO" if source:
                    self.files[path] = self.files.pop(source)
                    self.reply("250 OK")
                case _:
                    self.reply("550 Not available")


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


with Server(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 2121), Session) as server:
    print("ready", flush=True)
    server.serve_forever()
