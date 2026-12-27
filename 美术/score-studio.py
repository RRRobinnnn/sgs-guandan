"""Portable Cycles model of the four-leaf SGS desktop scorer. Run with Blender --background."""
import argparse, sys, json, random, math
from pathlib import Path
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view as project

p=argparse.ArgumentParser()
p.add_argument('out',type=Path)
p.add_argument('--size',type=int,default=1800)
p.add_argument('--samples',type=int,default=32)
p.add_argument('--metal',action='store_true')
p.add_argument('--yaw',nargs='+',type=float,default=[0])
p.add_argument('--name',default='score')
p.add_argument('--approach',type=int,default=0,help='Number of dolly-in frames preceding the straight-on view')
p.add_argument('--preview',action='store_true')
p.add_argument('--frames',nargs='+',type=int,help='Frame numbers for cutaway.py')
p.add_argument('--save',action='store_true')
a=p.parse_args(sys.argv[sys.argv.index('--')+1:])
a.out.mkdir(exist_ok=True,parents=True)
if not bpy.app.background:raise RuntimeError('Run in a clean background Blender process only')
bpy.ops.wm.read_factory_settings(use_empty=True)
s=bpy.context.scene
sin,cos,pi,rad=math.sin,math.cos,math.pi,math.radians
rng=random.Random(506)
s.render.engine='CYCLES'
s.render.threads_mode='FIXED'
s.render.threads=7
s.cycles.samples=a.samples
s.cycles.use_denoising=True
s.cycles.use_adaptive_sampling=True
s.cycles.adaptive_threshold=.011
s.cycles.max_bounces=6
s.cycles.glossy_bounces=4
s.cycles.diffuse_bounces=3
s.cycles.transparent_max_bounces=4
s.cycles.sample_clamp_indirect=4
s.render.use_persistent_data=True
s.render.film_transparent=True
s.render.image_settings.file_format='PNG'
s.render.image_settings.color_mode='RGBA'
s.render.image_settings.color_depth='8'
s.render.image_settings.compression=18
s.render.resolution_percentage=100
s.render.resolution_x=a.size
s.render.resolution_y=round(a.size*.493)
s.view_settings.view_transform='AgX'
s.view_settings.look='AgX - Medium High Contrast'
s.view_settings.exposure=0
if a.metal:
    prefs=bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type='METAL'
    prefs.get_devices()
    for device in prefs.devices:device.use=device.type=='METAL'
    if any(d.use for d in prefs.devices):s.cycles.device='GPU'
print('Engine:',s.cycles.device,flush=True)
s.world=bpy.data.worlds.new('Daylight studio')
s.world.use_nodes=True
nodes=s.world.node_tree.nodes
bg=nodes.get('Background')
bg.inputs['Color'].default_value=(.69,.759,.9,1)
bg.inputs['Strength'].default_value=.66
env=Path(bpy.utils.resource_path('LOCAL'))/'datafiles/studiolights/world/interior.exr'
if env.exists():
    tex=nodes.new('ShaderNodeTexEnvironment')
    tex.image=bpy.data.images.load(str(env))
    s.world.node_tree.links.new(tex.outputs['Color'],bg.inputs['Color'])
    bg.inputs['Strength'].default_value=.65

def link(name,data=None,xyz=(0,0,0),parent=None,rot=(0,0,0)):
    o=bpy.data.objects.new(name,data);s.collection.objects.link(o)
    o.parent=parent;o.location=xyz;o.rotation_euler=tuple(rad(v) for v in rot)
    return o

def aim(o,target):
    o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
    return o

def area(name,pos,power,width,height,c,tar=(0,0,1.4)):
    data=bpy.data.lights.new(name,'AREA')
    data.energy=power;data.shape='RECTANGLE';data.size=width;data.size_y=height;data.color=c
    return aim(link(name,data,pos),tar)

