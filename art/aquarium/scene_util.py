import bpy, numpy as np


def reset(w, h, samples, transparent=False, view="AgX"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = samples
    s.cycles.use_adaptive_sampling = True
    s.cycles.adaptive_threshold = .02
    s.cycles.use_denoising = True
    s.cycles.denoiser = "OPENIMAGEDENOISE"
    s.cycles.max_bounces = 8
    s.cycles.transparent_max_bounces = 24
    s.cycles.caustics_reflective = s.cycles.caustics_refractive = False
    s.cycles.sample_clamp_indirect = 4
    s.render.resolution_x, s.render.resolution_y = w, h
    s.render.resolution_percentage = 100
    s.render.film_transparent = transparent
    s.render.use_persistent_data = True
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA" if transparent else "RGB"
    s.view_settings.view_transform = view
    return s


def image(name, a, data=False):
    """a: (h, w) か (h, w, 3)。行 0 が v = 0"""
    a = np.asarray(a, np.float32)
    if a.ndim == 2:
        a = np.repeat(a[..., None], 3, 2)
    h, w = a.shape[:2]
    img = bpy.data.images.new(name, w, h, float_buffer=True, is_data=data)
    if not data:
        img.colorspace_settings.name = "Linear Rec.709"
    px = np.ones((h, w, 4), np.float32)
    px[..., :3] = a
    img.pixels.foreach_set(px.ravel())
    img.pack()
    return img


def mesh(name, v, f, uv=None, smooth=True, mat=None):
    me = bpy.data.meshes.new(name)
    n = f.shape[1]
    me.vertices.add(len(v))
    me.vertices.foreach_set("co", np.asarray(v, np.float32).ravel())
    me.loops.add(f.size)
    me.loops.foreach_set("vertex_index", f.astype(np.int32).ravel())
    me.polygons.add(len(f))
    me.polygons.foreach_set("loop_start", np.arange(len(f), dtype=np.int32) * n)
    if uv is not None:
        me.uv_layers.new(name="uv").data.foreach_set("uv", np.asarray(uv, np.float32).ravel())
    me.update(calc_edges=True)
    if smooth:
        me.polygons.foreach_set("use_smooth", np.ones(len(f), bool))
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    if mat:
        me.materials.append(mat)
    return o


def move(o, v):
    o.data.vertices.foreach_set("co", np.asarray(v, np.float32).ravel())
    o.data.update()


class Nodes:
    """ノードを短く書くためのもの"""
    def __init__(self, tree):
        self.t = tree
        tree.nodes.clear()

    def __call__(self, kind, *links, **values):
        n = self.t.nodes.new(kind)
        for k, v in values.items():
            if hasattr(n, k) and k not in n.inputs:
                setattr(n, k, v)
        for name, v in links:
            s = n.inputs[name]
            if isinstance(v, bpy.types.NodeSocket):
                self.t.links.new(v, s)
            else:
                s.default_value = v
        return n


def material(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, Nodes(m.node_tree)


def look(o, at):
    from mathutils import Vector
    o.rotation_euler = (Vector(at) - o.location).to_track_quat("-Z", "Y").to_euler()
