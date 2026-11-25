"""Author and retarget voice-triggered animations into normalized VRM pose clips.

Generates:
  assets/animations/seraphina/voice-actions.glb
  assets/animations/gothic_red/voice-actions.glb

Includes:
  Gestures: nod, head_shake, wave, fold_arms, turn_away, look_back, point, victory, present, heart_pose
  Physical: bow, stretch, jump, pushup
"""
import json
import struct
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation as R, Slerp

from condition_dance_motion import aligned, rotation_keys, position_keys
from retarget_dance_clips import rig_geometry
from retarget_authored_actions import BONES, PARENTS, Source, WORK, fit_floor, relaxed_idle

ROOT = Path(__file__).resolve().parents[1]


def interpolate_keyframes(times, keyframe_times, keyframe_poses, base_pose):
    """Interpolate custom skeletal keyframes across time using Slerp for each bone."""
    rotations = {b: np.zeros((len(times), 4)) for b in BONES}
    for b in BONES:
        quats = []
        for pose in keyframe_poses:
            if b in pose:
                quats.append(pose[b])
            elif b in base_pose:
                quats.append(base_pose[b])
            else:
                quats.append([0.0, 0.0, 0.0, 1.0])
        slerp = Slerp(keyframe_times, R.from_quat(quats))
        rotations[b] = aligned(slerp(times).as_quat())
    return rotations


def author_bow(character):
    """Controlled torso inclination forward from hips with hands together, pause, rise."""
    duration = 3.2
    times = np.linspace(0, duration, round(duration * 30) + 1)
    arm_drop = 1.20 if character == 'seraphina' else 1.30

    base = {b: [0.0, 0.0, 0.0, 1.0] for b in BONES}
    base['leftUpperArm'] = R.from_euler('z', -arm_drop).as_quat()
    base['rightUpperArm'] = R.from_euler('z', arm_drop).as_quat()

    # Keyframes:
    # 0.0s: neutral
    # 0.6s: hands bring together in front
    # 1.4s: full bow inclination
    # 2.0s: hold bow
    # 2.7s: rise back
    # 3.2s: neutral standing
    kf_times = [0.0, 0.6, 1.4, 2.0, 2.7, 3.2]

    p0 = dict(base)

    p1 = dict(base)
    p1['leftUpperArm'] = R.from_euler('xyz', [-0.2, 0.25, -0.95]).as_quat()
    p1['rightUpperArm'] = R.from_euler('xyz', [-0.2, -0.25, 0.95]).as_quat()
    p1['leftLowerArm'] = R.from_euler('xyz', [0.0, 0.35, 0.65]).as_quat()
    p1['rightLowerArm'] = R.from_euler('xyz', [0.0, -0.35, -0.65]).as_quat()

    p2 = dict(p1)
    p2['hips'] = R.from_euler('x', 0.12).as_quat()
    p2['spine'] = R.from_euler('x', 0.25).as_quat()
    p2['chest'] = R.from_euler('x', 0.20).as_quat()
    p2['neck'] = R.from_euler('x', -0.05).as_quat()
    p2['head'] = R.from_euler('x', 0.05).as_quat()

    p3 = dict(p2)  # hold apex

    p4 = dict(p1)  # risen, hands still clasped

    p5 = dict(p0)  # neutral

    rotations = interpolate_keyframes(times, kf_times, [p0, p1, p2, p3, p4, p5], base)
    positions = np.zeros((len(times), 3))
    # Slight hip backward shift during bow for balance
    for i, t in enumerate(times):
        if 0.6 <= t <= 2.7:
            u = np.sin((t - 0.6) / 2.1 * np.pi)
            positions[i, 2] = -0.04 * u
    clearance = np.zeros(len(times))
    return times, rotations, positions, clearance, 'authored-bow'


