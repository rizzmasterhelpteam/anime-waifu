"""Restore VRM 1 metadata after Blender's standard glTF export.

All node and facial-target references are remapped by stable names, never by
assuming Blender preserved array order. Refuse an incomplete rig or face export.
"""
import argparse,copy,json
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation
from style_crimson_lolita_vrm import parse_vrm,pack_vrm
from repair_meshes import matrix


def apply_soft_toon(material, shade, shift, ramp):
    extensions=material.setdefault('extensions',{})
    toon=extensions.setdefault('VRMC_materials_mtoon',{'specVersion':'1.0'})
    toon.update(
        shadeColorFactor=shade,shadingShiftFactor=shift,shadingToonyFactor=ramp,
        giEqualizationFactor=.9,outlineWidthMode='none',outlineWidthFactor=0,
        parametricRimColorFactor=[.05,.05,.05],parametricRimFresnelPowerFactor=100,
        parametricRimLiftFactor=.1,rimLightingMixFactor=1,
    )
    texture=material['pbrMetallicRoughness'].get('baseColorTexture')
    if texture is not None:
        toon['shadeMultiplyTexture']=copy.deepcopy(texture)


def pack(template,stage,output):
    old,oldbinary,_=parse_vrm(template.read_bytes());g,b,extra=parse_vrm(stage.read_bytes())
    b=bytearray(b)
    materials={m['name']:m for m in old['materials']}
    texturemap={};imagemap={};samplermap={}
    def import_texture(index):
        if index in texturemap:return texturemap[index]
        tex=copy.deepcopy(old['textures'][index]);image=tex['source']
        if image not in imagemap:
            imageobj=copy.deepcopy(old['images'][image]);view=old['bufferViews'][imageobj['bufferView']];data=oldbinary[view.get('byteOffset',0):view.get('byteOffset',0)+view['byteLength']]
            b.extend(b'\0'*(-len(b)%4));offset=len(b);b.extend(data)
            imageobj['bufferView']=len(g['bufferViews']);g['bufferViews'].append({'buffer':0,'byteOffset':offset,'byteLength':len(data)})
            imagemap[image]=len(g['images']);g['images'].append(imageobj)
        tex['source']=imagemap[image]
        if 'sampler'in tex:
            sampler=tex['sampler']
            if sampler not in samplermap:samplermap[sampler]=len(g.setdefault('samplers',[]));g['samplers'].append(copy.deepcopy(old['samplers'][sampler]))
            tex['sampler']=samplermap[sampler]
        texturemap[index]=len(g['textures']);g['textures'].append(tex);return texturemap[index]
    def texture_references(obj):
        if not isinstance(obj,dict):return
        for key,value in obj.items():
            if isinstance(value,dict):
                if key.lower().endswith('texture') and 'index'in value:value['index']=import_texture(value['index'])
                else:texture_references(value)
    for material in g['materials']:
        reference=materials.get(material.get('name'))
        if reference:
            # Blender's glTF AO/vertex-color graph export can drop untextured
            # constant factors. Restore those exact authored albedos by name.
            before=reference.get('pbrMetallicRoughness',{})
            material.setdefault('pbrMetallicRoughness',{})['baseColorFactor']=before.get('baseColorFactor',[1,1,1,1])
            if not material.get('name','').startswith('DesignB_'):
                restored=copy.deepcopy(reference)
                # Original face normal maps are constant neutral normals. Remove
                # their redundant tangent-space requirement without changing detail.
                restored.pop('normalTexture',None)
                restored.get('extensions',{}).pop('KHR_materials_unlit',None)
                if 'Face_00_SKIN' in restored['name']:
                    restored['pbrMetallicRoughness']['baseColorFactor']=[1,.89,.845,1]
                    apply_soft_toon(restored,[.82,.61,.63],-.13,.35)
                elif 'Body_00_SKIN' in restored['name']:
                    restored['pbrMetallicRoughness']['baseColorFactor']=[1,.85,.79,1]
                    apply_soft_toon(restored,[.82,.63,.62],-.10,.35)
                texture_references(restored)
                material.clear();material.update(restored)
            elif material['name']=='DesignB_BurgundyHair':
                apply_soft_toon(material,[.51,.34,.43],-.21,.57)
                material['extensions']['VRMC_materials_mtoon'].update(
                    parametricRimColorFactor=[.094,.035,.059],
                    parametricRimFresnelPowerFactor=6,
                    rimLightingMixFactor=.82,
                )
    byname={n.get('name'):i for i,n in enumerate(g['nodes']) if n.get('name')}
    # Blender normalizes edit-bone scales and can move connected eyes/fingers by
    # millimeters. Restore the exact reference bind rig and rebuild inverse binds,
    # preserving the baked rest geometry and the existing authored motion contract.
    def world_matrices(document):
        parents={c:i for i,n in enumerate(document['nodes']) for c in n.get('children',[])};cache={}
        def world(i):
            if i not in cache:
                n=document['nodes'][i];local=np.array(n['matrix']).reshape(4,4).T if 'matrix'in n else matrix(n)
                cache[i]=(world(parents[i]) if i in parents else np.eye(4))@local
            return cache[i]
        for i in range(len(document['nodes'])):world(i)
        return parents,cache
    _,oldworld=world_matrices(old);parents,stageworld=world_matrices(g)
    targets={old['nodes'][i].get('name'):wm for i,wm in oldworld.items() if 'mesh'not in old['nodes'][i]}
    resolved={}
    def restore(i):
        if i in resolved:return resolved[i]
        n=g['nodes'][i];parent=restore(parents[i]) if i in parents else np.eye(4)
        if n.get('name') in targets:
            target=targets[n['name']];local=np.linalg.inv(parent)@target
            scales=np.linalg.norm(local[:3,:3],axis=0);rotation=local[:3,:3]/scales[None,:]
            n.pop('matrix',None);n['translation']=local[:3,3].tolist();n['rotation']=Rotation.from_matrix(rotation).as_quat().tolist();n['scale']=scales.tolist()
            resolved[i]=target
        else:
            local=np.array(n['matrix']).reshape(4,4).T if 'matrix'in n else matrix(n);resolved[i]=parent@local
        return resolved[i]
    for i in range(len(g['nodes'])):restore(i)
    for skinindex,skin in enumerate(g['skins']):
        meshnode=next(i for i,n in enumerate(g['nodes']) if n.get('skin')==skinindex)
        matrices=np.array([(np.linalg.inv(resolved[joint])@resolved[meshnode]).T.flatten() for joint in skin['joints']],dtype='<f4')
        accessor=g['accessors'][skin['inverseBindMatrices']];view=g['bufferViews'][accessor['bufferView']]
        offset=view.get('byteOffset',0)+accessor.get('byteOffset',0);b[offset:offset+matrices.nbytes]=matrices.tobytes()
    # Root skinned meshes explicitly, avoiding ambiguous inherited transforms.
    meshroots={i for i,n in enumerate(g['nodes']) if 'skin'in n and 'mesh'in n}
    for n in g['nodes']:
        if 'children'in n:n['children']=[i for i in n['children'] if i not in meshroots]
    for i in meshroots:
        n=g['nodes'][i];n.pop('translation',None);n.pop('rotation',None);n.pop('scale',None);n['matrix']=resolved[i].T.flatten().tolist()
    for scene in g['scenes']:scene['nodes']=list(dict.fromkeys(scene['nodes']+sorted(meshroots)))
    def node(index):
        name=old['nodes'][index].get('name');assert name in byname,f'Blender dropped required node {name}'
        return byname[name]
    vrm=copy.deepcopy(old['extensions']['VRMC_vrm'])
    vrm['meta'].pop('thumbnailImage',None)
    for bone in vrm['humanoid']['humanBones'].values():bone['node']=node(bone['node'])
    for pool in vrm['expressions'].values():
        for expr in pool.values():
            for bind in expr.get('morphTargetBinds',[]):
                oldnode=bind['node'];newnode=node(oldnode)
                before=old['meshes'][old['nodes'][oldnode]['mesh']]['extras']['targetNames']
                after=g['meshes'][g['nodes'][newnode]['mesh']]['extras']['targetNames']
                name=before[bind['index']];assert name in after,f'Blender dropped face shape {name}'
                bind['node']=newnode;bind['index']=after.index(name)
    annotations=[]
    for item in vrm.get('firstPerson',{}).get('meshAnnotations',[]):
        name=old['nodes'][item['node']].get('name')
        if name in byname and 'mesh' in g['nodes'][byname[name]]:annotations.append({**item,'node':byname[name]})
    if 'firstPerson'in vrm:vrm['firstPerson']['meshAnnotations']=annotations
    springs=copy.deepcopy(old['extensions']['VRMC_springBone'])
    for collider in springs['colliders']:collider['node']=node(collider['node'])
    for spring in springs['springs']:
        if 'center'in spring:spring['center']=node(spring['center'])
        for joint in spring['joints']:joint['node']=node(joint['node'])
    extras=copy.deepcopy(old['asset'].get('extras',{}))
    for record in extras['secondaryMotion']['bones']:record['node']=node(record['node'])
    extras['crimsonDesignB']['authoring']='Blender 4.5.15 LTS; soft MToon and PBR export'
    g['asset']['extras']=extras;g['asset']['generator']='Crimson Detailed Anime / Blender 4.5.15 / VRM metadata-preserving packer'
    g.setdefault('extensions',{}).update(VRMC_vrm=vrm,VRMC_springBone=springs)
    used=set()
    def collect_extensions(value):
        if isinstance(value,dict):
            used.update(value.get('extensions',{}))
            for item in value.values():collect_extensions(item)
        elif isinstance(value,list):
            for item in value:collect_extensions(item)
    collect_extensions(g);g['extensionsUsed']=sorted(used)
    g['buffers'][0]['byteLength']=len(b)
    output.write_bytes(pack_vrm(g,b,extra))
    triangles=sum(g['accessors'][p['indices']]['count']//3 for mesh in g['meshes'] for p in mesh['primitives'])
    stats={'bytes':output.stat().st_size,'triangles':triangles,'primitives':sum(len(m['primitives']) for m in g['meshes']),'bones':len(vrm['humanoid']['humanBones']),'expressions':len(vrm['expressions'].get('custom',{})),'hairSprings':len(springs['springs'])}
    print(json.dumps(stats,indent=2));return stats


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--template',type=Path,required=True);p.add_argument('--stage',type=Path,required=True);p.add_argument('--output',type=Path,required=True)
    a=p.parse_args();pack(a.template,a.stage,a.output)
