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
FIT_REVISION = 10

# Idle sprite landmarks in 840 px stage coordinates.
IDLE_CROWN = 35.0
IDLE_CHIN_CUT = 338.0  # Keep face, chin outline, and ears strictly inside the 1:1 conformal zone.
IDLE_NECK = 383.0
IDLE_SEAM = 436.0
IDLE_SOLE = 816.0

# Stationary camera-locked studio coordinates per clip measured across all 240 frames.
# Keeping these constants fixed across every frame preserves natural choreography
# and floor lock with zero per-frame detector jitter and zero shoe floating.
CLIPS_V10 = {
    "d115bbc7": {
        "width": 640,
        "s_head": 0.945,
        "src_cx": 358.0,
        "src_crown": 164.0,
        "end_crown": 185.0,
        "src_neck": 534.0,
        "src_seam": 593.0,
        "src_sole": 1134.0,
        "tgt_cx": 318.0,
        "body_rows": (338.0, 384.0, 434.0, 495.0, 585.0, 680.0, 755.0, 816.0),
        "body_sx": (0.945, 0.895, 0.850, 0.830, 0.822, 0.810, 0.805, 0.800),
        "arm_falloff": 135.0,
    },
    "9035a471": {
        "width": 640,
        "s_head": 0.930,
        "src_cx": 352.0,
        "src_crown": 167.0,
        "src_neck": 540.0,
        "src_seam": 598.0,
        "src_sole": 1150.0,
        "tgt_cx": 316.0,
        "body_rows": (338.0, 384.0, 434.0, 495.0, 585.0, 680.0, 755.0, 816.0),
        "body_sx": (0.930, 0.878, 0.822, 0.794, 0.785, 0.775, 0.775, 0.785),
        "arm_falloff": 135.0,
    },
    "1cedf6d2": {
        "width": 720,
        "s_head": 1.075,
        "src_cx": 348.0,
        "src_crown": 128.0,
        "src_neck": 464.0,
        "src_seam": 529.0,
        "src_sole": 1155.0,
        "tgt_cx": 362.0,
        "body_rows": (338.0, 384.0, 434.0, 495.0, 585.0, 680.0, 755.0, 816.0),
        "body_sx": (1.075, 0.938, 0.818, 0.782, 0.774, 0.768, 0.762, 0.756),
        "arm_falloff": 132.0,
    },
    "af255d7f": {
        "width": 720,
        "s_head": 1.130,
        "src_cx": 355.0,
        "src_crown": 190.0,
        "src_neck": 506.0,
        "src_seam": 565.0,
        "src_sole": 1169.0,
        "tgt_cx": 356.0,
        "body_rows": (338.0, 384.0, 434.0, 495.0, 585.0, 680.0, 755.0, 816.0),
        "body_sx": (1.130, 0.990, 0.890, 0.835, 0.808, 0.788, 0.784, 0.784),
        "arm_falloff": 140.0,
    },
}

FITS = {k: (v["width"], v["s_head"], (round(IDLE_CHIN_CUT), round(IDLE_NECK), round(IDLE_SEAM))) for k, v in CLIPS_V10.items()}


