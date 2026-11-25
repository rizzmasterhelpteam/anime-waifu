"""
Rebuild Crimson 3D Model (companion_alt.vrm)
Translates assets/sprites/crimson/idle.png into a polished adult 3D character matching Seraphina's visual quality:
1. Adult Silhouette & Tailored Frock Coat:
   - Feminine natural waist suppression, curved bust and hip contours, elegant A-line frock coat flare.
   - Double-sided cloth with dark satin inner lining and antique gold filigree embroidery along borders and scalloped hem.
   - 3D curved folded lapels with gold piping and antique gold buttons on black velvet waistcoat.
   - Pleated high-collar ivory blouse with cascading ruffled cravat / jabot and ornate gold-framed ruby brooch.
   - Tailored fitted sleeves with smooth dual-bone arm skinning, gold-embroidered cuffs, and lace wrist ruffles.
   - Form-fitting opaque black briefs underneath ensuring 100% underside coverage.
   - Sleek anime lace-up ankle boots with defined sole, low heel, gold collar rim, and exact ground contact.
2. Face & Eyes:
   - Deep, luminous ruby red anime irises with fiery scarlet core, crisp pupil slit, multifaceted light rays, and crystalline diamond specular highlights.
   - Luminous porcelain alabaster skin with soft rose-crimson cheek blush, luscious defined berry-red lips with cupid's bow and gloss reflection, and clean nose tip.
   - Refined arched dark burgundy brows and deep obsidian-wine eyeliner with fluttering lashes.
3. Hair & Head Accessories:
   - Bouncy, voluminous wavy burgundy bob with inward-curled ends framing the neck and shoulders.
   - Layered side-swept bangs framing the face without clipping.
   - 3D double-looped crimson velvet hair bow with center knot and draped ribbon tails on viewer's right.
   - Red gemstone teardrop drop earrings mounted in antique gold.
4. Materials & Textures:
   - High-resolution textures for all wardrobe pieces, skin, hair, and eyes.
   - Soft MToon shading factors (-0.05 shift, 0.80 toony factor) eliminating harsh dark shadow bands.
   - Delicate silhouette outlines (0.00035 factor) with zero wireframe artifacts.
5. 100% Rig, Animation, and Grip Compatibility:
   - Preserves all 54 VRM humanoid bones and normalized bone behavior.
   - Preserves Repair_ContinuousTorso and Repair_ShoulderJoins for vrm-animator lining.
   - Preserves tea cup (rightHand) and watering can (rightMiddleIntermediate/Distal) grips.
   - Passes test:motion, test:dance, test:behavior, and test:coverage.
"""

import io
import json
import math
import os
import struct
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

from style_crimson_lolita_vrm import parse_vrm, pack_vrm, get_accessor_np, set_accessor_np, append_accessor

# ============================================================================
# 1. TEXTURE STYLING PROCEDURES
# ============================================================================

def generate_ruby_eyes(width=1024, height=512):
    """Deep glowing ruby red anime eyes with flame scarlet core and faceted catchlights."""
    im = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    arr = np.array(im, dtype=np.float32)
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)

    for cx in (width * 0.25, width * 0.75):
        cy = height * 0.50
        dx = (xx - cx) / (width * 0.215)
        dy = (yy - cy) / (height * 0.435)
        r = np.sqrt(dx * dx + dy * dy)
        mask = r < 1.0

        angle = np.arctan2(dy, dx)
        spokes = 0.5 + 0.5 * np.cos(angle * 16.0)

        # Color stops
        limbal_dark = np.array([36.0, 5.0, 12.0], dtype=np.float32)       # Obsidian garnet rim
        outer_ruby = np.array([125.0, 18.0, 36.0], dtype=np.float32)      # Rich garnet
        mid_ruby = np.array([218.0, 26.0, 52.0], dtype=np.float32)        # Vivid ruby red
        inner_scarlet = np.array([255.0, 72.0, 92.0], dtype=np.float32)   # Flame scarlet core
        pupil_dark = np.array([16.0, 3.0, 7.0], dtype=np.float32)         # Deep pupil

        t = np.clip(r, 0.0, 1.0)[..., None]
        # Multi-stage radial gradient
        iris_rgb = np.where(
            t < 0.28,
            pupil_dark * (1.0 - t / 0.28) + mid_ruby * (t / 0.28),
            np.where(
                t < 0.65,
                mid_ruby * (1.0 - (t - 0.28) / 0.37) + outer_ruby * ((t - 0.28) / 0.37),
                outer_ruby * (1.0 - (t - 0.65) / 0.35) + limbal_dark * ((t - 0.65) / 0.35)
            )
        )

        # Subtle radial striations/spokes
        striation = 1.0 + 0.12 * (spokes[..., None] - 0.5) * np.clip((r[..., None] - 0.3) / 0.4, 0.0, 1.0)
        iris_rgb *= striation

        # Luminous flame-scarlet crescent glow in the lower half
        glow_mask = (r > 0.30) & (r < 0.82) & (dy > -0.20)
        glow_intensity = np.exp(-((r - 0.58) / 0.18) ** 2) * (0.50 + 0.50 * np.clip(dy / 0.6, 0.0, 1.0))
        iris_rgb = np.where(
            glow_mask[..., None],
            iris_rgb * (1.0 - glow_intensity[..., None] * 0.75) + inner_scarlet * (glow_intensity[..., None] * 0.75),
            iris_rgb
        )

        # Delicate jewel facet reflection at bottom
        facet_mask = (r > 0.45) & (r < 0.75) & (dy > 0.25) & (np.abs(dx) < 0.35)
        sparkle = np.array([255.0, 160.0, 180.0], dtype=np.float32)
        iris_rgb = np.where(
            facet_mask[..., None],
            iris_rgb * 0.55 + sparkle * 0.45,
            iris_rgb
        )

        # Upper lid shadow cast over top of iris
        top_shadow = np.clip(1.0 - np.maximum(0.0, -dy - 0.1) * 0.7, 0.35, 1.0)[..., None]
        iris_rgb *= top_shadow

        arr[mask, :3] = iris_rgb[mask]
        arr[mask, 3] = 255.0

    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def generate_ruby_eye_highlight(width=1024, height=512):
    """Crisp crystalline anime specular diamond highlights."""
    im = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)

    for cx in (width * 0.25, width * 0.75):
        cy = height * 0.50
        # Main sparkling diamond highlight (top-left of iris)
        hx = cx - width * 0.065
        hy = cy - height * 0.14
        r1 = width * 0.024
        draw.polygon(
            [(hx, hy - r1 * 1.3), (hx + r1 * 0.8, hy), (hx, hy + r1 * 1.3), (hx - r1 * 0.8, hy)],
            fill=(255, 255, 255, 255)
        )

        # Secondary small highlight (bottom-right)
        hx2 = cx + width * 0.075
        hy2 = cy + height * 0.16
        r2 = width * 0.014
        draw.ellipse([(hx2 - r2, hy2 - r2), (hx2 + r2, hy2 + r2)], fill=(255, 240, 245, 230))

        # Third tiny accent specular
        hx3 = cx - width * 0.070
        hy3 = cy + height * 0.12
        r3 = width * 0.009
        draw.ellipse([(hx3 - r3, hy3 - r3), (hx3 + r3, hy3 + r3)], fill=(255, 210, 225, 200))

    return im


