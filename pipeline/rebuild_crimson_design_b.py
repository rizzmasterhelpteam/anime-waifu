"""Crimson Detailed Anime wardrobe, hair, and face on the existing VRM rig.

Deterministic offline geometry authoring. Blender source is assembled separately
from the exact exported candidate, retaining vertex groups and face shape keys.
Run with python -B; the immutable pre-rebuild model must be supplied explicitly.
"""
import argparse
import copy
import io
import json
import math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy.interpolate import CubicSpline, PchipInterpolator
from style_crimson_lolita_vrm import parse_vrm, pack_vrm, get_accessor_np, set_accessor_np, append_accessor
from repair_meshes import matrix

TAU=math.tau


def unit(v):
    v=np.asarray(v,float);return v/max(np.linalg.norm(v),1e-9)


def normals(vertices,triangles):
    out=np.zeros_like(vertices);v=vertices
    face=np.cross(v[triangles[:,1]]-v[triangles[:,0]],v[triangles[:,2]]-v[triangles[:,0]])
    for i in range(3):np.add.at(out,triangles[:,i],face)
    return out/np.maximum(np.linalg.norm(out,axis=1,keepdims=True),1e-9)


class Sculpture:
    def __init__(self,g,s):
        self.g=g;self.s=s;self.parts={};self.parents={c:i for i,n in enumerate(g['nodes']) for c in n.get('children',[])};self.world={}
        self.skin=g['skins'][1];self.bones=g['extensions']['VRMC_vrm']['humanoid']['humanBones']
        self.j={k:self.skin['joints'].index(v['node']) for k,v in self.bones.items()}
        self.rest={k:self.wm(v['node'])[:3,3] for k,v in self.bones.items()}
        self.secondary=[];self.native_hair=[];self.cloth_bones={};self.soles={}
        body=g['meshes'][1]['primitives'][0]['attributes']
        self.body_vertices,self.body_joints,self.body_weights=(
            get_accessor_np(g,s,body[k]) for k in ('POSITION','JOINTS_0','WEIGHTS_0')
        )

    def rest_surface(self,*bone_names):
        dominant=self.body_joints[np.arange(len(self.body_vertices)),self.body_weights.argmax(axis=1)]
        return np.unique(self.body_vertices[np.isin(dominant,[self.j[name] for name in bone_names])],axis=0)

    def wm(self,i):
        if i not in self.world:self.world[i]=(self.wm(self.parents[i]) if i in self.parents else np.eye(4))@matrix(self.g['nodes'][i])
        return self.world[i]

    def bone(self,name,parent,point,group,side=0,front=0):
        parentidx=self.bones[parent]['node'];p=self.wm(parentidx)
        local=np.linalg.inv(p)@np.r_[point,1]
        idx=len(self.g['nodes']);self.g['nodes'].append({'name':name,'translation':local[:3].tolist()})
        self.g['nodes'][parentidx].setdefault('children',[]).append(idx);self.parents[idx]=parentidx
        self.skin['joints'].append(idx)
        if group=='hair':
            tip=len(self.g['nodes']);self.g['nodes'].append({'name':name+'_tip','translation':[0,-.055,0]})
            self.g['nodes'][idx]['children']=[tip];self.parents[tip]=idx
            self.native_hair.append((idx,tip))
        else:self.secondary.append({'node':idx,'group':group,'side':side,'link':0,'front':front})
        return len(self.skin['joints'])-1

    def torso(self,p):
        y=p[1];keys=['hips','spine','chest','upperChest'];ys=[self.rest[k][1] for k in keys]
        i=int(np.clip(np.searchsorted(ys,y)-1,0,2));t=float(np.clip((y-ys[i])/(ys[i+1]-ys[i]),0,1));t=t*t*(3-2*t)
        return {self.j[keys[i]]:1-t,self.j[keys[i+1]]:t}

    def cloth(self,p):
        if p[1]>=.72:return self.torso(p)
        side='left' if p[0]>=0 else 'right'
        lateral=float(np.clip(abs(p[0])/.045,0,1))
        t=np.clip((.72-p[1])/.25,0,1)*.38*lateral
        result={self.j['hips']:1-t,self.j[side+'UpperLeg']:t}
        key=(1 if p[0]>=0 else -1,1 if p[2]>=0 else -1)
        if key in self.cloth_bones:
            sway=float(np.clip((.72-p[1])/.28,0,1))*.16*lateral*float(np.clip(abs(p[2])/.035,0,1))
            result={k:v*(1-sway) for k,v in result.items()};result[self.cloth_bones[key]]=sway
        return result

    def surface(self,material,rows,cols,fn,weight,reverse=False,texcoord=None):
        vs=[];uv=[];ws=[];ts=[]
        for i in range(rows+1):
            for k in range(cols+1):
                u=k/cols;t=i/rows;p=np.asarray(fn(u,t),float)
                vs.append(p);uv.append(texcoord(u,t) if texcoord else [u,t]);ws.append(weight(p,u,t))
        for i in range(rows):
            for k in range(cols):
                a=i*(cols+1)+k;b=a+1;c=a+cols+1;d=c+1
                ts.extend([[a,c,b],[b,c,d]] if not reverse else [[a,b,c],[b,d,c]])
        self.add(material,vs,ts,uv,ws)

    def add(self,mat,vs,ts,uv,ws):
        part=self.parts.setdefault(mat,{'v':[],'t':[],'uv':[],'w':[]});offset=len(part['v'])
        part['v'].extend(vs);part['t'].extend((np.array(ts)+offset).tolist());part['uv'].extend(uv);part['w'].extend(ws)

    def tube(self,mat,points,radius,weight,steps=32,sides=7,depth=None):
        points=np.asarray(points,float);curve=CubicSpline(np.linspace(0,1,len(points)),points,axis=0)
        def shape(u,t):
            p=curve(t);direction=unit(curve(t,1));ref=np.array([0,0,1.])
            if abs(np.dot(direction,ref))>.94:ref=np.array([0,1.,0])
            x=unit(np.cross(direction,ref));z=unit(np.cross(x,direction))
            r=radius(t) if callable(radius) else radius;d=(depth(t) if callable(depth) else depth) if depth is not None else r
            return p+x*math.cos(u*TAU)*r+z*math.sin(u*TAU)*d
        self.surface(mat,steps,sides,shape,lambda p,u,t:weight(p,t))

    def ellipsoid(self,mat,center,radii,weight,rows=12,cols=20):
        c=np.array(center);r=np.array(radii)
        self.surface(mat,rows,cols,lambda u,t:c+r*np.array([math.sin(t*math.pi)*math.sin(u*TAU),math.cos(t*math.pi),math.sin(t*math.pi)*math.cos(u*TAU)]),lambda p,u,t:weight)

    def primitive(self,mat):
        p=self.parts[mat];v=np.asarray(p['v'],np.float32);tri=np.asarray(p['t'],np.uint32)
        # Remove degenerate pole faces and exact duplicates before normal generation.
        tri=tri[np.linalg.norm(np.cross(v[tri[:,1]]-v[tri[:,0]],v[tri[:,2]]-v[tri[:,0]]),axis=1)>1e-12]
        j=np.zeros((len(v),4),np.uint16);w=np.zeros((len(v),4),np.float32)
        for i,weights in enumerate(p['w']):
            items=sorted(weights.items(),key=lambda item:-item[1])[:4];total=sum(x[1] for x in items)
            for k,(bone,value) in enumerate(items):j[i,k]=bone;w[i,k]=value/max(total,1e-9)
        attrs={}
        for key,arr,typ,ct in [('POSITION',v,'VEC3',5126),('NORMAL',normals(v,tri).astype(np.float32),'VEC3',5126),('TEXCOORD_0',np.array(p['uv'],np.float32),'VEC2',5126),('JOINTS_0',j,'VEC4',5123),('WEIGHTS_0',w,'VEC4',5126)]:
            attrs[key]=append_accessor(self.g,self.s,arr,ct,typ,34962)
        return {'attributes':attrs,'indices':append_accessor(self.g,self.s,tri.reshape(-1,1),5125,'SCALAR',34963),'material':mat,'mode':4}


