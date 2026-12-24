"""Register the existing dance performances to the shipped Android character art.

The original 24 fps choreography stays intact. A constant clip scale and
ground reference preserve the dancer's steps, while the original stocking
palette and thin sprite contour keep the costume continuous with idle.
"""
import argparse
import json
import runpy
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'mobile/assets/animations'
QA = ROOT / 'mobile/qa/alignment'
feet_anchor = runpy.run_path(str(Path(__file__).with_name('pack-reaction-poses.py')))['feet_anchor']


def feather(value, start, end):
    return np.clip((value - start) / (end - start), 0, 1)


def costume_palette(image, character):
    pixels = np.array(image)
    rgb = pixels[:, :, :3].astype(np.float32)
    r, g, b = rgb.transpose(2, 0, 1)
    height, width = r.shape
    density = height / 420
    yy, xx = np.indices(r.shape)
    opaque = pixels[:, :, 3] > 100
    # Exposed lower-leg pixels are the video rendition's bare legs. Locate
    # connected leg regions below the skirt; hands and face keep their color.
    skin = opaque & (yy > height * .59) & (abs(xx - width / 2) < width * .25)
    skin &= (r > 125) & (g > 95) & (b > 85) & (r - g > 5) & (r - g < 95) & (r - b > 12)
    labels, _ = ndi.label(ndi.binary_closing(skin, iterations=round(density)))
    legs = np.zeros_like(skin)
    for label, bounds in enumerate(ndi.find_objects(labels), 1):
        if bounds and bounds[0].stop > height * .78:
            component = labels[bounds] == label
            if np.count_nonzero(component) > 35 * density**2:
                legs[bounds] |= component
    weight = ndi.gaussian_filter(legs.astype(np.float32), .65 * density)[:, :, None]
    tint = np.array([.62, .53, .56] if character == 'seraphina' else [.64, .49, .50])
    rgb *= 1 + weight * (tint - 1)
    if character == 'seraphina':
        # The burgundy lining of the slit is adjacent to the original hosiery.
        lining = opaque & (yy > height * .61) & (r < 120) & (g < 115) & (b > r + 7)
        distance = ndi.distance_transform_edt(~legs)
        lining_weight = np.clip(1 - distance / (12 * density), 0, 1) * lining
        rgb += ndi.gaussian_filter(lining_weight, .8 * density)[:, :, None] * np.array([37, -10, -14])
    else:
        fabric = (opaque & ~legs) * feather(yy, height * .36, height * .42)
        fabric *= feather(r - g, 8, 28) * (1 - feather(r, 165, 205))
        fabric *= (1 - feather(g, 95, 135)) * (1 - feather(abs(b - g), 14, 34))
        rgb += ndi.gaussian_filter(fabric, .65 * density)[:, :, None] * np.array([12, -6, 7])
    # The dance sources have a different lighting/color treatment from the
    # illustration. Correct hair colors, leaving eye/skin/accessories intact.
    if character == 'seraphina':
        hair = opaque * (1 - feather(yy, height * .68, height * .76))
        hair *= feather(r, 85, 125) * feather(g, 70, 110)
        hair *= feather(b - r, -13, 7) * feather(b - g, 0, 20)
        delta = np.array([24, 22, 25])
    else:
        hair = opaque & (yy < height * .41) & (r < 205) & (g < 130) & (r > g + 10) & (b >= g - 8)
        delta = np.array([-23, -12, -9])
    rgb += ndi.gaussian_filter(hair.astype(np.float32), .7 * density)[:, :, None] * delta
    pixels[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    return Image.fromarray(pixels)


def match_proportions(image, character):
    """Correct the video rendition's smaller head once, with a constant
    anatomical proportion map across the entire performance.
    Feet, frame duration and the movement of the head remain unchanged."""
    pixels = np.array(image).astype(np.float32)
    height, width = pixels.shape[:2]
    top = height * .05
    neck = height * (.405 if character == 'seraphina' else .425)
    foot = height * .98
    factor = 1.10 if character == 'seraphina' else 1.13
    target_neck = top + (neck - top) * factor
    ys = np.interp(np.arange(height), [0, top, target_neck, foot, height-1], [0, top, neck, foot, height-1])
    # Use the head's own horizontal center so a turn stays a turn, and taper
    # the proportion correction at the neck instead of introducing a seam.
    _, head_xs = np.where(pixels[int(top):int(neck*.78), :, 3] > 200)
    center = np.median(head_xs) if len(head_xs) else width / 2
    weight = np.clip((neck + height * .055 - ys) / (height * .11), 0, 1)
    weight = weight * weight * (3 - 2 * weight)
    xs = center + (np.arange(width)[None, :] - center) / (1 + (factor - 1) * weight[:, None])
    source_y = np.broadcast_to(ys[:, None], xs.shape)
    # Premultiplied color avoids gray fringes at transparent edges.
    pixels[:, :, :3] *= pixels[:, :, 3:4] / 255
    if character == 'seraphina':
        # Preserve the fine curves in her eyes and hair through the head warp.
        result = cv2.remap(pixels, xs.astype(np.float32), source_y.astype(np.float32), cv2.INTER_CUBIC)
        np.clip(result[:, :, 3:4], 0, 255, out=result[:, :, 3:4])
        np.clip(result[:, :, :3], 0, result[:, :, 3:4], out=result[:, :, :3])
    else:
        result = np.stack([ndi.map_coordinates(pixels[:, :, i], [source_y, xs], order=1, mode='constant', cval=0) for i in range(4)], axis=2)
    alpha = result[:, :, 3:4]
    result[:, :, :3] = np.divide(result[:, :, :3] * 255, alpha, out=np.zeros_like(result[:, :, :3]), where=alpha > .01)
    return Image.fromarray(np.clip(result, 0, 255).astype(np.uint8))


def add_contour(image):
    # Retain the original soft antialiasing plus a fine, opaque sprite contour.
    outline = Image.new('RGBA', image.size, (255, 255, 255, 0))
    outline.putalpha(image.getchannel('A').filter(ImageFilter.MaxFilter(2 * round(image.height / 420) + 1)))
    outline.alpha_composite(image)
    return outline


def match_seraphina_dress(image):
    """Grade the dance fabric against Seraphina's idle gown."""
    pixels = np.array(image)
    rgb = pixels[:, :, :3].astype(np.float32)
    r, g, b = rgb.transpose(2, 0, 1)
    height, width = r.shape
    y = np.arange(height, dtype=np.float32)[:, None] / height
    x = np.abs(np.arange(width, dtype=np.float32)[None, :] / width - .5)
    # Keep the correction near the bodice and skirt. The skirt opens out
    # toward the hem, while the sleeves, hair and shoes stay outside the mask.
    half_width = .145 + .15 * feather(y, .50, .84)
    gown = feather(y, .365, .413) * (1 - feather(y, .892, .922))
    gown = gown * (1 - feather(x - half_width, -.025, .042))
    gown *= feather(pixels[:, :, 3].astype(np.float32), 120, 230)

    navy = gown * feather(b - np.maximum(r, g), 10, 20)
    navy *= feather(g, 12, 24) * (1 - feather(g, 72, 96))
    # In idle the bodice catches more light, while the skirt gets darker
    # toward the hem. Use the same curve in every dance frame.
    lower_skirt = feather(y, .55, .81) * feather(g, 25, 54)
    bodice_light = (1 - feather(y, .46, .52)) * feather(g, 42, 65)
    navy_shift = np.array([-1.5, -6, -1], dtype=np.float32)
    navy_shift = navy_shift - lower_skirt[:, :, None] * np.array([16, 17, 24])
    navy_shift += bodice_light[:, :, None] * np.array([4, 1, 10])

    # The lining reads brown in the dance. Match the warmer burgundy in the
    # idle gown with masks for its deep folds and brighter satin.
    burgundy = gown * feather(r - g, 12, 25) * feather(b - g, 5, 15)
    burgundy *= feather(r, 26, 45) * (1 - feather(r, 110, 134))
    burgundy_shift = np.array([9, -13, -2], dtype=np.float32)

    # Recover the warmer gold in the stitching without applying the navy
    # transfer to it. Give weight only to gold pixels bordering the fabric.
    near_fabric = cv2.dilate(np.maximum(navy, burgundy), np.ones((9, 9), np.uint8))
    gold = gown * near_fabric * feather(r - g, 4, 13) * feather(g - b, 3, 12)
    gold *= feather(r, 61, 96) * (1 - feather(r, 152, 177))
    gold_shift = np.array([12, 7, -3], dtype=np.float32)

    rgb += navy[:, :, None] * navy_shift
    rgb += burgundy[:, :, None] * burgundy_shift
    rgb += gold[:, :, None] * gold_shift
    pixels[:, :, :3] = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
    return Image.fromarray(pixels)


def sharpen_seraphina(image):
    """Restore line contrast inside the cutout without sharpening its contour."""
    pixels = np.array(image)
    rgb = pixels[:, :, :3].astype(np.float32)
    luminance = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    density = image.height / 420
    detail = luminance - cv2.GaussianBlur(luminance, (0, 0), .75 * density)
    # Suppress low-amplitude texture from video compression, and cap larger
    # corrections so dark lashes and pale highlights do not gain halos.
    detail *= feather(np.abs(detail), 1, 4)
    interior = cv2.erode(pixels[:, :, 3], np.ones((7, 7), np.uint8)) == 255
    contrast = np.clip(detail * .75, -11, 11) * interior
    pixels[:, :, :3] = np.rint(np.clip(rgb + contrast[:, :, None], 0, 255)).astype(np.uint8)
    return Image.fromarray(pixels)


def stabilize_regions(frames, character, width, height):
    """Suppress one-frame color or alpha flashes after following the dancer's motion."""
    yy, xx = np.mgrid[:height, :width].astype(np.float32)

    if character == 'seraphina':
        strength = .84 * (1 - feather(yy, height * .55, height * .70))
        # Keep the center of the face responsive to blinks and mouth changes.
        face = (1 - feather(abs(xx - width * .5), width * .12, width * .19))
        face *= feather(yy, height * .14, height * .22) * (1 - feather(yy, height * .34, height * .43))
        strength *= 1 - face * .82
    else:
        strength = .72 * feather(yy, height * .38, height * .48)
        strength *= (1 - feather(yy, height * .79, height * .9))
        strength *= (1 - feather(abs(xx - width * .5), width * .23, width * .33))

    flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_FAST)
    density = height / 420

    def prepare(image):
        rgba = np.asarray(image, dtype=np.float32) / 255
        alpha = rgba[:, :, 3:4]
        rgba[:, :, :3] *= alpha
        # Include the matte so the flow can track dark cloth against transparency.
        gray = cv2.cvtColor(rgba[:, :, :3], cv2.COLOR_RGB2GRAY) * .78 + alpha[:, :, 0] * .22
        if density > 1:
            gray = cv2.resize(gray, (320, 420), interpolation=cv2.INTER_AREA)
        return image, rgba, np.rint(gray * 255).astype(np.uint8)

    def align(neighbor, gray):
        _, rgba, reference = neighbor
        offset = flow.calc(gray, reference, None)
        if density > 1:
            offset = cv2.resize(offset, (width, height), interpolation=cv2.INTER_LINEAR) * density
        return cv2.remap(rgba, xx + offset[:, :, 0], yy + offset[:, :, 1], cv2.INTER_LINEAR)

    frames = iter(frames)
    previous, current = prepare(next(frames)), prepare(next(frames))
    yield previous[0]
    for frame in frames:
        following = prepare(frame)
        _, rgba, gray = current
        before, after = align(previous, gray), align(following, gray)
        # The neighboring cels must agree before correcting the current cel.
        # Clamp only the outlier, leaving real movement and gradual shading alone.
        disagreement = np.max(np.abs(before - after), axis=2)
        confidence = 1 - feather(disagreement, .05, .19)
        target = np.clip(rgba, np.minimum(before, after), np.maximum(before, after))
        correction = target - rgba
        weight = strength * confidence * feather(np.max(np.abs(correction), axis=2), .012, .065)
        adjustment = correction * weight[:, :, None]
        if character == 'seraphina':
            # Stabilize broad shading and alpha as before. Inside the fully
            # opaque character keep the current cel's high-frequency linework,
            # which the aligned neighbors can soften if they differ by a pixel.
            luminance = cv2.cvtColor(adjustment[:, :, :3], cv2.COLOR_RGB2GRAY)
            broad = cv2.GaussianBlur(luminance, (0, 0), .75 * density)
            opaque = np.minimum(rgba[:, :, 3], np.minimum(before[:, :, 3], after[:, :, 3]))
            interior = cv2.erode(opaque, np.ones((7, 7), np.uint8))
            adjustment[:, :, :3] += ((broad - luminance) * feather(interior, .97, 1))[:, :, None]
        result = rgba + adjustment
        alpha = result[:, :, 3:4]
        result[:, :, :3] = np.divide(result[:, :, :3], alpha, out=np.zeros_like(result[:, :, :3]), where=alpha > 0)
        yield Image.fromarray(np.rint(np.clip(result, 0, 1) * 255).astype(np.uint8))
        previous, current = current, following
    yield current[0]


