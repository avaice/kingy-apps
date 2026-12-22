#!/bin/bash
# kingy/ から、検査とパッケージ作成に使うツールを build/tools/ に作る
set -e

cd "$(dirname "$0")/.."
(cd kingy/crates/apprun && cargo build --profile fast)
(cd kingy/crates/package && cargo build --release --bin pack)
(cd kingy/crates/sdk && cargo build --release)
mkdir -p build/tools
cp kingy/crates/apprun/target/fast/apprun kingy/crates/package/target/release/pack kingy/crates/sdk/target/release/kingy-sdk build/tools/

# apprun が kingy/build/ から読むフォント（kingy/dev.sh と同じもの）
mkdir -p kingy/build/fonts
cp kingy/assets/fonts/font*.bin kingy/build/
python3 kingy/tools/balance_font.py kingy/tools/fonts/NotoSansJP.ttf kingy/build/fonts/sans.ttf
cp kingy/tools/fonts/NotoSansMono.ttf kingy/build/fonts/mono.ttf
