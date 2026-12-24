"""Check the shipped Android dance cels against Seraphina's idle sprite."""
import json
import runpy
from pathlib import Path
import unittest

import numpy as np
from PIL import Image


MOBILE = Path(__file__).resolve().parents[1]
ROOT = MOBILE / "assets/animations/seraphina"
# Front-facing poses with a clear view of the neckline and waist.
FRONT = {11, 23, 29, 41, 59, 71, 75, 127, 181, 187, 210, 221, 230, 235, 238}


def head(alpha):
    left, _, right, _ = alpha.crop((0, 120, alpha.width, 215)).getbbox()
    return np.array([(left + right - alpha.width) / 2, right - left])


def bodice(cel):
    # Work in a centered strip so the 640 and 720 px stages are comparable.
    mid = cel.width // 2
    strip = cel.crop((mid - 140, 330, mid + 140, 480))
    red, green, blue, alpha = np.asarray(strip, dtype=np.int16).transpose(2, 0, 1)
    dress = (green < 99) & (red < 148) & (alpha > 210)
    center = int(np.median(np.nonzero(dress[60:105, 40:240])[1])) + 40
    # Find the bottom of the V and the dark seam below it.
    skin = (red > 185) & (green > 139) & (red > blue + 12) & (alpha > 210)
    neckline = np.flatnonzero(skin[:67, center-32:center+32].sum(axis=1) >= 5)[-1]
    seam = blue[neckline+27:neckline+68, center-23:center+23].mean(axis=1).argmin() + 27
    width = dress[neckline+23:neckline+28, center-85:center+85].sum() / 5
    return np.array([center - 140, neckline + 330, seam, width])


class SeraphinaDanceTest(unittest.TestCase):
    def test_face_proportions_throughout_each_dance(self):
        packer = runpy.run_path(str(MOBILE / "scripts/pack-seraphina-dance-variants.py"))
        variants = json.loads((ROOT / "variants.json").read_text())
        self.assertCountEqual(variants, packer["CLIPS"])
        # Probe the inverse sampling map with a moving, deliberately
        # non-linear body. The entire head must have constant X/Y ratio,
        # with no horizontal shear or compression towards the mouth.
        rows = np.arange(840)
        columns = np.arange(380)
        for clip in variants:
            ratio = packer["FITS"][clip][1]
            aspects = []
            for i in range(240):
                sway = (i % 23) - 11
                body_x = columns + np.sin(rows[:, None] / 40 + i) * 12
                body_y = rows + np.cos(rows / 30 + i) * 7
                x, y = packer["register_head"](clip, i, ratio, 35, -sway, sway,
                                                i % 40, 190, body_x, body_y)
                face = slice(40 + sway, 326 + sway)
                dx = np.diff(x[face], axis=1) / ratio
                dy = np.diff(y[face], axis=0)
                self.assertLess(np.ptp(dx), 1e-9, (clip, i))
                self.assertLess(np.ptp(dy), 1e-9, (clip, i))
                self.assertLess(np.ptp(x[face], axis=0).max(), 1e-9, (clip, i))
                self.assertLess(np.ptp(y[face], axis=1).max(), 1e-9, (clip, i))
                aspects.append(dy[0, 0] / dx[0, 0])
            self.assertLess(np.ptp(aspects), 1e-9, clip)

    def test_shipped_frames(self):
        with Image.open(MOBILE.parent / "assets/sprites/idle.png") as source:
            idle = source.convert("RGBA").resize((644, 840), Image.Resampling.LANCZOS)
        reference = bodice(idle)
        idle_head = head(idle.getchannel("A").point(lambda a: 255 if a > 200 else 0))
        for clip in json.loads((ROOT / "variants.json").read_text()):
            with self.subTest(clip=clip):
                meta = json.loads((ROOT / clip / "dance.json").read_text())
                width, cols = meta["width"], meta["columns"]
                self.assertEqual(meta["fitVersion"], 8)
                edges = []
                for name in meta["pages"]:
                    with Image.open(MOBILE / name) as page:
                        for slot in range(meta["framesPerPage"]):
                            index = len(edges)
                            x, y = slot % cols * width, slot // cols * 840
                            cel = page.crop((x, y, x + width, y + 840))
                            alpha = cel.getchannel("A")
                            box = alpha.point(lambda a: 255 if a > 80 else 0).getbbox()
                            self.assertIsNotNone(box, (name, index))
                            l, t, r, b = box
                            self.assertGreater(min(l, t, width-r, 840-b), 0, (name, index))
                            edges.append((t, b))
                            if index in FRONT:
                                actual = bodice(cel)
                                # Allow sway, but check each unobstructed pose individually.
                                self.assertTrue(np.all(abs(actual - reference) <= [38, 13, 6, 9]),
                                                f"frame {index}: {actual} vs {reference}")
                            if index in (1, 238):
                                current = head(alpha.point(lambda a: 255 if a > 200 else 0))
                                self.assertTrue(np.all(abs(current - idle_head) <= [5, 6]),
                                                f"handoff {index}: {current} vs {idle_head}")
                                self.assertLessEqual(abs(bodice(cel)[0] - reference[0]), 4)
                            if index in (0, 239):
                                start = (644 - width) // 2
                                expected = idle.getchannel("A").crop((start, 0, start+width, 840))
                                np.testing.assert_array_equal(alpha, expected)
                self.assertEqual(len(edges), 240)
                tops, soles = np.array(edges).T
                self.assertLessEqual(max(abs(soles - 817)), 10)
                self.assertLessEqual(np.abs(soles - tops - 782).max(), 15)
                self.assertLessEqual(np.abs(np.diff(edges, axis=0)).max(), 7)


if __name__ == "__main__":
    unittest.main()