def embed_image(g,s,name,image):
    bio=io.BytesIO();image.save(bio,format='PNG',optimize=True)
    idx=len(g['bufferViews']);g['bufferViews'].append({'buffer':0,'byteOffset':0,'byteLength':len(bio.getvalue())});s.append(bytearray(bio.getvalue()))
    image_index=len(g['images']);g['images'].append({'name':name,'bufferView':idx,'mimeType':'image/png'})
    tex=len(g['textures']);g['textures'].append({'source':image_index});return tex


def embroidery(image):
    """Gold thread follows the coat panels and the visible wrap of each cuff."""
    draw=ImageDraw.Draw(image)
    size=image.width
    def point(x,y):
        return round(x*size),round(y*size)
    def sprig(x,y,length,width,repeat):
        def stem(t):
            return x+width*.31*math.sin(math.pi*t*1.8),y+length*t
        draw.line([point(*stem(t)) for t in np.linspace(0,1,32)],fill=(188,133,63),width=2)
        for i,t in enumerate(np.linspace(.12,.88,repeat)):
            sx,sy=stem(t)
            for side in [-1,1]:
                end=(sx+side*width*(1-.38*t),sy+.013)
                draw.polygon([point(sx,sy),point(sx+side*width*.57,sy+.002),point(*end),
                              point(sx+side*width*.38,sy+.014)], fill=(204+i%3*9,151+i%3*8,76+i%3*7))
            if i%3==1:
                for a in np.linspace(0,TAU,5,endpoint=False):
                    px,py=point(sx+.006*math.cos(a),sy+.004*math.sin(a))
                    draw.ellipse((px-2,py-2,px+2,py+2),fill=(236,186,106))
    for side in [.028,.972]:
        sprig(side,.023,.181,.017,9)
    for side in [.057,.943]:
        sprig(side,.024,.103,.010,5)
    for x in np.linspace(.055,.945,12):
        sprig(x,.752,.019,.024,3)
    return image


def texture(g,s,name,kind):
    n=1024 if kind=='cloth' else 512
    yy,xx=np.mgrid[:n,:n];rng=np.random.default_rng(42)
    if kind=='hair':
        u=xx/n;v=yy/n
        track=u+.022*np.sin(v*TAU)+.012*np.sin(v*TAU*2)
        highlight=np.exp(-((v-.32-.075*np.sin(u*TAU))/.17)**2)
        glint=np.exp(-((v-.33-.07*np.sin(track*TAU))/.052)**2)
        strands=sum(np.sin(track*f*TAU) for f in [19,29,53])/3
        rgb=np.array([62,23,40])+highlight[...,None]*[44,22,32]+glint[...,None]*[28,16,24]
        rgb+=strands[...,None]*(12+11*glint[...,None])*[1,.57,.72]
    else:
        grain=rng.normal(0,1,(n,n))+.85*np.cos(xx*2.1)*np.sin(yy*2.1)
        velvet=2.5*np.sin(yy*.019)+2*np.cos(xx*.029)*np.sin(yy*.012)
        rgb=np.array([141,51,72])+(grain+velvet)[...,None]*[1.7,.9,1.1]
    image=Image.fromarray(np.clip(rgb,0,255).astype(np.uint8),'RGB')
    if kind=='cloth':
        image=embroidery(image).quantize(colors=96,dither=Image.Dither.NONE)
    return embed_image(g,s,name,image)


def material(g,name,color,texture_index=None,metal=0,roughness=.58):
    m={'name':name,'doubleSided':True,'alphaMode':'OPAQUE','pbrMetallicRoughness':{'baseColorFactor':[*color,1],'metallicFactor':metal,'roughnessFactor':roughness}}
    if texture_index is not None:
        m['pbrMetallicRoughness']['baseColorTexture']={'index':texture_index}
    idx=len(g['materials']);g['materials'].append(m);return idx


