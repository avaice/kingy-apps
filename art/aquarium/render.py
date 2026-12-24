"""素材になる連番の絵(EXR)を書き出す。 python3 render.py <出力先> <back|front|fish> [サンプル数] [番号...]"""
import math, os, sys, time
import bpy
import tank
from scene_util import look, reset

FRAMES = 24          # 背景の一周
W, H = 720, 450      # 水槽の大きさ(画素)
WIDE = 4.35          # 金魚の泳ぐ所での横幅(金魚の体長を 1 とする)
FISH = (440, 252)    # 金魚の絵の大きさ(画素)
LARGE = 1.055        # 金魚の体長を、水槽の絵の 1 よりどれだけ大きく写すか
FINE = 2             # 金魚は大きく描いて縮める
PHASES = 16          # 尾を 1 回振る間の絵
YAWS = (-18, -9, 0, 9, 18)
TURN = 16            # 向きを変える間の絵
BITE = 8             # えさを吸い込む間の絵


def exr(s, path):
    s.render.image_settings.file_format = "OPEN_EXR"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.color_depth = "16"
    s.render.filepath = path


def poses():
    """金魚の絵の (名前, 動き, 0〜1 の時間, 向き, 体の曲がり)。向き 0 は左向きで、180 は右向き"""
    for i in (2, 1, 3, 0, 4):
        for k in range(PHASES):
            yield f"swim{i}_{k:02}", "swim", k / PHASES, YAWS[i], 0
        if i == 2:
            for kind, count in (("idle", PHASES), ("bite", BITE)):
                for k in range(count):
                    yield f"{kind}_{k:02}", kind, k / count, 0, 0
            for name, way in (("near", 1), ("far", -1)):
                for k in range(TURN):
                    t = (k + 1) / (TURN + 1)
                    yield f"{name}_{k:02}", "turn", t, way * 180 * t * t * (3 - 2 * t), way * -.85 * math.sin(math.pi * t)


def main(out, kind, samples, only):
    os.makedirs(out, exist_ok=True)
    jobs = list(poses()) if kind == "fish" else [f"{kind}_{k:02}" for k in range(FRAMES)]
    s = reset(*((FISH[0] * FINE, FISH[1] * FINE) if kind == "fish" else (W, H)), samples, transparent=kind != "back", view="Raw")
    light = tank.Light(kind == "back", kind == "back", kind == "fish")
    if kind == "fish":
        from fish import Fish
        fish = Fish()
        fish.root.location = (0, 0, 1.25)
        cam = tank.camera(W, H)
        cam.location = (0, -7.2, 1.45)
        look(cam, (0, 0, 1.25))
        cam.data.dof.use_dof = False
        cam.data.lens *= W / FISH[0] * LARGE
    else:
        plants = tank.Tank(kind == "front")
        tank.camera(W, H)
    for i, job in enumerate(jobs):
        name = job[0] if kind == "fish" else job
        path = f"{out}/{name}.exr"
        if only and i not in only or os.path.exists(path):
            continue
        t0 = time.time()
        if kind == "fish":
            _, move, t, yaw, bend = job
            fish.pose(move, t, bend)
            fish.root.rotation_euler[2] = math.radians(yaw)
            light.pose(t)
        else:
            plants.pose(i / FRAMES)
            light.pose(i / FRAMES)
        exr(s, path)
        bpy.ops.render.render(write_still=True)
        print(name, round(time.time() - t0, 1), flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int((sys.argv[3:] or ["64"])[0]), [int(v) for v in sys.argv[4:]])