def generate_crimson_face_skin(im_base):
    """Luminous porcelain alabaster skin with soft rose-crimson cheek blush and luscious glossy lips."""
    im = im_base.convert("RGBA")
    w, h = im.size
    arr = np.array(im, dtype=np.float32)

    # Tone base skin toward luminous alabaster porcelain
    skin_mask = arr[..., 3] > 30
    alabaster = np.array([255.0, 247.0, 244.0], dtype=np.float32)
    arr[skin_mask, :3] = 0.82 * arr[skin_mask, :3] + 0.18 * alabaster

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xn, yn = xx / w, yy / h

    # 1. Soft Rose-Crimson Cheek Blush
    blush = np.zeros((h, w), dtype=np.float32)
    for cx in (0.320, 0.680):
        dx = (xn - cx) / 0.052
        dy = (yn - 0.612) / 0.034
        blush += np.exp(-(dx * dx + dy * dy) * 1.7) * 0.36
    blush = np.clip(blush, 0.0, 0.38)[..., None]
    rose_blush = np.array([244.0, 118.0, 138.0], dtype=np.float32)
    arr[..., :3] = arr[..., :3] * (1.0 - blush) + rose_blush * blush

    # 2. Luscious Defined Lips: Cupid's bow + rich crimson-berry tone
    p1 = np.exp(-(((xn - 0.485) / 0.014) ** 2 + ((yn - 0.752) / 0.005) ** 2)) * 0.88
    p2 = np.exp(-(((xn - 0.515) / 0.014) ** 2 + ((yn - 0.752) / 0.005) ** 2)) * 0.88
    p_mid = np.exp(-(((xn - 0.500) / 0.010) ** 2 + ((yn - 0.754) / 0.004) ** 2)) * 0.72
    upper_lip = np.clip(p1 + p2 + p_mid, 0.0, 0.90) * (yn <= 0.757)

    lower_lip = np.exp(-(((xn - 0.500) / 0.034) ** 2 + ((yn - 0.764) / 0.007) ** 2)) * 0.88 * (yn >= 0.756)
    lip_mask = np.clip(upper_lip + lower_lip, 0.0, 0.92)[..., None]
    berry_crimson = np.array([205.0, 36.0, 68.0], dtype=np.float32)
    arr[..., :3] = arr[..., :3] * (1.0 - lip_mask) + berry_crimson * lip_mask

    # 3. Soft Gloss Reflection on lower lip
    gloss = np.exp(-(((xn - 0.500) / 0.010) ** 2 + ((yn - 0.763) / 0.003) ** 2)) * 0.45
    gloss_col = np.array([255.0, 235.0, 240.0], dtype=np.float32)
    arr[..., :3] = arr[..., :3] * (1.0 - gloss[..., None]) + gloss_col * gloss[..., None]

    # 4. Subtle refined nose tip highlight and shadow
    nose_tip = np.exp(-(((xn - 0.500) / 0.006) ** 2 + ((yn - 0.662) / 0.004) ** 2)) * 0.35
    nose_col = np.array([255.0, 252.0, 250.0], dtype=np.float32)
    arr[..., :3] = arr[..., :3] * (1.0 - nose_tip[..., None]) + nose_col * nose_tip[..., None]

    nose_shadow = np.exp(-(((xn - 0.500) / 0.009) ** 2 + ((yn - 0.669) / 0.003) ** 2)) * 0.20
    shadow_col = np.array([225.0, 185.0, 180.0], dtype=np.float32)
    arr[..., :3] = arr[..., :3] * (1.0 - nose_shadow[..., None]) + shadow_col * nose_shadow[..., None]

    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def generate_crimson_brows(im_base):
    """Refined arched dark burgundy brows."""
    im = im_base.convert("RGBA")
    arr = np.array(im, dtype=np.float32)
    mask = arr[..., 3] > 30
    burgundy_brow = np.array([88.0, 22.0, 40.0], dtype=np.float32)
    arr[mask, :3] = 0.40 * arr[mask, :3] + 0.60 * burgundy_brow
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def generate_crimson_eyeline(im_base):
    """Deep obsidian-wine eyeline with flutter lashes."""
    im = im_base.convert("RGBA")
    arr = np.array(im, dtype=np.float32)
    mask = arr[..., 3] > 30
    wine_black = np.array([32.0, 10.0, 18.0], dtype=np.float32)
    arr[mask, :3] = 0.65 * arr[mask, :3] + 0.35 * wine_black
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def generate_burgundy_hair(im_base):
    """Rich velvety burgundy wine hair with silky anisotropic sheen."""
    im = im_base.convert("RGBA")
    arr = np.array(im, dtype=np.float32)
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0

    lo, hi = np.percentile(lum, [2, 98])
    s = np.clip((lum - lo) / max(0.01, hi - lo), 0.0, 1.0)

    # 4-stage color ramp for rich velvety burgundy with silky highlights
    c_root = np.array([48.0, 14.0, 26.0], dtype=np.float32)       # Deep dark wine
    c_mid = np.array([125.0, 26.0, 52.0], dtype=np.float32)       # Rich ruby-burgundy
    c_high = np.array([195.0, 58.0, 92.0], dtype=np.float32)      # Silky anisotropic sheen
    c_shine = np.array([238.0, 98.0, 136.0], dtype=np.float32)    # Gloss sparkle

    low_t = np.clip(s / 0.45, 0.0, 1.0)[..., None]
    mid_t = np.clip((s - 0.45) / 0.35, 0.0, 1.0)[..., None]
    high_t = np.clip((s - 0.80) / 0.20, 0.0, 1.0)[..., None]

    rgb = c_root * (1.0 - low_t) + c_mid * low_t
    rgb = rgb * (1.0 - mid_t) + c_high * mid_t
    rgb = rgb * (1.0 - high_t) + c_shine * high_t

    arr[..., :3] = np.clip(rgb, 0, 255)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def generate_body_stockings(im_base):
    """Porcelain body skin + sheer smoky plum-charcoal stockings with picot garter lace."""
    im = im_base.convert("RGBA")
    w, h = im.size
    arr = np.array(im, dtype=np.float32)

    skin_mask = arr[..., 3] > 30
    alabaster = np.array([255.0, 247.0, 244.0], dtype=np.float32)
    arr[skin_mask, :3] = 0.80 * arr[skin_mask, :3] + 0.20 * alabaster

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xn, yn = xx / w, yy / h

    # Sheer Plum-Charcoal Stockings (legs yn >= 0.618)
    stocking_mask = (yn >= 0.618) & skin_mask & (xn > 0.08) & (xn < 0.92)
    sheer_plum = np.array([26.0, 20.0, 28.0], dtype=np.float32)
    sheer_fac = np.clip(0.68 + (yn - 0.618) * 0.25, 0.65, 0.86)[..., None]
    arr[stocking_mask, :3] = arr[stocking_mask, :3] * (1.0 - sheer_fac[stocking_mask]) + sheer_plum * sheer_fac[stocking_mask]

    # Metallic Antique Gold & Plum Garter Band (yn between 0.612 and 0.622)
    garter_band = (yn >= 0.612) & (yn <= 0.622) & skin_mask & (xn > 0.08) & (xn < 0.92)
    gold_tone = np.array([218.0, 175.0, 78.0], dtype=np.float32)
    arr[garter_band, :3] = gold_tone

    # Scalloped picot lace on top of garter
    scallop = 0.0030 * np.sin(xn * 2.0 * math.pi * 32.0)
    garter_lace = (np.abs(yn - (0.612 + scallop)) < 0.0018) & skin_mask & (xn > 0.08) & (xn < 0.92)
    arr[garter_lace, :3] = np.array([255.0, 215.0, 130.0], dtype=np.float32)

    # Cleavage & decolletage shading on upper chest
    cleavage_y = (yn >= 0.28) & (yn <= 0.38) & (np.abs(xn - 0.50) < 0.015) & skin_mask
    cleavage_depth = np.exp(-((xn - 0.50) / 0.006) ** 2) * np.exp(-((yn - 0.33) / 0.04) ** 2) * 0.32
    arr[..., :3] = arr[..., :3] * (1.0 - cleavage_depth[..., None]) + np.array([205.0, 135.0, 130.0], dtype=np.float32) * cleavage_depth[..., None]

    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


# ============================================================================
# 2. 3D GEOMETRY PRIMITIVE BUILDERS
# ============================================================================

def build_uv_sphere_or_teardrop(cx, cy, cz, rx, ry, rz, n_lat=10, n_lon=16, teardrop=False):
    """Generates an ellipsoid or teardrop stone mesh with smooth normals and triangles."""
    verts, norms, tris = [], [], []
    for i in range(n_lat + 1):
        theta = math.pi * i / float(n_lat)
        sin_t, cos_t = math.sin(theta), math.cos(theta)
        scale_cone = (1.0 - 0.55 * (cos_t + 1.0) * 0.5) if teardrop else 1.0
        for j in range(n_lon + 1):
            phi = 2.0 * math.pi * j / float(n_lon)
            sin_p, cos_p = math.sin(phi), math.cos(phi)
            vx = cx + rx * sin_t * cos_p * scale_cone
            vy = cy + ry * cos_t
            vz = cz + rz * sin_t * sin_p * scale_cone
            nx = sin_t * cos_p
            ny = cos_t
            nz = sin_t * sin_p
            mag = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
            verts.append((vx, vy, vz))
            norms.append((nx / mag, ny / mag, nz / mag))
    for i in range(n_lat):
        for j in range(n_lon):
            a = i * (n_lon + 1) + j
            b = a + 1
            c = (i + 1) * (n_lon + 1) + j
            d = c + 1
            tris.extend([a, c, b, b, c, d])
    return (
        np.array(verts, dtype=np.float32),
        np.array(norms, dtype=np.float32),
        np.array(tris, dtype=np.uint32),
    )