def author_stretch(character):
    """Balanced overhead reach and gentle side bends."""
    duration = 3.8
    times = np.linspace(0, duration, round(duration * 30) + 1)
    arm_drop = 1.20 if character == 'seraphina' else 1.30

    base = {b: [0.0, 0.0, 0.0, 1.0] for b in BONES}
    base['leftUpperArm'] = R.from_euler('z', -arm_drop).as_quat()
    base['rightUpperArm'] = R.from_euler('z', arm_drop).as_quat()

    # 0.0s: neutral
    # 0.8s: arms overhead
    # 1.5s: side bend left
    # 2.1s: recenter overhead
    # 2.8s: side bend right
    # 3.4s: recenter overhead
    # 3.8s: lower to neutral
    kf_times = [0.0, 0.8, 1.5, 2.1, 2.8, 3.4, 3.8]

    p0 = dict(base)

    p_up = dict(base)
    p_up['leftUpperArm'] = R.from_euler('xyz', [0.0, 0.15, 0.45]).as_quat()
    p_up['rightUpperArm'] = R.from_euler('xyz', [0.0, -0.15, -0.45]).as_quat()
    p_up['leftLowerArm'] = R.from_euler('xyz', [0.0, 0.0, 0.25]).as_quat()
    p_up['rightLowerArm'] = R.from_euler('xyz', [0.0, 0.0, -0.25]).as_quat()

    p_left = dict(p_up)
    p_left['spine'] = R.from_euler('z', 0.15).as_quat()
    p_left['chest'] = R.from_euler('z', 0.18).as_quat()
    p_left['head'] = R.from_euler('z', 0.10).as_quat()

    p_right = dict(p_up)
    p_right['spine'] = R.from_euler('z', -0.15).as_quat()
    p_right['chest'] = R.from_euler('z', -0.18).as_quat()
    p_right['head'] = R.from_euler('z', -0.10).as_quat()

    rotations = interpolate_keyframes(times, kf_times, [p0, p_up, p_left, p_up, p_right, p_up, p0], base)
    positions = np.zeros((len(times), 3))
    clearance = np.zeros(len(times))
    return times, rotations, positions, clearance, 'authored-stretch'


def author_heart_pose(character):
    """Both hands brought together at chest forming a heart shape with thumbs and fingers."""
    duration = 3.2
    times = np.linspace(0, duration, round(duration * 30) + 1)
    arm_drop = 1.20 if character == 'seraphina' else 1.30

    base = {b: [0.0, 0.0, 0.0, 1.0] for b in BONES}
    base['leftUpperArm'] = R.from_euler('z', -arm_drop).as_quat()
    base['rightUpperArm'] = R.from_euler('z', arm_drop).as_quat()

    kf_times = [0.0, 0.8, 2.2, 3.2]

    p0 = dict(base)

    p_heart = dict(base)
    p_heart['leftUpperArm'] = R.from_euler('xyz', [0.42, 0.22, -0.72]).as_quat()
    p_heart['rightUpperArm'] = R.from_euler('xyz', [0.42, -0.22, 0.72]).as_quat()
    p_heart['leftLowerArm'] = R.from_euler('xyz', [-0.08, 0.48, 1.45]).as_quat()
    p_heart['rightLowerArm'] = R.from_euler('xyz', [-0.08, -0.48, -1.45]).as_quat()
    p_heart['leftHand'] = R.from_euler('xyz', [0.22, 0.0, 0.28]).as_quat()
    p_heart['rightHand'] = R.from_euler('xyz', [0.22, 0.0, -0.28]).as_quat()
    p_heart['head'] = R.from_euler('z', 0.08).as_quat()

    rotations = interpolate_keyframes(times, kf_times, [p0, p_heart, p_heart, p0], base)
    positions = np.zeros((len(times), 3))
    clearance = np.zeros(len(times))
    return times, rotations, positions, clearance, 'authored-heart-pose'


def author_turn_away(character):
    """Brief turn-away reaction, torso and head turned ~45 degrees with folded arms."""
    duration = 2.8
    times = np.linspace(0, duration, round(duration * 30) + 1)
    arm_drop = 1.20 if character == 'seraphina' else 1.30

    base = {b: [0.0, 0.0, 0.0, 1.0] for b in BONES}
    base['leftUpperArm'] = R.from_euler('z', -arm_drop).as_quat()
    base['rightUpperArm'] = R.from_euler('z', arm_drop).as_quat()

    kf_times = [0.0, 0.7, 1.9, 2.8]

    p0 = dict(base)

    p_away = dict(base)
    yaw = 0.82
    p_away['hips'] = R.from_euler('y', yaw * 0.45).as_quat()
    p_away['spine'] = R.from_euler('y', yaw * 0.35).as_quat()
    p_away['chest'] = R.from_euler('y', yaw * 0.20).as_quat()
    p_away['head'] = R.from_euler('xyz', [0.05, yaw * 0.30, 0.05]).as_quat()
    # Fold arms lightly
    p_away['leftUpperArm'] = R.from_euler('xyz', [0.25, 0.20, -0.80]).as_quat()
    p_away['rightUpperArm'] = R.from_euler('xyz', [0.25, -0.20, 0.80]).as_quat()
    p_away['leftLowerArm'] = R.from_euler('xyz', [0.0, 0.35, 1.25]).as_quat()
    p_away['rightLowerArm'] = R.from_euler('xyz', [0.0, -0.35, -1.25]).as_quat()

    rotations = interpolate_keyframes(times, kf_times, [p0, p_away, p_away, p0], base)
    positions = np.zeros((len(times), 3))
    clearance = np.zeros(len(times))
    return times, rotations, positions, clearance, 'authored-turn-away'


