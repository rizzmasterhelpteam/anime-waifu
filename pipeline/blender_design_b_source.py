"""Create editable Design B source, bake local AO, export a standard glTF stage.

Blender background usage: blender -b --python this.py -- candidate.vrm source.blend stage.glb
The companion packer restores VRM expressions/spring metadata by stable node names.
"""
import sys,json,struct,math,random
from pathlib import Path
import bpy
from mathutils import Vector,Matrix
from mathutils.bvhtree import BVHTree

source,blendpath,stage=map(Path,sys.argv[sys.argv.index('--')+1:])
raw=source.read_bytes();doc=json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
binary=raw[28+struct.unpack_from('<I',raw,12)[0]:]
doc['extensionsRequired']=[x for x in doc.get('extensionsRequired',[]) if not x.startswith('VRMC')]
for i,image in enumerate(doc['images']):image['name']='DesignB_Image_'+str(i)
j=json.dumps(doc,separators=(',',':')).encode();j+=b' '*(-len(j)%4)
interchange=stage.with_name('design-b-import.glb')
interchange.parent.mkdir(parents=True,exist_ok=True)
interchange.write_bytes(struct.pack('<III',0x46546c67,2,28+len(j)+len(binary))+struct.pack('<II',len(j),0x4e4f534a)+j+struct.pack('<II',len(binary),0x004e4942)+binary)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(interchange),merge_vertices=False,import_shading='NORMALS')
original_materials={m['name']:m for m in doc['materials']}
for material in bpy.data.materials:
    if not any(token in material.name for token in ['Face_00_SKIN','Body_00_SKIN']):continue
    reference=original_materials[material.name];tree=material.node_tree;tree.nodes.clear()
    output=tree.nodes.new('ShaderNodeOutputMaterial');shader=tree.nodes.new('ShaderNodeBsdfPrincipled')
    shader.inputs['Base Color'].default_value=(.95,.86,.82,1);shader.inputs['Roughness'].default_value=.85
    tex=reference.get('pbrMetallicRoughness',{}).get('baseColorTexture')
    if tex:
        image=doc['textures'][tex['index']]['source'];node=tree.nodes.new('ShaderNodeTexImage');node.image=bpy.data.images['DesignB_Image_'+str(image)]
        tree.links.new(node.outputs['Color'],shader.inputs['Base Color']);tree.links.new(node.outputs['Alpha'],shader.inputs['Alpha'])
    tree.links.new(shader.outputs['BSDF'],output.inputs['Surface'])
meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
print('IMPORTED',[(o.name,len(o.data.vertices),len(o.data.shape_keys.key_blocks) if o.data.shape_keys else 0) for o in meshes],flush=True)

# Bake short-range soft contact occlusion into a lightweight vertex attribute.
# No runtime shadow map or extra texture fetch is needed for this detail.
vertices=[];faces=[]
for obj in meshes:
    offset=len(vertices);vertices.extend(obj.matrix_world@v.co for v in obj.data.vertices)
    obj.data.calc_loop_triangles();faces.extend(tuple(offset+i for i in t.vertices) for t in obj.data.loop_triangles)
bvh=BVHTree.FromPolygons(vertices,faces,all_triangles=True)
directions=[]
for i in range(12):
    z=(i+.5)/12;angle=i*math.pi*(3-math.sqrt(5));r=math.sqrt(1-z*z)
    directions.append(Vector((r*math.cos(angle),r*math.sin(angle),z)))
ao_stats={}
for obj in meshes:
    mesh=obj.data;rotation=obj.matrix_world.to_3x3();values=[]
    for v in mesh.vertices:
        p=obj.matrix_world@v.co;n=(rotation@v.normal).normalized()
        x=n.cross(Vector((0,0,1)))
        if x.length<.01:x=n.cross(Vector((0,1,0)))
        x.normalize();y=n.cross(x).normalized();blocked=0
        for direction in directions:
            ray=(x*direction.x+y*direction.y+n*direction.z).normalized()
            hit,normal,index,distance=bvh.ray_cast(p+n*.0007,ray,.045)
            if hit is not None:blocked+=1-distance/.045
        strength=.14 if obj.name in {'Face','Body'} else .30
        value=max(1-strength,1-strength*blocked/len(directions))
        values.append(value)
    attr=mesh.color_attributes.new(name='DesignB_AO',type='FLOAT_COLOR',domain='POINT')
    for vertex,item,value in zip(mesh.vertices,attr.data,values):
        if obj.name=='Face':
            # Local tint under each eye, baked into the skin surface.
            x,depth,height=obj.matrix_world@vertex.co
            front=max(0,min(1,(-depth-.016)/.031))
            cheek=math.exp(-((abs(x)-.047)/.025)**2-((height-1.098)/.018)**2)*front
            jaw=math.exp(-((height-1.065)/.022)**2)*max(0,min(1,(abs(x)-.023)/.047))
            under_nose=math.exp(-(x/.012)**2-((height-1.085)/.008)**2)*front
            light=value*(1-.10*jaw-.06*under_nose)
            item.color=(light,light*(1-.23*cheek-.03*jaw),light*(1-.16*cheek-.02*jaw),1)
        else:
            item.color=(value,value,value,1)
    mesh.color_attributes.active_color=attr
    for polygon in mesh.polygons:polygon.use_smooth=True
    ao_stats[obj.name]={'min':min(values),'mean':sum(values)/len(values)}
    print('AO',obj.name,ao_stats[obj.name],flush=True)
    # Make the AO visible in the editable Blender material and glTF exporter.
    for material in mesh.materials:
        if material is None:continue
        material.use_nodes=True;tree=material.node_tree;shader=next((n for n in tree.nodes if n.type=='BSDF_PRINCIPLED'),None)
        if not shader or tree.nodes.get('DesignB_AO'):continue
        color=tree.nodes.new('ShaderNodeVertexColor');color.name='DesignB_AO';color.layer_name='DesignB_AO'
        multiply=tree.nodes.new('ShaderNodeMixRGB');multiply.blend_type='MULTIPLY';multiply.inputs[0].default_value=1
        incoming=shader.inputs['Base Color'].links
        if incoming:tree.links.new(incoming[0].from_socket,multiply.inputs[1])
        else:multiply.inputs[1].default_value=shader.inputs['Base Color'].default_value
        tree.links.new(color.outputs['Color'],multiply.inputs[2]);tree.links.new(multiply.outputs[0],shader.inputs['Base Color'])

