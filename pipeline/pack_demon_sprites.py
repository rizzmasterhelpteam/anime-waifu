"""Slice the approved demon queen artwork and pose sheets into runtime sprites."""
import argparse
from pathlib import Path

from PIL import Image


def cells(path, columns, rows, split_y=None):
    with Image.open(path) as source:
        sheet = source.convert("RGBA")
    width, height = sheet.size
    for row in range(rows):
        top = split_y if split_y and row == 1 else row * height // rows
        bottom = split_y if split_y and row == 0 else (row + 1) * height // rows
        for column in range(columns):
            yield sheet.crop((column * width // columns, top,
                              (column + 1) * width // columns, bottom))


def pack(frames, destination, fit_wide_poses=False):
    # Ignore faint matte spill when finding the silhouette.
    cleaned = []
    for name, frame in frames:
        alpha = frame.getchannel("A")
        frame.putalpha(alpha.point(lambda value: min(255, max(0, round((value - 28) * 255 / 213)))))
        bounds = frame.getbbox(alpha_only=True)
        if not bounds:
            raise ValueError(f"Missing silhouette for {name}")
        cleaned.append((name, frame.crop(bounds)))
    scale = 552 / max(frame.height for _, frame in cleaned)
    if not fit_wide_poses:
        scale = min(scale, 430 / max(frame.width for _, frame in cleaned))
    for name, frame in cleaned:
        frame = frame.resize((min(430, round(frame.width * scale)), round(frame.height * scale)),
                             Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (460, 600))
        canvas.paste(frame, ((460 - frame.width) // 2, 581 - frame.height))
        canvas.save(destination / f"{name}.png", optimize=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("idle", "poses", "walk", "activities", "actions", "destination"):
        parser.add_argument(argument, type=Path)
    args = parser.parse_args()
    args.destination.mkdir(parents=True, exist_ok=True)
    pack(zip(["idle"], cells(args.idle, 1, 1)), args.destination)
    pack(zip(["idle_blink", "wave", "think", "celebrate", "tea", "tea_sip"],
             cells(args.poses, 3, 2, split_y=490)), args.destination)
    pack(zip(["walk_left", "walk_pass_left", "walk_contact_right", "walk_pass_right"],
             cells(args.walk, 2, 2)), args.destination)
    pack(zip(["garden", "dance_0", "dance_1", "dance_2", "dance_3", "dance_4"],
             cells(args.activities, 3, 2)), args.destination)
    pack(zip([f"{action}_{index}" for action in ("staffStamp", "wingFlare") for index in range(3)],
             cells(args.actions, 3, 2)), args.destination, fit_wide_poses=True)


if __name__ == "__main__":
    main()