def author_look_back(character):
    """Body turned away while head looks back over shoulder at viewer."""
    duration = 3.0
    times = np.linspace(0, duration, round(duration * 30) + 1)
    arm_drop = 1.20 if character == 'seraphina' else 1.30

    base = {b: [0.0, 0.0, 0.0, 1.0] for b in BONES}
    base['leftUpperArm'] = R.from_euler('z', -arm_drop).as_quat()
    base['rightUpperArm'] = R.from_euler('z', arm_drop).as_quat()

    kf_times = [0.0, 0.8, 2.1, 3.0]

    p0 = dict(base)

    p_look = dict(base)
    yaw = 0.95
    p_look['hips'] = R.from_euler('y', yaw * 0.55).as_quat()
    p_look['spine'] = R.from_euler('y', yaw * 0.35).as_quat()
    p_look['chest'] = R.from_euler('y', yaw * 0.15).as_quat()
    # Head and neck twist back to look over the shoulder
    p_look['neck'] = R.from_euler('y', -0.65).as_quat()
    p_look['head'] = R.from_euler('xyz', [-0.05, -0.55, -0.08]).as_quat()

    rotations = interpolate_keyframes(times, kf_times, [p0, p_look, p_look, p0], base)
    positions = np.zeros((len(times), 3))
    clearance = np.zeros(len(times))
    return times, rotations, positions, clearance, 'authored-look-back'


def author_jump(sources, character):
    """Anticipation, takeoff, modest airborne arc, soft landing and recovery."""
    t_start, r_start, p_start, c_start = sources['q1'].sample('Jump_Start')
    t_land, r_land, p_land, c_land = sources['q1'].sample('Jump_Land')

    # Stitch Start and Land smoothly
    dur1 = float(t_start[-1])
    dur2 = float(t_land[-1])
    total_dur = dur1 + dur2 - 0.25
    times = np.linspace(0, total_dur, round(total_dur * 30) + 1)

    rotations = {b: np.zeros((len(times), 4)) for b in BONES}
    positions = np.zeros((len(times), 3))
    clearance = np.zeros(len(times))

    slerp1 = {b: Slerp(t_start, R.from_quat(r_start[b])) for b in BONES}
    slerp2 = {b: Slerp(t_land, R.from_quat(r_land[b])) for b in BONES}

    blend_start = dur1 - 0.35
    blend_end = dur1

    for idx, t in enumerate(times):
        if t <= blend_start:
            for b in BONES:
                rotations[b][idx] = slerp1[b](t).as_quat()
            positions[idx] = [np.interp(t, t_start, p_start[:, k]) for k in range(3)]
            clearance[idx] = np.interp(t, t_start, c_start)
        elif t >= blend_end:
            t2 = t - blend_start
            t2 = min(t2, float(t_land[-1]))
            for b in BONES:
                rotations[b][idx] = slerp2[b](t2).as_quat()
            positions[idx] = [np.interp(t2, t_land, p_land[:, k]) for k in range(3)]
            clearance[idx] = np.interp(t2, t_land, c_land)
        else:
            u = (t - blend_start) / (blend_end - blend_start)
            t2 = t - blend_start
            for b in BONES:
                q1 = slerp1[b](t)
                q2 = slerp2[b](t2)
                rotations[b][idx] = Slerp([0, 1], R.from_quat([q1.as_quat(), q2.as_quat()]))(u).as_quat()
            pos1 = np.array([np.interp(t, t_start, p_start[:, k]) for k in range(3)])
            pos2 = np.array([np.interp(t2, t_land, p_land[:, k]) for k in range(3)])
            positions[idx] = pos1 * (1 - u) + pos2 * u
            clearance[idx] = np.interp(t, t_start, c_start) * (1 - u) + np.interp(t2, t_land, c_land) * u

    for b in BONES:
        rotations[b] = aligned(rotations[b])

    return times, rotations, positions, clearance, 'authored-jump'


