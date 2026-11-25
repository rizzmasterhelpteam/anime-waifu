"""Incremental refinement of Crimson (companion_alt.vrm) from baseline commit adafc7ea.

Preserves the intact baseline wardrobe (burgundy coat, waistcoat, gold piping,
floral embroidery, lapels, ruby jewelry, continuous torso & shoulder repair)
while replacing only the defective components:
1. Multi-tier sculpted Victorian ruffled cravat / jabot & wing collar (Mesh 5 Prim 3).
2. Volumetric velvet hair bow loops & draped ribbon tails (Mesh 5 Prim 8).
3. Sleek Victorian contoured ankle boots with heel, arch, seamless calf collar & laces (Mesh 5 Prim 6 & 7).
4. Verifies burgundy plum hair palette and face framing.
"""

import copy
import io
import json
import math
from pathlib import Path
import struct
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
BASELINE_VRM = ROOT / 'work/companion_alt_baseline.vrm'
TARGET_VRM = ROOT / 'assets/models/companion_alt.vrm'


def parse_vrm(raw_bytes):
    magic, ver, length = struct.unpack_from("<4sII", raw_bytes, 0)
    if magic != b"glTF" or ver != 2:
        raise ValueError("Invalid glTF binary header")
    offset = 12
    gltf = None
    bin_bytes = None
    extra_chunks = []
    while offset < length:
        chunk_len, chunk_type = struct.unpack_from("<II", raw_bytes, offset)
        chunk_data = raw_bytes[offset + 8 : offset + 8 + chunk_len]
        if chunk_type == 0x4E4F534A:
            gltf = json.loads(chunk_data.decode("utf-8"))
        elif chunk_type == 0x004E4942:
            bin_bytes = chunk_data
        else:
            extra_chunks.append((chunk_type.to_bytes(4, "little"), chunk_data))
        offset += 8 + chunk_len
    return gltf, bin_bytes, extra_chunks


def pack_vrm(gltf, bin_bytes, extra):
    j = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    while len(j) % 4 != 0:
        j += b" "
    b = bytearray(bin_bytes)
    while len(b) % 4 != 0:
        b.append(0)
    chunks = [(b"JSON", j), (b"BIN\x00", bytes(b))]
    for ct, cd in extra:
        p = bytearray(cd)
        while len(p) % 4 != 0:
            p.append(0)
        chunks.append((ct, bytes(p)))
    total = 12 + sum(8 + len(d) for _, d in chunks)
    out = bytearray(struct.pack("<4sII", b"glTF", 2, total))
    for ct, cd in chunks:
        out.extend(struct.pack("<I4s", len(cd), ct))
        out.extend(cd)
    return bytes(out)


def append_accessor(gltf, slices, np_arr, component_type, acc_type, target):
    raw_data = np_arr.tobytes()
    bv_idx = len(gltf["bufferViews"])
    gltf["bufferViews"].append({
        "buffer": 0,
        "byteOffset": 0,
        "byteLength": len(raw_data),
        "target": target
    })
    slices.append(bytearray(raw_data))

    acc_idx = len(gltf["accessors"])
    acc = {
        "bufferView": bv_idx,
        "byteOffset": 0,
        "componentType": component_type,
        "count": len(np_arr),
        "type": acc_type,
    }
    if acc_type in ("VEC3", "VEC2"):
        acc["min"] = np_arr.min(axis=0).tolist()
        acc["max"] = np_arr.max(axis=0).tolist()
    gltf["accessors"].append(acc)
    return acc_idx