def wardrobe(a,m):
    for side in [-1,1]:
        for front in [-1,1]:
            a.cloth_bones[(side,front)]=a.bone('DesignB_Coat_'+str(side)+'_'+str(front),'hips',[side*.09,.70,front*.045],'cloth',side,front)
    ys=np.array([.405,.50,.61,.69,.77,.82,.89,.935,.98,1.012])
    torso=a.rest_surface('spine','chest','upperChest')
    fit_heights=ys[4:8]
    side_clearance=[.018,.013,.014,.012]
    width=[
        np.quantile(abs(torso[abs(torso[:,1]-y)<.025,0]),.96)+ease
        for y,ease in zip(fit_heights,side_clearance)
    ]
    rx=PchipInterpolator(ys,[.181,.170,.145,.121,*width,.102,.084])
    rz=PchipInterpolator(ys,[.123,.113,.096,.087,.080,.081,.105,.105,.077,.049])
    gap=PchipInterpolator(ys,[.77,.70,.60,.49,.38,.38,.44,.52,.49,.36])
    def coat(u,t,offset=0):
        y=ys[0]+t*(ys[-1]-ys[0]);theta=gap(y)+(TAU-2*gap(y))*u
        side=abs(math.sin(theta))
        fold=.0035*(1-t)**2*math.cos(10*theta+2*t)
        fold+=.0018*math.exp(-((y-.77)/.05)**2)*side**4*math.cos(120*y+5*theta)
        drape=.028*(1-t)**3*abs(math.sin(theta))**1.5
        shoulder_drop=.030*side**2*np.clip((y-.936)/.076,0,1)**2
        center_z=.006-.021*np.clip((y-.938)/.074,0,1)**2
        return np.array([(rx(y)+offset+fold)*np.sin(theta),y+drape-shoulder_drop,center_z+(rz(y)+offset+fold)*np.cos(theta)])
    def coat_weight(p):
        weights=a.cloth(p)
        side='left' if p[0]>0 else 'right'
        shoulder=.30*np.clip((abs(p[0])-.055)/.038,0,1)*np.clip((p[1]-.94)/.052,0,1)
        return {**{joint:value*(1-shoulder) for joint,value in weights.items()},a.j[side+'UpperArm']:shoulder}
    fabric=lambda u,t:(u,.84+.15*t)
    a.surface(m['coat'],38,80,coat,lambda p,u,t:coat_weight(p),reverse=True,
              texcoord=lambda u,t:(u,.59*t))
    def shoulder_panel(u,t):
        edge=coat(u,1);theta=gap(ys[-1])+(TAU-2*gap(ys[-1]))*u
        neck=a.rest['neck']+[.035*np.sin(theta),.008,.035*np.cos(theta)]
        point=(1-t)*edge+t*neck
        point[1]+=.010*math.sin(t*math.pi)*(0.6+0.4*abs(math.sin(theta)))
        return point
    a.surface(m['coat'],4,80,shoulder_panel,lambda p,u,t:coat_weight(p),texcoord=fabric)
    # Thin inner shell and edge welts give the open coat real thickness.
    a.surface(m['dark'],15,40,lambda u,t:coat(u,t,-.0075),lambda p,u,t:coat_weight(p))
    for side in [0,1]:
        points=[coat(side,t,.001) for t in np.linspace(0,1,18)]
        a.tube(m['gold'],points,.00175,lambda p,t:coat_weight(p),steps=54,sides=6)
    a.tube(m['gold'],[coat(u,0,.0007) for u in np.linspace(0,1,45)],.00125,lambda p,t:a.cloth(p),steps=76,sides=6)
    # Waistcoat stays separate, with a curved V neckline and pointed lower front.
    def vest(u,t):
        th=u*TAU;front=max(0,math.cos(th));outer=abs(math.sin(th))
        bottom=.742-.023*math.exp(-((outer-.25)/.16)**2)*front**5
        top=.997-.089*front**6-.049*outer**2
        y=bottom+(top-bottom)*t
        vx=float(rx(y))-.005-.009*t**3*outer
        vz=float(rz(y))-.005-.006*t**3*outer
        z_center=.006-.021*np.clip((y-.938)/.074,0,1)**2
        return [vx*math.sin(th),y,z_center+vz*math.cos(th)]
    a.surface(m['dark'],26,64,vest,lambda p,u,t:a.torso(p),reverse=True)
    for u in [0,.5,1]:
        a.tube(m['gold'],[vest(u,t) for t in np.linspace(0,1,12)],.00075,lambda p,t:a.torso(p),steps=28,sides=5)
    a.tube(m['gold'],[vest(u,0) for u in np.linspace(0,1,41)],.0009,lambda p,t:a.torso(p),steps=40,sides=5)
    for y in [.764,.797,.830,.863]:
        for x in [-.025,.025]:
            z=float(rz(y))-.0005
            a.ellipsoid(m['gold'],[x,y,z],[.003,.003,.0018],a.torso([x,y,z]),rows=6,cols=10)
    # True folded lapels: curved, raised panels in front of the coat.
    for sign in [-1,1]:
        def lapel(u,t):
            y=.831+t*.181
            inner=np.interp(t,[0,.45,.78,1],[.034,.051,.058,.022])
            outer=np.interp(t,[0,.49,.668,.723,.805,1],[.038,.087,.102,.084,.098,.054])
            x=inner+(outer-inner)*u
            angle=math.asin(min(.97,x/float(rx(y))))
            z=.008+float(rz(y))*math.cos(angle)+.003+.007*math.sin(u*math.pi)
            return [sign*x,y,z-.014*np.clip((y-.938)/.074,0,1)**2]
        a.surface(m['coat'],20,8,lapel,lambda p,u,t:coat_weight(p),reverse=sign>0,texcoord=fabric)
        a.tube(m['gold'],[lapel(1,t) for t in np.linspace(0,1,26)],.00165,lambda p,t:coat_weight(p),steps=32,sides=5)
    # Pleated skirt, visibly independent from the coat, with a dark opaque lining.
    def skirt(u,t,inner=False):
        th=u*TAU;y=.733-.253*t
        pleat=(.0015+.009*t)*(.72*math.cos(th*15)+.28*math.cos(th*30+.48))
        xrad=.099+.052*t+pleat-(.003 if inner else 0)
        # The back pleats sit inside the coat lining even when both layers sway.
        back=max(0,-math.cos(th))
        zrad=.078+(.030-.024*back)*t+pleat-(.003 if inner else 0)
        return [xrad*math.sin(th),y,.005+zrad*math.cos(th)]
    a.surface(m['coat'],20,120,skirt,lambda p,u,t:a.cloth(p),texcoord=fabric)
    a.surface(m['dark'],8,72,lambda u,t:skirt(u,t,True),lambda p,u,t:a.cloth(p),reverse=True)
    a.tube(m['dark'],[skirt(u,1) for u in np.linspace(0,1,73)],.0018,lambda p,t:a.cloth(p),steps=108,sides=5)
    # Closed opaque fitted underlayer: the skirt lining alone is an open tube.
    a.ellipsoid(m['dark'],[0,.681,.006],[.091,.067,.067],{a.j['hips']:1},rows=8,cols=16)
    # Sleeves follow the actual arm segments, tapering into modeled cuffs.
    for side,sign in [('left',1),('right',-1)]:
        shoulder=a.rest[side+'UpperArm'];hand=a.rest[side+'Hand'];elbow=a.rest[side+'LowerArm']
        arm=a.rest_surface(side+'UpperArm',side+'LowerArm')
        stations=np.linspace(0,1,9)
        profiles=[]
        for t in stations:
            x=shoulder[0]+(hand[0]-shoulder[0])*t
            samples=arm[abs(arm[:,0]-x)<.023,1:]
            low,high=np.quantile(samples,[.04,.96],axis=0)
            center=(low+high)*.5
            clearance=.0075+.009*math.exp(-((t-.94)/.11)**2)
            radii=(high-low)*.5+clearance
            profiles.append(np.r_[center,radii])
        # Round the shoulder crown into the coat and blend toward the measured upper arm.
        profiles[0]=np.array([shoulder[1]-.006,shoulder[2]+.003,.039,.041])
        profile=PchipInterpolator(stations,profiles,axis=0)
        def sleeve(u,t):
            cy,cz,ry,rzs=profile(min(t,1));angle=u*TAU
            inset=.022*max(0,1-t/.20)**2
            x=shoulder[0]+(hand[0]-shoulder[0])*t-sign*inset
            crease=.0021*math.exp(-((t-.54)/.19)**2)*math.cos(75*t+angle)
            return [x,cy+(ry+crease)*math.cos(angle),cz+(rzs+crease)*math.sin(angle)]
        def armweight(p,u,t):
            blend=np.clip((abs(p[0])-abs(elbow[0])+.045)/.09,0,1);blend=blend*blend*(3-2*blend)
            root_blend=.76*max(0,1-t/.18)**2
            return {a.j[side+'UpperArm']:(1-blend)*(1-root_blend),a.j[side+'LowerArm']:blend*(1-root_blend),a.j['upperChest']:root_blend}
        a.surface(m['coat'],32,28,sleeve,armweight,reverse=sign>0,texcoord=lambda u,t:(u,.61+.18*t))
        center=np.array(sleeve(0,0));center[1:3]=profiles[0][:2]
        a.surface(m['coat'],1,28,lambda u,t:(1-t)*center+t*np.array(sleeve(u,0)),
                  lambda p,u,t:armweight(p,u,0),reverse=sign<0,texcoord=fabric)
        for t in [.91,.995]:
            a.tube(m['gold'],[sleeve(u,t) for u in np.linspace(0,1,30)],.0014,lambda p,v:armweight(p,0,t),steps=36,sides=6)
        # Narrow ivory shirt cuffs just visible beyond the coat.
        a.surface(m['ivory'],3,24,lambda u,t:sleeve(u,1+t*.015),lambda p,u,t:{a.j[side+'LowerArm']:1},reverse=sign>0)
    # Sculpted collar and cravat tiers; no large flat white triangle.
    a.surface(m['ivory'],6,40,lambda u,t:[(.037-.006*t)*math.sin(u*TAU),.982+.036*t,-.019+(.038-.007*t)*math.cos(u*TAU)],lambda p,u,t:a.torso(p),reverse=True)
    for layer in range(3):
        ytop=1.011-layer*.022;half=.027+layer*.005
        def frill(u,t):
            fold=math.cos((u+.06*t)*TAU*2.0)
            x=(u*2-1)*half*(.46+.66*t)+.0035*t*t
            y=ytop-t*.033-(.005+.003*fold)*t*t
            z=.071+layer*.010+.022*math.sin(t*math.pi*.69)+.008*fold*(.22+t)
            return [x,y,z]
        a.surface(m['ivory'],12,30,frill,lambda p,u,t:a.torso(p))
    a.ellipsoid(m['gold'],[0,1.007,.079],[.016,.019,.005],{a.j['upperChest']:1},rows=12,cols=20)
    a.ellipsoid(m['gem'],[0,1.007,.084],[.010,.013,.0045],{a.j['upperChest']:1},rows=12,cols=20)
    for angle in np.linspace(0,TAU,10,endpoint=False):
        petal=[.014*math.cos(angle),1.007+.016*math.sin(angle),.083]
        a.ellipsoid(m['gold'],petal,[.0028,.0032,.0016],{a.j['upperChest']:1},rows=3,cols=5)