def author_pushup(sources, character):
    """Coordinated standing-to-floor transition, 2 pushup cycles, and safe return to standing."""
    t_down, r_down, p_down, c_down = sources['kay'].sample('Lie_Down')
    t_push, r_push, p_push, c_push = sources['kay'].sample('Push_Ups')
    t_up, r_up, p_up, c_up = sources['kay'].sample('Lie_StandUp')

    dur_down = float(t_down[-1])
    dur_push = float(t_push[-1]) * 2.0  # 2 cycles
    dur_up = float(t_up[-1])
    total_dur = dur_down + dur_push + dur_up
    times = np.linspace(0, total_dur, round(total_dur * 30) + 1)

    rotations = {b: np.zeros((len(times), 4)) for b in BONES}
    positions = np.zeros((len(times), 3))
    clearance = np.zeros(len(times))

    s_down = {b: Slerp(t_down, R.from_quat(r_down[b])) for b in BONES}
    s_push = {b: Slerp(t_push, R.from_quat(r_push[b])) for b in BONES}
    s_up = {b: Slerp(t_up, R.from_quat(r_up[b])) for b in BONES}

    push_single_dur = float(t_push[-1])

    for idx, t in enumerate(times):
        if t < dur_down:
            for b in BONES:
                rotations[b][idx] = s_down[b](t).as_quat()
            positions[idx] = [np.interp(t, t_down, p_down[:, k]) for k in range(3)]
            clearance[idx] = np.interp(t, t_down, c_down)
        elif t < dur_down + dur_push:
            t_rel = (t - dur_down) % push_single_dur
            for b in BONES:
                rotations[b][idx] = s_push[b](t_rel).as_quat()
            positions[idx] = [np.interp(t_rel, t_push, p_push[:, k]) for k in range(3)]
            clearance[idx] = np.interp(t_rel, t_push, c_push)
        else:
            t_rel = min(t - dur_down - dur_push, dur_up)
            for b in BONES:
                rotations[b][idx] = s_up[b](t_rel).as_quat()
            positions[idx] = [np.interp(t_rel, t_up, p_up[:, k]) for k in range(3)]
            clearance[idx] = np.interp(t_rel, t_up, c_up)

    for b in BONES:
        rotations[b] = aligned(rotations[b])

    return times, rotations, positions, clearance, 'authored-pushup'


def build_voice_clips(character):
    sources = {
        'q1': Source(WORK / 'AnimationLibrary_Godot_Standard.gltf', 'quaternius1'),
        'q2': Source(WORK / 'library2.glb', 'quaternius2'),
        'kay': Source(WORK / 'kaykit/Rig_Medium_Simulation.glb', 'kaykit')
    }

    clips = {}

    # 1. Nod
    t, r, p, c = sources['q2'].sample('Yes')
    clips['nod'] = (t, r, p, c, 'q2:Yes')

    # 2. Head Shake
    t, r, p, c = sources['q2'].sample('Idle_No_Loop')
    clips['head_shake'] = (t, r, p, c, 'q2:Idle_No_Loop')

    # 3. Wave
    t, r, p, c = sources['kay'].sample('Waving')
    clips['wave'] = (t, r, p, c, 'kay:Waving')

    # 4. Fold Arms
    t, r, p, c = sources['q2'].sample('Idle_FoldArms_Loop')
    clips['fold_arms'] = (t, r, p, c, 'q2:Idle_FoldArms_Loop')

    # 5. Point
    t, r, p, c = sources['q1'].sample('Interact')
    clips['point'] = (t, r, p, c, 'q1:Interact')

    # 6. Victory
    t, r, p, c = sources['kay'].sample('Cheering')
    clips['victory'] = (t, r, p, c, 'kay:Cheering')

    # 7. Present
    t, r, p, c = sources['q1'].sample('Idle_Talking_Loop')
    clips['present'] = (t, r, p, c, 'q1:Idle_Talking_Loop')

    # 8. Bow
    clips['bow'] = author_bow(character)

    # 9. Stretch
    clips['stretch'] = author_stretch(character)

    # 10. Heart Pose
    clips['heart_pose'] = author_heart_pose(character)

    # 11. Turn Away
    clips['turn_away'] = author_turn_away(character)

    # 12. Look Back
    clips['look_back'] = author_look_back(character)

    # 13. Jump
    clips['jump'] = author_jump(sources, character)

    # 14. Push-up
    clips['pushup'] = author_pushup(sources, character)

    return clips


