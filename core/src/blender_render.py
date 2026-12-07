# SketchCraft's one-click Blender render (#318).
#
# SketchCraft runs this inside Blender, in the background:
#
#     blender -b --factory-startup --python render.py -- scene.json
#
# scene.json says where the model is (a .glb SketchCraft just wrote), where the camera stands, where the sun is, how
# big a picture to make, how many samples, and where to write the PNG. This script builds that scene in an empty
# Blender, renders it with Cycles, and saves the PNG (and the scene as a .blend, to open in Blender afterwards).
#
# It's meant to be read and changed: everything SketchCraft asks for is in `cfg`, and each step below is one block.
# Lines starting with "SKETCHCRAFT:" are read back by SketchCraft to show progress.

import glob
import json
import math
import os
import sys

import bpy
from mathutils import Vector


def say(*parts):
    print("SKETCHCRAFT:", *parts, flush=True)


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if not args:
    raise SystemExit("usage: blender -b --python render.py -- scene.json")
with open(args[0], encoding="utf-8") as f:
    cfg = json.load(f)

# ---- an empty scene with the model in it --------------------------------------------------------------------------
say("importing the model")
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
anim = cfg.get("animation")  # set for a video: {start, end, fps, mp4, preview}
if anim:
    # the importer places each key at time x frame rate, so the rate is set first
    scene.render.fps = max(1, int(round(float(anim["fps"]))))
    scene.render.fps_base = scene.render.fps / float(anim["fps"])
bpy.ops.import_scene.gltf(filepath=cfg["glb"])
# glTF is Y-up; the importer turns it back to Blender's Z-up, which is SketchCraft's own axes (Z up, Y north).

# ---- the animation: real keyframes on the objects ------------------------------------------------------------------
# The .glb SketchCraft wrote carries one clip: every animated group or component is a node (nested the way they are in
# SketchCraft, each turning about the centre of its box) with its location, rotation and scale keyed at every frame, which
# the importer makes into keyframes on the objects. A hidden object is a scale of zero there; here it also gets
# hide_render and hide_viewport keys (held, never blended) on it and on everything inside it.
def key_animation(first, last):
    animated = [o for o in scene.objects if o.animation_data and o.animation_data.action]
    for ob in animated:
        scales = [fc for fc in ob.animation_data.action.fcurves if fc.data_path == "scale"]
        for fc in ob.animation_data.action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
        if len(scales) < 3:
            continue
        targets = [ob] + list(ob.children_recursive)
        shown = None
        for f in range(first, last + 1):
            hidden = all(abs(fc.evaluate(f)) < 1e-6 for fc in scales)
            if hidden == shown:
                continue
            shown = hidden
            for t in targets:
                t.hide_render = hidden
                t.hide_viewport = hidden
                t.keyframe_insert("hide_render", frame=f)
                t.keyframe_insert("hide_viewport", frame=f)
    for ob in scene.objects:
        if ob.animation_data and ob.animation_data.action:
            for fc in ob.animation_data.action.fcurves:
                if fc.data_path in ("hide_render", "hide_viewport"):
                    for kp in fc.keyframe_points:
                        kp.interpolation = "CONSTANT"
    say("animated objects:", len(animated))


if anim:
    # the clip starts at the animation's range start, which is frame `shift` of the Animate tab's count: Blender's frames
    # count from there, so the same moments are rendered
    shift = int(round(float(anim.get("shift", 0))))
    scene.frame_start, scene.frame_end = int(anim["start"]) - shift, int(anim["end"]) - shift
    key_animation(scene.frame_start, scene.frame_end)
    scene.frame_set(scene.frame_start)

# ---- the camera: where SketchCraft's view is ----------------------------------------------------------------------
eye, target = Vector(cfg["eye"]), Vector(cfg["target"])
cam_data = bpy.data.cameras.new("SketchCraft view")
cam_data.sensor_fit = "VERTICAL"
cam_data.angle_y = math.radians(cfg.get("fov", 45.0))
cam_data.clip_start = 0.01
cam_data.clip_end = 100000.0
cam = bpy.data.objects.new("SketchCraft view", cam_data)
scene.collection.objects.link(cam)
cam.location = eye
cam.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam

