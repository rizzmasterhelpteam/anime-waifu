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


def pack_image(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        pixels = image.convert("RGBA")
    pixels.save(target, lossless=True, exact=True, method=4)
    with Image.open(target) as result:
        if result.convert("RGBA").tobytes() != pixels.tobytes():
            raise ValueError(f"Pixel mismatch: {source}")


def pack_dance(source):
    meta = json.loads(source.read_text(encoding="utf-8"))
    w, h = meta["width"], meta["height"]
    destination = COMPACT / source.parent.relative_to(MOBILE / "assets")
    destination.mkdir(parents=True, exist_ok=True)
    # Keep color and opacity in the same frame so the two cannot drift.
    # The right half is a grayscale mask, sampled at full resolution.
    picture = np.empty((h, w * 2, 3), dtype=np.uint8)
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(), "-loglevel", "error", "-f", "rawvideo",
        "-pix_fmt", "rgb24", "-s", f"{w * 2}x{h}", "-r", str(meta["fps"]), "-i", "-",
        "-c:v", "libx264", "-preset", "slow", "-threads", "4", "-crf", "18",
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
                for slot in range(meta["framesPerPage"]):
                    row, col = divmod(slot, meta["columns"])
                    cel = pixels[row*h:(row+1)*h, col*w:(col+1)*w]
                    picture[:, :w] = cel[:, :, :3]
                    picture[:, w:] = cel[:, :, 3:4]
                    encoder.stdin.write(picture.tobytes())
                    frames += 1
            encoder.stdin.close()
            stream = result.result()
        if encoder.wait():
            raise RuntimeError(f"Encoder failed: {source}")
    # Annex B access unit delimiters let WebCodecs receive exactly one cel per chunk.
    marker = bytes.fromhex("0000000109")
    units = stream.split(marker)
    if units[0] or len(units) - 1 != frames or frames != meta["frameCount"]:
        raise ValueError(f"Wrong number of encoded frames: {source}")
    with (destination / "dance.bin").open("wb") as output:
        for unit in units[1:]:
            output.write(struct.pack("<I", len(unit) + len(marker)))
            output.write(marker)
            output.write(unit)
    (destination / "source.sha256").write_text(digest.hexdigest() + "\n")
    print(destination.name, (destination / "dance.bin").stat().st_size, flush=True)


if __name__ == "__main__":
    for name, root in [("sprites", MOBILE.parent / "assets/sprites"), ("worlds", MOBILE / "assets/worlds")]:
        for image in root.rglob("*.png"):
            pack_image(image, (COMPACT / name / image.relative_to(root)).with_suffix(".webp"))
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(pack_dance, sorted((MOBILE / "assets/animations").rglob("dance.json"))))
