"""Stabilize monocular dance tracks offline before shipping them to the browser."""
import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as R, Slerp


def aligned(quaternions):
    values = np.asarray(quaternions).copy()
    for i in range(1, len(values)):
        if np.dot(values[i-1], values[i]) < 0:
            values[i] *= -1
    return values


def soft_clip(val, bound, margin=0.20):
    val = np.asarray(val)
    bound = np.asarray(bound)
    knee = bound * (1.0 - margin)
    excess = np.maximum(0.0, np.abs(val) - knee)
    scale = np.maximum(1e-6, bound - knee)
    clipped = knee + scale * np.tanh(excess / scale)
    return np.where(np.abs(val) <= knee, val, np.sign(val) * clipped)


def smooth_rotations(values, sigma=1.2, speed=3.5):
    values = gaussian_filter1d(aligned(values), sigma, axis=0, mode='nearest')
    values /= np.linalg.norm(values, axis=1, keepdims=True)
    rotations = R.from_quat(values)
    # Forward/backward limits avoid a persistent causal lag and bound every
    # interval, including the start and end of a tracking repair.
    for _ in range(3):
        for indices in [range(1, len(values)), range(len(values)-2, -1, -1)]:
            previous_offset = -1 if indices.step > 0 else 1
            for i in indices:
                previous = rotations[i+previous_offset]
                delta = (previous.inv()*rotations[i]).as_rotvec()
                length = np.linalg.norm(delta)
                if length > speed/24:
                    rotations[i] = previous*R.from_rotvec(delta*(speed/24/length))
    return aligned(rotations.as_quat())