def pack(character, idle_file, source_root=ROOT, output=OUT, previews=QA):
    directory = source_root / 'assets/animations' / character
    manifest = json.loads((directory / 'dance.json').read_text())
    width, height = manifest['width'], manifest['height']
    if (manifest['fps'], manifest['frameCount'], manifest['duration']) != (24, 240, 10):
        raise ValueError(f'{character}: expected the original 240-frame, 24 fps dance')
    density = height / 420
    idle = Image.open(ROOT / 'assets/sprites' / idle_file).convert('RGBA')
    seed = np.array(idle)[:, :, 3] > 215
    seed_x, seed_y = feet_anchor(seed)
    seed_height = np.ptp(np.where(seed)[0]) + 1
    frames, anchors, heights = [], [], []
    for page_path in manifest['pages']:
        with Image.open(source_root / page_path) as image:
            page = image.convert('RGBA')
        for slot in range(manifest['framesPerPage']):
            if len(frames) >= manifest['frameCount']:
                break
            x = slot % manifest['columns'] * width
            y = slot // manifest['columns'] * height
            frame = page.crop((x, y, x + width, y + height))
            mask = np.asarray(frame.getchannel('A').resize((320, 420), Image.Resampling.LANCZOS)) > 215
            anchors.append(feet_anchor(mask))
            heights.append(np.ptp(np.where(mask)[0]) + 1)
            frames.append(frame)
    scale = (seed_height * 420 / 600) / np.median(heights)
    median_x, median_y = np.median(anchors, axis=0)
    target_x = width / 2 + (seed_x - 230) * height / 600
    target_y = seed_y * height / 600
    dx = round(target_x - median_x * scale * density)
    dy = round(target_y - median_y * scale * density)
    # Keep all consecutive video frames, including both endpoints. Replacing
    # either endpoint with a still illustration creates a visible one-frame
    # flash and breaks the original motion. Idle belongs outside the clip.
    destination = output / character
    destination.mkdir(parents=True, exist_ok=True)
    previews.mkdir(parents=True, exist_ok=True)
    page_cells = manifest['framesPerPage']
    columns = manifest['columns']
    sample_indices = [0, 24, 60, 100, 140, 180, 215, len(frames)-1]
    preview = Image.new('RGB', (4 * 180, 2 * 242), '#302d35')
    labels = ImageDraw.Draw(preview)

    def registered_frames():
        for source in frames:
            corrected = match_proportions(costume_palette(source, character), character)
            cel = Image.new('RGBA', (width, height))
            cel.alpha_composite(corrected.resize((round(width*scale), round(height*scale)), Image.Resampling.LANCZOS), (dx, dy))
            yield cel

    stabilized = stabilize_regions(registered_frames(), character, width, height)
    for page_index, start in enumerate(range(0, len(frames), page_cells)):
        page = Image.new('RGBA', (columns * width, ((page_cells + columns - 1) // columns) * height))
        for slot in range(min(page_cells, len(frames) - start)):
            index = start + slot
            cel = next(stabilized)
            if character == 'seraphina':
                cel = match_seraphina_dress(sharpen_seraphina(cel))
            cel = add_contour(cel)
            page.alpha_composite(cel, (slot % columns * width, slot // columns * height))
            if index in sample_indices:
                i = sample_indices.index(index)
                thumb = cel.copy(); thumb.thumbnail((176, 220))
                x = i % 4 * 180; y = i // 4 * 242
                preview.paste(thumb, (x + (180-thumb.width)//2, y+20), thumb)
                labels.text((x+4, y+3), f'Frame {index}', fill='white')
        page.save(destination / f'dance-{page_index:02d}.webp', 'WEBP',
                  quality=95 if character == 'seraphina' else 91, alpha_quality=100, method=4)
    manifest['registered'] = True
    manifest['continuousEndpoints'] = True
    manifest['stabilizedRegions'] = 'upper-body' if character == 'seraphina' else 'dress'
    (destination / 'dance.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    preview.save(previews / f'{character}-dance-aligned.png')
    print(character, len(frames), f'scale={scale:.3f}', f'offset={dx},{dy}', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--videos', type=Path, required=True, help='Directory containing both source MP4s')
    parser.add_argument('--character', choices=('seraphina', 'gothic_red'), help='Regenerate just one character')
    parser.add_argument('--output', type=Path, default=OUT)
    parser.add_argument('--previews', type=Path, default=QA)
    args = parser.parse_args()
    extract = runpy.run_path(str(ROOT / 'pipeline/process_dance_videos.py'))['build']
    cv2.setNumThreads(2)
    for character, idle in [('seraphina', 'idle.png'), ('gothic_red', 'crimson/idle.png')]:
        if args.character and args.character != character:
            continue
        with TemporaryDirectory(prefix=f'{character}-dance-') as temp:
            scratch = Path(temp)
            extract(args.videos, character, scratch, scratch / 'frames', resolution_scale=2)
            pack(character, idle, scratch, args.output, args.previews)
