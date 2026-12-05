"""An HE shell bursting in earth, simulated and rendered in Blender (Mantaflow smoke + fire, clods of earth as particles,
a low ring of dust), seen through the game's camera: orthographic, 2:1 isometric, the burst's foot at 80% down the frame.
Renders the frames the game's impact sheet plays (the times in assets/fx/impact.json) as transparent PNGs.
Usage: blender -b --python tools/blender/he-burst.py -- <out dir> [res] [samples]   (the official Blender build: the pip bpy
module's and Ubuntu's smoke simulators are broken)"""
import bpy, json, math, os, sys
A = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
OUT = os.path.abspath(A[0]); RES = int(A[1]) if len(A) > 1 else 96; SAMPLES = int(A[2]) if len(A) > 2 else 48
SEED = int(os.environ.get('SEED', '1'))
os.makedirs(OUT, exist_ok=True)
FPS = 30
meta = json.load(open(os.path.join(os.path.dirname(__file__), '../../assets/fx/impact.json')))
FRAMES = [1 + round(t * FPS) for t in meta['frameTimes']]
END = FRAMES[-1] + 1

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = FPS; sc.frame_start = 1; sc.frame_end = END

def mat(name, build):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    build(nt); return m

# --- the domain: 11 x 11 m, 9 m high, its floor the ground
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 4.5)); dom = bpy.context.object; dom.name = 'Domain'
dom.scale = (11, 11, 9)
# the volume: soil-dark smoke, its colour from the sim; the fire by its flame, white-hot to dull red
def vol(nt):
    o = nt.nodes.new('ShaderNodeOutputMaterial'); pv = nt.nodes.new('ShaderNodeVolumePrincipled')
    pv.inputs['Density'].default_value = 6.0; pv.inputs['Anisotropy'].default_value = 0.35
    ac = nt.nodes.new('ShaderNodeAttribute'); ac.attribute_name = 'color'
    ad = nt.nodes.new('ShaderNodeAttribute'); ad.attribute_name = 'density'
    af = nt.nodes.new('ShaderNodeAttribute'); af.attribute_name = 'flame'
    md = nt.nodes.new('ShaderNodeMath'); md.operation = 'MULTIPLY'; md.inputs[1].default_value = 2.5
    nt.links.new(ad.outputs['Fac'], md.inputs[0]); nt.links.new(md.outputs[0], pv.inputs['Density'])
    nt.links.new(ac.outputs['Color'], pv.inputs['Color'])
    ramp = nt.nodes.new('ShaderNodeValToRGB'); E = ramp.color_ramp.elements
    E[0].position = 0.0; E[0].color = (0, 0, 0, 1); E[1].position = 1.0; E[1].color = (1.0, 0.93, 0.75, 1)
    e1 = E.new(0.25); e1.color = (0.45, 0.06, 0.0, 1); e2 = E.new(0.6); e2.color = (1.0, 0.42, 0.06, 1)
    nt.links.new(af.outputs['Fac'], ramp.inputs['Fac'])
    me = nt.nodes.new('ShaderNodeMath'); me.operation = 'MULTIPLY'; me.inputs[1].default_value = 30.0
    nt.links.new(af.outputs['Fac'], me.inputs[0])
    nt.links.new(ramp.outputs['Color'], pv.inputs['Emission Color']); nt.links.new(me.outputs[0], pv.inputs['Emission Strength'])
    nt.links.new(pv.outputs['Volume'], o.inputs['Volume'])
dom.data.materials.append(mat('Smoke', vol))

def keyed_scale(ob, frames):  # (an emitter on for a few frames only: scaled to nothing after)
    for f, s in frames: ob.scale = (s, s, s); ob.keyframe_insert('scale', frame=f)
    for fc in ob.animation_data.action.fcurves if hasattr(ob.animation_data.action, 'fcurves') else []:
        for k in fc.keyframe_points: k.interpolation = 'CONSTANT'