def boots(a,m):
    levels=[0,.016,.035,.060,.085,.115,.155,.195]
    xx=PchipInterpolator(levels,[.033,.034,.032,.028,.025,.026,.030,.032])
    zz=PchipInterpolator(levels,[.083,.085,.079,.063,.043,.036,.037,.038])
    zcenter=PchipInterpolator(levels,[.008,.008,.004,-.006,-.022,-.025,-.025,-.025])
    for side,sign in [('left',1),('right',-1)]:
        cx=a.rest[side+'Foot'][0]
        samples=[]
        for y in [.003,.010,.020]:
            for th in np.linspace(0,TAU,17)[:-1]:samples.append([cx+float(xx(y))*math.sin(th),y,float(zcenter(y))+float(zz(y))*math.cos(th)])
        for phi in np.linspace(math.pi*.70,math.pi,4):
            for th in np.linspace(0,TAU,9)[:-1]:samples.append([cx+.025*math.sin(phi)*math.cos(th),.017+.017*math.cos(phi),-.052+.028*math.sin(phi)*math.sin(th)])
        leg=a.rest['hips'][1]-a.rest[side+'Foot'][1]
        a.soles[side]=[(np.array(p)-a.rest[side+'Foot']).tolist() for p in samples]
        a.soles[side]=(np.array(a.soles[side])/leg).tolist()
        def weight(p,u,t):
            v=np.clip((p[1]-.085)/.11,0,1);v=v*v*(3-2*v)
            return {a.j[side+'Foot']:1-v,a.j[side+'LowerLeg']:v}
        def shoe(u,t):
            y=.003+t*.192;th=u*TAU
            return [cx+float(xx(y))*math.sin(th),y,float(zcenter(y))+float(zz(y))*math.cos(th)]
        a.surface(m['boot'],25,36,shoe,weight,reverse=True)
        # Closed outsole and upper collar trim.
        a.surface(m['boot'],4,40,lambda u,t:np.array([cx,.002,.008])*(1-t)+np.array(shoe(u,0))*t,lambda p,u,t:{a.j[side+'Foot']:1},reverse=True)
        for y in [.018,.193]:
            a.tube(m['boot'],[shoe(u,(y-.003)/.192) for u in np.linspace(0,1,40)],.0016,lambda p,t:weight(p,0,0),steps=44,sides=5)
        # Compact block heel, gold eyelets and crossed laces.
        a.ellipsoid(m['boot'],[cx,.017,-.052],[.025,.017,.028],{a.j[side+'Foot']:1},rows=8,cols=16)
        for y in np.linspace(.075,.177,7):
            z=float(zcenter(y)+zz(y))+.002
            for x in [-.010,.010]:a.ellipsoid(m['gold'],[cx+x,y,z],[.0018,.0018,.001],weight([cx,y,z],0,0),rows=5,cols=8)
            a.tube(m['dark'],[[cx-.010,y-.004,z],[cx,y,z+.001],[cx+.010,y+.004,z]],.00095,lambda p,t:weight(p,0,0),steps=4,sides=5)
            a.tube(m['dark'],[[cx+.010,y-.004,z],[cx,y,z+.001],[cx-.010,y+.004,z]],.00095,lambda p,t:weight(p,0,0),steps=4,sides=5)


