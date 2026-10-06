import bpy, os, sys
OUT = sys.argv[sys.argv.index('--') + 1]
scene = bpy.context.scene
body = bpy.data.objects['Body']

scene.render.engine = 'CYCLES'
scene.cycles.device = 'GPU'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'; prefs.get_devices()
for d in prefs.devices: d.use = True
scene.cycles.samples = 16
img = bpy.data.images.new('SkinBake', 2048, 2048)
for m in body.data.materials:
    n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img
    for x in m.node_tree.nodes: x.select = False
    n.select = True; m.node_tree.nodes.active = n
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); bpy.context.view_layer.objects.active = body
bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, margin=8)
img.filepath_raw = os.path.join(OUT, 'skin_bake.png'); img.file_format = 'PNG'; img.save()

def simple(name, color, rough, metal, image=None):
    m = bpy.data.materials.new(name + '_gltf')
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if image:
        t = m.node_tree.nodes.new('ShaderNodeTexImage'); t.image = image
        m.node_tree.links.new(t.outputs['Color'], b.inputs['Base Color'])
    return m
SIMPLE = {
    'Tunic': ((0.32, 0.025, 0.02), 0.95, 0), 'Mail': ((0.3, 0.29, 0.28), 0.55, 1), 'Bronze': ((0.72, 0.46, 0.22), 0.32, 1),
    'Leather': ((0.15, 0.075, 0.04), 0.7, 0), 'Wood': ((0.36, 0.22, 0.11), 0.6, 0), 'Iron': ((0.42, 0.41, 0.4), 0.4, 1),
    'Feather': ((0.03, 0.025, 0.02), 0.7, 0), 'Hair': ((0.05, 0.035, 0.025), 0.85, 0), 'FeatherRed': ((0.45, 0.02, 0.02), 0.7, 0),
}
skin_m = simple('Skin', (1, 1, 1), 0.55, 0, img)
cache = {}
for ob in bpy.data.objects:
    if ob.type != 'MESH' or ob.name == 'Plane': continue
    for slot in ob.material_slots:
        m = slot.material
        if m is None: continue
        if ob == body:
            slot.material = skin_m
        elif m.name in SIMPLE:
            cache.setdefault(m.name, simple(m.name, *SIMPLE[m.name])); slot.material = cache[m.name]
for ob in [o for o in bpy.data.objects if o.parent is not None and o.parent.type == 'ARMATURE' and o.parent_type == 'BONE']:
    mw = ob.matrix_world.copy(); ob.parent = None; ob.matrix_world = mw
bpy.context.view_layer.update()
bpy.ops.object.select_all(action='DESELECT')
for ob in bpy.data.objects:
    if ob.type == 'MESH' and ob.name != 'Plane': ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'soldier.glb'), export_format='GLB', use_selection=True,
                          export_apply=True, export_skins=False, export_animations=False)
print('EXPORTED')