def build_seraphina_turn_keyframes(start_rot, end_rot):
    # Seraphina interval: 6.25s to 7.8s (duration 1.55s)
    # Checkpoints:
    # 0.00: 6.25s (start)
    # 0.20: 6.56s (arms lowering toward sides)
    # 0.35: 6.80s (profile/3Q turn, arms lowered beside body)
    # 0.50: 7.02s (apex turn, arms close to sides, stepping pivot)
    # 0.61: 7.20s (CONFIRMED CHECKPOINT: lowered arms resting beside body)
    # 0.81: 7.50s (CONFIRMED CHECKPOINT: arms low, gentle soft opening from hips)
    # 1.00: 7.80s (end pose from track)
    times = np.array([0.00, 0.20, 0.35, 0.50, 0.61, 0.81, 1.00])
    keys = {}
    
    start_hip = R.from_quat(start_rot['hips']).as_euler('YXZ')
    end_hip = R.from_quat(end_rot['hips']).as_euler('YXZ')
    hip_angles = [
        start_hip,
        [-0.18, 0.12, 0.0],
        [-0.38, 0.09, -0.05],
        [-0.48, 0.06, -0.08],
        [-0.04, 0.10, 0.0], # 7.2s FRONT
        [-0.08, 0.12, 0.0], # 7.5s FRONT
        end_hip
    ]
    keys['hips'] = [R.from_euler('YXZ', a) for a in hip_angles]
    
    start_spine = R.from_quat(start_rot['spine']).as_euler('YXZ')
    end_spine = R.from_quat(end_rot['spine']).as_euler('YXZ')
    spine_angles = [
        start_spine,
        [-0.04, 0.0, 0.0],
        [-0.08, 0.0, 0.0],
        [-0.12, 0.0, 0.0],
        [-0.02, 0.0, 0.0],
        [-0.02, 0.0, 0.0],
        end_spine
    ]
    keys['spine'] = [R.from_euler('YXZ', a) for a in spine_angles]
    
    start_chest = R.from_quat(start_rot['chest']).as_euler('YXZ')
    end_chest = R.from_quat(end_rot['chest']).as_euler('YXZ')
    chest_angles = [
        start_chest,
        [-0.04, 0.0, 0.0],
        [-0.08, 0.0, 0.0],
        [-0.12, 0.0, 0.0],
        [-0.02, 0.0, 0.0],
        [-0.02, 0.0, 0.0],
        end_chest
    ]
    keys['chest'] = [R.from_euler('YXZ', a) for a in chest_angles]
    
    s_neck = Slerp([0, 1], R.from_quat([start_rot['neck'], end_rot['neck']]))
    s_head = Slerp([0, 1], R.from_quat([start_rot['head'], end_rot['head']]))
    keys['neck'] = [s_neck(u) * R.from_euler('y', y) for u, y in zip(times, [0.0, 0.03, 0.05, 0.06, 0.01, 0.01, 0.0])]
    keys['head'] = [s_head(u) * R.from_euler('y', y) for u, y in zip(times, [0.0, 0.08, 0.10, -0.02, -0.01, 0.0, 0.0])]
    
    # Arm orientations (Euler XYZ):
    # VRM rest arm is +X (left), -X (right).
    # To lower arm beside body: left Z ~ -1.36 rad (-78 deg), right Z ~ +1.36 rad (+78 deg).
    lu_quats = [
        R.from_quat(start_rot['leftUpperArm']),
        R.from_euler('XYZ', [0.12, 0.0, -1.25]),
        R.from_euler('XYZ', [0.10, 0.0, -1.34]),
        R.from_euler('XYZ', [0.08, 0.0, -1.35]),
        R.from_euler('XYZ', [0.08, 0.0, -1.36]), # 7.2s lowered beside body!
        R.from_euler('XYZ', [0.08, 0.0, -1.18]), # 7.5s low soft opening
        R.from_quat(end_rot['leftUpperArm']),
    ]
    ll_quats = [
        R.from_quat(start_rot['leftLowerArm']),
        R.from_euler('XYZ', [0.0, 0.0, 0.25]),
        R.from_euler('XYZ', [0.0, 0.0, 0.35]),
        R.from_euler('XYZ', [0.0, 0.0, 0.40]),
        R.from_euler('XYZ', [0.0, 0.0, 0.12]), # 7.2s nearly straight down!
        R.from_euler('XYZ', [0.0, 0.0, 0.38]), # 7.5s soft bend
        R.from_quat(end_rot['leftLowerArm']),
    ]
    lh_quats = [
        R.from_quat(start_rot['leftHand']),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_quat(end_rot['leftHand']),
    ]
    
    ru_quats = [
        R.from_quat(start_rot['rightUpperArm']),
        R.from_euler('XYZ', [0.12, 0.0, 1.25]),
        R.from_euler('XYZ', [0.10, 0.0, 1.34]),
        R.from_euler('XYZ', [0.08, 0.0, 1.35]),
        R.from_euler('XYZ', [0.08, 0.0, 1.36]), # 7.2s lowered beside body!
        R.from_euler('XYZ', [0.08, 0.0, 1.22]), # 7.5s low soft opening
        R.from_quat(end_rot['rightUpperArm']),
    ]
    rl_quats = [
        R.from_quat(start_rot['rightLowerArm']),
        R.from_euler('XYZ', [0.0, 0.0, -0.25]),
        R.from_euler('XYZ', [0.0, 0.0, -0.35]),
        R.from_euler('XYZ', [0.0, 0.0, -0.40]),
        R.from_euler('XYZ', [0.0, 0.0, -0.12]), # 7.2s nearly straight down!
        R.from_euler('XYZ', [0.0, 0.0, -0.15]), # 7.5s soft bend
        R.from_quat(end_rot['rightLowerArm']),
    ]
    rh_quats = [
        R.from_quat(start_rot['rightHand']),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_quat(end_rot['rightHand']),
    ]
    
    keys['leftUpperArm'] = lu_quats
    keys['leftLowerArm'] = ll_quats
    keys['leftHand'] = lh_quats
    keys['rightUpperArm'] = ru_quats
    keys['rightLowerArm'] = rl_quats
    keys['rightHand'] = rh_quats
    
    s_lul = Slerp([0, 1], R.from_quat([start_rot['leftUpperLeg'], end_rot['leftUpperLeg']]))
    s_lll = Slerp([0, 1], R.from_quat([start_rot['leftLowerLeg'], end_rot['leftLowerLeg']]))
    s_rul = Slerp([0, 1], R.from_quat([start_rot['rightUpperLeg'], end_rot['rightUpperLeg']]))
    s_rll = Slerp([0, 1], R.from_quat([start_rot['rightLowerLeg'], end_rot['rightLowerLeg']]))
    
    keys['leftUpperLeg'] = [s_lul(u) for u in times]
    keys['leftLowerLeg'] = [s_lll(u) for u in times]
    keys['rightUpperLeg'] = [
        s_rul(u) * R.from_euler('XYZ', [0.08 * np.sin(np.pi * u), 0.0, 0.02 * np.sin(np.pi * u)])
        for u in times
    ]
    keys['rightLowerLeg'] = [
        s_rll(u) * R.from_euler('x', 0.15 * np.sin(np.pi * u))
        for u in times
    ]
    
    for b in start_rot:
        if b not in keys:
            s_b = Slerp([0, 1], R.from_quat([start_rot[b], end_rot[b]]))
            keys[b] = [s_b(u) for u in times]
            
    return times, keys