def mat(n,color,m=0,r=.46,bump=0,grain=80,variation=.07,wood=False,coat=0):
    mt=bpy.data.materials.new(n);mt.use_nodes=True
    ns=mt.node_tree.nodes;add=ns.new;conn=mt.node_tree.links.new
    bs=ns.get('Principled BSDF')
    bs.inputs['Base Color'].default_value=(*color,1)
    bs.inputs['Metallic'].default_value=m;bs.inputs['Roughness'].default_value=r
    bs.inputs['Coat Weight'].default_value=coat;bs.inputs['Coat Roughness'].default_value=.36
    if bump or wood:
        coords=add('ShaderNodeTexCoord')
        scale=add('ShaderNodeVectorMath');scale.operation='MULTIPLY'
        scale.inputs[1].default_value=(.68,13,32) if wood else (1,1,1)
        conn(coords.outputs['Object'],scale.inputs[0])
        noise=add('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=grain
        noise.inputs['Detail'].default_value=4.8 if wood else 2.4
        noise.inputs['Roughness'].default_value=.65
        noise.inputs['Distortion'].default_value=.36 if wood else .12
        conn(scale.outputs[0],noise.inputs['Vector'])
        tint=add('ShaderNodeValToRGB')
        tint.color_ramp.elements[0].position=.23
        tint.color_ramp.elements[1].position=.77
        tint.color_ramp.elements[0].color=(*(v*(1-variation) for v in color),1)
        tint.color_ramp.elements[1].color=(*(v*(1+variation) for v in color),1)
        conn(noise.outputs['Fac'],tint.inputs[0]);conn(tint.outputs[0],bs.inputs['Base Color'])
        relief=add('ShaderNodeBump');relief.inputs['Strength'].default_value=.18 if wood else .13
        relief.inputs['Distance'].default_value=bump
        conn(noise.outputs['Fac'],relief.inputs['Height']);conn(relief.outputs['Normal'],bs.inputs['Normal'])
    return mt

def mesh(n,verts,faces,mt,xyz,parent=None,bevel=0,rot=(0,0,0),segments=4):
    data=bpy.data.meshes.new(n);data.from_pydata(verts,[],faces);data.update()
    data.materials.append(mt)
    o=link(n,data,xyz,parent,rot)
    if bevel:
        mod=o.modifiers.new('Folded edge','BEVEL');mod.segments=segments;mod.width=bevel;mod.harden_normals=True
        nrm=o.modifiers.new('Highlights','WEIGHTED_NORMAL');nrm.keep_sharp=True
    return o

def box(n,x,y,z,w,d,h,mt,parent=None,bev=.012,rot=(0,0,0)):
    vs=[(i*w/2,j*d/2,k*h/2) for k in (-1,1) for j in (-1,1) for i in (-1,1)]
    faces=[(0,2,3,1),(4,5,7,6),(0,1,5,4),(1,3,7,5),(3,2,6,7),(2,0,4,6)]
    return mesh(n,vs,faces,mt,(x,y,z),parent,bev,rot,6)

def leaf(n,x,y,z,w,d,h,mt,parent,r=.047):
    outline=[]
    for sx,sz,start in [(1,1,0),(-1,1,1),(-1,-1,2),(1,-1,3)]:
        for j in range(10):
            t=pi*(start+j/9)/2
            outline.append((sx*(w/2-r)+cos(t)*r,sz*(h/2-r)+sin(t)*r))
    vs=[(u,s*d/2,v) for s in (-1,1) for u,v in outline]
    count=len(outline)
    faces=[tuple(range(count)),tuple(reversed(range(count,2*count)))]+[
      (i,i+count,(i+1)%count+count,(i+1)%count) for i in range(count)]
    return mesh(n,vs,faces,mt,(x,y,z),parent,min(.003,d*.35),segments=2)

def torus(name,parent,xyz,r,thick,m,rot=(0,0,0)):
    bpy.ops.mesh.primitive_torus_add(major_segments=68,minor_segments=12,major_radius=r,minor_radius=thick)
    o=bpy.context.object;o.name=name;o.parent=parent;o.location=xyz
    o.rotation_euler=tuple(rad(v) for v in rot);o.data.materials.append(m)
    for f in o.data.polygons:f.use_smooth=True
    return o

def bolt(name,parent,xyz,r,d,mt,rot=(90,0,0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=40,radius=r,depth=d)
    o=bpy.context.object;o.name=name;o.parent=parent;o.location=xyz
    o.rotation_euler=tuple(rad(v) for v in rot);o.data.materials.append(mt)
    b=o.modifiers.new('Rounded head','BEVEL');b.width=min(.006,d*.38);b.segments=3;b.harden_normals=True
    return o

def ink(text,x,y,z,h,mt,parent):
    cu=bpy.data.curves.new('Letterpress','FONT')
    cu.body=text;cu.align_x='CENTER';cu.align_y='CENTER';cu.size=h;cu.extrude=.0009
    cu.materials.append(mt)
    return link(text,cu,(x,y,z),parent,(90,0,0))

maple=mat('Oiled white oak',(.337,.18,.072),.025,.395,.004,3,.35,True,.09)
end=mat('End grain',(.33,.165,.069),.02,.4,.004,4,.23,True)
slot=mat('Recess',(.044,.023,.012),0,.58)
mount=mat('Bottle green cloth binding',(.022,.048,.038),.04,.51,.003,90)
felt=mat('Baize',(.092,.164,.112),0,.78,.009,87)
brass=mat('Brushed nickel',(.73,.64,.46),.95,.207,.00052,242,coat=.12)
steel=mat('Dulled steel',(.40,.38,.30),.87,.32)
paper=mat('Linen inserts',(.77,.73,.64),0,.64,.002,190,.09)
printColor=mat('Ivory screenprint',(.931,.864,.683),0,.53)
blank=mat('Paper edges',(.535,.476,.355),0,.67,.001,186,.1)
stock=mat('Ivory cotton paper',(.92,.842,.694),0,.74,.006,198,.08)
inkPlate=mat('Warm black',(.017,.027,.023),0,.48)
shade=mat('Spacer',(.006,.009,.006),0,.5)
root=link('Scorer')
stand=link('Pitched stand',None,(0,-.265,0),root,(-11,0,0))
ground=box('Contact shadow catcher',0,0,-.06,92,92,.12,felt,bev=0)
ground.is_shadow_catcher=True
box('Base',0,.018,.133,5.986,1.115,.245,maple,root,.061)
box('Toe shadow line',0,.06,.034,5.88,1.02,.046,slot,root,.019)
box('Back support',0,.26,1.36,5.67,.12,2.29,end,root,.03,(4,0,0))
box('Stained panel',0,.035,1.368,5.82,.19,2.318,maple,stand,.055)
box('Cloth base',0,-.094,1.56,5.644,.08,1.927,mount,stand,.04)
box('Top rail',0,.011,2.489,5.88,.258,.132,maple,stand,.046)
box('Bottom name rail',0,-.116,.405,5.86,.352,.447,maple,stand,.042)
box('Lower trim',0,-.112,.178,5.95,.38,.061,end,stand,.019)
for sx in [-1,1]:
    box('End pin',sx*2.864,-.044,1.529,.095,.268,1.87,maple,stand,.024)
    box('Cork foot',sx*2.53,.026,.017,.529,.948,.036,mount,root,.014)
    box('Name slot',sx*1.404,-.293,.415,2.561,.022,.335,slot,stand,.014)
    leaf('Team card',sx*1.404,-.307,.421,2.523,.013,.289,paper,stand,.018)
    box('Name retainer',sx*1.404,-.327,.282,2.565,.033,.04,brass,stand,.008)
    for dx in [-1,1]:
        bolt('Rail rivet',stand,(sx*1.404+dx*1.334,-.305,.424),.023,.016,steel)
box('Centre divider',0,-.141,1.547,.121,.177,1.89,maple,stand,.03)
for h in [1.449,1.707]:
    bolt('Pin',stand,(0,-.247,h),.034,.026,brass)
    box('Slot',0,-.2606,h,.044,.001,.006,slot,stand,.0003,(0,-17,0))

def corners(x,y,z,w,h):
    return [stand.matrix_world@Vector((x+i*w/2,y,z+j*h/2)) for i,j in [(-1,1),(1,1),(1,-1),(-1,-1)]]
leaves=[-2.072,-.739,.739,2.072]
for i,x in enumerate(leaves):
    color=stock
    for f in range(9):
        leaf('Index stack',x+rng.uniform(-.003,.003),-.144-f*.012,1.57+rng.uniform(-.004,.004),1.268,.0118,1.776,blank if f%2==0 else color,stand)
    leaf('Live leaf',x,-.255,1.571,1.274,.020,1.778,color,stand)
    for sign in [-1,1]:
        hx=x+sign*.351
        bolt('Perforation',stand,(hx,-.268,2.328),.047,.004,shade)
        torus('Eyelet',stand,(hx,-.272,2.328),.046,.005,steel,(90,0,0))
        torus('Binding wire',stand,(hx,-.074,2.432),.226,.017,brass,(0,90,0))
    if a.preview:ink('2013'[i],x,-.269,1.48,2.04,inkPlate,stand)
if a.preview:
    for sign in [-1,1]:ink('PINE' if sign==-1 else 'EMBER',sign*1.402,-.318,.414,.216,mount,stand)
for x in [-2.874,0,2.874]:
    for h in [.772,2.348]:
        bolt('Shoulder',stand,(x,-.185 if x else -.237,h),.019,.012,brass)
cam=link('75 mm',bpy.data.cameras.new('75 mm'),(1.80,-16.78,5.82))
cam.data.lens=75
cam.data.sensor_fit='HORIZONTAL'
s.camera=cam
aim(cam,(0,-.04,1.22))
area('Soft side window',(-4.6,-.9,4.211),438,3.75,4.8,(1,.917,.80))
area('Sky bounce',(.75,-4.25,5.86),142,5,4.58,(.94,.965,1))
area('Warm floor return',(4.7,-1.26,1.32),58,3.15,1.56,(1,.817,.64))
sun=bpy.data.lights.new('Late sun','SUN')
sun.angle=rad(5.9);sun.energy=3.26;sun.color=(1,.835,.61)
aim(link('Late sun',sun,(-5.9,3.2,5.5)),(0,0,0))

def proj(points):
    data=[project(s,cam,pt) for pt in points]
    return [[round(u,7),round(1-v,7)] for u,v,_ in data]

if __name__=='__main__' and a.save:bpy.ops.wm.save_as_mainfile(filepath=str(a.out/'scorer.blend'))
views=([0]*a.approach if a.approach else a.yaw)
for i,yaw in enumerate(views if __name__=='__main__' else []):
    if a.approach:
        # The camera closes the last three feet of the move, slowing at the desk.
        t=i/a.approach
        v=(1-t)**2*(1+.58*t)
        cam.location=(1.8-4.99*v,-16.78-2.55*v+.47*sin(pi*v),5.82+2.11*v)
        aim(cam,(.16*v,-.04,1.22+.06*v))
    root.rotation_euler.z=rad(yaw)
    bpy.context.view_layer.update()
    # Homogeneous coordinates keep the moving paper on the binding from every angle.
    projection=cam.calc_matrix_camera(bpy.context.evaluated_depsgraph_get(),x=s.render.resolution_x,y=s.render.resolution_y)
    clip=projection@cam.matrix_world.inverted()@stand.matrix_world
    meta={'clip':[round(q,8) for row in clip for q in row],'angle':yaw,'ratio':s.render.resolution_x/s.render.resolution_y,
          'leaves':[proj(corners(x,-.268,1.571,1.274,1.778)) for x in leaves],
          'names':[proj(corners(sx*1.404,-.316,.42,2.499,.26)) for sx in (-1,1)]}
    f=a.out/(a.name+'-%02d'%i)
    f.with_suffix('.json').write_text(json.dumps(meta))
    s.render.filepath=str(f.with_suffix('.png'))
    bpy.ops.render.render(write_still=True)
    print('Rendered',f,flush=True)