# --- the blast: a hot core of fuel and earth-smoke, thrown up hard for a few frames
bpy.ops.mesh.primitive_ico_sphere_add(radius=0.55, subdivisions=3, location=(0, 0, 0.35)); bl = bpy.context.object; bl.name = 'Blast'
f = bl.modifiers.new('Fluid', 'FLUID'); f.fluid_type = 'FLOW'; fs = f.flow_settings
fs.flow_type = 'BOTH'; fs.flow_behavior = 'INFLOW'; fs.flow_source = 'MESH'; fs.surface_distance = 0.6
fs.fuel_amount = 0.7; fs.temperature = 2.0; fs.density = 1.4; fs.smoke_color = (0.58, 0.55, 0.5)
fs.use_initial_velocity = True; fs.velocity_normal = 6.0; fs.velocity_coord = (0, 0, 10.0)
bl.hide_render = True
keyed_scale(bl, [(1, 1.0), (2, 1.0), (3, 0.0)])
# --- the earth thrown up in a column: smoke only, slower, narrow, lasting a little longer
bpy.ops.mesh.primitive_cylinder_add(radius=0.3, depth=0.6, location=(0, 0, 0.3)); co = bpy.context.object; co.name = 'Column'
f = co.modifiers.new('Fluid', 'FLUID'); f.fluid_type = 'FLOW'; cs = f.flow_settings
cs.flow_type = 'SMOKE'; cs.flow_behavior = 'INFLOW'; cs.surface_distance = 0.4; cs.density = 3.0; cs.temperature = 0.6
cs.smoke_color = (0.55, 0.52, 0.47); cs.use_initial_velocity = True; cs.velocity_coord = (0, 0, 3.0); cs.velocity_normal = 1.5
co.hide_render = True
keyed_scale(co, [(1, 1.0), (4, 1.2), (7, 1.5), (9, 1.6), (10, 0.0)]) # (widening a little as it rises)
cs.velocity_factor = 1.0 # (the source flies up: the earth it leaves behind goes up with it - a rising column)
for fr, z in [(1, 0.3), (3, 2.0), (6, 3.9), (9, 5.0)]: co.location.z = z; co.keyframe_insert('location', frame=fr)
# --- jets of earth flung up and out at angles (a burst in soil throws a fan of dirt, not one column)
import random
rnd = random.Random(SEED)
for j in range(6):
    ang = j * math.tau / 6 + rnd.uniform(-0.4, 0.4); out = rnd.uniform(1.5, 2.3); up = rnd.uniform(0.8, 1.6)
    bpy.ops.mesh.primitive_ico_sphere_add(radius=0.22, subdivisions=2, location=(0, 0, 0.3)); jt = bpy.context.object; jt.name = f'Jet{j}'
    f = jt.modifiers.new('Fluid', 'FLUID'); f.fluid_type = 'FLOW'; js = f.flow_settings
    js.flow_type = 'SMOKE'; js.flow_behavior = 'INFLOW'; js.surface_distance = 0.3; js.density = 1.0; js.temperature = 0.2
    js.smoke_color = (0.5, 0.47, 0.42); js.use_initial_velocity = True; js.velocity_factor = 1.0; js.velocity_normal = 1.0
    jt.hide_render = True
    for fr, k in [(1, 0.0), (3, 0.45), (5, 0.8), (7, 1.0)]:
        jt.location = (math.cos(ang) * out * k, math.sin(ang) * out * k, 0.3 + up * k * (1.15 - 0.3 * k)); jt.keyframe_insert('location', frame=fr)
    keyed_scale(jt, [(1, 1.0), (4, 1.2), (6, 1.4), (7, 0.0)])
# --- the dust blown out low along the ground: a flat ring pushing outward
bpy.ops.mesh.primitive_torus_add(major_radius=0.9, minor_radius=0.22, location=(0, 0, 0.18)); ri = bpy.context.object; ri.name = 'Dust'
f = ri.modifiers.new('Fluid', 'FLUID'); f.fluid_type = 'FLOW'; rs = f.flow_settings
rs.flow_type = 'SMOKE'; rs.flow_behavior = 'INFLOW'; rs.surface_distance = 0.3; rs.density = 0.5; rs.temperature = 0.2
rs.smoke_color = (0.55, 0.5, 0.42); rs.use_initial_velocity = True; rs.velocity_normal = 3.0; rs.velocity_coord = (0, 0, 0.6)
ri.hide_render = True
keyed_scale(ri, [(1, 0.0), (2, 1.0), (6, 1.0), (7, 0.0)])

# --- the ground: catches the clods (not rendered)
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0)); gp = bpy.context.object; gp.name = 'Ground'
gp.modifiers.new('Collision', 'COLLISION'); gp.collision.use_particle_kill = True # (a clod that lands is gone: it lies on the ground, in the crater the game draws)
gp.hide_render = True
# --- clods of earth and stones flung out
bpy.ops.mesh.primitive_ico_sphere_add(radius=1, subdivisions=1, location=(0, 0, -50)); clod = bpy.context.object; clod.name = 'Clod'
def soil(nt):
    o = nt.nodes.new('ShaderNodeOutputMaterial'); b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    b.inputs['Base Color'].default_value = (0.06, 0.045, 0.035, 1); b.inputs['Roughness'].default_value = 1.0
    nt.links.new(b.outputs['BSDF'], o.inputs['Surface'])
