"""Bake the four Android dance atlases from the supplied 1080p videos."""
import argparse
import json
from pathlib import Path

import cv2
import imageio.v2 as imageio
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

MOBILE = Path(__file__).resolve().parents[1]
CLIPS = {
    "d115bbc7": "Dancing_on_green_screen_d115bbc7_1080p.mp4",
    "9035a471": "Person_dancing_with_green_screen_9035a471_1080p.mp4",
    "1cedf6d2": "Person_dancing_on_green_screen_1cedf6d2_1080p.mp4",
    "af255d7f": "Person_doing_cute_dance_af255d7f_1080p.mp4",
}
HEIGHT = 840
FPS, COUNT = 24, 240
ASSETS = Path("assets/animations/seraphina")


# Stage width, horizontal scale relative to height, and the chin,
# neckline and lower bodice seam before the vertical correction.
FITS = {
    "d115bbc7": (640, 1.20, (276, 330, 379)),
    "9035a471": (640, 1.20, (275, 329, 378)),
    "1cedf6d2": (720, 1.38, (232, 290, 339)),
    "af255d7f": (720, 1.42, (231, 286, 334)),
}
IDLE_ROWS = (322, 380, 434)
# The outstretched hand limits centering in the source frame. After
# fitting the dress we can recenter it without clipping the fingers.
POST_FIT_X = {"1cedf6d2": -18}

# Fixed head proportions measured against the original (v5) dance
# frames. X and Y are relative to the crown-to-sole scale. A small
# uniform zoom compensates for the dancer receding late in each video.
# Clip: horizontal fit, vertical fit, start of recession, final zoom.
HEAD_FIT = {
    "d115bbc7": (1.20, 1.20, 170, 1.022),
    "9035a471": (1.20, 1.20, 100, 1.042),
    "1cedf6d2": (1.54, 1.43, 75, 1.025),
    "af255d7f": (1.51, 1.45, 150, 1.018),
}

# Only the shoulders, bodice, waist, skirt and shoes use the body fit.
BODY_ROWS = (350, 400, 457, 539, 624, 714, 762, 792, 824)
BODY_WIDTH = {
    "d115bbc7": (.98, .90, .86, .84, .87, .85, .88, .95, .98),
    "9035a471": (.98, .90, .84, .82, .82, .77, .79, .93, .98),
    "1cedf6d2": (.91, .78, .77, .75, .74, .69, .72, .91, .98),
    "af255d7f": (.89, .75, .72, .68, .63, .60, .66, .86, .98),
}
FIT_REVISION = 8

# Residual drift measured on clear poses, in 840 px stage coordinates.
# Frame, bodice width adjustment, neckline Y
# adjustment, seam Y adjustment. Interpolate through occluded poses and
# turns rather than fitting to the silhouette of a hand or a strand of hair.
CORRECTIONS = {
    "d115bbc7": [(0, 2, -3, -1), (25, 0, -2, 0), (50, -4, -2, -1),
                 (125, -4, -1, -1), (160, 0, 0, 0), (190, 1, 0, 1),
                 (215, 1, 6, 3), (239, 0, 5, 9)],
    "9035a471": [(0, 7, -3, 0), (34, 6, -3, 0), (68, 0, -3, -2),
                 (95, -3, -2, -1), (125, -2, 2, 2), (180, -3, 6, 8),
                 (239, -4, 8, 11)],
    "1cedf6d2": [(0, 2, -1, -1), (38, -2, -1, -1), (70, -6, 0, -2),
                 (103, 2, -5, -4), (125, 3, -3, -3), (162, -4, -1, -1),
                 (207, -6, 2, -1), (239, -9, 5, 1)],
    "af255d7f": [(0, 1, -3, -2), (48, 1, -1, 0), (95, 1, 0, 2),
                 (136, 1, -2, 0), (177, 0, 0, 2), (239, 0, 2, 4)],
}
# Opening and closing offsets (head X, torso X) as the pose settles.
HANDOFF = {
    "d115bbc7": ((5, 2), (39, 7)),
    "9035a471": ((4, -5), (11, -1)),
    "1cedf6d2": ((5, -7), (2, 1)),
    "af255d7f": ((6, -8), (32, -2)),
}


def smoothstep(t):
    t = np.clip(t, 0, 1)
    return t*t*(3-2*t)


def smooth_track(values, sigma):
    return cv2.GaussianBlur(np.asarray(values, dtype=np.float32)[:, None],
                            (1, 0), 0, sigmaY=sigma, borderType=cv2.BORDER_REPLICATE).ravel()


