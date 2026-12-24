# アプリカタログ

main に入ったアプリをパッケージにして公開し、アプリストアが読む一覧を作る。

| もの | 置き場所 |
|---|---|
| アプリのソース | `apps/<id>/` |
| `.kpkg` | GitHub Releases。タグは `<id>-<ビルド番号>` |
| `catalog.json`、`catalog.json.sig`、アイコン、スクリーンショット | GitHub Pages。https://avaice.github.io/kingy-apps/catalog.json |
| Kingy のツールと仕様 | `kingy/`（submodule） |

生成物はリポジトリに入れない。

## アプリのフォルダ

```
apps/<id>/
  app.json       Kingy の仕様のまま。icon は必須
  store.json     カタログだけで使う情報
  screenshots/   PNG。名前の順に並ぶ。なくてもよい
  test.json      Kingy の仕様のまま。必須
  test/server.py テストと撮影のあいだ動かすサーバー。準備ができたら 1 行出力する。なくてもよい
  index.html など
```

`<id>` はそのまま Kingy でのアプリの識別名（`apps/<id>`、`appdata/<id>/`）になる。

- 英小文字・数字・`_`・`-` で 32 文字まで。先頭は英小文字か数字
- 公開したら変えない。変えると別のアプリになる
- Kingy に入っているアプリと同じ名前は使えない。インストールすると置き換わるため

`store.json`、`screenshots/`、`test.json`、`test/` は `.kpkg` に入らない。

### store.json

```json
{
  "version": "1.0",
  "category": "game",
  "description": { "en": "A card game.", "ja": "カードゲームです。" }
}
```

| キー | 意味 |
|---|---|
| `version` | 画面に見せるバージョン。更新の判定には使わない |
| `category` | `game`、`tool`、`office`、`media`、`internet`、`education`、`developer` のどれか |
| `description` | 説明。`en` と `ja` の両方が必要 |
| `min_kingy` | 動かすのに必要な Kingy のバージョン。省略できる |

名前、権限、アイコンは `app.json` から取る。

## ほかのリポジトリのアプリ

ほかのリポジトリのリリースにある `.kpkg` を載せるときは、`apps/<id>/` に `store.json`、`icon.png`（32x32）、`screenshots/` だけを置く。`<id>` は `.kpkg` の識別名と同じにする。

`store.json` には `source` を足す。

```json
"source": {
  "repository": "avaice/varm",
  "tag": "v1.0",
  "packages": {
    "x86": { "file": "varm_1.0_x86.kpkg", "sha256": "…" },
    "x86_64": { "file": "varm_1.0_x86_64.kpkg", "sha256": "…" }
  }
}
```

- `packages` は CPU の種類ごとに書く。HTML アプリのように共通なら、両方に同じファイルを書く。片方だけなら、もう片方の Kingy の一覧には出ない
- 名前と権限は `.kpkg` から取る
- 公開したあとで元のリリースが消えたり差し替えられたりしたら、このリポジトリのリリースに写したものを使う
- 新しいリリースは自動では載らない。`version` と `source` を書き換える

## catalog.json

```json
{
  "format": 1,
  "apps": [
    {
      "id": "solitaire",
      "build": 3,
      "version": "1.0",
      "name": { "en": "Solitaire", "ja": "ソリティア" },
      "description": { "en": "A card game.", "ja": "カードゲームです。" },
      "category": "game",
      "permissions": ["Read", "Write"],
      "icon": "apps/solitaire/icon.png",
      "screenshots": ["apps/solitaire/screenshots/1.png"],
      "package": {
        "url": "https://github.com/avaice/kingy-apps/releases/download/solitaire-3/solitaire.kpkg",
        "size": 48211,
        "sha256": "…",
        "format": 6
      },
      "tree": "…"
    }
  ],
  "native": [
    {
      "id": "bomb",
      "packages": {
        "x86": { "url": "…", "size": 98661972, "sha256": "…", "format": 6, "chunk": 8388608, "chunks": ["…"] },
        "x86_64": { … }
      }
    }
  ]
}
```

| キー | 意味 |
|---|---|
| `native` | ほかのリポジトリのアプリ。`package` の代わりに、CPU の種類ごとの `packages` がある。ほかの項目は `apps` と同じ。`apps` に混ぜると、`packages` を知らないアプリストアが一覧を読めなくなる |
| `chunk`、`chunks` | `.kpkg` の先頭から `chunk` バイトずつの SHA-256。大きなファイルを分けて確かめる |
| `format` | カタログの形式。項目を足すだけなら変えない。互換がなくなるときは、別のファイル名で並べて公開する |
| `build` | ビルド番号。入れたものより大きければ更新がある |
| `icon`、`screenshots` | `catalog.json` からの相対 URL |
| `package.format` | アプリの形式の番号（`kingy/crates/package` の `VERSION`）。Kingy は、同じ番号のアプリだけを読み込む |
| `tree` | `apps/<id>` の Git ツリーハッシュ |

## 署名

`catalog.json.sig` は、`catalog.json` のバイト列そのものに対する Ed25519 の署名（64 バイト）。アプリストアは、中の公開鍵で確かめてから `catalog.json` を読む。`.kpkg` は、カタログの `sha256` か `chunks` で確かめる。

秘密鍵（PEM）は、環境 `github-pages` の Secret `CATALOG_KEY` に置く。鍵を替えるときは、Kingy の `webapps/store/catalog.ts` の公開鍵も替え、`publish` を手動で実行して `initial` を選ぶ。

## 公開の流れ

main に push すると `publish.yml` が動く。

1. 公開中の `catalog.json` を読む
2. `tree` が違うアプリ、カタログにないアプリ、`package.format` が古いアプリを選ぶ
3. 選んだアプリだけ、テストして `.kpkg` を作る。ほかのリポジトリのアプリは、`.kpkg` を取って `sha256` と中身を調べる
4. `.kpkg` が前と違えば、ビルド番号を 1 つ上げてリリースを作る。説明文やテストだけの変更なら、前の `.kpkg` とビルド番号のまま
5. `catalog.json` に署名し、画像と一緒に Pages に公開する。変わらないアプリの `build` と `package` は前の値を写す

直前のコミットではなく公開中のものと比べるので、途中で失敗しても、続けて push しても、次の実行で追いつく。フォルダを消したアプリはカタログから消えるが、リリースは残る。

ビルド番号は、カタログとリリースのタグの大きいほうから続ける。公開に失敗した番号や、消したアプリの番号は使い直さない。

### カタログを読めないとき

| 状態 | 動き |
|---|---|
| 404 で、リリースが 1 つもない | 初回として、すべて作る |
| 404 で、リリースがある | 止める |
| 通信の失敗、壊れた JSON、知らない `format` | 止める |
| アプリが載っているのに、署名がないか合わない | 止める |

カタログが本当に消えたときや、署名が合わなくなったときは、`publish` を手動で実行し、`initial` を選ぶ。

## PR での検査

`check.yml` が、すべてのアプリの形を調べ、main から変わったアプリの `test.json` を流す。ほかのリポジトリのアプリは、`.kpkg` を取って調べる。今の Kingy が読み込めない形式なら、`source` を変えた PR では不合格、ほかでは警告にする。`kingy/` を新しくした PR では、すべてのアプリで流す。

`shots.yml` が、同じアプリの `test.json` の `shot` の所を変更の前と後で撮り、違う画面を PR の説明に貼る。手元では `python3 tools/pr_shots.py <比べる元のコミット> <出力先>` で撮れる。

## まだ決めていないこと

- 古いリリースの掃除