def hair_and_jewels(a,m):
    head=a.j['head'];center=np.array([0,1.15,-.027])
    def lock(points,width,weight,steps=24,variant=0):
        curve=CubicSpline(np.linspace(0,1,len(points)),points,axis=0)
        def section(u,t):
            p=curve(t);along=unit(curve(t,1))
            outward=unit([p[0],.38*(p[1]-center[1]),p[2]-center[2]])
            across=unit(np.cross(along,outward));outward=unit(np.cross(across,along))
            w=2*u-1;profile=math.sin(math.pi*t)**.72
            dome=(1-w*w)*(.0025+.0015*math.cos(w*math.pi*2))
            return p+across*w*(.0006+width*profile)+outward*dome*profile
        a.surface(m['hair'],steps,8,section,lambda p,u,t:weight(p,t),reverse=True,
                  texcoord=lambda u,t:(.29*((variant*7)%11)/11+.66*u,t*.80+.032*(variant%5)))
    # Closed crown, with a higher front hairline hidden beneath swept bangs.
    def cap(u,t):
        th=u*TAU;front=max(0,math.cos(th));maxphi=2.23-1.31*front**3;phi=.015+t*maxphi
        coverage=1-.055*t**2*(1-front**3)
        return center+np.array([coverage*.108*math.sin(phi)*math.sin(th),.131*math.cos(phi),coverage*.104*math.sin(phi)*math.cos(th)])
    a.surface(m['hair'],18,56,cap,lambda p,u,t:{head:1})
    # Layered, rounded bob locks with individually shaped inward-curled ends.
    for i,th in enumerate(np.linspace(.72,TAU-.72,23)):
        sign=1 if math.sin(th)>0 else -1;end=1.022+.033*(.5+.5*math.sin(i*1.8))
        points=[]
        for t in [0,.25,.55,.80,1]:
            phi=.29+t*1.63;theta=th+.24*(1-t)**2+.082*math.sin(t*TAU+i*.6)
            r=.108+.010*math.sin(t*math.pi)
            y=float(np.interp(t,[0,.25,.55,.80,1],[1.271,1.223,1.139,1.067,end]))
            crown_radius=math.sqrt(max(0,1-((y-center[1])/.131)**2))
            radial=max(math.sin(phi),crown_radius)
            x=math.sin(theta)*r*radial;z=center[2]+math.cos(theta)*(r-.002)*radial
            if t>.55:x+=sign*.013*math.sin((t-.55)/.45*math.pi);z+=.013*math.sin((t-.55)/.45*math.pi)
            if t==1:
                hem_curl=.008+.005*math.sin(i*2.4)
                x-=sign*hem_curl
                z+=.009+.007*math.sin(i*1.31)
            points.append([x,y,z])
        bone=a.bone('DesignB_Bob_'+str(i),'head',points[2],'hair',sign)
        def sway(p,t):
            amount=.32*max(0,(t-.32)/.68)**1.5
            return {head:1-amount,bone:amount}
        lock(points,.016+(.002 if i%3==0 else 0),sway,variant=i)
        if i%2==0:
            highlight_path=np.array(points)
            horizontal=unit([points[2][0],0,points[2][2]-center[2]])
            highlight_path+=horizontal*np.array([0,.001,.004,.005,.001])[:,None]
            highlight_path[:,0]+=.004*sign
            highlight_path[-1,1]+=.011
            lock(highlight_path,.006,sway,steps=16,variant=i+3)
    # Asymmetric swept fringe with narrower seams and face-framing tips.
    fringes=[
        [[.031,1.280,.010],[.015,1.257,.064],[-.022,1.212,.087],[-.066,1.158,.075],[-.086,1.141,.050]],
        [[.053,1.272,.016],[.048,1.246,.068],[.030,1.208,.082],[-.002,1.172,.086],[-.039,1.146,.077]],
        [[.072,1.258,.012],[.078,1.233,.059],[.081,1.196,.077],[.079,1.153,.066],[.091,1.123,.050]],
        [[-.010,1.284,-.001],[-.043,1.255,.059],[-.072,1.214,.068],[-.091,1.176,.045],[-.092,1.144,.025]],
    ]
    bridge=(np.array(fringes[0])*.57+np.array(fringes[1])*.43)
    bridge[:,2]-=.007
    bridge[:,1]-=.006
    lock(bridge,.021,lambda p,t:{head:1},steps=24,variant=2)
    for i,points in enumerate(fringes):
        path=np.array(points);path[:,1]-=.005
        lock(path,.021,lambda p,t:{head:1},variant=i+1)
        for shift in [-.012,.008]:
            detail=path.copy();detail[:,0]+=shift;detail[:,2]+=.002
            detail[-1,1]+=.008 if shift<0 else -.007
            lock(detail,.008,lambda p,t:{head:1},steps=20,variant=i+7)
    for sign in [-1,1]:
        points=np.array([[sign*.083,1.208,.045],[sign*.105,1.161,.056],[sign*.111,1.112,.054],
                         [sign*.103,1.078,.064],[sign*.084,1.070,.074],[sign*.070,1.082,.076]])
        bone=a.bone('DesignB_FaceCurl_'+str(sign),'head',points[1],'hair',sign)
        for offset in [0,.006,.011]:
            curl=points+[sign*offset,offset*.6,-offset]
            lock(curl,.009-offset*.51,lambda p,t:{head:1-.33*t,bone:.33*t},steps=24,variant=6+sign)
    # True ribbon loops and folded tails, following a restrained accessory bone.
    anchor=np.array([.096,1.228,.071]);bow=a.bone('DesignB_Ribbon','head',anchor,'bow')
    for sign in [-1,1]:
        for back in [False,True]:
            def ribbon(u,t):
                width=.003+.024*t-.009*t**5
                return anchor+np.array([sign*(.003+.037*t+.003*math.sin(u*math.pi)),.013*t+(u*2-1)*width,.006*math.sin(math.pi*u)*math.sin(math.pi*t)+.002*math.cos(3*math.pi*u)*(1-t)-(.004 if back else 0)])
            a.surface(m['ruby'],14,12,ribbon,lambda p,u,t:{bow:1},reverse=back)
    a.ellipsoid(m['ruby'],anchor+[0,0,.006],[.009,.011,.008],{bow:1},rows=9,cols=14)
    for sign in [-1,1]:
        def tail(u,t):
            c=anchor+np.array([sign*(.004+.019*t),-.060*t,.006+.004*math.sin(t*math.pi)])
            return c+np.array([(u-.5)*.015*(1-.25*t),.004*math.sin(u*math.pi)*t,0])
        a.surface(m['ruby'],14,6,tail,lambda p,u,t:{bow:1},reverse=True)
    for sign in [-1,1]:
        point=np.array([sign*.086,1.126,.065]);ear=a.bone('DesignB_Earring_'+str(sign),'head',point,'earring',sign)
        a.tube(m['gold'],[point+[.004*math.cos(t*TAU),.005*math.sin(t*TAU),0] for t in np.linspace(0,1,17)],.0009,lambda p,t:{ear:1},steps=20,sides=5)
        a.ellipsoid(m['gold'],point+[0,-.019,0],[.007,.012,.0035],{ear:1},rows=12,cols=12)
        a.ellipsoid(m['gem'],point+[0,-.018,.003],[.0045,.0085,.0025],{ear:1},rows=12,cols=12)


