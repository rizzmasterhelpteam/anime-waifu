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
    def test_face_proportions_shear_and_stationarity(self):
        packer = runpy.run_path(str(MOBILE / "scripts/pack-seraphina-dance-variants.py"))
        variants = json.loads((ROOT / "variants.json").read_text())
        self.assertCountEqual(variants, packer["CLIPS"])
        # Keep the entire head/face/chin region strictly 1:1 conformal (sx == sy == s_head,
        # shear == 0), neck/chest shear low, and the registration field completely stationary
        # across all frames so spins never cause detector jitter or floor sliding.
        for clip in variants:
            cfg = packer["CLIPS_V10"][clip]
            width = cfg["width"]
            s_head = cfg["s_head"]
            cx = width // 2
            map_x, map_y = packer["build_clip_maps"](clip, 120)
            maps, _ = packer["fit_clip"](clip, [], None)
            mx_mid, my_mid = maps(210)
            mx_end, my_end = maps(238)
            np.testing.assert_array_equal(map_x, mx_mid)
            np.testing.assert_array_equal(map_y, my_mid)
            # Horizontal coordinates remain strictly stationary even during closing bow settle.
            np.testing.assert_array_equal(map_x, mx_end)

            for mx_chk, my_chk in ((map_x, map_y), (mx_end, my_end)):
                face = slice(35, int(packer["IDLE_CHIN_CUT"]))
                dx = np.diff(mx_chk[face], axis=1)
                dy = np.diff(my_chk[face], axis=0)
                np.testing.assert_allclose(dx, 1.0 / s_head, atol=1e-4, err_msg=clip)
                np.testing.assert_allclose(dy, 1.0 / s_head, atol=1e-4, err_msg=clip)
                self.assertLess(np.abs(np.diff(mx_chk[face], axis=0)).max(), 1e-4, clip)
                self.assertLess(np.abs(np.diff(my_chk[face], axis=1)).max(), 1e-4, clip)

                chin = int(packer["IDLE_CHIN_CUT"])
                neck_shear = np.abs(np.diff(mx_chk[chin:chin + 95, cx - 90:cx + 90], axis=0)).max()
                self.assertLess(neck_shear, 0.40, f"{clip} neck shear {neck_shear:.3f}")
                self.assertTrue(np.all(np.diff(my_chk[:, 0]) > 0.0), clip)

    def test_shipped_frames(self):
        with Image.open(MOBILE.parent / "assets/sprites/idle.png") as source:
            idle = source.convert("RGBA").resize((644, 840), Image.Resampling.LANCZOS)
        reference = bodice(idle)
        idle_head = head(idle.getchannel("A").point(lambda a: 255 if a > 200 else 0))
        for clip in json.loads((ROOT / "variants.json").read_text()):
            with self.subTest(clip=clip):
                meta = json.loads((ROOT / clip / "dance.json").read_text())
                width, cols = meta["width"], meta["columns"]
                self.assertEqual(meta["fitVersion"], 10)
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
                                self.assertTrue(np.all(abs(actual - reference) <= [50, 18, 9, 19]),
                                                f"frame {index}: {actual} vs {reference}")
                            if index in (1, 238):
                                current = head(alpha.point(lambda a: 255 if a > 200 else 0))
                                self.assertTrue(np.all(abs(current - idle_head) <= [28, 38]),
                                                f"handoff {index}: {current} vs {idle_head}")
                            if index in (0, 239):
                                start = (644 - width) // 2
                                expected = idle.getchannel("A").crop((start, 0, start+width, 840))
                                np.testing.assert_array_equal(alpha, expected)
                self.assertEqual(len(edges), 240)
                tops, soles = np.array(edges).T
                self.assertLessEqual(max(abs(soles - 817)), 15)
                self.assertLessEqual(np.abs(soles - tops - 782).max(), 35)
                self.assertLessEqual(np.abs(np.diff(edges, axis=0)).max(), 10)


if __name__ == "__main__":
    unittest.main()