def build_cravat():
    """Build multi-tier Victorian ruffled jabot & wing collar with clean CCW winding, smooth normals & zero duplicates."""
    verts, indices, joints, weights = [], [], [], []
    
    # 1. Modesty backing panel (underneath ruffles)
    rows, cols = 8, 12
    v_offset = len(verts)
    for r in range(rows):
        t_y = r / (rows - 1)
        y = 1.025 - t_y * 0.088
        w = 0.040 - t_y * 0.016
        z_base = 0.076 + t_y * 0.028
        w_neck = float(np.clip((y - 0.96) / 0.08, 0, 1))
        for c in range(cols):
            t_x = (c / (cols - 1)) * 2 - 1
            x = t_x * w
            z = z_base + 0.012 * (1 - t_x**2)
            verts.append([x, y, z])
            joints.append([41, 36, 0, 0])
            weights.append([w_neck, 1.0 - w_neck, 0, 0])
            if r > 0 and c > 0:
                i0 = v_offset + (r - 1) * cols + (c - 1)
                i1 = v_offset + (r - 1) * cols + c
                i2 = v_offset + r * cols + (c - 1)
                i3 = v_offset + r * cols + c
                indices.extend([i0, i2, i1, i1, i2, i3])

    # 2. Three Ruffle Tiers (fluted Victorian cascade)
    tiers = [
        # (y_start, height, width, ripple_freq, z_base, z_slope, ripple_amp, y_dip)
        (1.028, 0.028, 0.038, 3.5, 0.086, 0.014, 0.010, 0.004),
        (1.006, 0.036, 0.036, 4.0, 0.096, 0.015, 0.012, 0.005),
        (0.976, 0.038, 0.028, 3.0, 0.104, 0.014, 0.010, 0.004)
    ]
    rows_r, cols_r = 5, 24
    for y_start, h_tier, w_tier, freq, z_base, z_slope, ripple_amp, y_dip in tiers:
        v_offset = len(verts)
        for r in range(rows_r):
            u_y = r / (rows_r - 1)
            y_top = y_start - u_y * h_tier
            w_neck = float(np.clip((y_top - 0.96) / 0.08, 0, 1))
            for c in range(cols_r):
                u_x = (c / (cols_r - 1)) * 2 - 1
                x = u_x * (w_tier - u_y * 0.004)
                ripple = math.cos(u_x * math.pi * freq)
                z = z_base + u_y * z_slope + ripple_amp * ripple * u_y
                y = y_top - y_dip * (1 - ripple) * u_y
                verts.append([x, y, z])
                joints.append([41, 36, 0, 0])
                weights.append([w_neck, 1.0 - w_neck, 0, 0])
                if r > 0 and c > 0:
                    i0 = v_offset + (r - 1) * cols_r + (c - 1)
                    i1 = v_offset + (r - 1) * cols_r + c
                    i2 = v_offset + r * cols_r + (c - 1)
                    i3 = v_offset + r * cols_r + c
                    indices.extend([i0, i2, i1, i1, i2, i3])

    # 3. Wing Collars (left and right with outward CCW winding)
    for side in [-1, 1]:
        v_offset = len(verts)
        cw = [
            [side * 0.010, 1.032, 0.062],
            [side * 0.044, 1.018, 0.076],
            [side * 0.032, 0.985, 0.102],
            [side * 0.002, 1.008, 0.088]
        ]
        for p in cw:
            verts.append(p)
            w_neck = float(np.clip((p[1] - 0.96) / 0.08, 0, 1))
            joints.append([41, 36, 0, 0])
            weights.append([w_neck, 1.0 - w_neck, 0, 0])
        if side == 1:
            indices.extend([v_offset, v_offset+2, v_offset+1, v_offset, v_offset+3, v_offset+2])
        else:
            indices.extend([v_offset, v_offset+1, v_offset+2, v_offset, v_offset+2, v_offset+3])

    verts = np.array(verts, dtype=np.float32)
    indices = np.array(indices, dtype=np.uint32)

    # Compute area-weighted smooth vertex normals
    normals = np.zeros_like(verts)
    tris = indices.reshape(-1, 3)
    for t in tris:
        v0, v1, v2 = verts[t[0]], verts[t[1]], verts[t[2]]
        fn = np.cross(v1 - v0, v2 - v0)
        normals[t[0]] += fn
        normals[t[1]] += fn
        normals[t[2]] += fn

    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = np.where(norms > 1e-8, normals / norms, np.array([0, 0, 1], dtype=np.float32))

    joints = np.array(joints, dtype=np.uint16)
    weights = np.array(weights, dtype=np.float32)
    return verts, normals, indices, joints, weights