def export_voice_glb(character, clips):
    rig = rig_geometry(character)
    name = 'companion_alt' if character == 'gothic_red' else 'seraphina'
    raw = (ROOT / 'assets/models' / f'{name}.vrm').read_bytes()
    doc_header_len = struct.unpack_from('<I', raw, 12)[0]
    document = json.loads(raw[20:20 + doc_header_len])
    parents = {c: i for i, n in enumerate(document['nodes']) for c in n.get('children', [])}

    def matrix(i):
        n = document['nodes'][i]
        m = np.eye(4)
        m[:3, :3] = R.from_quat(n.get('rotation', [0, 0, 0, 1])).as_matrix() @ np.diag(n.get('scale', [1, 1, 1]))
        m[:3, 3] = n.get('translation', [0, 0, 0])
        return matrix(parents[i]) @ m if i in parents else m

    human = document['extensions']['VRMC_vrm']['humanoid']['humanBones']
    hips_y = matrix(human['hips']['node'])[1, 3]
    ankle_y = matrix(human['leftFoot']['node'])[1, 3]
    leg = hips_y - ankle_y
    soles = {side: [np.array([0, -ankle_y / leg, -0.035]), np.array([0, -ankle_y / leg, rig[side + 'Toes'][2] - rig[side + 'Foot'][2]])] for side in ['left', 'right']}
    floor = -hips_y / leg

    binary = bytearray()
    views = []
    accessors = []
    animations = []
    metadata = {}
    accessor_cache = {}

    def accessor(values, width):
        data = np.array(values, dtype='<f4')
        key = (width, data.tobytes())
        if key in accessor_cache:
            return accessor_cache[key]
        while len(binary) % 4:
            binary.append(0)
        offset = len(binary)
        binary.extend(key[1])
        views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': data.nbytes})
        a = {'bufferView': len(views) - 1, 'componentType': 5126, 'count': len(values), 'type': {1: 'SCALAR', 3: 'VEC3', 4: 'VEC4'}[width]}
        if width == 1:
            a.update(min=[float(min(values))], max=[float(max(values))])
        accessors.append(a)
        accessor_cache[key] = len(accessors) - 1
        return len(accessors) - 1

    for name, data in clips.items():
        times, rotations, positions, clearance, source_name = data[:5]
        loop = False  # Voice actions play once or explicit bounded duration
        positions, foot_travel = fit_floor(rotations, positions, clearance, rig, soles, floor)
        samplers = []
        channels = []
        for bone, track in rotations.items():
            keys = rotation_keys(times, track, tolerance=0.08)
            samplers.append({'input': accessor(times[keys], 1), 'output': accessor(track[keys], 4), 'interpolation': 'LINEAR'})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': BONES.index(bone), 'path': 'rotation'}})
        keys = position_keys(times, positions, tolerance=0.0002)
        samplers.append({'input': accessor(times[keys], 1), 'output': accessor(positions[keys], 3), 'interpolation': 'LINEAR'})
        channels.append({'sampler': len(samplers) - 1, 'target': {'node': len(BONES), 'path': 'translation'}})
        animations.append({'name': name, 'channels': channels, 'samplers': samplers})
        metadata[name] = {
            'sourceClip': source_name,
            'duration': float(times[-1]),
            'sampleRate': 30,
            'airborneHeightLegLengths': float(max(clearance)),
            'loop': loop,
            'footTravelLegLengths': foot_travel
        }

    doc = {
        'asset': {'version': '2.0', 'generator': 'Voice Actions VRM retarget'},
        'scene': 0,
        'scenes': [{'nodes': list(range(len(BONES) + 1))}],
        'nodes': [{'name': b} for b in BONES + ['motionRoot']],
        'buffers': [{'byteLength': len(binary)}],
        'bufferViews': views,
        'accessors': accessors,
        'animations': animations,
        'extras': {
            'method': 'voice action CC0/authored normalized VRM clips',
            'license': 'CC0-1.0',
            'clips': metadata,
            'soleOffsets': {s: [o.tolist() for o in offsets] for s, offsets in soles.items()},
            'floorHipRelative': floor
        }
    }
    encoded = json.dumps(doc, separators=(',', ':')).encode()
    encoded += b' ' * ((-len(encoded)) % 4)
    blob = struct.pack('<III', 0x46546c67, 2, 28 + len(encoded) + len(binary)) + struct.pack('<II', len(encoded), 0x4e4f534a) + encoded + struct.pack('<II', len(binary), 0x004e4942) + binary

    out_dir = ROOT / 'assets/animations' / character
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / 'voice-actions.glb'
    out_path.write_bytes(blob)
    print(f'Exported {out_path} ({len(blob)} bytes, {len(animations)} clips)', flush=True)


if __name__ == '__main__':
    for character in ['seraphina', 'gothic_red']:
        print(f'Building voice clips for {character}...')
        clips = build_voice_clips(character)
        export_voice_glb(character, clips)

