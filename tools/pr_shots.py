"""変更の前と後のアプリの画面を撮り、違うものだけを <out>/<アプリ>--<名前>--<ja か en>--<before か after>.png に置く。変更後には、違う場所に赤い枠を描く
python3 tools/pr_shots.py <比べる元のコミット> <out>"""
import os
import shutil
import sys
import tempfile
from pathlib import Path

from catalog import KINGY, TOOLS, changed_since, git, test_server

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "kingy/tools"))
from mark import mark  # noqa: E402
from shots import prepare, shoot  # noqa: E402


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    out = Path(sys.argv[2]).resolve()
    os.chdir(ROOT)
    base = git("rev-parse", sys.argv[1]).strip()
    out.mkdir(parents=True)
    apps = [app for app in changed_since(base) if Path("apps", app, "index.html").exists()]
    if not apps:
        return

    # CI のキャッシュには build/tools/ の apprun しかない。ほかでは、古いものを使わないようにビルドする
    apprun = KINGY / "crates/apprun/target/fast/apprun"
    cached = not apprun.exists() and (TOOLS / "apprun").exists()
    if cached:
        apprun.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(TOOLS / "apprun", apprun)
    prepare(ROOT / KINGY, build=not cached)

    with tempfile.TemporaryDirectory() as temp:
        old, work = Path(temp) / "old", Path(temp) / "shots"
        git("worktree", "add", "--detach", str(old), base)
        try:
            kingy = ROOT / KINGY
            # Kingy を新しくしたときは、前の画面を前の Kingy で撮る
            if git("ls-tree", "HEAD", "kingy") != git("ls-tree", base, "kingy") and any((old / "apps" / app).exists() for app in apps):
                git("-C", str(old), "submodule", "update", "--init", "--recursive", "--depth", "1")
                kingy = old / KINGY
                prepare(kingy)
            for app in apps:
                new = ROOT / "apps" / app
                sides = {"after": (ROOT / KINGY, new)}
                if (old / "apps" / app / "index.html").exists():
                    sides["before"] = (kingy, old / "apps" / app)
                images = {}
                for side, (tools, folder) in sides.items():
                    # 同じ場面を比べられるように、手順はどちらも新しいほうを使う
                    with test_server(new):
                        results = shoot(tools, folder, work / side / app, new)
                    for lang, paths, errors in results:
                        for error in errors:
                            print(f"{app} {side} {lang}: {error}")
                        images.update({(path.stem, lang, side): path for path in paths})
                for name, lang in sorted({key[:2] for key in images}):
                    before, after = images.get((name, lang, "before")), images.get((name, lang, "after"))
                    if before and after and before.read_bytes() == after.read_bytes():
                        continue
                    target = f"{app}--{name}--{lang}"
                    if before:
                        shutil.copy(before, out / f"{target}--before.png")
                    if before and after:
                        mark(before, after, out / f"{target}--after.png")
                    elif after:
                        shutil.copy(after, out / f"{target}--after.png")
                    print(target)
        finally:
            git("worktree", "remove", "--force", str(old))


if __name__ == "__main__":
    main()