def build_crimson_turn_keyframes(start_rot, end_rot):
    # Crimson interval: 7.45s to 8.85s (duration 1.40s)
    # Checkpoints:
    # 0.00: 7.45s (start, arms low out)
    # 0.12: 7.62s (arms lowered straight down beside body, Z = +-1.36)
    # 0.28: 7.84s (turn initiates, left arm begins bending to hip, right arm straight down)
    # 0.50: 8.15s (apex turn, left arm down beside hip, right arm tucked across torso)
    # 0.69: 8.42s (turn resolving, left hand on waist/hip, right arm raising into point!)
    # 0.85: 8.64s (left hand on waist, right arm pointing forward/upward)
    # 1.00: 8.85s (end pose from track, pointing gesture fully resolved)
    times = np.array([0.00, 0.12, 0.28, 0.50, 0.69, 0.85, 1.00])
    keys = {}
    
    start_hip = R.from_quat(start_rot['hips']).as_euler('YXZ')
    end_hip = R.from_quat(end_rot['hips']).as_euler('YXZ')
    hip_angles = [
        start_hip,
        [-0.04, -0.05, 0.0], # 7.62s FRONT
        [-0.15, -0.05, 0.0], # 7.84s turn starts
        [-0.32, -0.03, 0.0], # 8.15s apex turn
        [-0.08, -0.02, 0.0], # 8.42s turn resolving
        [-0.02, -0.01, 0.0], # 8.64s FRONT
        end_hip
    ]
    keys['hips'] = [R.from_euler('YXZ', a) for a in hip_angles]
    
    start_spine = R.from_quat(start_rot['spine']).as_euler('YXZ')
    end_spine = R.from_quat(end_rot['spine']).as_euler('YXZ')
    spine_angles = [
        start_spine,
        [-0.02, 0.0, 0.0],
        [-0.05, 0.0, 0.0],
        [-0.10, 0.0, 0.0],
        [-0.03, 0.0, 0.0],
        [-0.01, 0.0, 0.0],
        end_spine
    ]
    keys['spine'] = [R.from_euler('YXZ', a) for a in spine_angles]
    
    start_chest = R.from_quat(start_rot['chest']).as_euler('YXZ')
    end_chest = R.from_quat(end_rot['chest']).as_euler('YXZ')
    chest_angles = [
        start_chest,
        [-0.02, 0.0, 0.0],
        [-0.06, 0.0, 0.0],
        [-0.12, 0.0, 0.0],
        [-0.03, 0.0, 0.0],
        [-0.01, 0.0, 0.0],
        end_chest
    ]
    keys['chest'] = [R.from_euler('YXZ', a) for a in chest_angles]
    
    s_neck = Slerp([0, 1], R.from_quat([start_rot['neck'], end_rot['neck']]))
    s_head = Slerp([0, 1], R.from_quat([start_rot['head'], end_rot['head']]))
    keys['neck'] = [s_neck(u) * R.from_euler('y', y) for u, y in zip(times, [0.0, 0.02, 0.04, 0.05, 0.02, 0.01, 0.0])]
    keys['head'] = [s_head(u) * R.from_euler('y', y) for u, y in zip(times, [0.0, 0.05, 0.08, -0.02, -0.03, -0.01, 0.0])]
    
    lu_quats = [
        R.from_euler('XYZ', [0.08, 0.0, -1.32]), # 7.45s lowered beside body
        R.from_euler('XYZ', [0.08, 0.0, -1.36]), # 7.62s lowered beside body
        R.from_euler('XYZ', [0.08, 0.0, -1.25]), # 7.84s bending toward hip
        R.from_euler('XYZ', [0.08, 0.0, -1.35]), # 8.15s apex beside hip
        R.from_euler('XYZ', [-0.30, 0.0, -0.85]),# 8.42s onto waist
        R.from_euler('XYZ', [-0.45, 0.0, -0.75]),# 8.64s resting on waist
        R.from_quat(end_rot['leftUpperArm']),
    ]
    ll_quats = [
        R.from_euler('XYZ', [0.0, 0.0, 0.12]),
        R.from_euler('XYZ', [0.0, 0.0, 0.10]),
        R.from_euler('XYZ', [0.0, 0.0, 0.45]),
        R.from_euler('XYZ', [0.0, 0.0, 0.20]),
        R.from_euler('XYZ', [0.0, 0.0, 1.05]),
        R.from_euler('XYZ', [0.0, 0.0, 1.35]),
        R.from_quat(end_rot['leftLowerArm']),
    ]
    lh_quats = [
        R.from_quat(start_rot['leftHand']),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_euler('XYZ', [0.0, 0.0, 0.05]),
        R.from_quat(end_rot['leftHand']),
    ]
    
    ru_quats = [
        R.from_euler('XYZ', [0.08, 0.0, 1.32]),  # 7.45s lowered beside body
        R.from_euler('XYZ', [0.08, 0.0, 1.36]),  # 7.62s lowered beside body
        R.from_euler('XYZ', [0.08, 0.0, 1.35]),  # 7.84s beside body
        R.from_euler('XYZ', [0.35, 0.0, 0.45]),  # 8.15s tucked across torso
        R.from_euler('XYZ', [0.85, 0.0, 0.20]),  # 8.42s raising into point
        R.from_euler('XYZ', [1.05, 0.0, -0.15]), # 8.64s pointing forward/upward
        R.from_quat(end_rot['rightUpperArm']),
    ]
    rl_quats = [
        R.from_euler('XYZ', [0.0, 0.0, -0.12]),
        R.from_euler('XYZ', [0.0, 0.0, -0.10]),
        R.from_euler('XYZ', [0.0, 0.0, -0.15]),
        R.from_euler('XYZ', [0.0, 0.0, -1.25]),
        R.from_euler('XYZ', [0.0, 0.0, -1.55]),
        R.from_euler('XYZ', [0.0, 0.0, -0.65]),
        R.from_quat(end_rot['rightLowerArm']),
    ]
    rh_quats = [
        R.from_quat(start_rot['rightHand']),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_euler('XYZ', [0.0, 0.0, -0.05]),
        R.from_euler('XYZ', [0.0, 0.0, -0.10]),
        R.from_euler('XYZ', [0.0, 0.0, -0.10]),
        R.from_quat(end_rot['rightHand']),
    ]
    
    keys['leftUpperArm'] = lu_quats
    keys['leftLowerArm'] = ll_quats
    keys['leftHand'] = lh_quats
    keys['rightUpperArm'] = ru_quats
    keys['rightLowerArm'] = rl_quats
    keys['rightHand'] = rh_quats
    
    s_lul = Slerp([0, 1], R.from_quat([start_rot['leftUpperLeg'], end_rot['leftUpperLeg']]))
    s_lll = Slerp([0, 1], R.from_quat([start_rot['leftLowerLeg'], end_rot['leftLowerLeg']]))
    s_rul = Slerp([0, 1], R.from_quat([start_rot['rightUpperLeg'], end_rot['rightUpperLeg']]))
    s_rll = Slerp([0, 1], R.from_quat([start_rot['rightLowerLeg'], end_rot['rightLowerLeg']]))
    
    keys['leftUpperLeg'] = [s_lul(u) for u in times]
    keys['leftLowerLeg'] = [s_lll(u) for u in times]
    keys['rightUpperLeg'] = [
        s_rul(u) * R.from_euler('XYZ', [0.06 * np.sin(np.pi * u), 0.0, 0.02 * np.sin(np.pi * u)])
        for u in times
    ]
    keys['rightLowerLeg'] = [
        s_rll(u) * R.from_euler('x', 0.12 * np.sin(np.pi * u))
        for u in times
    ]
    
    for b in start_rot:
        if b not in keys:
            s_b = Slerp([0, 1], R.from_quat([start_rot[b], end_rot[b]]))
            keys[b] = [s_b(u) for u in times]
            
    return times, keys