def facial_controls(g,s):
    face=g['meshes'][0];pr=face['primitives'][0];a=pr['attributes'];old=get_accessor_np(g,s,a['POSITION']).copy()
    def sculpt(v):
        x,y,z=v.T
        out=v.copy()
        front=np.clip((z+.005)/.035,0,1)
        jaw=np.exp(-((y-1.071)/.037)**2)*front
        cheek=np.exp(-((abs(x)-.057)/.023)**2-((y-1.105)/.024)**2)*front
        out[:,0]*=1-.094*jaw+.021*cheek
        out[:,1]+=.0039*np.exp(-((y-1.053)/.019)**2)*front
        out[:,2]+=.0021*cheek-.0012*jaw
        # A single warp keeps the eye skins, iris, lashes and animated lids aligned.
        dx=abs(x)-.038
        dy=y-1.118
        eye=np.exp(-(dx/.039)**4-(dy/.036)**4)*np.clip((z-.012)/.025,0,1)
        out[:,1]+=eye*(-.15*dy+.15*dx)
        nose=np.exp(-(x/.012)**2-((y-1.10)/.017)**2)*front
        out[:,2]+=.0034*nose
        lip=np.exp(-((y-1.075)/.014)**2)*np.clip((z-.037)/.022,0,1)
        out[:,0]+=x*.08*lip
        out[:,1]+=.0017*lip*(np.clip(abs(x)/.019,0,1)**2)*(1-.13*np.sign(x))
        return out
    new=sculpt(old)
    normal=get_accessor_np(g,s,a['NORMAL']).copy()
    delta=.0001
    basis=np.eye(3)*delta
    jac=np.stack([(sculpt(old+axis)-sculpt(old-axis))/(2*delta) for axis in basis],axis=2)
    normal=np.linalg.solve(jac.transpose(0,2,1),normal[:,:,None])[:,:,0]
    normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-9)
    set_accessor_np(g,s,a['NORMAL'],normal.astype(np.float32))
    seen=set()
    for p in face['primitives']:
        if p['attributes']['POSITION'] not in seen:
            seen.add(p['attributes']['POSITION']);set_accessor_np(g,s,p['attributes']['POSITION'],new)
        for target in p.get('targets',[]):
            idx=target.get('POSITION')
            if idx is None or idx in seen:continue
            seen.add(idx);delta=get_accessor_np(g,s,idx)
            set_accessor_np(g,s,idx,(sculpt(old+delta)-new).astype(np.float32))
    iris_material=next(m for m in g['materials'] if 'EyeIris' in m['name'])
    iris_base=iris_material['pbrMetallicRoughness']['baseColorTexture']
    image=g['images'][g['textures'][iris_base['index']]['source']]
    pixels=np.asarray(Image.open(io.BytesIO(s[image['bufferView']])).convert('RGBA')).copy()
    colors=pixels[...,:3].astype(float)/255
    colors=np.clip(colors**[1.11,1.31,1.35]*[.92,.79,.90],0,1)
    pixels[...,:3]=np.round(colors*255).astype(np.uint8)
    iris_base['index']=embed_image(g,s,'Crimson_Ruby_Irises',Image.fromarray(pixels,'RGBA'))
    iris_material['extensions']['VRMC_materials_mtoon']['shadeMultiplyTexture']=copy.deepcopy(iris_base)
    names=face['extras']['targetNames'];indices={name:i for i,name in enumerate(names)}
    # A genuine iris-only upward glance, distinct from a relaxed/closed eye.
    roll=np.zeros_like(old);iris=[]
    for p in face['primitives']:
        if any(x in g['materials'][p['material']]['name'] for x in ['EyeIris','EyeHighlight']):iris.extend(get_accessor_np(g,s,p['indices']).flatten())
    roll[np.unique(iris).astype(int),1]=.0027
    idx=append_accessor(g,s,roll.astype(np.float32),5126,'VEC3',34962);rollindex=len(names);names.append('DesignB_EyeRoll')
    for p in face['primitives']:p['targets'].append({'POSITION':idx})
    if 'weights' in face:face['weights'].append(0)
    specs={
        'neutral':{},'smile':{'MTH_Up':.54,'BRW_Fun':.14},
        'blush':{'MTH_Up':.30,'BRW_Fun':.12},'shy':{'EYE_Natural':.40,'MTH_Up':.23,'BRW_Sorrow':.15},
        'smirk':{'MTH_SkinFung_R':.40,'BRW_Fun':.27},'laugh':{'MTH_Fun':.55,'EYE_Fun':.30,'BRW_Joy':.25},
        'surprised':{'BRW_Surprised':.85,'EYE_Surprised':.65,'MTH_Small':.15},
        'confused':{'BRW_Sorrow':.60,'BRW_Surprised':.25,'MTH_Down':.20},
        'thinking':{'BRW_Sorrow':.28,'EYE_Natural':.25,'MTH_Neutral':.10},
        'mad':{'BRW_Angry':.70,'EYE_Angry':.30,'MTH_Angry':.25},
        'pout':{'MTH_Down':.60,'MTH_Small':.40,'BRW_Sorrow':.30},
        'ignore':{'BRW_Angry':.24,'EYE_Natural':.35},'eye_roll':{},
        'wink':{'MTH_Up':.35},'embarrassed':{'BRW_Sorrow':.25,'MTH_Up':.30,'EYE_Natural':.30},
        'proud':{'BRW_Fun':.40,'MTH_Up':.50,'EYE_Natural':.15},
    }
    custom=g['extensions']['VRMC_vrm']['expressions'].setdefault('custom',{})
    for name,weights in specs.items():
        binds=[{'node':228,'index':indices['Fcl_'+key],'weight':value} for key,value in weights.items()]
        if name=='eye_roll':binds.append({'node':228,'index':rollindex,'weight':1})
        custom['crimson_'+name]={'morphTargetBinds':binds,'isBinary':False,'overrideBlink':'none','overrideLookAt':'none','overrideMouth':'none'}
    return list(specs)


