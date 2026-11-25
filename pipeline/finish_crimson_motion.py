"""Bake rig-measured Crimson gestures. Does not touch Seraphina or either dance."""
import numpy as np
from scipy.spatial.transform import Rotation as R, Slerp
from build_voice_actions import build_voice_clips, export_voice_glb
from retarget_authored_actions import BONES, PARENTS, fit_floor
from retarget_dance_clips import rig_geometry, aim, unit

RIG=rig_geometry('gothic_red')


def fk(pose):
    points={};rot={}
    for bone in BONES:
        parent=PARENTS[bone];local=R.from_quat(pose[bone])
        rot[bone]=rot[parent]*local if parent else local
        if not parent:points[bone]=np.zeros(3)
        elif bone in RIG:
            restparent=RIG.get(parent,RIG.get(PARENTS.get(parent),np.zeros(3)))
            points[bone]=points[parent]+rot[parent].apply(RIG[bone]-restparent)
        else:points[bone]=points[parent].copy()
    return points,rot


def reach(pose,side,target,hint):
    """Analytic two-bone IK baked offline; elbow pole fixes the bend plane."""
    points,world=fk(pose);upper=side+'UpperArm';lower=side+'LowerArm';hand=side+'Hand'
    origin=points[upper];delta=np.asarray(target)-origin
    first=RIG[lower]-RIG[upper];second=RIG[hand]-RIG[lower]
    a=np.linalg.norm(first);b=np.linalg.norm(second);d=np.clip(np.linalg.norm(delta),abs(a-b)+.001,a+b-.001)
    direction=unit(delta);pole=np.asarray(hint)-origin;pole=unit(pole-direction*np.dot(pole,direction))
    along=(a*a-b*b+d*d)/(2*d);elbow=origin+direction*along+pole*np.sqrt(max(0,a*a-along*along))
    parent=PARENTS[upper];pose[upper]=aim(first,world[parent].inv().apply(elbow-origin)).as_quat()
    points,world=fk(pose)
    pose[lower]=aim(second,world[upper].inv().apply(np.asarray(target)-points[lower])).as_quat()
    return pose


def neutral():
    p={b:R.identity().as_quat() for b in BONES}
    p['leftUpperArm']=R.from_euler('z',-1.30).as_quat();p['rightUpperArm']=R.from_euler('z',1.30).as_quat()
    return p


def track(keytimes,poses,name):
    duration=keytimes[-1];times=np.linspace(0,duration,round(duration*30)+1)
    # Smooth phase interpolation gives zero velocity at authored holds and endpoints.
    idx=np.clip(np.searchsorted(keytimes,times,side='right')-1,0,len(keytimes)-2)
    keytimes=np.asarray(keytimes);u=(times-keytimes[idx])/(keytimes[idx+1]-keytimes[idx]);u=u*u*(3-2*u)
    phase=keytimes[idx]+u*(keytimes[idx+1]-keytimes[idx])
    rotations={b:Slerp(keytimes,R.from_quat([p[b] for p in poses]))(phase).as_quat() for b in BONES}
    return times,rotations,np.zeros((len(times),3)),np.zeros(len(times)),name


def arms(p,targets):
    for side,target in targets.items():
        sign=1 if side=='left' else -1
        reach(p,side,target,[sign*.43,.35,.19])
    return p


def gestures():
    base=neutral();chest=RIG['chest'][1];head=RIG['head'][1]
    heart=arms(neutral(),{'left':[.065,chest+.045,.27],'right':[-.065,chest+.045,.27]})
    _,world=fk(heart)
    for side,sign in [('left',1),('right',-1)]:
        desired=aim([sign,0,0],[-sign*.75,.66,0])
        heart[side+'Hand']=(world[side+'LowerArm'].inv()*desired).as_quat()
        for finger in ['Index','Middle','Ring','Little']:
            for joint,value in [('Proximal',.35),('Intermediate',.6),('Distal',.4)]:
                heart[side+finger+joint]=R.from_euler('z',sign*value).as_quat()
    heart['head']=R.from_euler('z',-.055).as_quat()
    clasp=arms(neutral(),{'left':[.04,chest-.24,.22],'right':[-.04,chest-.24,.22]})
    bow={k:v.copy() for k,v in clasp.items()}
    for key,value in [('hips',.12),('spine',.19),('chest',.18),('head',-.06)]:bow[key]=R.from_euler('x',value).as_quat()
    overhead=arms(neutral(),{'left':[.14,head+.35,.045],'right':[-.14,head+.35,.045]})
    left={k:v.copy() for k,v in overhead.items()};right={k:v.copy() for k,v in overhead.items()}
    left['spine']=R.from_euler('z',.10).as_quat();right['spine']=R.from_euler('z',-.10).as_quat()
    folded=arms(neutral(),{'left':[-.10,chest-.10,.24],'right':[.10,chest-.15,.27]})
    away={k:v.copy() for k,v in folded.items()}
    away['hips']=R.from_euler('y',.35).as_quat();away['spine']=R.from_euler('y',.25).as_quat();away['head']=R.from_euler('y',.15).as_quat()
    back={k:v.copy() for k,v in base.items()};back['hips']=R.from_euler('y',.5).as_quat();back['spine']=R.from_euler('y',.2).as_quat();back['neck']=R.from_euler('y',-.35).as_quat();back['head']=R.from_euler('y',-.4).as_quat()
    return {
        'heart_pose':track([0,.9,2.2,3.2],[base,heart,heart,base],'measured-heart'),
        'bow':track([0,.55,1.35,1.95,2.65,3.2],[base,clasp,bow,bow,clasp,base],'measured-bow'),
        'stretch':track([0,.85,1.5,2.1,2.8,3.3,3.8],[base,overhead,left,overhead,right,overhead,base],'measured-stretch'),
        'fold_arms':track([0,.85,2.3,3.2],[base,folded,folded,base],'measured-fold'),
        'turn_away':track([0,.8,2,2.8],[base,away,away,base],'measured-turn'),
        'ignore':track([0,.8,2.2,3],[base,away,away,base],'measured-ignore'),
        'look_back':track([0,.8,2.1,3],[base,back,back,base],'measured-look-back'),
    }


