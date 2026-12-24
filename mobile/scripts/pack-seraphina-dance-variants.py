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


# Per-clip settings measured from front-facing poses on the Android canvas.
# Width is relative to the crown-to-sole scale. Jaw heights are in the
# registered 840 px stage and are measured before the vertical correction.
FITS = {
    "d115bbc7": (640, 1.20, 272),
    "9035a471": (640, 1.20, 275),
    "1cedf6d2": (720, 1.38, 248),
    "af255d7f": (720, 1.42, 247),
}
IDLE_JAW = 318

# Measured at the shoulder, waist, hip, lower dress and hem. The last
# two values taper the correction into the ankles and soles.
BODY_ROWS = (334, 390, 445, 525, 615, 714, 762, 792, 824)
BODY_WIDTH = {
    "d115bbc7": (1, .91, .85, .84, .87, .85, .88, .95, .98),
    "9035a471": (1, .93, .82, .82, .82, .77, .79, .93, .98),
    "1cedf6d2": (1, .83, .77, .75, .74, .69, .72, .91, .98),
    "af255d7f": (1, .85, .72, .68, .63, .60, .66, .86, .98),
}


# Lower the high necklines with a small upper-torso shift. The face and
# waist stay on the previous vertical fit.
NECKLINE_SHIFT = {"1cedf6d2": 3, "af255d7f": 8}
FIT_REVISION = 5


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


def hip_center(image, box):
    # Sample below the arms and loose hair. A median ignores thin train tips
    # and retains the translation already present in the dance.
    left, top, right, bottom = box
    height = bottom - top
    ys = np.round(top + height * np.linspace(.69, .75, 9)).astype(int)
    alpha = np.asarray(image.getchannel("A"))
    centers = []
    for row in alpha[ys]:
        opaque = np.flatnonzero(row > 215)
        if opaque.size:
            centers.append((opaque[0] + opaque[-1]) / 2)
    return np.median(centers) if centers else (left + right) / 2


def body_lookups(clip, width):
    rows = np.arange(HEIGHT)
    keys = np.asarray(BODY_ROWS)
    gains = 1 - np.asarray(BODY_WIDTH[clip])
    segments = np.searchsorted(keys, rows, side="right").clip(1, len(keys)-1)
    before, after = keys[segments-1], keys[segments]
    t = np.clip((rows-before)/(after-before), 0, 1)
    t = t*t*(3-2*t)
    gain = gains[segments-1]*(1-t) + gains[segments]*t
    if clip == "1cedf6d2":
        # Fade the extra face width into the neck, above the shoulder fit.
        taper = np.clip((334 - rows) / 100, 0, 1)
        gain -= .105 * taper*taper*(3-2*taper)
    # Compress the central silhouette, tapering to translation toward the
    # hands. The monotonic mapping preserves contour and arm length there.
    source_x = np.arange(-width, width + 1)
    falloff = 112 * np.tanh(source_x / 112)
    return np.stack([
        np.interp(source_x, source_x - amount * falloff, source_x)
        for amount in gain
    ]).astype(np.float32)


def body_map_at(lookup, center, width):
    integer = int(center)
    fraction = center - integer
    start = width - integer
    at_floor = lookup[:, start:start + width] + integer
    at_ceil = lookup[:, start-1:start + width-1] + integer + 1
    return (at_floor * (1 - fraction) + at_ceil * fraction).astype(np.float32)


def fit_clip(clip, paths, idle):
    boxes = []
    centers = []
    for path in paths:
        with Image.open(path) as frame:
            bounds = opaque_bounds(frame)
            boxes.append(bounds)
            centers.append(hip_center(frame, bounds))
    bounds = np.array(boxes)
    left, top, right, bottom = bounds.T
    _, idle_top, _, idle_floor = opaque_bounds(idle)

    # Use the typical crown and planted foot, leaving jumps in the footage.
    floor = np.percentile(bottom, 85)
    crown = np.median(top)
    height = (idle_floor - idle_top) / (floor - crown)
    center = np.median((left + right) / 2)
    span = right.max() - left.min()
    stage_width, width_ratio, jaw = FITS[clip]
    width = min(height * width_ratio, (stage_width - 16) / span)
    offset_x = float(np.clip(stage_width / 2 - center * width,
                             8 - left.min() * width, stage_width - 8 - right.max() * width))
    offset_y = idle_floor - floor * height
    matrix = (1 / width, 0, -offset_x / width, 0, 1 / height, -offset_y / height)
    # Match the jaw-to-sole distribution as well as the total height. Use
    # one smooth vertical curve per video, independent of the pose. Keep
    # the crown and sole fixed and spread the correction across the neck
    # and shoulders so there is no visible seam.
    def hinge(y):
        u = np.clip((y - jaw + 45) / 90, 0, 1)
        return 90 * (u ** 3 - .5 * u ** 4) + np.maximum(y - jaw - 45, 0)

    def adjustment(y):
        return (y - idle_top) - hinge(y) * (idle_floor - idle_top) / hinge(idle_floor)

    y = np.arange(-160, HEIGHT + 160)
    output_y = y + (IDLE_JAW - jaw) * adjustment(y) / adjustment(jaw)
    shoulder_zone = np.clip((output_y - 322) / 65, 0, 1)
    shoulder_zone *= np.clip((472 - output_y) / 85, 0, 1)
    shoulder_zone = shoulder_zone**2 * (3 - 2*shoulder_zone)
    output_y += NECKLINE_SHIFT.get(clip, 0) * shoulder_zone
    row_lookup = np.interp(np.arange(HEIGHT), output_y, y)
    map_y = np.broadcast_to(row_lookup.astype(np.float32)[:, None], (HEIGHT, stage_width)).copy()
    # Smooth the reference over a few source frames so the preserved
    # body translation does not inherit noise from folds in the dress.
    centers = cv2.GaussianBlur(np.asarray(centers, dtype=np.float32)[:, None],
                               (1, 9), 0, sigmaY=1.8).ravel()
    centers = np.clip(centers * width + offset_x, 24, stage_width-24)
    return matrix, (map_y, body_lookups(clip, stage_width), centers), [round(width / height, 4), round(height, 4)]


def render_frames(paths, idle, matrix, clip_maps):
    # Keep one fit profile through the clip and carry its center with the
    # dancer. A short dissolve hands off to the exact idle drawing.
    idle_premultiplied = idle.convert("RGBa")
    map_y, body_lookup, centers = clip_maps
    for index, path in enumerate(paths):
        edge = min(index, COUNT - 1 - index)
        if edge == 0:
            yield idle
            continue
        with Image.open(path) as frame:
            cel = frame.transform(idle.size, Image.Transform.AFFINE,
                                  matrix, Image.Resampling.BICUBIC)
        map_x = body_map_at(body_lookup, centers[index], idle.width)
        registered = cv2.remap(np.asarray(cel.convert("RGBa")), map_x, map_y, cv2.INTER_LINEAR)
        cel = Image.fromarray(registered, "RGBa").convert("RGBA")
        outline = Image.new("RGBA", cel.size, "white")
        outline.putalpha(cel.getchannel("A").filter(ImageFilter.MaxFilter(5)))
        outline.alpha_composite(cel)
        if edge < 4:
            mix = edge / 4
            mix = mix * mix * (3 - 2 * mix)
            outline = Image.blend(idle_premultiplied, outline.convert("RGBa"), mix).convert("RGBA")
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
    matrix, clip_maps, scale = fit_clip(clip, paths, idle)
    for index, cel in enumerate(render_frames(paths, idle, matrix, clip_maps)):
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