def compact(g,s):
    """Drop unreachable model geometry and accessors without renumbering rig nodes."""
    used=sorted({n['mesh'] for n in g['nodes'] if 'mesh' in n});remap={x:i for i,x in enumerate(used)}
    g['meshes']=[g['meshes'][i] for i in used]
    for n in g['nodes']:
        if 'mesh' in n:n['mesh']=remap[n['mesh']]
    refs=[]
    for mesh in g['meshes']:
        for p in mesh['primitives']:
            refs.extend((p['attributes'],key) for key in p['attributes'])
            if 'indices' in p:refs.append((p,'indices'))
            for target in p.get('targets',[]):refs.extend((target,key) for key in target)
    for skin in g['skins']:
        if 'inverseBindMatrices' in skin:refs.append((skin,'inverseBindMatrices'))
    for anim in g.get('animations',[]):
        for sampler in anim['samplers']:refs.extend([(sampler,'input'),(sampler,'output')])
    used=sorted({obj[key] for obj,key in refs});remap={x:i for i,x in enumerate(used)}
    g['accessors']=[g['accessors'][i] for i in used]
    for obj,key in refs:obj[key]=remap[obj[key]]
    views=sorted({a['bufferView'] for a in g['accessors']}|{i['bufferView'] for i in g['images'] if 'bufferView'in i})
    remap={x:i for i,x in enumerate(views)}
    for obj in g['accessors']+g['images']:
        if 'bufferView'in obj:obj['bufferView']=remap[obj['bufferView']]
    g['bufferViews']=[g['bufferViews'][i] for i in views];s=[s[i] for i in views]
    binary=bytearray()
    for view,part in zip(g['bufferViews'],s):
        binary.extend(b'\0'*(-len(binary)%4));view['byteOffset']=len(binary);view['byteLength']=len(part);binary.extend(part)
    g['buffers']=[{'byteLength':len(binary)}]
    return binary