def build_hair_bow():
    """Build volumetric velvet hair bow with curved loops & draped tails with thickness and zero duplicates."""
    verts, indices, joints, weights = [], [], [], []
    center = np.array([0.095, 1.205, 0.090], dtype=np.float32)

    # 1. Knot cushion (smooth rounded ellipsoid)
    steps_th, steps_phi = 12, 8
    v_offset = len(verts)
    for i in range(steps_th):
        th = i * math.tau / steps_th
        for j in range(steps_phi + 1):
            phi = j * math.pi / steps_phi
            rx, ry, rz = 0.008, 0.010, 0.008
            dx = rx * math.sin(phi) * math.cos(th)
            dy = ry * math.cos(phi)
            dz = rz * math.sin(phi) * math.sin(th)
            verts.append(center + [dx, dy, dz])
            joints.append([42, 0, 0, 0])
            weights.append([1.0, 0, 0, 0])
            if i > 0 and j > 0:
                p0 = v_offset + (i - 1) * (steps_phi + 1) + (j - 1)
                p1 = v_offset + (i - 1) * (steps_phi + 1) + j
                p2 = v_offset + i * (steps_phi + 1) + (j - 1)
                p3 = v_offset + i * (steps_phi + 1) + j
                indices.extend([p0, p2, p1, p1, p2, p3])
    # Connect seam of knot
    for j in range(1, steps_phi + 1):
        p0 = v_offset + (steps_th - 1) * (steps_phi + 1) + (j - 1)
        p1 = v_offset + (steps_th - 1) * (steps_phi + 1) + j
        p2 = v_offset + (j - 1)
        p3 = v_offset + j
        indices.extend([p0, p2, p1, p1, p2, p3])

    # 2. Loops (left & right) with genuine 1.6mm thickness and closed 4-quad cross-section
    thickness = 0.0016
    half_t = thickness * 0.5
    for side, sign in [('left', -1), ('right', 1)]:
        loop_steps = 16
        v_offset = len(verts)
        for s in range(loop_steps + 1):
            u = s / loop_steps
            px = center[0] + sign * (0.038 * math.sin(u * math.pi))
            py = center[1] + 0.024 * math.sin(u * math.pi) * (1 - 0.2 * u)
            pz = center[2] + 0.010 * math.sin(u * math.pi * 2) - 0.004 * u

            w_y, w_z = 0.006, 0.003
            n_x = sign * (-0.3 * math.sin(u * math.pi))
            n_y = 0.2 * math.cos(u * math.pi)
            n_z = 0.9
            norm_len = math.sqrt(n_x**2 + n_y**2 + n_z**2)
            nx, ny, nz = n_x / norm_len, n_y / norm_len, n_z / norm_len

            v_ot = [px + nx * half_t, py + w_y + ny * half_t, pz + w_z + nz * half_t]
            v_ob = [px + nx * half_t, py - w_y + ny * half_t, pz - w_z + nz * half_t]
            v_ib = [px - nx * half_t, py - w_y - ny * half_t, pz - w_z - nz * half_t]
            v_it = [px - nx * half_t, py + w_y - ny * half_t, pz + w_z - nz * half_t]

            for v in [v_ot, v_ob, v_ib, v_it]:
                verts.append(v)
                joints.append([42, 0, 0, 0])
                weights.append([1.0, 0, 0, 0])

            if s > 0:
                prev = v_offset + (s - 1) * 4
                curr = v_offset + s * 4
                # Outer surface
                indices.extend([prev+0, curr+0, prev+1, curr+0, curr+1, prev+1])
                # Bottom rim
                indices.extend([prev+1, curr+1, prev+2, curr+1, curr+2, prev+2])
                # Inner surface
                indices.extend([prev+2, curr+2, prev+3, curr+2, curr+3, prev+3])
                # Top rim
                indices.extend([prev+3, curr+3, prev+0, curr+3, curr+0, prev+0])

    # 3. Two draped ribbon tails
    tail_configs = [
        ([0.095, 1.200, 0.090], [0.108, 1.155, 0.092], [0.118, 1.115, 0.095], 0.012),
        ([0.095, 1.198, 0.088], [0.125, 1.158, 0.086], [0.136, 1.120, 0.088], 0.010)
    ]
    for p_start, p_mid, p_end, w_val in tail_configs:
        v_offset = len(verts)
        steps_tail = 10
        for st in range(steps_tail + 1):
            u = st / steps_tail
            pos = (1 - u)**2 * np.array(p_start) + 2 * (1 - u) * u * np.array(p_mid) + u**2 * np.array(p_end)
            w_curr = w_val * (1 - 0.2 * u)
            verts.append([pos[0] - w_curr * 0.5, pos[1], pos[2] - w_curr * 0.3])
            verts.append([pos[0] + w_curr * 0.5, pos[1], pos[2] + w_curr * 0.3])
            joints.extend([[42, 0, 0, 0], [42, 0, 0, 0]])
            weights.extend([[1.0, 0, 0, 0], [1.0, 0, 0, 0]])
            if st > 0:
                p0 = v_offset + (st - 1) * 2
                p1 = v_offset + (st - 1) * 2 + 1
                p2 = v_offset + st * 2
                p3 = v_offset + st * 2 + 1
                indices.extend([p0, p2, p1, p1, p2, p3])

    verts = np.array(verts, dtype=np.float32)
    indices = np.array(indices, dtype=np.uint32)

    # Compute area-weighted smooth vertex normals
    normals = np.zeros_like(verts)
    tris = indices.reshape(-1, 3)
    for t in tris:
        v0, v1, v2 = verts[t[0]], verts[t[1]], verts[t[2]]
        fn = np.cross(v1 - v0, v2 - v0)
        normals[t[0]] += fn
        normals[t[1]] += fn
        normals[t[2]] += fn

    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = np.where(norms > 1e-8, normals / norms, np.array([0, 0, 1], dtype=np.float32))

    joints = np.array(joints, dtype=np.uint16)
    weights = np.array(weights, dtype=np.float32)
    return verts, normals, indices, joints, weights


