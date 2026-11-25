"""Refit Crimson's authored animation to the Detailed Anime boots and wardrobe."""

import argparse
import math
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation, Slerp

from condition_dance_motion import aligned, position_keys, rotation_keys
from retarget_authored_actions import BONES, PARENTS
from retarget_dance_clips import aim, rig_geometry, unit
from style_crimson_lolita_vrm import append_accessor, get_accessor_np, pack_vrm, parse_vrm


def smoothstep(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def soften_rotations(track, amount, loop):
    values = Rotation.from_quat(track[:-1] if loop else track)
    if loop:
        neighbors = [np.roll(np.arange(len(values)), delta) for delta in [1, -1]]
    else:
        neighbors = [np.clip(np.arange(len(values)) + delta, 0, len(values) - 1) for delta in [-1, 1]]
    before, after = [(values.inv() * values[indices]).as_rotvec() for indices in neighbors]
    # Keep sustained gestures while damping short changes in angular acceleration.
    adjustment = (before + after) * (.5 * amount)
    size = np.linalg.norm(adjustment, axis=1)
    adjustment *= np.minimum(1, .07 / np.maximum(size, 1e-8))[:, None]
    if not loop:
        adjustment[[0, -1]] = 0
    result = (values * Rotation.from_rotvec(adjustment)).as_quat()
    return aligned(np.vstack([result, result[0]]) if loop else result)


def gait_foot(phase, side, floor, sole):
    stance = .62
    stride_travel = .49
    if phase < stance:
        u = phase / stance
        forward = stride_travel * (.5 - u)
        lift = 0
        pitch = -.25 * (1 - smoothstep(u / .22)) + .34 * smoothstep((u - .70) / .30)
    else:
        u = (phase - stance) / (1 - stance)
        # Matching toe-off and landing velocities avoids a hitch as weight transfers.
        tangent = -stride_travel * (1 - stance) / stance
        forward = stride_travel * (smoothstep(u) - .5) + tangent * (2 * u**3 - 3 * u**2 + u)
        lift = .095 * math.sin(math.pi * u)**1.65
        pitch = .34 - .59 * smoothstep(u)
    rotation = Rotation.from_euler('y', side * .045) * Rotation.from_euler('x', pitch)
    bottom = rotation.apply(sole)[:,1].min()
    return np.array([side * .090, floor - bottom + lift, forward]), rotation


def fit_walk(times, rotations, positions, rig, soles, floor):
    duration = times[-1]
    positions[:,0] *= .42
    positions[:,2] = 0
    for i,time in enumerate(times):
        phase = (time / duration) % 1
        hips = Rotation.from_quat(rotations['hips'][i])
        feet = {}
        reachable_heights = []
        for side,sign,offset in [('left',1,0),('right',-1,.5)]:
            upper, lower, foot = (side + bone for bone in ['UpperLeg', 'LowerLeg', 'Foot'])
            ankle, ankle_q = gait_foot((phase + offset) % 1, sign, floor, soles[side])
            upper_rest, lower_rest = rig[lower] - rig[upper], rig[foot] - rig[lower]
            length_a, length_b = np.linalg.norm(upper_rest), np.linalg.norm(lower_rest)
            upper_origin = hips.apply(rig[upper])
            lateral = ankle[[0,2]] - upper_origin[[0,2]] - positions[i,[0,2]]
            reach_squared = length_a**2 + length_b**2 + 2 * length_a * length_b * math.cos(.19)
            reachable_heights.append(ankle[1] + math.sqrt(reach_squared - np.dot(lateral,lateral)) - upper_origin[1])
            feet[side] = (ankle, ankle_q, upper_origin, upper_rest, lower_rest, length_a, length_b)
        # Near full extension at support, easing the height through double contact.
        lo,hi = sorted(reachable_heights)
        positions[i,1] = lo - .004 - .007*math.log1p(math.exp((lo-hi)/.007))
        for side,(ankle,ankle_q,upper_origin,upper_rest,lower_rest,length_a,length_b) in feet.items():
            upper, lower, foot = (side + bone for bone in ['UpperLeg', 'LowerLeg', 'Foot'])
            start = positions[i] + upper_origin
            aim_axis = unit(ankle - start)
            distance = min(np.linalg.norm(ankle - start), length_a + length_b - .001)
            along = (length_a**2 - length_b**2 + distance**2) / (2 * distance)
            bend = math.sqrt(max(0, length_a**2 - along**2))
            forward = hips.apply([0, 0, 1])
            knee = start + aim_axis * along + unit(forward - aim_axis * np.dot(forward, aim_axis)) * bend
            thigh_original = hips * Rotation.from_quat(rotations[upper][i])
            shin_original = thigh_original * Rotation.from_quat(rotations[lower][i])
            thigh = aim(thigh_original.apply(upper_rest), knee - start) * thigh_original
            shin = aim(shin_original.apply(lower_rest), start + aim_axis * distance - knee) * shin_original
            rotations[upper][i] = (hips.inv() * thigh).as_quat()
            rotations[lower][i] = (thigh.inv() * shin).as_quat()
            rotations[foot][i] = (shin.inv() * ankle_q).as_quat()
            rotations[side + 'Toes'][i] = Rotation.identity().as_quat()
    for name in rotations:
        rotations[name] = aligned(rotations[name])
        rotations[name][-1] = rotations[name][0]
    positions[-1] = positions[0]
    return .49 / .62


def forward_kinematics(rotations, positions, rig):
    world, points = {}, {}
    for bone in BONES:
        if bone not in rig:
            continue
        parent = PARENTS[bone]
        local = Rotation.from_quat(rotations[bone])
        if parent:
            world[bone] = world[parent] * local
            points[bone] = points[parent] + world[parent].apply(rig[bone] - rig[parent])
        else:
            world[bone], points[bone] = local, positions
    return world, points


def check_walk(rotations, positions, rig, soles, floor):
    world, points = forward_kinematics(rotations, positions, rig)
    heights = [
        points[side + 'Foot'][:,1] + np.min(
            [world[side + 'Foot'].apply(sample)[:,1] for sample in soles[side]], axis=0)
        for side in ['left', 'right']
    ]
    ground_error = float(np.max(abs(np.minimum(*heights) - floor)))
    if ground_error > .006:
        raise ValueError(f'Walk support height deviates by {ground_error:.4f} leg lengths')


def write_sampler(document, segments, sampler, times, values, component):
    sampler['input'] = append_accessor(document,segments,times[:,None].astype(np.float32),5126,'SCALAR',None)
    document['bufferViews'][-1].pop('target')
    document['accessors'][-1].update(min=[float(np.float32(times[0]))],max=[float(np.float32(times[-1]))])
    sampler['output'] = append_accessor(document,segments,values.astype(np.float32),5126,component,None)
    document['bufferViews'][-1].pop('target')


def polish(source, output, model):
    document, binary, extra = parse_vrm(source.read_bytes())
    views = document['bufferViews']
    segments = [bytearray(binary[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]) for v in views]
    model_doc, _, _ = parse_vrm(model.read_bytes())
    meta = document['extras']
    rig = rig_geometry('gothic_red',model)
    floor = meta['floorHipRelative']
    soles = model_doc['asset']['extras']['crimsonDesignB']['soleOffsets']
    amounts = {
        'idle': {'Shoulder': .52, 'Hand': .52, 'Head': .38},
        'walk': {'Shoulder': .60, 'UpperArm': .38, 'LowerArm': .48, 'Hand': .56, 'Head': .42},
        'dance': {'Shoulder': .28, 'UpperArm': .22, 'LowerArm': .42, 'Hand': .59, 'Head': .34},
        'water': {'Shoulder': .34, 'UpperArm': .31, 'LowerArm': .38, 'Hand': .42},
        'talk': {'Shoulder': .50, 'Head': .40, 'Hand': .48},
        'celebrate': {'UpperArm': .35, 'LowerArm': .45, 'Hand': .61},
        'wave': {'UpperArm': .35, 'LowerArm': .45, 'Hand': .48},
    }
    for clip in document['animations']:
        name = clip['name']
        if name not in amounts:
            continue
        clip_meta = meta['clips'][name]
        loop = clip_meta['loop']
        duration = clip_meta['duration']
        times = np.linspace(0, duration, round(duration * 60) + 1)
        tracks = {}
        for channel in clip['channels']:
            sampler = clip['samplers'][channel['sampler']]
            bone = document['nodes'][channel['target']['node']]['name']
            original_times = get_accessor_np(document,segments,sampler['input']).ravel()
            output_values = get_accessor_np(document,segments,sampler['output'])
            if output_values.shape[1] == 4:
                sample_time = np.clip(times,original_times[0],original_times[-1])
                tracks[bone] = Slerp(original_times,Rotation.from_quat(output_values))(sample_time).as_quat()
            else:
                tracks[bone] = np.stack([np.interp(times,original_times,v) for v in output_values.T],axis=1)
        positions = tracks.pop('motionRoot')
        for bone, values in tracks.items():
            strength = next((weight for suffix,weight in amounts[name].items()
                             if bone.lower().endswith(suffix.lower())),0)
            if strength:
                tracks[bone] = soften_rotations(values,strength,loop)
        if name == 'walk':
            clip_meta['footTravelLegLengths'] = fit_walk(times,tracks,positions,rig,soles,floor)
            clip_meta['airborneHeightLegLengths'] = 0
            check_walk(tracks,positions,rig,soles,floor)
        for channel in clip['channels']:
            bone = document['nodes'][channel['target']['node']]['name']
            if name != 'walk' and not any(bone.lower().endswith(k.lower()) for k in amounts[name]):
                continue
            sampler = clip['samplers'][channel['sampler']]
            if bone == 'motionRoot':
                keys = position_keys(times,positions,tolerance=.00018)
                values = positions
                component = 'VEC3'
            else:
                values = tracks[bone]
                keys = rotation_keys(times,values,tolerance=.0024)
                component = 'VEC4'
            write_sampler(document,segments,sampler,times[keys],values[keys],component)
        clip_meta['sampleRate'] = 60
    used = sorted({s[k] for a in document['animations'] for s in a['samplers'] for k in ('input','output')})
    lookup = {old:new for new,old in enumerate(used)}
    document['accessors'] = [document['accessors'][i] for i in used]
    for animation in document['animations']:
        for sampler in animation['samplers']:
            sampler.update({key:lookup[sampler[key]] for key in ('input','output')})
    active_views = sorted({a['bufferView'] for a in document['accessors']})
    lookup = {old:new for new,old in enumerate(active_views)}
    document['bufferViews'] = [views[i] for i in active_views]
    for accessor in document['accessors']:
        accessor['bufferView'] = lookup[accessor['bufferView']]
    packed = bytearray()
    for view,index in zip(document['bufferViews'],active_views):
        packed.extend(b'\0' * (-len(packed) % 4))
        view['byteOffset'] = len(packed)
        packed.extend(segments[index])
    document['buffers'][0]['byteLength'] = len(packed)
    meta['crimsonDetailedMotion'] = 1
    output.write_bytes(pack_vrm(document,packed,extra))
    print(f'{output.name}: {output.stat().st_size} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,required=True)
    parser.add_argument('--model',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args = parser.parse_args()
    polish(args.source,args.output,args.model)