def key_frame(rgb):
    rgb = cv2.resize(rgb, (720, 1280), interpolation=cv2.INTER_AREA)
    color = rgb.astype(np.float32)
    red, green, blue = color.transpose(2, 0, 1)
    spill = green - np.maximum(red, blue)
    alpha = np.clip((39 - spill) / 28, 0, 1)
    coarse = cv2.resize(alpha, (180, 320), interpolation=cv2.INTER_AREA) > .65
    count, labels, stats, _ = cv2.connectedComponentsWithStats(coarse.astype(np.uint8), 8)
    if count < 2:
        raise ValueError("The green-screen frame has no subject")
    subject = labels == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
    subject = cv2.dilate(subject.astype(np.uint8), np.ones((3, 3), np.uint8))
    alpha *= cv2.resize(subject, (720, 1280), interpolation=cv2.INTER_NEAREST)
    green[:] = np.minimum(green, np.maximum(red, blue) + 10)
    rgba = np.dstack((color, alpha * 255)).astype(np.uint8)
    rgba[alpha == 0] = 0
    return Image.fromarray(rgba)


def keyed_frames(video, cache):
    cache.mkdir(parents=True, exist_ok=True)
    frames = [cache / f"{i:03d}.png" for i in range(COUNT)]
    if all(frame.is_file() for frame in frames):
        return frames
    with imageio.get_reader(video, "ffmpeg") as reader:
        if reader.get_meta_data()["fps"] != FPS or reader.count_frames() != COUNT:
            raise ValueError(f"{video.name} must have {COUNT} frames at {FPS} fps")
        for path, rgb in zip(frames, reader):
            key_frame(rgb).save(path, compress_level=1)
    if not all(frame.is_file() for frame in frames):
        raise ValueError(f"Incomplete decode of {video.name}")
    return frames


