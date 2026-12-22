# アプリカタログ

main に入ったアプリをパッケージにして公開し、アプリストアが読む一覧を作る。

| もの | 置き場所 |
|---|---|
| アプリのソース | `apps/<id>/` |
| `.kpkg` | GitHub Releases。タグは `<id>-<ビルド番号>` |
| `catalog.json`、アイコン、スクリーンショット | GitHub Pages。https://avaice.github.io/kingy-apps/catalog.json |
| Kingy のツールと仕様 | `kingy/`（submodule） |

生成物はリポジトリに入れない。

## アプリのフォルダ

```
apps/<id>/
  app.json       Kingy の仕様のまま。icon は必須
  store.json     カタログだけで使う情報
  screenshots/   PNG。名前の順に並ぶ。なくてもよい
  test.json      Kingy の仕様のまま。必須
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
  ]
}
```

| キー | 意味 |
|---|---|
| `format` | カタログの形式。項目を足すだけなら変えない。互換がなくなるときは、別のファイル名で並べて公開する |
| `build` | ビルド番号。入れたものより大きければ更新がある |
| `icon`、`screenshots` | `catalog.json` からの相対 URL |
| `package.format` | アプリの形式の番号（`kingy/crates/package` の `VERSION`）。Kingy は、同じ番号のアプリだけを読み込む |
| `tree` | `apps/<id>` の Git ツリーハッシュ |

## 公開の流れ

main に push すると `publish.yml` が動く。

1. 公開中の `catalog.json` を読む
2. `tree` が違うアプリ、カタログにないアプリ、`package.format` が古いアプリを選ぶ
3. 選んだアプリだけ、テストして `.kpkg` を作る
4. `.kpkg` が前と違えば、ビルド番号を 1 つ上げてリリースを作る。説明文やテストだけの変更なら、前の `.kpkg` とビルド番号のまま
5. `catalog.json` と画像を Pages に公開する。変わらないアプリの `build` と `package` は前の値を写す

直前のコミットではなく公開中のものと比べるので、途中で失敗しても、続けて push しても、次の実行で追いつく。フォルダを消したアプリはカタログから消えるが、リリースは残る。

ビルド番号は、カタログとリリースのタグの大きいほうから続ける。公開に失敗した番号や、消したアプリの番号は使い直さない。

### カタログを読めないとき

| 状態 | 動き |
|---|---|
| 404 で、リリースが 1 つもない | 初回として、すべて作る |
| 404 で、リリースがある | 止める |
| 通信の失敗、壊れた JSON、知らない `format` | 止める |

カタログが本当に消えたときは、`publish` を手動で実行し、`initial` を選ぶ。

## PR での検査

`check.yml` が、すべてのアプリの形を調べ、main から変わったアプリの `test.json` を流す。`kingy/` を新しくした PR では、すべてのアプリで流す。

## アプリストアを作るときに決めること

- カタログの署名。SHA-256 だけでは、カタログごと差し替えられると気づけない
- 入れたビルド番号の記録。`.kpkg` にはビルド番号が入らないので、ストアが覚える
- `.kpkg` を保存する方法。`kingy.writeFile` は文字列しか書けない
- 古いリリースの掃除
