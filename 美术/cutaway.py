"""Macro cinematography for the league invitation. Stock size 63 x 88 mm, 0.31 mm caliper.
Generate the vector plates into OUT with press.mjs, then Blender -b -P cutaway.py -- OUT --metal.
"""
import runpy, math
from pathlib import Path
src=Path(__file__).with_name("score-studio.py")
globals().update({k:v for k,v in runpy.run_path(str(src)).items() if not k.startswith('__')})
s.render.resolution_y=round(a.size*9/16)
s.render.film_transparent=False
# Rebuild the moving page acceleration structure as the motion-blurred card comes to rest.
s.render.use_persistent_data=False
s.render.image_settings.color_mode='RGB'
s.render.fps=24
s.cycles.max_bounces=5
s.cycles.adaptive_threshold=.024
s.cycles.sample_clamp_indirect=2.5
s.render.use_motion_blur=True
s.render.motion_blur_shutter=.47
s.view_settings.exposure=-.18
bg.inputs['Strength'].default_value=.30
bpy.data.lights['Soft side window'].energy=102
bpy.data.lights['Sky bounce'].energy=64
sun.angle=rad(1.8);sun.energy=6.06
ground.is_shadow_catcher=False
ground.data.materials[0]=baize=mat('Brushed cotton felt',(.047,.11,.065),0,.94,.0165,121,.66)
def surface(m):
    return next(n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
surface(baize).inputs['Sheen Weight'].default_value=.104
surface(baize).inputs['Sheen Roughness'].default_value=.64
def weave(m):
    ns=m.node_tree.nodes
    pipe=m.node_tree.links.new
    bs=surface(m)
    tex=ns.new('ShaderNodeTexCoord')
    noise=ns.new('ShaderNodeTexNoise')
    pipe(tex.outputs['Object'],noise.inputs['Vector'])
    noise.inputs['Scale'].default_value=6.3
    noise.inputs['Detail'].default_value=6.6
    noise.inputs['Roughness'].default_value=.74
    mix=ns.new('ShaderNodeMixRGB')
    mix.blend_type='MULTIPLY';mix.inputs[0].default_value=.56
    pipe(bs.inputs['Base Color'].links[0].from_socket,mix.inputs[1])
    pipe(noise.outputs['Color'],mix.inputs[2])
    pipe(mix.outputs[0],bs.inputs['Base Color'])
    surface(m).inputs['Sheen Tint'].default_value=(.165,.288,.167,1)
weave(baize)
# The scorer is a distant physical object. Only edges of it enter this close view.
root.location=(1.5,3.22,0)
root.rotation_euler.z=rad(-9)
for i,x in enumerate(leaves):ink('0000'[i],x,-.269,1.48,2.02,inkPlate,stand)
for sign in [-1,1]:ink('SGS',sign*1.402,-.318,.414,.214,mount,stand)
# A sunlit window and out-of-focus potted leaves casting real shadows across the table.
def blind(n,x,y,z,w,d,h,rot=(0,0,0)):
    f=box(n,x,y,z,w,d,h,shade,bev=0,rot=rot)
    f.visible_camera=False;f.visible_glossy=False;f.visible_diffuse=False
    return f
for x in (-2.9,-.97,1.17,3.61):
    blind('Window mullion',-3.163+x,1.732,2.95,.158,9,.05,(0,0,36))
blind('Window sash',-3.22,3.18,3.19,10,.21,.12,(0,0,36))
for j in range(29):
    loc=(rng.uniform(-4.7,-3.33),rng.uniform(1.08,2.5),rng.uniform(2.4,3.1))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, location=loc)
    leafShade=bpy.context.object
    leafShade.scale=(rng.uniform(.04,.125),rng.uniform(.1,.33),.018)
    leafShade.rotation_euler=(.12,rng.uniform(.1,.83),rng.uniform(-2.9,2.9))
    leafShade.visible_camera=False;leafShade.visible_diffuse=False;leafShade.visible_glossy=False

