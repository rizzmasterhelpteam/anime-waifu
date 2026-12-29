"""Generate mobile-only assets from the original atlases and sprites."""
import hashlib
import json
from pathlib import Path
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor

import imageio_ffmpeg
import numpy as np
from PIL import Image

MOBILE = Path(__file__).resolve().parents[1]
COMPACT = MOBILE / "assets/compact"


def pack_image(source, target, quality):
    target.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        pixels = image.convert("RGBA")
    pixels.save(target, quality=quality, alpha_quality=100, method=5)
    with Image.open(target) as result:
        if result.convert("RGBA").getchannel("A").tobytes() != pixels.getchannel("A").tobytes():
            raise ValueError(f"Alpha mismatch: {source}")


def encode_video(meta, destination, crf):
    w, h = meta["width"], meta["height"]
    destination.parent.mkdir(parents=True, exist_ok=True)
    # Keep color and opacity in the same frame so the two cannot drift.
    # The right half is a grayscale mask, sampled at full resolution.
    picture = np.empty((h, w * 2, 3), dtype=np.uint8)
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(), "-loglevel", "error", "-f", "rawvideo",
        "-pix_fmt", "rgb24", "-s", f"{w * 2}x{h}", "-r", str(meta["fps"]), "-i", "-",
        "-c:v", "libx264", "-preset", "slow", "-threads", "4", "-crf", str(crf),
        "-pix_fmt", "yuv420p", "-profile:v", "high", "-level:v", "4.0",
        "-x264-params", "aud=1:bframes=0:keyint=240:scenecut=0:ref=3",
        "-f", "h264", "pipe:1",
    ]
    digest = hashlib.sha256()
    frames = 0
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as encoder:
        # Drain the output concurrently while sending uncompressed frames.
        with ThreadPoolExecutor(1) as reader:
            result = reader.submit(encoder.stdout.read)
            for page in meta["pages"]:
                data = (MOBILE / page).read_bytes()
                digest.update(data)
                with Image.open(MOBILE / page) as atlas:
                    pixels = np.asarray(atlas.convert("RGBA"))
                for slot in range(min(meta["framesPerPage"], meta["frameCount"] - frames)):
                    row, col = divmod(slot, meta["columns"])
                    cel = pixels[row*h:(row+1)*h, col*w:(col+1)*w]
                    picture[:, :w] = cel[:, :, :3]
                    picture[:, w:] = cel[:, :, 3:4]
                    encoder.stdin.write(picture.tobytes())
                    frames += 1
            encoder.stdin.close()
            stream = result.result()
        if encoder.wait():
            raise RuntimeError(f"Encoder failed: {destination}")
    # Annex B access unit delimiters let WebCodecs receive exactly one cel per chunk.
    marker = bytes.fromhex("0000000109")
    units = stream.split(marker)
    if units[0] or len(units) - 1 != frames or frames != meta["frameCount"]:
        raise ValueError(f"Wrong number of encoded frames: {destination}")
    with destination.open("wb") as output:
        for unit in units[1:]:
            output.write(struct.pack("<I", len(unit) + len(marker)))
            output.write(marker)
            output.write(unit)
    return digest.hexdigest()


def pack_dance(source):
    meta = json.loads(source.read_text(encoding="utf-8"))
    destination = COMPACT / source.parent.relative_to(MOBILE / "assets")
    crf = 26.0 if "gothic_red" in source.parts else 22.5
    digest = encode_video(meta, destination / "dance.bin", crf)
    (destination / "source.sha256").write_text(digest + "\n")
    print(destination.name, (destination / "dance.bin").stat().st_size, flush=True)


def pack_motion():
    strips = {}
    for source in sorted((MOBILE / "assets/reaction-motion").rglob("*.json")):
        manifest = json.loads(source.read_text(encoding="utf-8"))
        for clip in manifest["clips"].values():
            page = Path(clip["path"])
            target = COMPACT / page.relative_to("assets").with_suffix(".bin")
            # Seraphina's tap and greeting share a strip.
            strips[target] = dict(width=manifest["width"], height=manifest["height"], fps=24,
                                columns=clip["columns"], pages=[page], frameCount=clip["count"],
                                framesPerPage=clip["count"])
            clip["path"] = "assets/" + target.relative_to(COMPACT).as_posix()
            clip["video"] = True
        target = COMPACT / source.relative_to(MOBILE / "assets")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")

    with ThreadPoolExecutor(3) as pool:
        # The opening greeting fills most of the screen on high-density phones.
        greeting = COMPACT / "reaction-motion/seraphina/reaction-greeting.bin"
        jobs = [pool.submit(encode_video, meta, target, 14 if target == greeting else 20)
                for target, meta in strips.items()]
        for job in jobs:
            job.result()


def pack_art():
    for name, root in [("sprites", MOBILE.parent / "assets/sprites"), ("worlds", MOBILE / "assets/worlds")]:
        for image in root.rglob("*.png"):
            pack_image(image, (COMPACT / name / image.relative_to(root)).with_suffix(".webp"), 92)
    for name in ("reactions", "touch-poses"):
        for image in (MOBILE / "assets" / name).glob("*.webp"):
            pack_image(image, COMPACT / name / image.name, 88)


if __name__ == "__main__":
    pack_art()
    pack_motion()
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(pack_dance, sorted((MOBILE / "assets/animations").rglob("dance.json"))))