# ---- the sun, and a sky to match ----------------------------------------------------------------------------------
to_sun = Vector(cfg["sun"]).normalized()  # pointing at the sun
sun_data = bpy.data.lights.new("Sun", "SUN")
sun_data.energy = float(cfg.get("sun_strength", 2.0))
sun_data.angle = math.radians(0.6)  # soft-edged shadows, like a real sun
sun = bpy.data.objects.new("Sun", sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = (-to_sun).to_track_quat("-Z", "Y").to_euler()

world = bpy.data.worlds.new("SketchCraft sky")
scene.world = world
world.use_nodes = True
nodes, links = world.node_tree.nodes, world.node_tree.links
background = nodes.get("Background")
background.inputs["Strength"].default_value = float(cfg.get("sky_strength", 0.15))
if cfg.get("background"):
    r, g, b = cfg["background"]
    background.inputs["Color"].default_value = (r, g, b, 1.0)
else:
    try:
        sky = nodes.new("ShaderNodeTexSky")
        sky.sky_type = "NISHITA"
        sky.sun_disc = False  # the sun lamp is the sun
        sky.sun_elevation = math.asin(max(-1.0, min(1.0, to_sun.z)))
        sky.sun_rotation = math.atan2(to_sun.x, to_sun.y)
        links.new(sky.outputs["Color"], background.inputs["Color"])
    except Exception as e:  # an older or newer Blender without this sky: a plain blue one
        say("plain sky:", e)
        background.inputs["Color"].default_value = (0.55, 0.7, 0.9, 1.0)

# ---- the ground: a big plane under the model ----------------------------------------------------------------------
if cfg.get("ground", True):
    lo = min((o.matrix_world @ Vector(c)).z for o in scene.objects if o.type == "MESH" for c in o.bound_box) if any(o.type == "MESH" for o in scene.objects) else 0.0
    size = max(200.0, (eye - target).length * 20.0)
    bpy.ops.mesh.primitive_plane_add(size=size, location=(target.x, target.y, lo - 0.002))
    ground = bpy.context.active_object
    ground.name = "Ground"
    mat = bpy.data.materials.new("Ground")
    mat.use_nodes = True
    r, g, b = cfg.get("ground_color", [0.55, 0.55, 0.52])
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (r, g, b, 1.0)
    mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    ground.data.materials.append(mat)

# ---- Cycles -------------------------------------------------------------------------------------------------------
scene.render.engine = "CYCLES"
scene.cycles.samples = int(cfg.get("samples", 64))
scene.cycles.use_denoising = bool(cfg.get("denoise", True))
scene.cycles.use_adaptive_sampling = True
scene.render.resolution_x = int(cfg["width"])
scene.render.resolution_y = int(cfg["height"])
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
scene.view_settings.exposure = math.log2(max(0.01, float(cfg.get("exposure", 1.0))))
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = cfg["png"]

# the graphics card when there is one (Metal on a Mac, OptiX / CUDA on NVIDIA, HIP on AMD, oneAPI on Intel)
device = "CPU"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("METAL", "OPTIX", "CUDA", "HIP", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type != "CPU"]
        if gpus:
            for d in prefs.devices:
                d.use = True
            device = kind
            break
except Exception as e:
    say("no graphics card for Cycles:", e)
scene.cycles.device = "GPU" if device != "CPU" else "CPU"
say("rendering on", device, f"{scene.render.resolution_x}x{scene.render.resolution_y}", scene.cycles.samples, "samples")

# ---- render, and keep the scene ------------------------------------------------------------------------------------
if anim:
    # Blender writes the .mp4 itself (H.264); after each frame the newest picture is kept for the app's preview
    im = scene.render.image_settings
    im.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "HIGH"
    scene.render.ffmpeg.ffmpeg_preset = "GOOD"
    scene.render.ffmpeg.audio_codec = "NONE"
    scene.render.filepath = os.path.splitext(anim["mp4"])[0] + "-"
    total = scene.frame_end - scene.frame_start + 1
    finished = {"n": 0}

    def after_frame(sc, *_):
        finished["n"] += 1
        try:
            img = bpy.data.images["Render Result"]
            old = sc.render.image_settings.file_format
            sc.render.image_settings.file_format = "PNG"
            img.save_render(anim["preview"], scene=sc)
            sc.render.image_settings.file_format = old
        except Exception as e:
            say("no preview:", e)
        say(f"frame {finished['n']} of {total}")

    bpy.app.handlers.render_post.append(after_frame)
    say("frame 0 of", total)
    bpy.ops.render.render(animation=True)
    # Blender names a movie with its frame range; the app asks for one name
    made = sorted(glob.glob(os.path.splitext(anim["mp4"])[0] + "-*.mp4"))
    if not made:
        raise SystemExit("Blender made no video")
    os.replace(made[-1], anim["mp4"])
    say("saved", anim["mp4"])
else:
    bpy.ops.render.render(write_still=True)
    say("saved", cfg["png"])
if cfg.get("blend"):
    bpy.ops.wm.save_as_mainfile(filepath=cfg["blend"], compress=True)
    say("scene", cfg["blend"])
say("done")