clod.data.materials.append(mat('Soil', soil)); clod.hide_render = True
bpy.ops.mesh.primitive_ico_sphere_add(radius=0.3, subdivisions=2, location=(0, 0, 0.2)); em = bpy.context.object; em.name = 'Emitter'
ps = em.modifiers.new('Clods', 'PARTICLE_SYSTEM').particle_system; ps.seed = SEED; p = ps.settings
p.count = 110; p.frame_start = 1; p.frame_end = 3; p.lifetime = END; p.emit_from = 'FACE'
p.normal_factor = 4.0; p.object_align_factor = (0, 0, 9.0); p.factor_random = 2.6
p.render_type = 'OBJECT'; p.instance_object = clod; p.particle_size = 0.09; p.size_random = 0.8
p.use_rotations = True; p.rotation_mode = 'VEL'; p.phase_factor_random = 2.0; p.angular_velocity_mode = 'RAND'; p.angular_velocity_factor = 6
em.show_instancer_for_render = False
keyed_scale(em, [(1, 1.0), (3, 1.0), (4, 0.001)]) # (the emitter gone once the clods are thrown)

# --- light: the game's sun (from the upper right of the screen, high), a soft sky; and the flash
bpy.ops.object.light_add(type='SUN', location=(0, 0, 10)); sun = bpy.context.object
sun.data.energy = 5.5; sun.data.color = (1.0, 0.95, 0.86); sun.rotation_euler = (math.radians(50), 0, math.radians(135 + 90))
w = bpy.data.worlds.new('W'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.45, 0.42, 0.35, 1)
w.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.0
bpy.ops.object.light_add(type='POINT', location=(0, 0, 0.8)); fl = bpy.context.object; fl.data.color = (1.0, 0.75, 0.45); fl.data.shadow_soft_size = 0.6
for fr, e in [(1, 60000), (2, 40000), (3, 12000), (5, 2000), (7, 0)]: fl.data.energy = e; fl.data.keyframe_insert('energy', frame=fr)

# --- the camera: orthographic, 2:1 isometric (30 degrees up, 45 round), the burst's foot 80% down the frame
bpy.ops.object.camera_add(); cam = bpy.context.object; sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = 8.5; cam.data.shift_y = 0.3
el, az, Rr = math.radians(30), math.radians(45), 40
cam.location = (Rr * math.cos(el) * math.sin(az), -Rr * math.cos(el) * math.cos(az), Rr * math.sin(el))
cam.rotation_euler = (math.radians(90) - el, 0, az)
cam.data.clip_end = 200

r = sc.render; r.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = SAMPLES; sc.cycles.use_denoising = True
sc.cycles.volume_bounces = 4; sc.cycles.max_bounces = 4; sc.cycles.volume_step_rate = 2.0
r.resolution_x = r.resolution_y = 512; r.film_transparent = True
r.image_settings.file_format = 'PNG'; r.image_settings.color_mode = 'RGBA'
sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'

def make_domain(): # (the domain's sim: set up last, once every flow is in place)
    global d
    fm = dom.modifiers.new('Fluid', 'FLUID'); fm.fluid_type = 'DOMAIN'; d = fm.domain_settings
    d.domain_type = 'GAS'; d.resolution_max = RES; d.use_adaptive_domain = False
    d.alpha = 0.05          # (density buoyancy: earth and smoke rise only a little of themselves)
    d.beta = 0.9            # (heat buoyancy: the hot core shoots up)
    d.vorticity = 0.45
    d.use_dissolve_smoke = True; d.dissolve_speed = 70; d.use_dissolve_smoke_log = False
    d.burning_rate = 1.8; d.flame_smoke = 2.5; d.flame_vorticity = 0.8; d.flame_ignition = 1.25; d.flame_max_temp = 2.2
    d.flame_smoke_color = (0.35, 0.33, 0.3)
    d.use_noise = True; d.noise_scale = 2; d.noise_strength = 1.6
    d.cache_directory = os.path.join(OUT, 'cache'); d.cache_type = 'ALL'; d.cache_frame_start = 1; d.cache_frame_end = END
    d.use_collision_border_bottom = True
    d.timesteps_max = 8; d.timesteps_min = 2
make_domain()
# bake the smoke, then render the sheet's frames
print('baking', RES, flush=True)
with bpy.context.temp_override(object=dom, active_object=dom, selected_objects=[dom], scene=sc): # (about 25 min and 7 GB of cache at res 128)
    bpy.ops.fluid.bake_all()
print('baked', flush=True)
ONLY = [int(x) for x in os.environ['ONLY'].split(',')] if os.environ.get('ONLY') else None
for i, fr in enumerate(FRAMES):
    if ONLY and i not in ONLY: continue
    if os.path.exists(f'{OUT}/f{i:02d}.png') and not os.environ.get('FORCE'): continue
    sc.frame_set(fr); r.filepath = f'{OUT}/f{i:02d}.png'
    bpy.ops.render.render(write_still=True); print('frame', i, fr, flush=True)
