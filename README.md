# Kingy Apps

[Kingy](https://github.com/avaice/kingy) のアプリとカタログ。仕組みと書式は [docs/catalog.md](docs/catalog.md)。

```bash
git submodule update --init --recursive
tools/build.sh

python3 tools/catalog.py check
python3 tools/catalog.py test <id>
kingy/crates/apprun/target/fast/apprun apps/<id> --window --lang ja
```
