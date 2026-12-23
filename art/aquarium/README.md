# 金魚の水槽の絵

`apps/aquarium/images/` の絵は、ここのスクリプトで 3D から作る。Python 3.13 と `pip install bpy numpy pillow` が必要。4 コアで約 1 時間かかる。

```sh
cd art/aquarium
for kind in fish front back; do python3 render.py /tmp/aquarium $kind 40; done
python3 pack.py /tmp/aquarium ../../apps/aquarium/images
python3 small.py ../../apps/aquarium/images
```

| ファイル | 中身 |
|---|---|
| `fish_model.py`、`fish.py` | 金魚の形・うろこ・ひれ・泳ぎ、材質 |
| `tank.py`、`water.py` | 水槽の中の物と光、水面の波とゆれる光 |
| `render.py` | 連番の絵を EXR で書き出す |
| `grade.py`、`pack.py`、`small.py` | 光の筋と昼・夜の色を付けて、WebP と、コマの場所の表（`apps/aquarium/sheets.ts`）にまとめる |