def condition(character, rotations, positions, rig):
    count = len(positions)
    values = {bone: np.array(track) for bone, track in rotations.items()}
    # Reference-guided turn conditioning: replace flat 2-point linear Slerp with
    # coordinated hips, torso, spotting head, gathered arms, and stepping legs.
    interval = (6.25, 7.8) if character == 'seraphina' else (7.45, 8.85)
    start, end = [round(t*24) for t in interval]
    start_rot = {bone: values[bone][start] for bone in values}
    end_rot = {bone: values[bone][end] for bone in values}
    
    if character == 'seraphina':
        key_times, key_rots = build_seraphina_turn_keyframes(start_rot, end_rot)
    else:
        key_times, key_rots = build_crimson_turn_keyframes(start_rot, end_rot)
        
    for bone, track in values.items():
        bone_slerp = Slerp(key_times, R.from_quat([k.as_quat() for k in key_rots[bone]]))
        for frame in range(start, end+1):
            u = (frame - start) / (end - start)
            track[frame] = bone_slerp(u).as_quat()
    limits = {
        'hips': ('YXZ', [.52, .16, .20]),
        'spine': ('YXZ', [.22, .12, .16]),
        'chest': ('YXZ', [.25, .12, .16]),
        'neck': ('XYZ', [.10, .16, .10]),
        'head': ('XYZ', [.16, .30, .16]),
    }
    for bone, (order, bounds) in limits.items():
        angles = R.from_quat(values[bone]).as_euler(order)
        values[bone] = R.from_euler(order, soft_clip(angles, bounds)).as_quat()
    for side, sign in [('left', 1), ('right', -1)]:
        # Enforce hinge-like elbows/knees with continuous, pop-free twist blending
        upper_tracks, elbow_tracks = [], []
        rest_axis = np.array([sign, 0, 0])
        for upper_q, lower_q in zip(values[side+'UpperArm'], values[side+'LowerArm']):
            upper, lower = R.from_quat(upper_q), R.from_quat(lower_q)
            direction = upper.apply(rest_axis)
            forearm = (upper*lower).apply(rest_axis)
            bend = np.arccos(np.clip(np.dot(direction, forearm), -1, 1))
            normal = np.cross(direction, forearm)
            norm_val = np.linalg.norm(normal)
            if norm_val > .005:
                x = direction * sign
                z = normal / norm_val * sign
                y = np.cross(z, x)
                hinge_frame = R.from_matrix(np.column_stack([x, y, z]))
                twist_target = np.clip((upper.inv()*hinge_frame).as_rotvec()[0], -1.25, 1.25)
                # Continuous cubic weight: fades twist smoothly as arm straightens to prevent pops
                w = np.clip((bend - 0.06) / 0.16, 0.0, 1.0)
                upper = upper * R.from_euler('x', twist_target * w * w * (3 - 2 * w))
            bend_clamped = np.clip(bend, .10, 2.30)
            if abs(bend - bend_clamped) > .01:
                norm_u = normal / norm_val if norm_val > .01 else np.array([0, 0, sign])
                ortho = np.cross(norm_u, direction)
                forearm = direction * np.cos(bend_clamped) + ortho * np.sin(bend_clamped)
            target_local = upper.inv().apply(forearm)
            b = target_local / max(1e-6, np.linalg.norm(target_local))
            dot = np.dot(rest_axis, b)
            if dot < -.9999:
                q_aim = R.from_rotvec(np.array([0, 1, 0]) * np.pi)
            else:
                q_vec = np.r_[np.cross(rest_axis, b), 1 + dot]
                q_aim = R.from_quat(q_vec / np.linalg.norm(q_vec))
            upper_tracks.append(upper.as_quat())
            elbow_tracks.append(q_aim.as_quat())
        values[side+'UpperArm'] = np.array(upper_tracks)
        values[side+'LowerArm'] = np.array(elbow_tracks)
        thigh = R.from_quat(values[side+'UpperLeg']).as_euler('XYZ')
        thigh[:, 0] = np.clip(thigh[:, 0], -.38, .26)
        thigh[:, 1] = soft_clip(thigh[:, 1], .06)
        thigh[:, 2] = soft_clip(thigh[:, 2], .18)
        values[side+'UpperLeg'] = R.from_euler('XYZ', thigh).as_quat()
        knee = np.clip(R.from_quat(values[side+'LowerLeg']).magnitude(), .038, .68)
        values[side+'LowerLeg'] = R.from_euler('x', knee[:, None]).as_quat()
        wrist = R.from_quat(values[side+'Hand']).as_euler('XYZ')
        values[side+'Hand'] = R.from_euler('XYZ', np.clip(wrist, [-.20, -.35, -.30], [.20, .35, .30])).as_quat()
    # 2. Crimson 5.5s akimbo hands-on-waist phrase (t in [4.6, 6.15]s, frames 110 to 148):
    # Enforces symmetric akimbo hands placed firmly on hips with elbows flared outward.
    if character == 'gothic_red':
        akimbo_targets = {
            'leftUpperArm': np.array([-0.458516, -0.001524, -0.250147, 0.852753]),
            'leftLowerArm': np.array([0.0, -0.882046, 0.177744, -0.436351]),
            'leftHand': np.array([0.0, -0.006205, 0.106551, 0.994288]),
            'rightUpperArm': np.array([-0.458516, 0.001524, 0.250147, 0.852753]),
            'rightLowerArm': np.array([0.0, 0.882046, -0.177744, -0.436351]),
            'rightHand': np.array([0.0, 0.006205, -0.106551, 0.994288]),
        }
        for f in range(110, 149):
            if f < 122:
                u = (f - 110) / 12.0
                w = u * u * (3.0 - 2.0 * u)
            elif f <= 138:
                w = 1.0
            else:
                u = (148 - f) / 10.0
                w = u * u * (3.0 - 2.0 * u)
            
            for bone, target_q in akimbo_targets.items():
                cur_q = values[bone][f]
                slerp_akimbo = Slerp([0, 1], R.from_quat([cur_q, target_q]))
                values[bone][f] = slerp_akimbo(w).as_quat()
    rates = {}
    for bone, track in values.items():
        speed = 2.4 if bone in limits else 3.5
        sigma = 1.3 if bone in limits else 1.15
        if 'Hand' in bone or 'Leg' in bone:
            speed = 2.8
            sigma = 1.1
        if any(finger in bone for finger in ['Index', 'Middle', 'Ring', 'Little', 'Thumb']):
            speed = 3.2
            sigma = 1.0
        values[bone] = smooth_rotations(track, sigma=sigma, speed=speed)
        rates[bone] = speed
    # Rebuild ankle counter-rotation and floor height after leg conditioning.
    # This preserves level soles and support contact instead of smoothing a
    # previously correct ankle independently of its parent joints.
    positions = gaussian_filter1d(np.array(positions), 1.8, axis=0, mode='nearest')
    positions[:, 0] = soft_clip(positions[:, 0], .15)
    positions[:, 2] = 0
    for indices in [range(1, count), range(count-2, -1, -1)]:
        previous_offset = -1 if indices.step > 0 else 1
        for i in indices:
            previous = positions[i+previous_offset, 0]
            positions[i, 0] = previous+np.clip(positions[i, 0]-previous, -.4/24, .4/24)
    for frame in range(count):
        hips = R.from_quat(values['hips'][frame])
        forward = hips.apply([0, 0, 1])
        heading = np.arctan2(forward[0], forward[2])
        floor = []
        for side, sign in [('left', 1), ('right', -1)]:
            thigh = hips*R.from_quat(values[side+'UpperLeg'][frame])
            calf = thigh*R.from_quat(values[side+'LowerLeg'][frame])
            foot_world = R.from_euler('y', heading+sign*.04)
            values[side+'Foot'][frame] = (calf.inv()*foot_world).as_quat()
            floor.append((hips.apply(rig[side+'UpperLeg'])+thigh.apply(rig[side+'LowerLeg']-rig[side+'UpperLeg'])+calf.apply(rig[side+'Foot']-rig[side+'LowerLeg']))[1])
        positions[frame, 1] = -1-min(floor)
    for bone in values:
        values[bone] = aligned(values[bone]).tolist()
    return values, positions.tolist(), {
        'method': 'offline tracking repair, anatomical limits and angular-rate conditioning',
        'repairedInterval': interval, 'maxLocalRadiansPerSecond': rates,
        'rotationKeyToleranceDegrees': .12, 'rootKeyToleranceLegLengths': .0003,
    }