def smoothstep(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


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


def build_clip_maps(clip, index=120):
    """Build stationary inverse sampling maps (map_x, map_y) in raw 720x1280 pixels.

    Because the map is completely time-invariant across the clip (with only an optional
    smooth vertical bow settle at the final frames when a clip ends lower than idle):
    - Above `IDLE_CHIN_CUT` (338 px), the head/face/ears remain strictly 1:1 conformal
      (sx == sy == s_head, shear == 0).
    - Below `IDLE_CHIN_CUT`, a C1 monotone cubic Hermite vertical curve and smooth
      tanh horizontal body taper keep chest/waist/soles aligned without any temporal
      detector jitter or floating floor drift.
    """
    cfg = CLIPS_V10[clip]
    stage_width = cfg["width"]
    s_head = cfg["s_head"]

    bow_blend = smoothstep((index - 221.0) / 17.0) if "end_crown" in cfg and index >= 221 else 0.0
    crown_shift = bow_blend * (cfg.get("end_crown", cfg["src_crown"]) - cfg["src_crown"])
    src_crown = cfg["src_crown"] + crown_shift

    ys = np.arange(HEIGHT, dtype=np.float64)
    src_chin_cut = src_crown + (IDLE_CHIN_CUT - IDLE_CROWN) / s_head
    xs_k = np.array([IDLE_CHIN_CUT, IDLE_NECK, IDLE_SEAM, IDLE_SOLE], dtype=np.float64)
    ys_k = np.array([src_chin_cut, cfg["src_neck"] + crown_shift * 0.7, cfg["src_seam"] + crown_shift * 0.5, cfg["src_sole"]], dtype=np.float64)
    sec = np.diff(ys_k) / np.diff(xs_k)
    ds = np.zeros_like(xs_k)
    ds[0] = 1.0 / s_head
    for k in range(1, len(xs_k) - 1):
        ds[k] = (2.0 / (1.0 / sec[k - 1] + 1.0 / sec[k])) if sec[k - 1] * sec[k] > 0 else 0.0
    ds[-1] = sec[-1]
    for k in range(len(xs_k) - 1):
        if sec[k] <= 0:
            ds[k] = ds[k + 1] = 0.0
        else:
            a, b = ds[k] / sec[k], ds[k + 1] / sec[k]
            if a * a + b * b > 9.0:
                t = 3.0 / np.hypot(a, b)
                ds[k] = t * a * sec[k]
                ds[k + 1] = t * b * sec[k]

    map_y_1d = src_crown + (ys - IDLE_CROWN) / s_head
    for k in range(len(xs_k) - 1):
        mask = (ys > xs_k[k]) & (ys <= xs_k[k + 1]) if k < len(xs_k) - 2 else (ys > xs_k[k])
        if np.any(mask):
            dx_k = xs_k[k + 1] - xs_k[k]
            t = (ys[mask] - xs_k[k]) / dx_k
            t2, t3 = t * t, t * t * t
            map_y_1d[mask] = (
                (2.0 * t3 - 3.0 * t2 + 1.0) * ys_k[k]
                + (t3 - 2.0 * t2 + t) * dx_k * ds[k]
                + (-2.0 * t3 + 3.0 * t2) * ys_k[k + 1]
                + (t3 - t2) * dx_k * ds[k + 1]
            )

    b_rows = np.asarray(cfg["body_rows"], dtype=np.float64)
    b_sx = np.asarray(cfg["body_sx"], dtype=np.float64)
    row_sx = np.full(HEIGHT, s_head, dtype=np.float64)
    for k in range(len(b_rows) - 1):
        mask = (ys > b_rows[k]) & (ys <= b_rows[k + 1])
        t = smoothstep((ys[mask] - b_rows[k]) / (b_rows[k + 1] - b_rows[k]))
        row_sx[mask] = b_sx[k] * (1.0 - t) + b_sx[k + 1] * t
    row_sx[ys > b_rows[-1]] = b_sx[-1]

    xs_out = np.arange(stage_width, dtype=np.float64)
    u_grid = xs_out - cfg["tgt_cx"]
    falloff_w = cfg["arm_falloff"]
    du_src = np.arange(-stage_width * 1.2, stage_width * 1.2 + 1.0, 1.0)
    f_tanh = falloff_w * np.tanh(du_src / falloff_w)
    gain = 1.0 - row_sx / s_head

    map_x = np.empty((HEIGHT, stage_width), dtype=np.float32)
    head_row = (cfg["src_cx"] + u_grid / s_head).astype(np.float32)
    for ry in range(HEIGHT):
        g_y = gain[ry]
        if g_y <= 1e-6:
            map_x[ry] = head_row
        else:
            du = np.interp(u_grid, du_src - g_y * f_tanh, du_src)
            map_x[ry] = cfg["src_cx"] + du / s_head
    map_y = np.broadcast_to(map_y_1d.astype(np.float32)[:, None], (HEIGHT, stage_width))
    return map_x, map_y


def fit_clip(clip, paths, idle):
    cfg = CLIPS_V10[clip]
    overall_height = (IDLE_SOLE - IDLE_CROWN) / (cfg["src_sole"] - cfg["src_crown"])
    if "end_crown" not in cfg:
        fixed_map = build_clip_maps(clip, 120)
        return (lambda _index: fixed_map), [round(cfg["s_head"], 4), round(overall_height, 4)]
    fixed_map = build_clip_maps(clip, 120)
    return (lambda index: fixed_map if index < 221 else build_clip_maps(clip, index)), [round(cfg["s_head"], 4), round(overall_height, 4)]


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
    width = CLIPS_V10[clip]["width"]
    columns, frames_per_page = (3, 6) if width == 640 else (2, 4)
    idle = idle_frame(width)
    maps, scale = fit_clip(clip, paths, idle)
    for index, cel in enumerate(render_frames(paths, idle, maps)):
        alpha = np.asarray(cel.getchannel("A"))
        if np.count_nonzero(alpha > 200) < 28000 or np.any(alpha[:, [0, -1]] > 200) or np.any(alpha[[0, -1], :] > 200):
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
    parser.add_argument("--videos", type=Path, default=None)
    parser.add_argument("--cache", type=Path, default=MOBILE / "qa/dance-variants")
    parser.add_argument("--output", type=Path, default=MOBILE)
    args = parser.parse_args()
    cv2.setNumThreads(1)
    args.cache.mkdir(parents=True, exist_ok=True)
    frame_dir = args.cache / args.id / "frames"
    if all((frame_dir / f"{i:03d}.png").is_file() for i in range(COUNT)):
        paths = [frame_dir / f"{i:03d}.png" for i in range(COUNT)]
    elif args.videos is not None:
        paths = keyed_frames(args.videos / CLIPS[args.id], frame_dir)
    else:
        raise ValueError("Pass --videos when cached keyed frames are absent")
    pack(args.id, paths, args.cache, args.output)


if __name__ == "__main__":
    main()