w,h=1.125,1.5714
d=.00555
def printstock(n):
    mt=mat(n,(.92,.85,.76),.003,.56,.00086,350,.075,coat=.048)
    bs=surface(mt);ns=mt.node_tree.nodes;pipe=mt.node_tree.links.new
    tex=ns.new('ShaderNodeTexImage')
    tex.image=bpy.data.images.load(str(a.out/(n+'.png')),check_existing=True)
    uv=ns.new('ShaderNodeTexCoord')
    plane=ns.new('ShaderNodeSeparateXYZ')
    remap=ns.new('ShaderNodeCombineXYZ')
    pipe(uv.outputs['Generated'],plane.inputs[0])
    pipe(plane.outputs[0],remap.inputs[0]);pipe(plane.outputs[2],remap.inputs[1])
    pipe(remap.outputs[0],tex.inputs['Vector'])
    pipe(tex.outputs[0],bs.inputs['Base Color'])
    return mt
red=printstock('heart-two')
ace=printstock('spade-ace')
pattern=printstock('linen-back')
edges=mat('Edge lint',(.62,.577,.474),.0,.78,.0016,368,.18)
def card(parent,n,x,y,z,tilt,c,wide=w):
    f=leaf(n,x,y,z,wide,d,h,c,parent,.055)
    f.rotation_euler=(rad(-90),0,rad(tilt))
    f.data.materials.append(edges)
    for poly in f.data.polygons:
        if poly.index>=2:poly.material_index=1
    return f
pack=link('Second deck',None,(2.075,1.153,.0),None,(0,0,-16))
for i in range(54):
    card(pack,'Stacked card',rng.uniform(-.008,.008),rng.uniform(-.004,.004),
        (i+.5)*d,rng.uniform(-.68,.68),pattern if i==53 else paper)
for i in range(5):
    card(None,'Face down',-1.92+i*.166,1.32-i*.046,(i+.5)*d,32-9*i,pattern)
blackA=card(None,'Opening ace',.04,.18,d*.5,11,ace)
hero=card(None,'A heart two',3.1,-1.7,d*1.52,-49,red)
# Each travel interval uses constant deceleration on the felt until the card stops.
def sat(z):return max(0,min(1,z))
def ease(z):
    u=sat(z)
    return u*u*(3-2*u)
def slide(frame):
    t=sat((frame-30)/41)
    lag=(1-t)**2
    hero.location=(.562+2.5*lag,-.14-1.42*lag,d*1.52+.095*lag)
    hero.rotation_euler=(rad(-90-3*lag),rad(2*lag),rad(-9-72*lag))
    for key in ('rotation_euler','location'):hero.keyframe_insert(data_path=key,frame=frame)
for n in range(-2,107):slide(n)
cam.data.dof.use_dof=True
cam.data.dof.aperture_blades=9
cam.data.dof.aperture_ratio=1
cam.data.dof.aperture_fstop=1.01
cam.data.lens=86
focus=link('Focus plane')
cam.data.dof.focus_object=focus
def move(n):
    f=sat(n/103)
    # Move 20 cm on a low slider with the contact point in focus, then pull to the pips.
    x=-3.19+5.67*f
    cam.location=(x,-6.18+1.83*f,1.91+2.81*f)
    aim(cam,(-.51+.66*f,.024-.26*f,.065))
    u=ease((n-25)/40)
    focus.location=(.035+.62*u,.16-.62*u,.021)
    for key in ('rotation_euler','location'):cam.keyframe_insert(data_path=key,frame=n)
    focus.keyframe_insert(data_path='location',frame=n)
for n in range(-2,107):move(n)
if a.save:bpy.ops.wm.save_as_mainfile(filepath=str(a.out/'afternoon.blend'))
for n in (a.frames or range(104)):
    s.frame_set(n);bpy.context.view_layer.update()
    path=a.out/('close-%03d.png'%n)
    if not a.frames and path.exists():continue
    s.render.filepath=str(path)
    bpy.ops.render.render(write_still=True)
    print('FRAME',n,flush=True)