# Separate the authored wardrobe by material for editing; final export rejoins
# it to preserve the renderer's small draw-call budget.
wardrobe=next(o for o in meshes if 'ReferenceMatched_Wardrobe' in o.name)
wardrobe['design_b_wardrobe']=True
bpy.ops.object.select_all(action='DESELECT');wardrobe.select_set(True);bpy.context.view_layer.objects.active=wardrobe
bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.mesh.separate(type='MATERIAL');bpy.ops.object.mode_set(mode='OBJECT')
parts=[o for o in bpy.context.selected_objects if o.type=='MESH']
for obj in parts:
    obj['design_b_wardrobe']=True
    material=obj.data.materials[0];obj.name=material.name.replace('DesignB_','')+'_Editable'
    obj.data.name=obj.name+'_Mesh'

text=bpy.data.texts.new('DESIGN_B_README')
text.write('Crimson Detailed Anime editable source\nAdult character; normalized humanoid skeleton preserved.\nFace shape keys and body/finger vertex groups are retained.\nWardrobe is separated by material for editing and rejoins on export.\nUse pipeline/blender_design_b_source.py and pipeline/pack_design_b_export.py for reproducible VRM metadata restoration.\nRender previews in the actual extension renderer are authoritative for shipping.\n')
template=bpy.data.texts.new('VRM_EXPORT_TEMPLATE.json');template.write(json.dumps(doc,separators=(',',':')))
bpy.context.scene['design_b_ao_statistics']=json.dumps(ao_stats)
bpy.context.scene['design_b_source_vrm']=str(source)
bpy.context.scene.render.engine='CYCLES';bpy.context.scene.cycles.samples=32
bpy.context.scene.world=bpy.data.worlds.new('Studio World');bpy.context.scene.world.use_nodes=True
bpy.context.scene.world.node_tree.nodes['Background'].inputs[0].default_value=(.3,.3,.3,1)
for name,location,power,size in [('Key',(2,-3,4),500,4),('Fill',(-2,-1,2),200,3),('Rim',(0,2,3),350,3)]:
    data=bpy.data.lights.new(name,'AREA');data.energy=power;data.shape='DISK';data.size=size
    obj=bpy.data.objects.new(name,data);bpy.context.collection.objects.link(obj);obj.location=location
    obj.rotation_euler=(Vector((0,0,.8))-obj.location).to_track_quat('-Z','Y').to_euler()
# Store a useful solid/material authoring viewport, without altering the rest rig.
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            area.spaces.active.region_3d.view_distance=2.2;area.spaces.active.region_3d.view_location=Vector((0,0,.75))
            area.spaces.active.shading.type='MATERIAL'
for image in bpy.data.images:
    if image.packed_file is None and image.source=='FILE':
        try:image.pack()
        except RuntimeError:pass
blendpath.parent.mkdir(parents=True,exist_ok=True);bpy.ops.wm.save_as_mainfile(filepath=str(blendpath))

bpy.ops.object.select_all(action='DESELECT')
for obj in parts:obj.select_set(True)
bpy.context.view_layer.objects.active=parts[0];bpy.ops.object.join()
parts[0].name='ReferenceMatched_Wardrobe'
props=bpy.ops.export_scene.gltf.get_rna_type().properties
kwargs={'filepath':str(stage),'export_format':'GLB','export_yup':True,'export_skins':True,'export_morph':True,'export_animations':False,'export_extras':True,'export_cameras':False,'export_lights':False}
if 'export_def_bones' in props:kwargs['export_def_bones']=False
if 'export_vertex_color' in props:kwargs['export_vertex_color']='ACTIVE'
if 'export_all_vertex_colors' in props:kwargs['export_all_vertex_colors']=True
bpy.ops.export_scene.gltf(**kwargs)
print('DESIGN_B_SOURCE_SAVED',str(blendpath),flush=True)
print('DESIGN_B_GLTF_STAGE',str(stage),flush=True)
