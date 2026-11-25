"""Incremental Crimson tailoring; input is an explicit pre-pass backup, never a reset."""
import argparse
from pathlib import Path
import numpy as np
from scipy.interpolate import PchipInterpolator
from style_crimson_lolita_vrm import parse_vrm, pack_vrm, get_accessor_np, set_accessor_np, append_accessor


def normals(v, triangles):
    n = np.zeros_like(v)
    faces = np.cross(v[triangles[:, 1]]-v[triangles[:, 0]], v[triangles[:, 2]]-v[triangles[:, 0]])
    for axis in range(3): np.add.at(n, triangles[:, axis], faces)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def refine(source, output):
    g, b, extra = parse_vrm(source.read_bytes())
    assert not g['asset'].get('extras', {}).get('crimsonStage2'), 'Use the original pre-pass backup'
    slices = [bytearray(b[v.get('byteOffset', 0):v.get('byteOffset', 0)+v['byteLength']]) for v in g['bufferViews']]
    done = set()
    for mesh in g['meshes']:
        if mesh.get('name') not in ['ReferenceMatched_Wardrobe', 'Repair_ContinuousTorso']:
            continue
        for p in mesh['primitives']:
            mat = g['materials'][p['material']]['name']
            if mat not in ['Match_Burgundy', 'Match_Waistcoat', 'Match_AntiqueGold', 'Match_Lapel', 'Repair_ContinuousSkin']:
                continue
            a = p['attributes']
            if a['POSITION'] in done: continue
            done.add(a['POSITION'])
            v = get_accessor_np(g, slices, a['POSITION']).copy()
            y = v[:, 1]
            # Small coordinated lattice: shaped waist and softly flared coat tails.
            waist = np.exp(-((y-.79)/.065)**2)
            hem = np.clip((.68-y)/.235, 0, 1)
            mask = (abs(v[:, 0]) < .18) & (y > .44) & (y < 1.03)
            v[mask, 0] *= (1-.035*waist+.085*hem**2)[mask]
            v[mask, 2] = .015 + (v[mask, 2]-.015)*(1-.025*waist+.035*hem**2)[mask]
            set_accessor_np(g, slices, a['POSITION'], v)
            tri = get_accessor_np(g, slices, p['indices']).reshape(-1, 3)
            set_accessor_np(g, slices, a['NORMAL'], normals(v, tri))

    # Smooth the original boot cross sections, keeping the original sole/heel.
    p = g['meshes'][5]['primitives'][6]
    a = p['attributes']; old = get_accessor_np(g, slices, a['POSITION'])
    oldtri = get_accessor_np(g, slices, p['indices']).reshape(-1, 3)
    oldj = get_accessor_np(g, slices, a['JOINTS_0']); oldw = get_accessor_np(g, slices, a['WEIGHTS_0'])
    verts, joints, weights, tris = [], [], [], []
    for side in range(2):
        start = side*225
        rings = old[start:start+216].reshape(9, 24, 3)
        ys = rings[:, 0, 1]; levels = np.linspace(ys[0], ys[-1], 25)
        smooth = PchipInterpolator(ys, rings, axis=0)(levels)
        base = len(verts)
        foot, calf = (183, 175) if side == 0 else (226, 218)
        for level, ring in zip(levels, smooth):
            t = np.clip((level-.085)/.105, 0, 1); t = t*t*(3-2*t)
            for v in ring:
                verts.append(v); joints.append([foot, calf, 0, 0]); weights.append([1-t, t, 0, 0])
        for row in range(24):
            for col in range(24):
                i=base+row*24+col; j=base+row*24+(col+1)%24
                tris.extend([[i,i+24,j],[j,i+24,j+24]])
        # Remap the existing bottom closure and heel without rebuilding their silhouette.
        tailbase = len(verts)
        verts.extend(old[start+216:start+225]); joints.extend(oldj[start+216:start+225]); weights.extend(oldw[start+216:start+225])
        for t in oldtri:
            if np.all((t >= start) & (t < start+225)) and np.any(t >= start+216):
                tris.append([base+int(k-start) if k < start+216 else tailbase+int(k-start-216) for k in t])
    v=np.array(verts,np.float32); tri=np.array(tris,np.uint32)
    for key,arr,ct,typ in [('POSITION',v,5126,'VEC3'),('NORMAL',normals(v,tri).astype(np.float32),5126,'VEC3'),('JOINTS_0',np.array(joints,np.uint16),5123,'VEC4'),('WEIGHTS_0',np.array(weights,np.float32),5126,'VEC4')]:
        a[key]=append_accessor(g,slices,arr,ct,typ,34962)
    p['indices']=append_accessor(g,slices,tri.reshape(-1,1),5125,'SCALAR',34963)
    # Keep laces just above the smoothed front rather than inside the vamp.
    lace=g['meshes'][5]['primitives'][7]; la=lace['attributes']; lv=get_accessor_np(g,slices,la['POSITION']).copy()
    for i in range(len(lv)):
        rings=old[(0 if lv[i,0]>0 else 225):][:216].reshape(9,24,3)
        lv[i,2]=float(PchipInterpolator(rings[:,0,1],rings[:,:,2].max(axis=1))(lv[i,1]))+.0015
    set_accessor_np(g,slices,la['POSITION'],lv)
    lw=get_accessor_np(g,slices,la['WEIGHTS_0']).copy()
    for i in range(len(lv)):
        t=np.clip((lv[i,1]-.085)/.105,0,1);t=t*t*(3-2*t)
        lw[i]=[1-t,t,0,0]
    set_accessor_np(g,slices,la['WEIGHTS_0'],lw)
    for m in g['materials']:
        if m['name']=='Match_Burgundy':
            m['extensions']['VRMC_materials_mtoon'].update(shadingToonyFactor=.32, shadingShiftFactor=-.08)
        if m['name'] in ['Match_Boots','Match_BootLaces']:
            m['alphaMode']='OPAQUE'
    g['asset'].setdefault('extras',{})['crimsonStage2']=True
    data=bytearray()
    for view,part in zip(g['bufferViews'],slices):
        data.extend(b'\0'*(-len(data)%4));view['byteOffset']=len(data);view['byteLength']=len(part);data.extend(part)
    g['buffers'][0]['byteLength']=len(data)
    output.write_bytes(pack_vrm(g,data,extra))
    print(f'Crimson tailored, boots smoothed: {output} ({output.stat().st_size} bytes)')


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--source',type=Path,required=True);parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();refine(args.source,args.output)