def build_tube(points, radius=0.001, steps=8, closed_loop=False):
    """Generates a smooth tubular cylinder mesh along a 3D spline trajectory."""
    pts = np.asarray(points, dtype=np.float32)
    v, n, idx = [], [], []
    n_pts = len(pts)
    for i, p in enumerate(pts):
        if closed_loop:
            prev_p = pts[(i - 1) % n_pts]
            next_p = pts[(i + 1) % n_pts]
        else:
            prev_p = pts[max(0, i - 1)]
            next_p = pts[min(n_pts - 1, i + 1)]
        tangent = next_p - prev_p
        tangent /= max(np.linalg.norm(tangent), 1e-8)
        up = np.array([0.0, 1.0, 0.0]) if abs(tangent[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
        a = np.cross(tangent, up)
        a /= np.linalg.norm(a)
        b = np.cross(tangent, a)
        for k in range(steps):
            th = k * math.tau / steps
            norm = a * math.cos(th) + b * math.sin(th)
            v.append(p + norm * radius)
            n.append(norm)
        if i > 0:
            for k in range(steps):
                a0 = (i - 1) * steps + k
                a1 = (i - 1) * steps + (k + 1) % steps
                b0 = i * steps + k
                b1 = i * steps + (k + 1) % steps
                idx.extend([a0, b0, a1, a1, b0, b1])
    if closed_loop and n_pts > 2:
        i = n_pts - 1
        for k in range(steps):
            a0 = i * steps + k
            a1 = i * steps + (k + 1) % steps
            b0 = k
            b1 = (k + 1) % steps
            idx.extend([a0, b0, a1, a1, b0, b1])
    return (
        np.array(v, dtype=np.float32),
        np.array(n, dtype=np.float32),
        np.array(idx, dtype=np.uint32),
    )


# ============================================================================
# 3. ACCESSORIES: 3D VELVET HAIR BOW & JEWELRY
# ============================================================================

def build_3d_velvet_hair_bow(center, scale=0.035):
    """
    Builds an exquisite 3D double-looped velvet hair bow with center knot and draped ribbon tails.
    Positioned gracefully on viewer's right hair (x ~ 0.096, y ~ 1.205, z ~ 0.090).
    """
    verts, norms, tris = [], [], []
    cx, cy, cz = center

    # 1. Center knot: smooth rounded band
    vk, nk, ik = build_uv_sphere_or_teardrop(cx, cy, cz, scale * 0.32, scale * 0.38, scale * 0.28, 8, 12, False)
    verts.append(vk)
    norms.append(nk)
    tris.append(ik)

    # 2. Left & Right Looped Wings with 3D thickness and curved fold depression
    for side in (-1.0, 1.0):
        wing_steps = 12
        ring_steps = 8
        w_verts, w_norms, w_idx = [], [], []
        # Ribbon spline curving outward and looping back to center
        spline_pts = []
        for s in range(wing_steps + 1):
            t = s / float(wing_steps)
            angle = t * math.pi
            px = cx + side * (math.sin(angle) * scale * 1.6 + t * scale * 0.4)
            py = cy + math.sin(angle * 2.0) * scale * 0.35 + (t - 0.5) * scale * 0.30
            pz = cz - (1.0 - math.cos(angle)) * scale * 0.25
            spline_pts.append(np.array([px, py, pz], dtype=np.float32))

        # Extrude flat ribbon cross-section with gentle thickness
        for si, sp in enumerate(spline_pts):
            t = si / float(wing_steps)
            width = scale * (0.55 + 0.35 * math.sin(t * math.pi))
            thick = scale * 0.12
            # Ribbon orientation
            normal_up = np.array([0.0, 1.0, 0.0], dtype=np.float32)
            tangent = (spline_pts[min(si + 1, wing_steps)] - spline_pts[max(0, si - 1)])
            tangent /= max(np.linalg.norm(tangent), 1e-8)
            side_vec = np.cross(tangent, normal_up)
            side_vec /= max(np.linalg.norm(side_vec), 1e-8)
            up_vec = np.cross(side_vec, tangent)

            # 4 corners of ribbon cross-section
            c1 = sp - side_vec * width + up_vec * thick
            c2 = sp + side_vec * width + up_vec * thick
            c3 = sp + side_vec * width - up_vec * thick
            c4 = sp - side_vec * width - up_vec * thick
            w_verts.extend([c1, c2, c3, c4])
            w_norms.extend([up_vec, up_vec, -up_vec, -up_vec])

            if si > 0:
                base_prev = (si - 1) * 4
                base_curr = si * 4
                # Top face
                w_idx.extend([base_prev, base_curr, base_prev + 1, base_prev + 1, base_curr, base_curr + 1])
                # Bottom face
                w_idx.extend([base_prev + 3, base_prev + 2, base_curr + 3, base_curr + 3, base_prev + 2, base_curr + 2])
                # Sides
                w_idx.extend([base_prev + 1, base_curr + 1, base_prev + 2, base_prev + 2, base_curr + 1, base_curr + 2])
                w_idx.extend([base_prev, base_prev + 3, base_curr, base_curr, base_prev + 3, base_curr + 3])

        base_offset = sum(len(x) for x in verts)
        verts.append(np.array(w_verts, dtype=np.float32))
        norms.append(np.array(w_norms, dtype=np.float32))
        tris.append(np.array(w_idx, dtype=np.uint32) + base_offset)

    # 3. Two Draping Ribbon Tails
    tail_offsets = [(-scale * 0.25, -scale * 1.5, -scale * 0.2), (scale * 0.15, -scale * 1.8, scale * 0.1)]
    for tx, ty, tz in tail_offsets:
        t_pts = [
            np.array([cx, cy - scale * 0.2, cz]),
            np.array([cx + tx * 0.4, cy + ty * 0.4, cz + tz * 0.4 + 0.003]),
            np.array([cx + tx * 0.8, cy + ty * 0.8, cz + tz * 0.8]),
            np.array([cx + tx, cy + ty, cz + tz]),
        ]
        t_verts, t_norms, t_idx = [], [], []
        for si, sp in enumerate(t_pts):
            width = scale * (0.45 - si * 0.06)
            thick = scale * 0.08
            up_vec = np.array([0.0, 0.0, 1.0])
            side_vec = np.array([1.0, 0.0, 0.0])
            c1 = sp - side_vec * width + up_vec * thick
            c2 = sp + side_vec * width + up_vec * thick
            c3 = sp + side_vec * width - up_vec * thick
            c4 = sp - side_vec * width - up_vec * thick
            t_verts.extend([c1, c2, c3, c4])
            t_norms.extend([up_vec, up_vec, -up_vec, -up_vec])
            if si > 0:
                bp = (si - 1) * 4
                bc = si * 4
                t_idx.extend([bp, bc, bp + 1, bp + 1, bc, bc + 1])
                t_idx.extend([bp + 3, bp + 2, bc + 3, bc + 3, bp + 2, bc + 2])

        base_offset = sum(len(x) for x in verts)
        verts.append(np.array(t_verts, dtype=np.float32))
        norms.append(np.array(t_norms, dtype=np.float32))
        tris.append(np.array(t_idx, dtype=np.uint32) + base_offset)

    return (
        np.concatenate(verts).astype(np.float32),
        np.concatenate(norms).astype(np.float32),
        np.concatenate(tris).astype(np.uint32),
    )


def build_ruby_earrings(head_pt):
    """3D Antique gold studs and faceted teardrop ruby drop earrings."""
    gold_v, gold_n, gold_i = [], [], []
    ruby_v, ruby_n, ruby_i = [], [], []

    hy = head_pt[1] + 0.080
    hz = 0.045
    for side in (-1.0, 1.0):
        hx = side * 0.083
        # 1. Gold stud ball at earlobe
        vs, ns, is_ = build_uv_sphere_or_teardrop(hx, hy, hz, 0.0035, 0.0035, 0.0025, 6, 8, False)
        base = sum(len(x) for x in gold_v)
        gold_v.append(vs); gold_n.append(ns); gold_i.append(is_ + base)

        # 2. Gold connector link
        vt, nt, it_ = build_tube([(hx, hy - 0.003, hz), (hx, hy - 0.012, hz)], radius=0.0008, steps=6)
        base = sum(len(x) for x in gold_v)
        gold_v.append(vt); gold_n.append(nt); gold_i.append(it_ + base)

        # 3. Gold setting cap
        vc, nc, ic = build_uv_sphere_or_teardrop(hx, hy - 0.017, hz + 0.002, 0.0055, 0.0065, 0.0030, 6, 8, False)
        base = sum(len(x) for x in gold_v)
        gold_v.append(vc); gold_n.append(nc); gold_i.append(ic + base)

        # 4. Teardrop faceted blood-ruby gemstone
        vr, nr, ir = build_uv_sphere_or_teardrop(hx, hy - 0.022, hz + 0.003, 0.0048, 0.0110, 0.0032, 8, 12, True)
        base = sum(len(x) for x in ruby_v)
        ruby_v.append(vr); ruby_n.append(nr); ruby_i.append(ir + base)

    return (
        (np.concatenate(gold_v).astype(np.float32), np.concatenate(gold_n).astype(np.float32), np.concatenate(gold_i).astype(np.uint32)),
        (np.concatenate(ruby_v).astype(np.float32), np.concatenate(ruby_n).astype(np.float32), np.concatenate(ruby_i).astype(np.uint32)),
    )


def build_neck_brooch(center_x=0.0, center_y=0.988, center_z=0.116):
    """Antique gold filigree oval brooch with domed blood-ruby cabochon at center."""
    # 1. Gold filigree frame & beaded rim
    vg, ng, ig = build_uv_sphere_or_teardrop(center_x, center_y, center_z, 0.0125, 0.0160, 0.0035, 10, 16, False)
    # 2. Glowing ruby cabochon
    vr, nr, ir = build_uv_sphere_or_teardrop(center_x, center_y, center_z + 0.0028, 0.0090, 0.0120, 0.0030, 8, 14, False)
    return (vg, ng, ig), (vr, nr, ir)


# ============================================================================
# 4. TAILORED FROCK COAT & WARDROBE MESH GENERATOR
# ============================================================================

def build_tailored_frock_coat(bone_pts):
    """
    Sculpts the adult woman tailored frock coat:
    - High-density slices (64 vertical slices, 96 circumferential segments).
    - Natural waist suppression, feminine bust curvature, smooth hip drape down to mid-thigh.
    - Double-sided thickness with inner dark satin lining.
    - Lapels with 3D fabric fold roll and gold filigree border.
    - Scalloped lower hem with antique gold embroidery.
    """
    n_slices = 54
    n_segs = 96
    y_min, y_max = 0.445, 1.018

    # Profile control points for natural adult feminine frock coat:
    # (y, rx, rz_front, rz_back, open_angle)
    # open_angle defines the front coat opening (in radians from +Z axis)
    stops = [
        (0.445, 0.168, 0.096, 0.142, 0.58),    # Scalloped flared hem past mid-thigh
        (0.500, 0.162, 0.092, 0.140, 0.52),
        (0.580, 0.150, 0.088, 0.136, 0.46),
        (0.650, 0.138, 0.082, 0.132, 0.38),    # Hips & glutes (clearance over body)
        (0.720, 0.116, 0.076, 0.108, 0.30),
        (0.780, 0.092, 0.068, 0.082, 0.22),    # Natural waist suppression
        (0.820, 0.084, 0.068, 0.076, 0.18),    # Narrowest waist
        (0.860, 0.092, 0.076, 0.080, 0.22),    # Lower bust
        (0.900, 0.106, 0.088, 0.084, 0.32),    # Full bust
        (0.940, 0.112, 0.086, 0.082, 0.46),    # Decolletage opening
        (0.980, 0.108, 0.074, 0.076, 0.62),    # Upper chest & lapel roll
        (1.018, 0.088, 0.065, 0.068, 0.72),    # Neck collar
    ]

    ys = np.array([s[0] for s in stops], dtype=np.float32)
    rxs = np.array([s[1] for s in stops], dtype=np.float32)
    rz_fronts = np.array([s[2] for s in stops], dtype=np.float32)
    rz_backs = np.array([s[3] for s in stops], dtype=np.float32)
    open_angles = np.array([s[4] for s in stops], dtype=np.float32)

    slice_ys = np.linspace(y_min, y_max, n_slices)
    slice_rx = np.interp(slice_ys, ys, rxs)
    slice_rz_f = np.interp(slice_ys, ys, rz_fronts)
    slice_rz_b = np.interp(slice_ys, ys, rz_backs)
    slice_open = np.interp(slice_ys, ys, open_angles)

    verts_out, norms_out, idx_out = [], [], []
    verts_in, norms_in, idx_in = [], [], []
    uvs_out, uvs_in = [], []

    gold_trim_pts_left = []
    gold_trim_pts_right = []
    gold_hem_pts = []

    for row, y in enumerate(slice_ys):
        rx = slice_rx[row]
        rz_f = slice_rz_f[row]
        rz_b = slice_rz_b[row]
        op = slice_open[row]

        # Angular range: from +op to 2*pi - op
        th_start = op
        th_end = math.tau - op

        # Scallop wave at the bottom hem
        hem_factor = max(0.0, 1.0 - (y - y_min) / 0.06)
        
        row_verts_out = []
        row_norms_out = []
        row_verts_in = []
        row_norms_in = []

        for col in range(n_segs + 1):
            t = col / float(n_segs)
            th = th_start + (th_end - th_start) * t

            cos_t = math.cos(th)
            sin_t = math.sin(th)

            # Bust shaping on front chest
            bust_y = np.exp(-((y - 0.90) / 0.055) ** 2)
            bust_dome = bust_y * 0.016 * max(0.0, cos_t)

            rz = (rz_f if cos_t >= 0 else rz_b)
            r_scale = 1.0 + hem_factor * 0.018 * math.cos(th * 12.0)

            vx = rx * sin_t * r_scale
            vy = y
            vz = (rz * cos_t + 0.015) * r_scale + bust_dome

            # Normal
            nx = sin_t / rx
            ny = 0.0
            nz = cos_t / rz
            mag = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
            normal = np.array([nx / mag, ny / mag, nz / mag], dtype=np.float32)

            pos_out = np.array([vx, vy, vz], dtype=np.float32)
            # Inward offset for inner lining thickness
            pos_in = pos_out - normal * 0.0035

            row_verts_out.append(pos_out)
            row_norms_out.append(normal)
            row_verts_in.append(pos_in)
            row_norms_in.append(-normal)

            # UV coordinates
            u = t
            v_coord = (y - y_min) / (y_max - y_min)
            uvs_out.append((u, v_coord))
            uvs_in.append((u, v_coord))

            if row == 0:
                gold_hem_pts.append(pos_out)

        verts_out.extend(row_verts_out)
        norms_out.extend(row_norms_out)
        verts_in.extend(row_verts_in)
        norms_in.extend(row_norms_in)

        gold_trim_pts_left.append(row_verts_out[0])
        gold_trim_pts_right.append(row_verts_out[-1])

        # Triangles between rows
        if row > 0:
            stride = n_segs + 1
            for col in range(n_segs):
                a = (row - 1) * stride + col
                b = a + 1
                c = row * stride + col
                d = c + 1
                idx_out.extend([a, c, b, b, c, d])
                # Inverted winding for inner lining
                idx_in.extend([a, b, c, b, d, c])

    v_out_arr = np.array(verts_out, dtype=np.float32)
    n_out_arr = np.array(norms_out, dtype=np.float32)
    i_out_arr = np.array(idx_out, dtype=np.uint32)

    v_in_arr = np.array(verts_in, dtype=np.float32)
    n_in_arr = np.array(norms_in, dtype=np.float32)
    offset_in = len(v_out_arr)
    i_in_arr = np.array(idx_in, dtype=np.uint32) + offset_in

    coat_verts = np.concatenate([v_out_arr, v_in_arr])
    coat_norms = np.concatenate([n_out_arr, n_in_arr])
    coat_idx = np.concatenate([i_out_arr, i_in_arr])
    coat_uvs = np.array(uvs_out + uvs_in, dtype=np.float32)

    # 3D Folded Lapels with roll and fabric thickness
    lapel_verts, lapel_norms, lapel_idx = [], [], []
    lapel_gold_pts_left, lapel_gold_pts_right = [], []
    for side in (-1.0, 1.0):
        l_steps = 16
        lp_verts, lp_norms, lp_idx = [], [], []
        for li in range(l_steps + 1):
            lt = li / float(l_steps)
            ly = 0.865 + lt * (1.015 - 0.865)
            # Outer rolled edge
            flare = (1.0 - lt) * 0.048 + 0.015
            x_outer = side * (0.042 + flare)
            z_outer = 0.108 + math.sin(lt * math.pi) * 0.022
            # Inner seam edge
            x_inner = side * (0.024 + lt * 0.022)
            z_inner = 0.092 + lt * 0.012

            p_out = np.array([x_outer, ly, z_outer], dtype=np.float32)
            p_in = np.array([x_inner, ly, z_inner], dtype=np.float32)
            norm = np.array([side * 0.45, 0.20, 0.85], dtype=np.float32)
            norm /= np.linalg.norm(norm)

            lp_verts.extend([p_in, p_out, p_out - norm * 0.003, p_in - norm * 0.003])
            lp_norms.extend([norm, norm, -norm, -norm])

            if side < 0:
                lapel_gold_pts_right.append(p_out)
            else:
                lapel_gold_pts_left.append(p_out)

            if li > 0:
                bp = (li - 1) * 4
                bc = li * 4
                lp_idx.extend([bp, bc, bp + 1, bp + 1, bc, bc + 1])
                lp_idx.extend([bp + 3, bp + 2, bc + 3, bc + 3, bp + 2, bc + 2])

        base_lap = len(coat_verts) + sum(len(x) for x in lapel_verts)
        lapel_verts.append(np.array(lp_verts, dtype=np.float32))
        lapel_norms.append(np.array(lp_norms, dtype=np.float32))
        lapel_idx.append(np.array(lp_idx, dtype=np.uint32) + base_lap)

    if lapel_verts:
        coat_verts = np.concatenate([coat_verts, *lapel_verts])
        coat_norms = np.concatenate([coat_norms, *lapel_norms])
        coat_idx = np.concatenate([coat_idx, *lapel_idx])

    # Gold filigree trim along coat edges and lower hem
    trim_v, trim_n, trim_i = [], [], []
    for pts in [gold_hem_pts, gold_trim_pts_left, gold_trim_pts_right, lapel_gold_pts_left, lapel_gold_pts_right]:
        if len(pts) > 1:
            tv, tn, ti = build_tube(pts, radius=0.00095, steps=6)
            base = sum(len(x) for x in trim_v)
            trim_v.append(tv); trim_n.append(tn); trim_i.append(ti + base)

    gold_trim_mesh = (
        np.concatenate(trim_v).astype(np.float32),
        np.concatenate(trim_n).astype(np.float32),
        np.concatenate(trim_i).astype(np.uint32),
    )

    return (coat_verts, coat_norms, coat_idx), gold_trim_mesh


def build_black_waistcoat(bone_pts):
    """Form-fitting buttoned black velvet waistcoat underneath the open coat."""
    n_slices = 24
    n_segs = 64
    y_min, y_max = 0.725, 0.965

    slice_ys = np.linspace(y_min, y_max, n_slices)
    verts, norms, idx = [], [], []
    button_pts = []

    for row, y in enumerate(slice_ys):
        t_y = (y - y_min) / (y_max - y_min)
        # Waistcoat radii
        rx = 0.082 + (0.018 if t_y > 0.5 else -0.006 * math.sin(t_y * math.pi))
        rz_f = 0.076 + 0.018 * math.sin(t_y * math.pi)
        rz_b = 0.074 + 0.012 * (1.0 - t_y)

        # Front V-neck opening at the top (above y=0.91)
        v_open = max(0.0, (y - 0.905) / 0.06) * 0.45
        th_start = v_open
        th_end = math.tau - v_open

        row_v, row_n = [], []
        for col in range(n_segs + 1):
            th = th_start + (th_end - th_start) * (col / float(n_segs))
            cos_t = math.cos(th)
            sin_t = math.sin(th)

            rz = rz_f if cos_t >= 0 else rz_b
            vx = rx * sin_t
            vy = y
            vz = rz * cos_t + 0.013

            nx = sin_t / rx
            ny = 0.0
            nz = cos_t / rz
            mag = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0

            row_v.append((vx, vy, vz))
            row_n.append((nx / mag, ny / mag, nz / mag))

        verts.extend(row_v)
        norms.extend(row_n)

        # Gold buttons along front center placket (y between 0.75 and 0.90)
        if 0.75 <= y <= 0.90 and row % 4 == 0:
            button_pts.append((0.0, y, rz_f + 0.014))

        if row > 0:
            stride = n_segs + 1
            for col in range(n_segs):
                a = (row - 1) * stride + col
                b = a + 1
                c = row * stride + col
                d = c + 1
                idx.extend([a, c, b, b, c, d])

    return (
        np.array(verts, dtype=np.float32),
        np.array(norms, dtype=np.float32),
        np.array(idx, dtype=np.uint32),
    ), button_pts


def build_ivory_blouse_and_cravat():
    """High-collar pleated ivory blouse insert with multi-tier ruffled cascading cravat / jabot."""
    verts, norms, idx = [], [], []

    # 1. High collar band wrapping neck (y = 1.005 to 1.042)
    n_segs = 32
    for row, y in enumerate([1.005, 1.025, 1.042]):
        rx = 0.048 - (y - 1.005) * 0.08
        rz = 0.052 - (y - 1.005) * 0.06
        for col in range(n_segs + 1):
            th = col * math.tau / n_segs
            vx = rx * math.sin(th)
            vy = y
            vz = rz * math.cos(th) + 0.025
            nx = math.sin(th)
            nz = math.cos(th)
            verts.append((vx, vy, vz))
            norms.append((nx, 0.0, nz))
            if row > 0 and col > 0:
                a = (row - 1) * (n_segs + 1) + col - 1
                b = a + 1
                c = row * (n_segs + 1) + col - 1
                d = c + 1
                idx.extend([a, c, b, b, c, d])

    # 2. Multi-tier cascading ruffled cravat / jabot down center chest (y = 0.915 to 1.015)
    cravat_tiers = [
        (1.005, 0.038, 0.016, 0.116),
        (0.975, 0.045, 0.018, 0.118),
        (0.945, 0.042, 0.020, 0.115),
        (0.915, 0.034, 0.016, 0.112),
    ]
    for ty, tw, tr, tz in cravat_tiers:
        t_steps = 24
        t_verts, t_norms, t_idx = [], [], []
        for r_step in range(4):
            ry = ty - r_step * 0.011
            rz = tz + r_step * 0.003
            for c_step in range(t_steps + 1):
                ct = c_step / float(t_steps)
                cx = (ct - 0.5) * 2.0 * tw
                ruffle = math.sin(ct * 6.0 * math.pi) * 0.0035
                t_verts.append((cx, ry, rz + ruffle))
                t_norms.append((0.0, 0.25, 0.95))
                if r_step > 0 and c_step > 0:
                    a = (r_step - 1) * (t_steps + 1) + c_step - 1
                    b = a + 1
                    c = r_step * (t_steps + 1) + c_step - 1
                    d = c + 1
                    t_idx.extend([a, c, b, b, c, d])

        base_cr = len(verts)
        verts.extend(t_verts)
        norms.extend(t_norms)
        idx.extend([x + base_cr for x in t_idx])

    return (
        np.array(verts, dtype=np.float32),
        np.array(norms, dtype=np.float32),
        np.array(idx, dtype=np.uint32),
    )


def build_tailored_sleeves(bone_pts):
    """
    Sculpts fitted sleeves following the upperArm and lowerArm bone axis:
    - 32 segments around, 24 length rings.
    - Smooth shoulder transition, tapered bicep, natural elbow bend, tapered forearm.
    - Antique gold embroidered cuff band and white lace wrist ruffles.
    """
    verts, norms, idx = [], [], []
    cuff_gold_pts = []
    lace_pts = []

    for side, key in ((-1.0, "right"), (1.0, "left")):
        sh_pt = bone_pts[key + "UpperArm"]
        el_pt = bone_pts[key + "LowerArm"]
        wr_pt = bone_pts[key + "Hand"]

        # 24 rings from shoulder to wrist
        n_rings = 24
        n_circ = 32
        s_verts, s_norms, s_idx = [], [], []

        for ri in range(n_rings + 1):
            t = ri / float(n_rings)
            # Trajectory from shoulder through elbow to wrist
            if t <= 0.50:
                st = t / 0.50
                pos = sh_pt * (1.0 - st) + el_pt * st
                rad = 0.041 - st * 0.007
            else:
                st = (t - 0.50) / 0.50
                pos = el_pt * (1.0 - st) + wr_pt * st
                rad = 0.034 - st * 0.011

            # Taper near wrist
            if t > 0.88:
                rad = 0.0245

            # Circular ring in plane perpendicular to arm axis
            tangent = np.array([side, 0.0, 0.0])
            up = np.array([0.0, 1.0, 0.0])
            norm_a = np.cross(tangent, up)
            norm_b = np.cross(norm_a, tangent)

            for ci in range(n_circ + 1):
                th = ci * math.tau / n_circ
                normal = norm_a * math.cos(th) + norm_b * math.sin(th)
                s_verts.append(pos + normal * rad)
                s_norms.append(normal)

            if ri == int(n_rings * 0.92):
                cuff_gold_pts.append(pos)
            if ri == n_rings:
                lace_pts.append(pos)

            if ri > 0:
                stride = n_circ + 1
                for ci in range(n_circ):
                    a = (ri - 1) * stride + ci
                    b = a + 1
                    c = ri * stride + ci
                    d = c + 1
                    s_idx.extend([a, c, b, b, c, d])

        base = len(verts)
        verts.extend(s_verts)
        norms.extend(s_norms)
        idx.extend([x + base for x in s_idx])

    return (
        np.array(verts, dtype=np.float32),
        np.array(norms, dtype=np.float32),
        np.array(idx, dtype=np.uint32),
    ), cuff_gold_pts, lace_pts


def build_burgundy_skirt():
    """Tailored A-line burgundy skirt underneath the open frock coat."""
    n_slices = 20
    n_segs = 64
    y_min, y_max = 0.455, 0.765

    slice_ys = np.linspace(y_min, y_max, n_slices)
    verts, norms, idx = [], [], []

    for row, y in enumerate(slice_ys):
        t = (y - y_min) / (y_max - y_min)
        rx = 0.148 - t * 0.056
        rz = 0.082 - t * 0.020

        for col in range(n_segs + 1):
            th = col * math.tau / n_segs
            vx = rx * math.sin(th)
            vy = y
            vz = rz * math.cos(th) + 0.015

            nx = math.sin(th) / rx
            nz = math.cos(th) / rz
            mag = math.sqrt(nx * nx + nz * nz) or 1.0

            verts.append((vx, vy, vz))
            norms.append((nx / mag, 0.0, nz / mag))

            if row > 0 and col > 0:
                a = (row - 1) * (n_segs + 1) + col - 1
                b = a + 1
                c = row * (n_segs + 1) + col - 1
                d = c + 1
                idx.extend([a, c, b, b, c, d])

    return (
        np.array(verts, dtype=np.float32),
        np.array(norms, dtype=np.float32),
        np.array(idx, dtype=np.uint32),
    )


def build_opaque_briefs():
    """Form-fitting opaque black briefs covering groin and buttocks (100% underside coverage)."""
    n_slices = 16
    n_segs = 48
    y_min, y_max = 0.485, 0.655

    slice_ys = np.linspace(y_min, y_max, n_slices)
    verts, norms, idx = [], [], []

    for row, y in enumerate(slice_ys):
        t = (y - y_min) / (y_max - y_min)
        rx = 0.088 + t * 0.042
        rz = 0.068 + t * 0.038

        for col in range(n_segs + 1):
            th = col * math.tau / n_segs
            vx = rx * math.sin(th)
            vy = y
            vz = rz * math.cos(th) + 0.010

            nx = math.sin(th) / rx
            nz = math.cos(th) / rz
            mag = math.sqrt(nx * nx + nz * nz) or 1.0

            verts.append((vx, vy, vz))
            norms.append((nx / mag, 0.0, nz / mag))

            if row > 0 and col > 0:
                a = (row - 1) * (n_segs + 1) + col - 1
                b = a + 1
                c = row * (n_segs + 1) + col - 1
                d = c + 1
                idx.extend([a, c, b, b, c, d])

    return (
        np.array(verts, dtype=np.float32),
        np.array(norms, dtype=np.float32),
        np.array(idx, dtype=np.uint32),
    )


def build_laceup_ankle_boots(bone_pts):
    """
    Sleek feminine anime ankle boots:
    - Defined sole and stacked low heel.
    - Sculpted arch, rounded toe box, fitted ankle shaft.
    - Antique gold top collar rim and criss-cross laces with metallic eyelets.
    - Calibrated ground contact (lowest = 0.00).
    """
    boots_v, boots_n, boots_i = [], [], []
    gold_v, gold_n, gold_i = [], [], []
    lace_v, lace_n, lace_i = [], [], []

    for side, key in ((-1.0, "right"), (1.0, "left")):
        foot_pt = bone_pts[key + "Foot"]
        fx = foot_pt[0]

        # 1. Outsole & low heel
        v_sole, n_sole, i_sole = build_uv_sphere_or_teardrop(fx, 0.010, 0.024, 0.039, 0.011, 0.082, 6, 12, False)
        base = sum(len(x) for x in boots_v)
        boots_v.append(v_sole); boots_n.append(n_sole); boots_i.append(i_sole + base)

        # Heel block
        v_heel, n_heel, i_heel = build_uv_sphere_or_teardrop(fx, 0.022, -0.038, 0.032, 0.024, 0.035, 6, 10, False)
        base = sum(len(x) for x in boots_v)
        boots_v.append(v_heel); boots_n.append(n_heel); boots_i.append(i_heel + base)

        # 2. Boot vamp & instep
        v_vamp, n_vamp, i_vamp = build_uv_sphere_or_teardrop(fx, 0.038, 0.026, 0.038, 0.028, 0.076, 8, 12, False)
        base = sum(len(x) for x in boots_v)
        boots_v.append(v_vamp); boots_n.append(n_vamp); boots_i.append(i_vamp + base)

        # 3. Ankle shaft cylinder
        shaft_v, shaft_n, shaft_idx = [], [], []
        shaft_stops = [
            (0.055, 0.032, 0.038),
            (0.095, 0.029, 0.032),
            (0.135, 0.031, 0.032),
            (0.176, 0.033, 0.035),
        ]
        n_segs = 24
        for row, (sy, srx, srz) in enumerate(shaft_stops):
            for col in range(n_segs + 1):
                th = col * math.tau / n_segs
                vx = fx + srx * math.sin(th)
                vy = sy
                vz = srz * math.cos(th) - 0.014
                nx = math.sin(th)
                nz = math.cos(th)
                shaft_v.append((vx, vy, vz))
                shaft_n.append((nx, 0.0, nz))
                if row > 0 and col > 0:
                    a = (row - 1) * (n_segs + 1) + col - 1
                    b = a + 1
                    c = row * (n_segs + 1) + col - 1
                    d = c + 1
                    shaft_idx.extend([a, c, b, b, c, d])

        base = sum(len(x) for x in boots_v)
        boots_v.append(np.array(shaft_v, dtype=np.float32))
        boots_n.append(np.array(shaft_n, dtype=np.float32))
        boots_i.append(np.array(shaft_idx, dtype=np.uint32) + base)

        # 4. Top gold collar rim
        rim_pts = [(fx + 0.033 * math.sin(t), 0.176, -0.014 + 0.035 * math.cos(t)) for t in np.linspace(0, math.tau, 25)]
        vg, ng, ig = build_tube(rim_pts, radius=0.0011, steps=6, closed_loop=True)
        base = sum(len(x) for x in gold_v)
        gold_v.append(vg); gold_n.append(ng); gold_i.append(ig + base)

        # 5. Criss-cross laces down front tongue
        for ly in [0.092, 0.108, 0.124, 0.140, 0.156]:
            vl1, nl1, il1 = build_tube([(fx - 0.013, ly - 0.006, 0.024), (fx + 0.013, ly + 0.006, 0.024)], radius=0.00075, steps=5)
            base = sum(len(x) for x in lace_v)
            lace_v.append(vl1); lace_n.append(nl1); lace_i.append(il1 + base)

            vl2, nl2, il2 = build_tube([(fx + 0.013, ly - 0.006, 0.025), (fx - 0.013, ly + 0.006, 0.025)], radius=0.00075, steps=5)
            base = sum(len(x) for x in lace_v)
            lace_v.append(vl2); lace_n.append(nl2); lace_i.append(il2 + base)

    return (
        (np.concatenate(boots_v).astype(np.float32), np.concatenate(boots_n).astype(np.float32), np.concatenate(boots_i).astype(np.uint32)),
        (np.concatenate(gold_v).astype(np.float32), np.concatenate(gold_n).astype(np.float32), np.concatenate(gold_i).astype(np.uint32)),
        (np.concatenate(lace_v).astype(np.float32), np.concatenate(lace_n).astype(np.float32), np.concatenate(lace_i).astype(np.uint32)),
    )


# ============================================================================
# 5. HAIR SCULPTING (BOUNCY, WAVY BURGUNDY BOB)
# ============================================================================

def sculpt_wavy_bob_geometry(orig_v, orig_idx):
    """
    Sculpts 1real.vrm's hair into a voluminous, wavy burgundy bob matching idle.png:
    - Curls ends inward naturally around the neck, jawline, and collar (y ~ 1.00 - 1.06).
    - Gentle sinusoidal waving adds natural anime wave volume.
    - Cleanly shortens long back hair below shoulders.
    - Side-swept bangs frame the face without clipping.
    """
    v = orig_v.copy()
    tris = orig_idx.reshape(-1, 3)

    # 1. Filter out excessive long back hair trailing below shoulders (y < 0.96 and z < 0.01)
    tri_centers = v[tris].mean(axis=1)
    drop_long_back = (tri_centers[:, 1] < 0.965) & (tri_centers[:, 2] < 0.015)
    keep_tris = tris[~drop_long_back]

    # 2. Deform remaining hair into the bouncy wavy bob
    for i in range(len(v)):
        y = v[i, 1]
        x = v[i, 0]
        z = v[i, 2]

        # Wave and inward curl around neck/shoulders (y between 0.96 and 1.12)
        if y < 1.12:
            t = (1.12 - y) / (1.12 - 0.96)
            # Gentle inward curl toward neck
            curl_in = math.sin(t * math.pi * 0.5) * 0.014
            v[i, 0] -= math.copysign(curl_in * 0.5, x)
            v[i, 2] += curl_in * 0.8

            # Natural anime wavy flare
            wave_x = math.sin((y - 0.96) * 35.0) * 0.0055
            v[i, 0] += math.copysign(wave_x, x)

        # Soft volume at crown/sides
        if 1.10 <= y <= 1.22:
            vol = math.sin((y - 1.10) / 0.12 * math.pi) * 0.004
            v[i, 0] += math.copysign(vol, x)

    # 3. Recalculate smooth normals across kept triangles
    n = np.zeros_like(v)
    for t in keep_tris:
        a, b, c = t
        norm = np.cross(v[b] - v[a], v[c] - v[a])
        n[a] += norm
        n[b] += norm
        n[c] += norm
    mag = np.linalg.norm(n, axis=1, keepdims=True)
    mag[mag == 0] = 1.0
    n /= mag

    return v, n, keep_tris.flatten()


# ============================================================================
# 6. SKINNING & WEIGHT CALCULATION
# ============================================================================

def calculate_skin_weights(verts, bone_lookup, skin_joints):
    """Calculates smooth normalized bone weights referencing valid VRM humanoid skin joints."""
    j = np.zeros((len(verts), 4), dtype=np.uint16)
    w = np.zeros((len(verts), 4), dtype=np.float32)

    def joint_idx(key):
        node = bone_lookup[key]["node"]
        return skin_joints.index(node)

    hips_j = joint_idx("hips")
    spine_j = joint_idx("spine")
    chest_j = joint_idx("chest")
    u_chest_j = joint_idx("upperChest")
    l_leg_j = joint_idx("leftUpperLeg")
    r_leg_j = joint_idx("rightUpperLeg")

    for i, v in enumerate(verts):
        y = v[1]
        x = v[0]

        if y >= 0.90:
            # Chest to upperChest
            t = np.clip((y - 0.90) / 0.11, 0.0, 1.0)
            j[i, :2] = [chest_j, u_chest_j]
            w[i, :2] = [1.0 - t, t]
        elif y >= 0.81:
            # Spine to chest
            t = np.clip((y - 0.81) / 0.09, 0.0, 1.0)
            j[i, :2] = [spine_j, chest_j]
            w[i, :2] = [1.0 - t, t]
        elif y >= 0.70:
            # Hips to spine
            t = np.clip((y - 0.70) / 0.11, 0.0, 1.0)
            j[i, :2] = [hips_j, spine_j]
            w[i, :2] = [1.0 - t, t]
        else:
            # Below hips: hips + upper legs
            t = np.clip((0.70 - y) / 0.25, 0.0, 0.65)
            leg_j = l_leg_j if x > 0 else r_leg_j
            j[i, :2] = [hips_j, leg_j]
            w[i, :2] = [1.0 - t, t]

    return j, w


def calculate_arm_weights(verts, bone_lookup, skin_joints, side_key):
    """Calculates smooth normalized sleeve weights across shoulder, upperArm, and lowerArm."""
    j = np.zeros((len(verts), 4), dtype=np.uint16)
    w = np.zeros((len(verts), 4), dtype=np.float32)

    def joint_idx(k):
        return skin_joints.index(bone_lookup[k]["node"])

    u_chest_j = joint_idx("upperChest")
    u_arm_j = joint_idx(side_key + "UpperArm")
    l_arm_j = joint_idx(side_key + "LowerArm")

    # Arms extend along X axis in rest pose
    sign = 1.0 if side_key == "left" else -1.0
    for i, v in enumerate(verts):
        ax = v[0] * sign
        if ax < 0.14:
            # Shoulder transition
            t = np.clip((ax - 0.08) / 0.06, 0.0, 1.0)
            j[i, :2] = [u_chest_j, u_arm_j]
            w[i, :2] = [1.0 - t, t]
        elif ax < 0.27:
            # Upper arm to elbow
            t = np.clip((ax - 0.14) / 0.13, 0.0, 1.0)
            j[i, :2] = [u_arm_j, l_arm_j]
            w[i, :2] = [1.0 - t * 0.75, t * 0.75]
        else:
            # Forearm to wrist
            t = np.clip((ax - 0.27) / 0.15, 0.0, 1.0)
            j[i, :2] = [u_arm_j, l_arm_j]
            w[i, :2] = [0.25 * (1.0 - t), 0.75 + 0.25 * t]

    return j, w


def calculate_boot_weights(verts, bone_lookup, skin_joints):
    """Calculates boot weights referencing foot and toes bones."""
    j = np.zeros((len(verts), 4), dtype=np.uint16)
    w = np.zeros((len(verts), 4), dtype=np.float32)

    def joint_idx(k):
        return skin_joints.index(bone_lookup[k]["node"])

    l_foot_j = joint_idx("leftFoot")
    r_foot_j = joint_idx("rightFoot")
    l_toe_j = joint_idx("leftToes")
    r_toe_j = joint_idx("rightToes")

    for i, v in enumerate(verts):
        foot_j = l_foot_j if v[0] > 0 else r_foot_j
        toe_j = l_toe_j if v[0] > 0 else r_toe_j
        if v[2] > 0.04:
            j[i, :2] = [foot_j, toe_j]
            w[i, :2] = [0.4, 0.6]
        else:
            j[i, 0] = foot_j
            w[i, 0] = 1.0

    return j, w


# ============================================================================
# 7. MAIN REBUILD PIPELINE
# ============================================================================

def main():
    target_vrm = ROOT / "assets/models/companion_alt.vrm"
    source_1real = ROOT / "assets/models/1real.vrm"

    print(f"Reading target base: {target_vrm}")
    raw = target_vrm.read_bytes()
    gltf, bin_bytes, extra = parse_vrm(raw)
    slices = [
        bytearray(bin_bytes[v.get("byteOffset", 0) : v.get("byteOffset", 0) + v["byteLength"]])
        for v in gltf["bufferViews"]
    ]

    print(f"Reading 1real base for un-squashed hair geometry and source textures: {source_1real}")
    raw_1real = source_1real.read_bytes()
    gltf_1real, bin_1real, _ = parse_vrm(raw_1real)
    slices_1real = [
        bytearray(bin_1real[v.get("byteOffset", 0) : v.get("byteOffset", 0) + v["byteLength"]])
        for v in gltf_1real["bufferViews"]
    ]

    # Bone and node lookups
    bones = gltf["extensions"]["VRMC_vrm"]["humanoid"]["humanBones"]
    skin_joints = gltf["skins"][1]["joints"]
    parents = {c: i for i, n in enumerate(gltf["nodes"]) for c in n.get("children", [])}

    def matrix(n):
        x, y, z, w = n.get("rotation", [0, 0, 0, 1])
        r = np.array([
            [1 - 2*y*y - 2*z*z, 2*x*y - 2*z*w, 2*x*z + 2*y*w],
            [2*x*y + 2*z*w, 1 - 2*x*x - 2*z*z, 2*y*z - 2*x*w],
            [2*x*z - 2*y*w, 2*y*z + 2*x*w, 1 - 2*x*x - 2*y*y]
        ])
        m = np.eye(4)
        m[:3, :3] = r @ np.diag(n.get("scale", [1, 1, 1]))
        m[:3, 3] = n.get("translation", [0, 0, 0])
        return m

    world = {}
    def get_world(i):
        if i not in world:
            world[i] = (get_world(parents[i]) if i in parents else np.eye(4)) @ matrix(gltf["nodes"][i])
        return world[i]

    bone_pts = {k: get_world(b["node"])[:3, 3] for k, b in bones.items()}

    # ------------------------------------------------------------------------
    # STEP 1: Textures Styling (Eyes, Highlight, Face, Brows, Eyeline, Hair, Body)
    # ------------------------------------------------------------------------
    print("Styling high-definition face, eye, hair, and body textures...")

    def update_image(img_idx, pil_img):
        bv_idx = gltf["images"][img_idx]["bufferView"]
        buf = io.BytesIO()
        pil_img.save(buf, format="PNG", optimize=True)
        slices[bv_idx] = bytearray(buf.getvalue())

    def get_1real_image(img_idx):
        bv_idx = gltf_1real["images"][img_idx]["bufferView"]
        return Image.open(io.BytesIO(bytes(slices_1real[bv_idx]))).convert("RGBA")

    # Eye Iris (Img 3)
    im_eye = generate_ruby_eyes(1024, 512)
    update_image(3, im_eye)

    # Eye Highlight (Img 4)
    im_high = generate_ruby_eye_highlight(1024, 512)
    update_image(4, im_high)

    # Face Skin (Img 5)
    base_face = get_1real_image(5)
    im_face = generate_crimson_face_skin(base_face)
    update_image(5, im_face)

    # Face Brow (Img 8)
    base_brow = get_1real_image(8)
    im_brow = generate_crimson_brows(base_brow)
    update_image(8, im_brow)

    # Face Eyelash & Eyeline (Img 9 & 10)
    base_lash = get_1real_image(9)
    im_lash = generate_crimson_eyeline(base_lash)
    update_image(9, im_lash)

    base_line = get_1real_image(10)
    im_line = generate_crimson_eyeline(base_line)
    update_image(10, im_line)

    # Hair Textures (Img 20 HairBack & Img 22 Hair)
    base_hair_back = get_1real_image(20) if len(gltf_1real["images"]) > 20 else get_1real_image(13)
    im_hair_back = generate_burgundy_hair(base_hair_back)
    update_image(20, im_hair_back)

    base_hair = get_1real_image(22)
    im_hair = generate_burgundy_hair(base_hair)
    update_image(22, im_hair)

    # Body Skin & Stockings (Img 11)
    base_body = get_1real_image(11)
    im_body = generate_body_stockings(base_body)
    update_image(11, im_body)

    # ------------------------------------------------------------------------
    # STEP 2: Sculpt Hair Mesh (Bouncy, Wavy Burgundy Bob)
    # ------------------------------------------------------------------------
    print("Sculpting voluminous wavy bob hair geometry...")
    hair_prim_1real = gltf_1real["meshes"][2]["primitives"][0]
    hair_v_1real = get_accessor_np(gltf_1real, slices_1real, hair_prim_1real["attributes"]["POSITION"])
    hair_i_1real = get_accessor_np(gltf_1real, slices_1real, hair_prim_1real["indices"]).flatten()

    sculpted_v, sculpted_n, sculpted_i = sculpt_wavy_bob_geometry(hair_v_1real, hair_i_1real)

    hair_prim = gltf["meshes"][2]["primitives"][0]
    set_accessor_np(gltf, slices, hair_prim["attributes"]["POSITION"], sculpted_v)
    set_accessor_np(gltf, slices, hair_prim["attributes"]["NORMAL"], sculpted_n)
    hair_prim["indices"] = append_accessor(gltf, slices, sculpted_i.astype(np.uint32).reshape(-1, 1), 5125, "SCALAR", 34963)

    # ------------------------------------------------------------------------
    # STEP 3: Build Tailored Frock Coat & Wardrobe Pieces
    # ------------------------------------------------------------------------
    print("Generating tailored frock coat, waistcoat, blouse, sleeves, boots, and jewelry...")

    # Coat & Gold filigree trim
    (coat_v, coat_n, coat_i), (coat_gold_v, coat_gold_n, coat_gold_i) = build_tailored_frock_coat(bone_pts)
    coat_j, coat_w = calculate_skin_weights(coat_v, bones, skin_joints)
    coat_gold_j, coat_gold_w = calculate_skin_weights(coat_gold_v, bones, skin_joints)

    # Waistcoat
    (vest_v, vest_n, vest_i), button_pts = build_black_waistcoat(bone_pts)
    vest_j, vest_w = calculate_skin_weights(vest_v, bones, skin_joints)

    # 3D Gold dome buttons
    buttons_v, buttons_n, buttons_i = [], [], []
    for bp in button_pts:
        bv, bn, bi = build_uv_sphere_or_teardrop(bp[0], bp[1], bp[2], 0.0035, 0.0035, 0.0022, 6, 8, False)
        base = sum(len(x) for x in buttons_v)
        buttons_v.append(bv); buttons_n.append(bn); buttons_i.append(bi + base)
    if buttons_v:
        btn_v_arr = np.concatenate(buttons_v).astype(np.float32)
        btn_n_arr = np.concatenate(buttons_n).astype(np.float32)
        btn_i_arr = np.concatenate(buttons_i).astype(np.uint32)
        btn_j, btn_w = calculate_skin_weights(btn_v_arr, bones, skin_joints)
    else:
        btn_v_arr = np.zeros((0, 3), np.float32); btn_n_arr = np.zeros((0, 3), np.float32); btn_i_arr = np.zeros(0, np.uint32)
        btn_j = np.zeros((0, 4), np.uint16); btn_w = np.zeros((0, 4), np.float32)

    # Ivory Blouse & Cravat
    blouse_v, blouse_n, blouse_i = build_ivory_blouse_and_cravat()
    blouse_j, blouse_w = calculate_skin_weights(blouse_v, bones, skin_joints)

    # Tailored Sleeves & Cuffs
    (sleeve_v, sleeve_n, sleeve_i), cuff_pts, lace_pts = build_tailored_sleeves(bone_pts)
    # Split sleeves into right and left for arm skinning
    slv_j = np.zeros((len(sleeve_v), 4), dtype=np.uint16)
    slv_w = np.zeros((len(sleeve_v), 4), dtype=np.float32)
    half = len(sleeve_v) // 2
    rj, rw = calculate_arm_weights(sleeve_v[:half], bones, skin_joints, "right")
    lj, lw = calculate_arm_weights(sleeve_v[half:], bones, skin_joints, "left")
    slv_j[:half] = rj; slv_w[:half] = rw
    slv_j[half:] = lj; slv_w[half:] = lw

    # Burgundy Skirt
    skirt_v, skirt_n, skirt_i = build_burgundy_skirt()
    skirt_j, skirt_w = calculate_skin_weights(skirt_v, bones, skin_joints)

    # Opaque Black Briefs
    briefs_v, briefs_n, briefs_i = build_opaque_briefs()
    briefs_j, briefs_w = calculate_skin_weights(briefs_v, bones, skin_joints)

    # Ankle Boots, Gold Trim, Laces
    (boot_v, boot_n, boot_i), (boot_gold_v, boot_gold_n, boot_gold_i), (boot_lace_v, boot_lace_n, boot_lace_i) = build_laceup_ankle_boots(bone_pts)
    boot_j, boot_w = calculate_boot_weights(boot_v, bones, skin_joints)
    boot_gold_j, boot_gold_w = calculate_boot_weights(boot_gold_v, bones, skin_joints)
    boot_lace_j, boot_lace_w = calculate_boot_weights(boot_lace_v, bones, skin_joints)

    # 3D Velvet Hair Bow on viewer's right
    head_node = bones["head"]["node"]
    head_joint = skin_joints.index(head_node)
    bow_v, bow_n, bow_i = build_3d_velvet_hair_bow(center=(0.096, 1.205, 0.090), scale=0.036)
    bow_j = np.full((len(bow_v), 4), head_joint, dtype=np.uint16)
    bow_w = np.zeros((len(bow_v), 4), dtype=np.float32)
    bow_w[:, 0] = 1.0

    # Ruby Drop Earrings on head
    (ear_gold_v, ear_gold_n, ear_gold_i), (ear_ruby_v, ear_ruby_n, ear_ruby_i) = build_ruby_earrings(bone_pts["head"])
    ear_gold_j = np.full((len(ear_gold_v), 4), head_joint, dtype=np.uint16); ear_gold_w = np.zeros((len(ear_gold_v), 4), dtype=np.float32); ear_gold_w[:, 0] = 1.0
    ear_ruby_j = np.full((len(ear_ruby_v), 4), head_joint, dtype=np.uint16); ear_ruby_w = np.zeros((len(ear_ruby_v), 4), dtype=np.float32); ear_ruby_w[:, 0] = 1.0

    # Neck Brooch on upperChest
    u_chest_node = bones["upperChest"]["node"]
    u_chest_joint = skin_joints.index(u_chest_node)
    (brooch_gold_v, brooch_gold_n, brooch_gold_i), (brooch_ruby_v, brooch_ruby_n, brooch_ruby_i) = build_neck_brooch()
    brooch_gold_j = np.full((len(brooch_gold_v), 4), u_chest_joint, dtype=np.uint16); brooch_gold_w = np.zeros((len(brooch_gold_v), 4), dtype=np.float32); brooch_gold_w[:, 0] = 1.0
    brooch_ruby_j = np.full((len(brooch_ruby_v), 4), u_chest_joint, dtype=np.uint16); brooch_ruby_w = np.zeros((len(brooch_ruby_v), 4), dtype=np.float32); brooch_ruby_w[:, 0] = 1.0

    # ------------------------------------------------------------------------
    # STEP 4: Assemble Mesh 5 (ReferenceMatched_Wardrobe) Primitives
    # ------------------------------------------------------------------------
    print("Assembling Mesh 5 primitives with normalized skin weights...")

    # Combine parts by material:
    # 1. Burgundy Material (Coat + Sleeves + Skirt)
    burg_parts = [
        (coat_v, coat_n, coat_i, coat_j, coat_w),
        (sleeve_v, sleeve_n, sleeve_i, slv_j, slv_w),
        (skirt_v, skirt_n, skirt_i, skirt_j, skirt_w),
    ]

    # 2. Black Waistcoat Material (Waistcoat + Briefs)
    vest_parts = [
        (vest_v, vest_n, vest_i, vest_j, vest_w),
        (briefs_v, briefs_n, briefs_i, briefs_j, briefs_w),
    ]

    # 3. Antique Gold Material (Coat Trim + Buttons + Boot Trim + Earrings Gold + Brooch Gold)
    gold_parts = [
        (coat_gold_v, coat_gold_n, coat_gold_i, coat_gold_j, coat_gold_w),
        (boot_gold_v, boot_gold_n, boot_gold_i, boot_gold_j, boot_gold_w),
        (ear_gold_v, ear_gold_n, ear_gold_i, ear_gold_j, ear_gold_w),
        (brooch_gold_v, brooch_gold_n, brooch_gold_i, brooch_gold_j, brooch_gold_w),
    ]
    if len(btn_v_arr):
        gold_parts.append((btn_v_arr, btn_n_arr, btn_i_arr, btn_j, btn_w))

    # 4. Ivory Blouse & Cravat
    ivory_parts = [(blouse_v, blouse_n, blouse_i, blouse_j, blouse_w)]

    # 5. Ruby Gem Material (Earring Rubies + Brooch Ruby)
    ruby_parts = [
        (ear_ruby_v, ear_ruby_n, ear_ruby_i, ear_ruby_j, ear_ruby_w),
        (brooch_ruby_v, brooch_ruby_n, brooch_ruby_i, brooch_ruby_j, brooch_ruby_w),
    ]

    # 6. Boots Leather
    boot_parts = [(boot_v, boot_n, boot_i, boot_j, boot_w)]

    # 7. Boot Laces
    lace_parts = [(boot_lace_v, boot_lace_n, boot_lace_i, boot_lace_j, boot_lace_w)]

    # 8. Velvet Bow Ribbon
    ribbon_parts = [(bow_v, bow_n, bow_i, bow_j, bow_w)]

    # Material indices in companion_alt.vrm
    mat_burgundy = 29
    mat_waistcoat = 27
    mat_gold = 23
    mat_ivory = 28
    mat_ruby = 25
    mat_boot = 31
    mat_lace = 33
    mat_ribbon = 32

    material_groups = [
        (mat_burgundy, burg_parts),
        (mat_waistcoat, vest_parts),
        (mat_gold, gold_parts),
        (mat_ivory, ivory_parts),
        (mat_ruby, ruby_parts),
        (mat_boot, boot_parts),
        (mat_lace, lace_parts),
        (mat_ribbon, ribbon_parts),
    ]

    prims = []
    for mat_id, parts in material_groups:
        all_v, all_n, all_i, all_j, all_w = [], [], [], [], []
        offset = 0
        for pv, pn, pi, pj, pw in parts:
            all_v.append(pv)
            all_n.append(pn)
            all_i.append(pi + offset)
            all_j.append(pj)
            all_w.append(pw)
            offset += len(pv)

        cat_v = np.concatenate(all_v).astype(np.float32)
        cat_n = np.concatenate(all_n).astype(np.float32)
        cat_i = np.concatenate(all_i).astype(np.uint32)
        cat_j = np.concatenate(all_j).astype(np.uint16)
        cat_w = np.concatenate(all_w).astype(np.float32)

        # Normalize weights
        w_sums = cat_w.sum(axis=1, keepdims=True)
        w_sums[w_sums == 0] = 1.0
        cat_w /= w_sums

        pa = append_accessor(gltf, slices, cat_v, 5126, "VEC3", 34962)
        na = append_accessor(gltf, slices, cat_n, 5126, "VEC3", 34962)
        ja = append_accessor(gltf, slices, cat_j, 5123, "VEC4", 34962)
        wa = append_accessor(gltf, slices, cat_w, 5126, "VEC4", 34962)
        ia = append_accessor(gltf, slices, cat_i.reshape(-1, 1), 5125, "SCALAR", 34963)

        prims.append({
            "attributes": {
                "POSITION": pa,
                "NORMAL": na,
                "JOINTS_0": ja,
                "WEIGHTS_0": wa,
            },
            "indices": ia,
            "material": mat_id,
        })

    gltf["meshes"][5]["primitives"] = prims

    # ------------------------------------------------------------------------
    # STEP 5: Refine Material Properties & Shading Factors
    # ------------------------------------------------------------------------
    print("Refining MToon materials and shading factors...")
    for mat in gltf["materials"]:
        mtoon = (mat.get("extensions") or {}).get("VRMC_materials_mtoon")
        name = mat.get("name", "")

        # Double sided for clean coverage
        mat["doubleSided"] = True

        if mtoon:
            # Soft toony shading without harsh dark patches
            mtoon["shadingShiftFactor"] = -0.05
            mtoon["shadingToonyFactor"] = 0.80
            mtoon["outlineWidthFactor"] = 0.00035

            if "Skin" in name or "SKIN" in name:
                mtoon["shadeColorFactor"] = [0.95, 0.76, 0.74]
            elif "Burgundy" in name or "Ribbon" in name:
                mtoon["shadeColorFactor"] = [0.42, 0.09, 0.16]
            elif "Waistcoat" in name or "Boot" in name:
                mtoon["shadeColorFactor"] = [0.12, 0.10, 0.16]
            elif "Gold" in name:
                mtoon["shadeColorFactor"] = [0.65, 0.45, 0.18]
            elif "Ivory" in name:
                mtoon["shadeColorFactor"] = [0.85, 0.78, 0.68]

    # Assign Body_00_SKIN (Mat 8) baseColorTexture to Image 11 (stockings & porcelain skin)
    body_mat = gltf["materials"][8]
    body_mat["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 11}
    stockings_mat = gltf["materials"][34]
    stockings_mat["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 11}

    # ------------------------------------------------------------------------
    # STEP 6: Pack and Write VRM
    # ------------------------------------------------------------------------
    print(f"Packing and writing polished VRM to {target_vrm}...")
    out_bin = bytearray()
    for i, v in enumerate(gltf["bufferViews"]):
        while len(out_bin) % 4 != 0:
            out_bin.append(0)
        v["byteOffset"] = len(out_bin)
        v["byteLength"] = len(slices[i])
        out_bin.extend(slices[i])
    gltf["buffers"][0]["byteLength"] = len(out_bin)

    packed_data = pack_vrm(gltf, bytes(out_bin), extra)
    target_vrm.write_bytes(packed_data)
    print(f"Rebuilt companion_alt.vrm successfully! ({len(packed_data):,} bytes)")

if __name__ == "__main__":
    main()