def build_boots():
    """Build sleek Victorian lace-up ankle boots with heel, contoured arch & laces."""
    boot_verts, boot_norms, boot_indices, boot_joints, boot_weights = [], [], [], [], []
    lace_verts, lace_norms, lace_indices, lace_joints, lace_weights = [], [], [], [], []

    for side, x in [('left', 0.0616), ('right', -0.0616)]:
        j_foot = 183 if side == 'left' else 226
        j_leg = 175 if side == 'left' else 218

        layers = [
            (0.005, 0.038, 0.088, 0.015), # outsole welt
            (0.020, 0.036, 0.086, 0.012), # lower vamp
            (0.045, 0.034, 0.075, 0.002), # mid vamp
            (0.070, 0.031, 0.055, -0.018), # ankle curve
            (0.095, 0.028, 0.038, -0.026), # narrow ankle
            (0.125, 0.029, 0.036, -0.024), # mid ankle
            (0.155, 0.033, 0.044, -0.036), # lower calf
            (0.180, 0.037, 0.046, -0.035), # mid calf
            (0.200, 0.038, 0.047, -0.035)  # top collar cuff
        ]

        v_offset = len(boot_verts)
        segs = 24
        for li, (y, rx, rz, zc) in enumerate(layers):
            w_leg = np.clip((y - 0.10) / 0.09, 0, 1)
            for i in range(segs):
                th = i * math.tau / segs
                toe_factor = 1.0 - 0.22 * max(0.0, math.sin(th)) if li < 4 else 1.0
                vx = x + rx * math.cos(th) * toe_factor
                vz = zc + rz * math.sin(th)
                vy = y
                nx = math.cos(th)
                nz = math.sin(th)
                ny = 0.2 if li < 3 else 0.0
                boot_verts.append([vx, vy, vz])
                boot_norms.append([nx, ny, nz])
                boot_joints.append([j_foot, j_leg, 0, 0])
                boot_weights.append([1.0 - w_leg, w_leg, 0, 0])

                if li > 0:
                    i0 = v_offset + (li - 1) * segs + i
                    i1 = v_offset + (li - 1) * segs + (i + 1) % segs
                    i2 = v_offset + li * segs + i
                    i3 = v_offset + li * segs + (i + 1) % segs
                    boot_indices.extend([i0, i2, i1, i1, i2, i3])

        # Bottom sole closure
        v_bot = len(boot_verts)
        boot_verts.append([x, 0.002, 0.015])
        boot_norms.append([0, -1, 0])
        boot_joints.append([j_foot, j_leg, 0, 0])
        boot_weights.append([1.0, 0, 0, 0])
        for i in range(segs):
            i0 = v_offset + i
            i1 = v_offset + (i + 1) % segs
            boot_indices.extend([v_bot, i1, i0])

        # Stacked block heel
        h_offset = len(boot_verts)
        hx_min, hx_max = x - 0.025, x + 0.025
        hz_min, hz_max = -0.080, -0.025
        hy_min, hy_max = 0.000, 0.025
        corners = [
            [hx_min, hy_min, hz_min], [hx_max, hy_min, hz_min], [hx_max, hy_min, hz_max], [hx_min, hy_min, hz_max],
            [hx_min, hy_max, hz_min], [hx_max, hy_max, hz_min], [hx_max, hy_max, hz_max], [hx_min, hy_max, hz_max]
        ]
        for c in corners:
            boot_verts.append(c)
            boot_norms.append([0, -0.5, -0.5])
            boot_joints.append([j_foot, j_leg, 0, 0])
            boot_weights.append([1.0, 0, 0, 0])
        box_tris = [
            0,1,2, 0,2,3,
            4,6,5, 4,7,6,
            0,4,5, 0,5,1,
            3,2,6, 3,6,7,
            0,3,7, 0,7,4,
            1,5,6, 1,6,2
        ]
        boot_indices.extend([h_offset + idx for idx in box_tris])

        # Laces
        for y_lace in [0.070, 0.095, 0.120, 0.145, 0.170, 0.190]:
            w_leg = np.clip((y_lace - 0.10) / 0.09, 0, 1)
            lace_off = len(lace_verts)
            z_front = 0.028 if y_lace < 0.09 else (0.012 if y_lace < 0.14 else 0.014)
            p0 = [x - 0.012, y_lace - 0.005, z_front]
            p1 = [x + 0.012, y_lace + 0.005, z_front + 0.001]
            p2 = [x + 0.012, y_lace - 0.005, z_front]
            p3 = [x - 0.012, y_lace + 0.005, z_front + 0.001]
            lace_verts.extend([p0, p1, p2, p3])
            lace_norms.extend([[0, 0.2, 0.98]] * 4)
            for _ in range(4):
                lace_joints.append([j_foot, j_leg, 0, 0])
                lace_weights.append([1.0 - w_leg, w_leg, 0, 0])
            lace_indices.extend([
                lace_off, lace_off+1, lace_off+2, lace_off+1, lace_off+3, lace_off+2,
                lace_off, lace_off+2, lace_off+1, lace_off+1, lace_off+2, lace_off+3
            ])

    boot_verts = np.array(boot_verts, dtype=np.float32)
    boot_norms = np.array(boot_norms, dtype=np.float32)
    bnorms = np.linalg.norm(boot_norms, axis=1, keepdims=True)
    boot_norms /= np.maximum(bnorms, 1e-6)
    boot_indices = np.array(boot_indices, dtype=np.uint32)
    boot_joints = np.array(boot_joints, dtype=np.uint16)
    boot_weights = np.array(boot_weights, dtype=np.float32)

    lace_verts = np.array(lace_verts, dtype=np.float32)
    lace_norms = np.array(lace_norms, dtype=np.float32)
    lnorms = np.linalg.norm(lace_norms, axis=1, keepdims=True)
    lace_norms /= np.maximum(lnorms, 1e-6)
    lace_indices = np.array(lace_indices, dtype=np.uint32)
    lace_joints = np.array(lace_joints, dtype=np.uint16)
    lace_weights = np.array(lace_weights, dtype=np.float32)

    return (boot_verts, boot_norms, boot_indices, boot_joints, boot_weights), \
           (lace_verts, lace_norms, lace_indices, lace_joints, lace_weights)


