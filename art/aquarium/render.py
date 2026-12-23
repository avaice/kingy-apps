"""素材になる連番の絵(EXR)を書き出す。 python3 render.py <出力先> <back|front|fish> [サンプル数] [番号...]"""
import math, os, sys, time
import bpy
import tank
from scene_util import look, reset

FRAMES = 24          # 背景の一周
W, H = 720, 450      # 水槽の大きさ(画素)
WIDE = 4.35          # 金魚の泳ぐ所での横幅(金魚の体長を 1 とする)
FISH = (360, 210)    # 金魚の絵の大きさ(画素)
PHASES = 16          # 尾を 1 回振る間の絵
YAWS = (-18, -9, 0, 9, 18)
TURN = 16            # 向きを変える間の絵


def exr(s, path):
    s.render.image_settings.file_format = "OPEN_EXR"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.color_depth = "16"
    s.render.filepath = path


def poses():
    """金魚の絵の (名前, 向き, 尾の位相, 体の曲がり)。向き 0 は左向きで、180 は右向き"""
    for i, yaw in enumerate(YAWS):
        for k in range(PHASES):
            yield f"swim{i}_{k:02}", yaw, k / PHASES, 0
    for name, way in (("near", 1), ("far", -1)):
        for k in range(TURN):
            t = (k + 1) / (TURN + 1)
            e = t * t * (3 - 2 * t)
            yield f"{name}_{k:02}", way * 180 * e, k / PHASES, way * -.85 * math.sin(math.pi * t)


def main(out, kind, samples, only):
    os.makedirs(out, exist_ok=True)
    jobs = list(poses()) if kind == "fish" else [f"{kind}_{k:02}" for k in range(FRAMES)]
    s = reset(*(FISH if kind == "fish" else (W, H)), samples, transparent=kind != "back", view="Raw")
    light = tank.Light(kind == "back", kind == "back", kind == "fish")
    if kind == "fish":
        from fish import Fish
        fish = Fish()
        fish.root.location = (0, 0, 1.25)
        cam = tank.camera(W, H)
        cam.location = (0, -7.2, 1.45)
        look(cam, (0, 0, 1.25))
        cam.data.dof.use_dof = False
        cam.data.lens *= W / FISH[0]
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
            _, yaw, phase, turn = job
            fish.pose(phase, turn=turn)
            fish.root.rotation_euler[2] = math.radians(yaw)
            light.pose(phase)
        else:
            plants.pose(i / FRAMES)
            light.pose(i / FRAMES)
        exr(s, path)
        bpy.ops.render.render(write_still=True)
        print(name, round(time.time() - t0, 1), flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int((sys.argv[3:] or ["64"])[0]), [int(v) for v in sys.argv[4:]])