def rotation_keys(times, quaternions, tolerance=.12):
    """Keep only keys needed to stay within a measured angular error."""
    times, rotations = np.asarray(times), R.from_quat(quaternions)
    kept = {0, len(times)-1}
    def split(first, last):
        if last-first < 2:
            return
        indices = np.arange(first+1, last)
        predicted = Slerp(times[[first, last]], rotations[[first, last]])(times[indices])
        errors = (predicted.inv()*rotations[indices]).magnitude()
        largest = int(errors.argmax())
        if errors[largest] > np.radians(tolerance):
            pivot = int(indices[largest]);kept.add(pivot)
            split(first, pivot);split(pivot, last)
    split(0, len(times)-1)
    return sorted(kept)


def position_keys(times, positions, tolerance=.0003):
    times, positions = np.asarray(times), np.asarray(positions)
    kept = {0, len(times)-1}
    def split(first, last):
        if last-first < 2:
            return
        indices = np.arange(first+1, last)
        u = ((times[indices]-times[first])/(times[last]-times[first]))[:, None]
        predicted = positions[first]*(1-u)+positions[last]*u
        errors = np.linalg.norm(positions[indices]-predicted, axis=1)
        largest = int(errors.argmax())
        if errors[largest] > tolerance:
            pivot = int(indices[largest]);kept.add(pivot)
            split(first, pivot);split(pivot, last)
    split(0, len(times)-1)
    return sorted(kept)
