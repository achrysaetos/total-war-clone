"""Render scene helpers shared by cards, contact sheets and probes."""
import math
import bpy
from mathutils import Vector, Euler


def reset_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.armatures, bpy.data.cameras,
                 bpy.data.lights, bpy.data.curves, bpy.data.metaballs, bpy.data.worlds):
        for d in list(coll):
            if d.users == 0 or coll is bpy.data.images:
                coll.remove(d)


def eevee(res, samples=32, transparent=False):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.eevee.taa_render_samples = samples
    sc.render.film_transparent = transparent
    if hasattr(sc.eevee, 'use_shadows'):
        sc.eevee.use_shadows = True
    return sc


def lights(sun_energy=4.0, world=0.8, sky=((0.95, 0.75, 0.55), (0.35, 0.45, 0.7))):
    sc = bpy.context.scene
    w = bpy.data.worlds.new('W'); sc.world = w
    if hasattr(w, 'use_nodes') and not w.use_nodes:
        w.use_nodes = True
    wn = w.node_tree.nodes; wl = w.node_tree.links
    tc = wn.new('ShaderNodeTexCoord'); sep = wn.new('ShaderNodeSeparateXYZ'); wl.new(tc.outputs['Generated'], sep.inputs[0])
    ramp = wn.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (*sky[0], 1); ramp.color_ramp.elements[1].color = (*sky[1], 1)
    mz = wn.new('ShaderNodeMapRange'); mz.inputs['From Min'].default_value = 0.45; mz.inputs['From Max'].default_value = 0.8
    wl.new(sep.outputs['Z'], mz.inputs['Value']); wl.new(mz.outputs['Result'], ramp.inputs['Fac'])
    wl.new(ramp.outputs['Color'], wn['Background'].inputs['Color'])
    wn['Background'].inputs['Strength'].default_value = world
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = sun_energy; sun.data.color = (1.0, 0.86, 0.68); sun.data.angle = math.radians(3)
    sun.rotation_euler = Euler((math.radians(55), 0, math.radians(-35)))
    sc.collection.objects.link(sun)
    return sun


def camera(loc, target, lens=50, ortho=None):
    sc = bpy.context.scene
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    sc.collection.objects.link(cam); sc.camera = cam
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = lens
    if ortho:
        cam.data.type = 'ORTHO'; cam.data.ortho_scale = ortho
    cam.data.clip_end = 500
    return cam


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