def idle_frame(stage_width):
    with Image.open(MOBILE.parent / "assets/sprites/idle.png") as source:
        width = round(HEIGHT * 460 / 600)
        sprite = source.convert("RGBA").resize((width, HEIGHT), Image.Resampling.LANCZOS)
    idle = Image.new("RGBA", (stage_width, HEIGHT))
    idle.paste(sprite, ((stage_width - width) // 2, 0))
    return idle


def opaque_bounds(image):
    return image.getchannel("A").point(lambda alpha: 255 if alpha >= 215 else 0).getbbox()


def torso_center(image, box):
    # Follow the dark dress through the waist. The outer silhouette here
    # also contains light hair and hands, and the skirt flares on turns.
    left, top, right, bottom = box
    height = bottom - top
    band = image.crop((left, top + round(.43 * height), right, top + round(.57 * height)))
    pixels = np.asarray(band)
    dress = (pixels[:, :, 1] < 95) & (pixels[:, :, 3] > 215)
    xs = np.nonzero(dress)[1]
    return left + np.median(xs) if xs.size else (left + right) / 2


def vertical_lookup(clip, idle_top, idle_floor, rise, sole, sway, neck, seam):
    # Map idle rows back to source rows. Smooth the slope changes at the
    # landmarks without pinning the dancer to the same pose every frame.
    target = np.array([idle_top, *IDLE_ROWS, idle_floor], dtype=float)
    target[:4] += sway
    target[2:4] += (neck, seam)
    source = np.array([idle_top, *FITS[clip][2], idle_floor], dtype=float)
    source[:4] += rise
    source[-1] += sole
    pad = 64
    rows = np.arange(-pad, HEIGHT + pad)
    segment = np.searchsorted(target, rows).clip(1, len(target) - 1) - 1
    slope = np.diff(source) / np.diff(target)
    mapped = source[segment] + (rows - target[segment]) * slope[segment]
    return cv2.GaussianBlur(mapped[:, None], (1, 81), 0, sigmaY=12)[pad:-pad, 0]


def body_profile(clip):
    rows = np.arange(HEIGHT)
    keys = np.asarray(BODY_ROWS)
    gains = 1 - np.asarray(BODY_WIDTH[clip])
    segments = np.searchsorted(keys, rows, side="right").clip(1, len(keys)-1)
    before, after = keys[segments-1], keys[segments]
    t = smoothstep((rows-before)/(after-before))
    return gains[segments-1]*(1-t) + gains[segments]*t


def body_map_at(profile, center, width, sway, chest_width, torso_x):
    rows = np.arange(HEIGHT) - sway
    gain = np.interp(rows, np.arange(HEIGHT), profile)
    chest = smoothstep((rows - 325) / 60) * (1 - smoothstep((rows - 416) / 57))
    # Width changes are shared between the two edges of each region.
    gain -= chest * chest_width / 120
    dx = torso_x * (1 - smoothstep((rows - 457) / 280))
    # Compress the central silhouette, tapering to translation toward the
    # hands. The monotonic mapping preserves contour and arm length there.
    source_x = np.arange(-width, width + 1)
    falloff = 112 * np.tanh(source_x / 112)
    x = np.arange(width) - center
    return np.stack([
        np.interp(x - shift, source_x - amount * falloff, source_x)
        for amount, shift in zip(gain, dx)
    ]).astype(np.float32) + center


def register_head(clip, index, width_ratio, idle_top, rise, sway, head_x, pivot, body_x, body_y):
    # Use a single affine transform for the whole face, including the
    # jaw. Never let a waist measurement, a hand or a moving shoulder
    # change the distance between the eyes relative to the mouth.
    sx, sy, start, end_zoom = HEAD_FIT[clip]
    zoom = 1 + (end_zoom - 1) * smoothstep((index - start) / (COUNT - 1 - start))
    jaw = IDLE_ROWS[0]
    source_mid = (idle_top + FITS[clip][2][0]) / 2 + rise
    target_mid = (idle_top + jaw) / 2 + sway
    if clip == "9035a471":
        # Keep the crown near the idle height during the closing zoom.
        target_mid += (zoom - 1) * 96
    rows = np.arange(HEIGHT) - sway
    face_y = source_mid + (np.arange(HEIGHT) - target_mid) / (sy * zoom)
    face_x = pivot + (np.arange(body_x.shape[1]) - pivot - head_x) * width_ratio / (sx * zoom)

    # Join coordinates, not images. Allow a longer transition in the
    # outer hair to avoid kinks when the head is offset from the torso.
    blend_y = smoothstep((rows - jaw - 6) / 48)
    blend_x = smoothstep((rows[:, None] - jaw - 6) /
                         (54 + 96 * smoothstep((abs(face_x - pivot) - 65) / 95)))
    if clip == "1cedf6d2":
        # The extended hand crosses eye level. Keep the original arm
        # fit outside the hair so the fingertips stay inside the stage.
        arm = smoothstep((abs(np.arange(body_x.shape[1]) - pivot) - 205) / 130)
        blend_x += (1 - blend_x) * arm
    x = face_x + blend_x * (body_x - face_x)
    y = face_y + blend_y * (body_y - face_y)
    return x, np.broadcast_to(y[:, None], x.shape)


def fit_clip(clip, paths, idle):
    boxes = []
    centers = []
    for path in paths:
        with Image.open(path) as frame:
            bounds = opaque_bounds(frame)
            boxes.append(bounds)
            centers.append(torso_center(frame, bounds))
    bounds = np.array(boxes)
    left, top, right, bottom = bounds.T
    _, idle_top, _, idle_floor = opaque_bounds(idle)

    # Use the typical crown and planted foot for the initial scale.
    floor = np.percentile(bottom, 85)
    crown = np.median(top)
    height = (idle_floor - idle_top) / (floor - crown)
    center = np.median(centers)
    span = right.max() - left.min()
    stage_width, width_ratio, _ = FITS[clip]
    width = min(height * width_ratio, (stage_width - 16) / span)
    idle_center = torso_center(idle, opaque_bounds(idle))
    offset_x = float(np.clip(idle_center - center * width,
                             8 - left.min() * width, stage_width - 8 - right.max() * width))
    offset_y = idle_floor - floor * height
    # Follow the source motion before changing proportions. Otherwise the
    # chest moves into the waist correction during a dip. Smooth the floor
    # independently so a single lifted shoe cannot rescale the upper body.
    rise = smooth_track((top - crown) * height, 1.25)
    sole = smooth_track((bottom - floor) * height, 2.5)
    centers = smooth_track(centers, 1.8) * width + offset_x
    keys = np.array(CORRECTIONS[clip]).T
    tracks = [smooth_track(np.interp(np.arange(COUNT), keys[0], v), 2) for v in keys[1:]]
    profile = body_profile(clip)
    shift = POST_FIT_X.get(clip, 0)

    def maps(index):
        edge = min(index, COUNT - 1 - index)
        hold = 1 - smoothstep(edge / 15)
        head_x, torso_x = np.array(HANDOFF[clip][int(index >= COUNT // 2)]) * hold
        chest_width, neck, seam = (v[index] for v in tracks)
        sway = (1 - hold) * 11 * np.tanh(rise[index] / 18)
        rows = vertical_lookup(clip, idle_top, idle_floor, rise[index], sole[index], sway, neck, seam)
        body_x = body_map_at(profile, centers[index] + shift, stage_width, sway, chest_width, torso_x)
        map_x, map_y = register_head(clip, index, width / height, idle_top, rise[index], sway,
                                     head_x, stage_width / 2, body_x, rows)
        map_x -= shift
        # Sample the original once, in premultiplied color, including the
        # initial affine fit. This keeps fine lines crisp on small screens.
        return ((map_x - offset_x) / width).astype(np.float32), ((map_y - offset_y) / height).astype(np.float32)

    return maps, [round(width / height, 4), round(height, 4)]


def render_frames(paths, idle, maps):
    # One complete pose per frame. Dissolving unmatched arm positions
    # produced double outlines, especially in the closing hands-up poses.
    for index, path in enumerate(paths):
        edge = min(index, COUNT - 1 - index)
        if edge == 0:
            yield idle
            continue
        map_x, map_y = maps(index)
        with Image.open(path) as frame:
            registered = cv2.remap(np.asarray(frame.convert("RGBa")), map_x, map_y, cv2.INTER_CUBIC)
        cel = Image.fromarray(registered, "RGBa").convert("RGBA")
        outline = Image.new("RGBA", cel.size, "white")
        outline.putalpha(cel.getchannel("A").filter(ImageFilter.MaxFilter(5)))
        outline.alpha_composite(cel)
        yield outline


def pack(clip, paths, cache, output):
    directory = ASSETS / clip
    destination = output / directory
    destination.mkdir(parents=True, exist_ok=True)
    preview = Image.new("RGB", (8 * 160, 4 * 220), "#332b3d")
    labels = ImageDraw.Draw(preview)
    samples = {frame: slot for slot, frame in enumerate((
        *range(0, 9), 24, 48, 72, 96, 120, 144, 158, 162, 166, 170, 174,
        192, 212, 224, *range(231, 240)
    ))}
    pages = []
    width = FITS[clip][0]
    columns, frames_per_page = (3, 6) if width == 640 else (2, 4)
    idle = idle_frame(width)
    maps, scale = fit_clip(clip, paths, idle)
    for index, cel in enumerate(render_frames(paths, idle, maps)):
        alpha = np.asarray(cel.getchannel("A"))
        if np.count_nonzero(alpha > 200) < 28000 or np.any(alpha[:, [0,-1]] > 200) or np.any(alpha[[0,-1], :] > 200):
            raise ValueError(f"{clip} frame {index} is empty or clipped")
        slot = index % frames_per_page
        if slot == 0:
            page = Image.new("RGBA", (columns * width, frames_per_page // columns * HEIGHT))
        page.paste(cel, (slot % columns * width, slot // columns * HEIGHT))
        if index in samples:
            sample = samples[index]
            thumbnail = cel.copy()
            thumbnail.thumbnail((154, 198))
            x, y = sample % 8 * 160, sample // 8 * 220
            preview.paste(thumbnail, (x + (160 - thumbnail.width) // 2, y + 18), thumbnail)
            labels.text((x + 5, y + 3), str(index), fill="white")
        if slot == frames_per_page - 1:
            filename = directory / f"dance-{len(pages):02d}.webp"
            page.save(output / filename, quality=95, alpha_quality=100, method=2)
            pages.append(filename.as_posix())
    if len(pages) * frames_per_page != COUNT:
        raise ValueError("Incomplete atlas")
    manifest = {
        "id": clip, "source": CLIPS[clip], "width": width, "height": HEIGHT,
        "fps": FPS, "frameCount": COUNT, "duration": COUNT / FPS,
        "artwork": "video-affine", "fitVersion": FIT_REVISION, "clipScale": scale, "columns": columns,
        "framesPerPage": frames_per_page, "pages": pages,
        "continuousEndpoints": True, "registeredToIdle": True,
    }
    (destination / "dance.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    preview.save(cache / f"{clip}-preview.png")
    print(f"{clip}: {COUNT} frames, {sum((output / p).stat().st_size for p in pages):,} bytes", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--id", choices=CLIPS, required=True)
    parser.add_argument("--videos", type=Path, required=True)
    parser.add_argument("--cache", type=Path, default=MOBILE / "qa/dance-variants")
    parser.add_argument("--output", type=Path, default=MOBILE)
    args = parser.parse_args()
    cv2.setNumThreads(1)
    args.cache.mkdir(parents=True, exist_ok=True)
    paths = keyed_frames(args.videos / CLIPS[args.id], args.cache / args.id / 'frames')
    pack(args.id, paths, args.cache, args.output)


if __name__ == "__main__":
    main()