def pushup():
    # Transition through a crouch and a kneel, then a straight, supported plank.
    base=neutral();crouch=neutral();kneel=neutral()
    for pose,hip,thigh,knee in [(crouch,.35,-.8,1.35),(kneel,.75,-1.05,1.7)]:
        pose['hips']=R.from_euler('x',hip).as_quat()
        for side in ['left','right']:
            pose[side+'UpperLeg']=R.from_euler('x',thigh).as_quat();pose[side+'LowerLeg']=R.from_euler('x',knee).as_quat()
            pose[side+'Foot']=R.from_euler('x',-hip-thigh-knee).as_quat()
    def plank(height):
        p=neutral();p['hips']=R.from_euler('x',np.pi/2).as_quat()
        for side in ['left','right']:
            length=np.linalg.norm(RIG[side+'Foot']-RIG[side+'UpperLeg'])
            theta=np.arcsin((height-.14)/length)
            p[side+'UpperLeg']=R.from_euler('x',-theta).as_quat()
            p[side+'Foot']=R.from_euler('x',theta-.2).as_quat()
        return p
    high=plank(.48);low=plank(.30)
    data=track([0,.8,1.6,2.4,3.1,3.8,4.5,5.2,6,6.8,7.6],
               [base,crouch,kneel,high,low,high,low,high,kneel,crouch,base],'supported-pushup')
    # The same exact sole fit used by export determines floor-relative wrist targets.
    from pathlib import Path
    import json,struct
    raw=Path('assets/animations/gothic_red/authored-actions.glb').read_bytes();doc=json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
    meta=doc['extras'];soles={s:[np.array(v) for v in meta['soleOffsets'][s]] for s in ['left','right']}
    times,rot,pos,clear,_=data;fitted,_=fit_floor(rot,pos,clear,RIG,soles,meta['floorHipRelative'])
    for i,t in enumerate(times):
        if not 1.6<t<6:continue
        p={b:rot[b][i].copy() for b in BONES}
        blend=min(1,(t-1.6)/.8,(6-t)/.8);blend=blend*blend*(3-2*blend)
        for side,sign in [('left',1),('right',-1)]:
            target=np.array([sign*.24,meta['floorHipRelative']+.035-fitted[i,1],.67])
            before={b:p[b].copy() for b in [side+'UpperArm',side+'LowerArm',side+'Hand']}
            reach(p,side,target,[sign*.55,target[1]+.15,.40])
            points,world=fk(p)
            # Align the actual finger plane with the ground, rather than assuming
            # the imported hand's local X axis is its palm/forward axis.
            def frame(forward,across):
                z=unit(forward);x=unit(across-z*np.dot(across,z));y=unit(np.cross(z,x))
                return np.column_stack([x,y,z])
            rest=frame(RIG[side+'MiddleProximal']-RIG[side+'Hand'],RIG[side+'IndexProximal']-RIG[side+'LittleProximal'])
            desired=frame(np.array([0.,0.,1.]),np.array([-float(sign),0.,0.]))
            palm=R.from_matrix(desired@rest.T)
            p[side+'Hand']=(world[side+'LowerArm'].inv()*palm).as_quat()
            for b,q in before.items():rot[b][i]=Slerp([0,1],R.from_quat([q,p[b]]))(blend).as_quat()
    return data


if __name__=='__main__':
    clips=build_voice_clips('gothic_red');clips.update(gestures());clips['pushup']=pushup()
    export_voice_glb('gothic_red',clips)