def build(source,output):
    g,b,extra=parse_vrm(source.read_bytes());s=[bytearray(b[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]) for v in g['bufferViews']]
    assert not g['asset'].get('extras',{}).get('crimsonDesignB'),'Supply the immutable pre-rebuild source'
    a=Sculpture(g,s)
    m={'coat':material(g,'DesignB_BurgundyVelvet',[1,1,1],texture_index=texture(g,s,'DesignB_Velvet','cloth')),
       'dark':material(g,'DesignB_Charcoal',[.032,.023,.031],roughness=.82),
       'gold':material(g,'DesignB_AntiqueGold',[.74,.43,.13],metal=.32,roughness=.27),
       'ivory':material(g,'DesignB_Ivory',[.94,.88,.77],roughness=.79),
       'ruby':material(g,'DesignB_RubySatin',[.35,.021,.054],metal=.10,roughness=.35),
       'gem':material(g,'DesignB_CutRuby',[.43,.015,.037],metal=.23,roughness=.19),
       'boot':material(g,'DesignB_BlackLeather',[.024,.018,.025],roughness=.43),
       'hair':material(g,'DesignB_BurgundyHair',[1,1,1],texture_index=texture(g,s,'DesignB_Hair','hair'),roughness=.51)}
    wardrobe(a,m);boots(a,m);hair_and_jewels(a,m)
    # Replace the complete old wardrobe/hair meshes, retaining face/body and node IDs.
    g['meshes'][5]={'name':'Crimson_DesignB_Sculpture','primitives':[a.primitive(mat) for mat in a.parts]}
    for idx in [230,291,292]:g['nodes'][idx].pop('mesh',None);g['nodes'][idx].pop('skin',None)
    # The old body primitive included a hair backing, now replaced by the new bob.
    body=g['meshes'][1];body['primitives']=[p for p in body['primitives'] if 'HAIR' not in g['materials'][p['material']]['name']]
    # Merge identical skin material groups, and remove hidden old feet inside new boots.
    skinprims=[];rest=[]
    for p in body['primitives']:
        if 'Stocking' in g['materials'][p['material']]['name']:rest.append(p)
        else:skinprims.append(p)
    if skinprims:
        p=copy.deepcopy(skinprims[0]);inds=np.concatenate([get_accessor_np(g,s,q['indices']).flatten() for q in skinprims]).reshape(-1,3)
        v=get_accessor_np(g,s,p['attributes']['POSITION']);inds=inds[v[inds].max(axis=1)[:,1]>.19]
        p['indices']=append_accessor(g,s,inds.astype(np.uint32).reshape(-1,1),5125,'SCALAR',34963);body['primitives']=[p]+rest
    controls=facial_controls(g,s)
    # Extend the body skin with correct inverse bind matrices for the new secondary bones.
    skin=a.skin;ibm=get_accessor_np(g,s,skin['inverseBindMatrices']);oldcount=len(ibm)
    additions=[np.linalg.inv(a.wm(node)).T.flatten() for node in skin['joints'][oldcount:]]
    skin['inverseBindMatrices']=append_accessor(g,s,np.vstack([ibm,np.array(additions,np.float32)]).astype(np.float32),5126,'MAT4',34962)
    oldsecondary=g['asset'].get('extras',{}).get('secondaryMotion',{}).get('bones',[])
    g['asset'].setdefault('extras',{})['secondaryMotion']={'version':1,'bones':[x for x in oldsecondary if x['group']=='chest']+a.secondary}
    g['asset']['extras']['crimsonDesignB']={'version':2,'style':'Detailed Anime','adult':True,'expressions':controls,'sourceRigPreserved':True,'soleOffsets':a.soles}
    springs=g['extensions']['VRMC_springBone']
    headcolliders=[i for i,c in enumerate(springs.get('colliders',[])) if c['node']==a.bones['head']['node']]
    group=len(springs.setdefault('colliderGroups',[]));springs['colliderGroups'].append({'name':'DesignB_HeadCollision','colliders':headcolliders})
    springs['springs']=[{'name':'DesignB_Bob_'+str(i),'center':a.bones['head']['node'],'joints':[
        {'node':root,'hitRadius':.008,'stiffness':2.7,'gravityPower':0,'gravityDir':[0,-1,0],'dragForce':.73},
        {'node':tip,'hitRadius':.005,'stiffness':2.7,'gravityPower':0,'gravityDir':[0,-1,0],'dragForce':.73}],
        'colliderGroups':[group]} for i,(root,tip) in enumerate(a.native_hair)]
    for mat in g['materials']:
        toon=mat.get('extensions',{}).get('VRMC_materials_mtoon')
        if toon:toon['outlineWidthMode']='none';toon['outlineWidthFactor']=0
    binary=compact(g,s);output.parent.mkdir(parents=True,exist_ok=True);output.write_bytes(pack_vrm(g,binary,extra))
    tri=sum(g['accessors'][p['indices']]['count']//3 for mesh in g['meshes'] for p in mesh['primitives'])
    print(json.dumps({'output':str(output),'bytes':output.stat().st_size,'triangles':tri,'primitives':sum(len(x['primitives']) for x in g['meshes']),'expressions':controls,'secondaryBones':len(a.secondary)},indent=2),flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--source',type=Path,required=True);p.add_argument('--output',type=Path,required=True)
    args=p.parse_args();build(args.source,args.output)