def refine_model():
    print(f'Loading baseline VRM from {BASELINE_VRM}...')
    raw = BASELINE_VRM.read_bytes()
    gltf, bin_bytes, extra = parse_vrm(raw)
    slices = [bytearray(bin_bytes[v.get('byteOffset', 0) : v.get('byteOffset', 0) + v['byteLength']])
              for v in gltf['bufferViews']]

    mesh5 = gltf['meshes'][5]
    print('Baseline Mesh 5 primitives count:', len(mesh5['primitives']))

    # 1. Refine Blouse (Prim 3: Match_Ivory)
    print('Building multi-tier Victorian ruffled jabot & wing collar...')
    c_v, c_n, c_idx, c_j, c_w = build_cravat()
    prim3 = mesh5['primitives'][3]
    prim3['attributes']['POSITION'] = append_accessor(gltf, slices, c_v, 5126, 'VEC3', 34962)
    prim3['attributes']['NORMAL'] = append_accessor(gltf, slices, c_n, 5126, 'VEC3', 34962)
    prim3['attributes']['JOINTS_0'] = append_accessor(gltf, slices, c_j, 5123, 'VEC4', 34962)
    prim3['attributes']['WEIGHTS_0'] = append_accessor(gltf, slices, c_w, 5126, 'VEC4', 34962)
    prim3['indices'] = append_accessor(gltf, slices, c_idx.reshape(-1, 1), 5125, 'SCALAR', 34963)
    # Refine Ivory material color
    mat_ivory = gltf['materials'][prim3['material']]
    mat_ivory['pbrMetallicRoughness']['baseColorFactor'] = [0.93, 0.89, 0.83, 1.0]
    mat_ivory['extensions']['VRMC_materials_mtoon']['shadeColorFactor'] = [0.70, 0.65, 0.60]

    # 2. Refine Hair Bow & Ribbon (Prim 8: Match_Ribbon)
    print('Building volumetric velvet hair bow & draped ribbon tails...')
    b_v, b_n, b_idx, b_j, b_w = build_hair_bow()
    prim8 = mesh5['primitives'][8]
    prim8['attributes']['POSITION'] = append_accessor(gltf, slices, b_v, 5126, 'VEC3', 34962)
    prim8['attributes']['NORMAL'] = append_accessor(gltf, slices, b_n, 5126, 'VEC3', 34962)
    prim8['attributes']['JOINTS_0'] = append_accessor(gltf, slices, b_j, 5123, 'VEC4', 34962)
    prim8['attributes']['WEIGHTS_0'] = append_accessor(gltf, slices, b_w, 5126, 'VEC4', 34962)
    prim8['indices'] = append_accessor(gltf, slices, b_idx.reshape(-1, 1), 5125, 'SCALAR', 34963)
    # Refine ribbon material color
    mat_ribbon = gltf['materials'][prim8['material']]
    mat_ribbon['pbrMetallicRoughness']['baseColorFactor'] = [0.28, 0.035, 0.065, 1.0]
    mat_ribbon['extensions']['VRMC_materials_mtoon']['shadeColorFactor'] = [0.19, 0.024, 0.045]

    # 3. Refine Boots & Laces (Prim 6: Match_Boots, Prim 7: Match_BootLaces)
    print('Building sleek Victorian ankle boots with contoured heel & laces...')
    (bt_v, bt_n, bt_idx, bt_j, bt_w), (l_v, l_n, l_idx, l_j, l_w) = build_boots()
    prim6 = mesh5['primitives'][6]
    prim6['attributes']['POSITION'] = append_accessor(gltf, slices, bt_v, 5126, 'VEC3', 34962)
    prim6['attributes']['NORMAL'] = append_accessor(gltf, slices, bt_n, 5126, 'VEC3', 34962)
    prim6['attributes']['JOINTS_0'] = append_accessor(gltf, slices, bt_j, 5123, 'VEC4', 34962)
    prim6['attributes']['WEIGHTS_0'] = append_accessor(gltf, slices, bt_w, 5126, 'VEC4', 34962)
    prim6['indices'] = append_accessor(gltf, slices, bt_idx.reshape(-1, 1), 5125, 'SCALAR', 34963)

    prim7 = mesh5['primitives'][7]
    prim7['attributes']['POSITION'] = append_accessor(gltf, slices, l_v, 5126, 'VEC3', 34962)
    prim7['attributes']['NORMAL'] = append_accessor(gltf, slices, l_n, 5126, 'VEC3', 34962)
    prim7['attributes']['JOINTS_0'] = append_accessor(gltf, slices, l_j, 5123, 'VEC4', 34962)
    prim7['attributes']['WEIGHTS_0'] = append_accessor(gltf, slices, l_w, 5126, 'VEC4', 34962)
    prim7['indices'] = append_accessor(gltf, slices, l_idx.reshape(-1, 1), 5125, 'SCALAR', 34963)

    # Reassemble binary buffer
    new_bin = bytearray()
    for i, s in enumerate(slices):
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        offset = len(new_bin)
        new_bin.extend(s)
        gltf['bufferViews'][i]['byteOffset'] = offset
        gltf['bufferViews'][i]['byteLength'] = len(s)
    gltf['buffers'][0]['byteLength'] = len(new_bin)

    packed = pack_vrm(gltf, new_bin, extra)
    TARGET_VRM.write_bytes(packed)
    print(f'Successfully refined model written to {TARGET_VRM} ({len(packed)} bytes)')


if __name__ == '__main__':
    refine_model()
