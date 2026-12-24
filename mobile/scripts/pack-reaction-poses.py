"""Register generated transparent reaction sheets to shipped idle feet and size.

Every sheet contains nine already-painted sprites. No new artwork is synthesized:
only alpha cleanup, uniform strip scaling, crop/registration, and atlas encoding.
Run from the repository with python mobile/scripts/pack-reaction-poses.py.
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[2]
INPUT = ROOT / "design/android-reaction-poses"
OUTPUT = ROOT / "mobile/assets/reactions"
QA = ROOT / "mobile/qa/reactions"
H = 450
IDS = ["listen", "laugh", "shy", "surprised", "confused", "upset", "thinking", "greeting", "signature"]
SPECS = {
    "seraphina": ("idle.png", 345, [
        [(184,138),(543,138),(899,140),(185,615),(539,618),(897,617),(173,1091),(541,1096),(899,1095)],
        [(211,145),None,(1024,147),(210,550),(635,550),(1037,553),None,(626,956),(1044,960)],
        [(229,135),None,(1015,142),(223,542),(634,544),(1022,548),None,(625,949),(1035,951)],
    ]),
    "gothic_red": ("crimson/idle.png", 345, [
        [(186,153),(540,152),(898,153),(183,629),(546,628),(898,630),(181,1099),(542,1105),(898,1110)],
        [(223,155),(618,146),(1045,161),(227,560),(639,559),(1039,570),(237,960),(641,959),(1040,978)],
        [(202,154),(617,138),(1057,160),(219,551),(645,551),(1052,562),(222,949),(636,949),(1058,966)],
    ]),
    "demon_queen": ("demon-queen/idle.png", 495, [
        [(199,160),(603,168),(1019,170),(197,593),(608,597),(1008,604),(204,1020),(602,1031),(1006,1037)],
        [(239,142),(622,175),(1068,174),(239,562),(630,557),(1047,585),None,(630,941),(1046,960)],
        [(225,144),(615,168),(1045,169),(225,547),(630,546),(1037,570),None,(622,932),(1031,947)],
    ]),
}

def feet_anchor(mask, queen=False):
    ys, xs = np.nonzero(mask)
    bottom = int(ys.max()) + 1
    lower = xs[ys >= bottom - max(6, int((bottom - ys.min()) * .075))]
    if queen:
        # Staff points may reach the ground beside her. The shoe cluster has
        # much more area than the staff tip; ignore the outermost right pixels.
        lower = lower[lower <= np.quantile(lower, .86)]
    return float(np.median(lower)), bottom

def extract(path):
    image = np.array(Image.open(path).convert("RGBA"))
    labels, count = ndi.label(image[:,:,3] > 215)
    counts = np.bincount(labels.ravel()); counts[0] = 0
    indices = np.argsort(counts)[-9:]
    assert counts[indices].min() > 15000, f"Nine large isolated sprites not found: {path}"
    slices = ndi.find_objects(labels)
    order = sorted(indices, key=lambda i: slices[i-1][0].start)
    ordered = []
    for row in range(3):
        ordered.extend(sorted(order[row*3:row*3+3], key=lambda i: slices[i-1][1].start))
    result = []
    for i in ordered:
        ysl, xsl = slices[i-1]
        x0, y0 = max(0,xsl.start-3),max(0,ysl.start-3)
        x1,y1=min(image.shape[1],xsl.stop+3),min(image.shape[0],ysl.stop+3)
        crop = image[y0:y1,x0:x1].copy()
        core = labels[y0:y1,x0:x1] == i
        # Generated alpha sometimes includes faint detached speckles and grey
        # paper/ghosting. Keep the opaque figure and its two-pixel antialias rim.
        # Preserve true holes in the silhouette and all internal painted pixels.
        allowed = ndi.binary_dilation(core, iterations=2)
        crop[:,:,3] = np.where(allowed, crop[:,:,3], 0)
        crop[crop[:,:,3] == 0] = 0
        result.append((Image.fromarray(crop), core, x0, y0, ysl.stop-ysl.start))
    return result

def uniform_outline(cel):
    """Keep the thin external contour consistent across the art banks."""
    rgba = np.array(cel)
    rgb = rgba[:, :, :3].astype(np.int16)
    opaque = rgba[:, :, 3] > 20
    brightness = rgb.min(2)
    neutral = rgb.max(2) - brightness <= 20
    white = (brightness >= 204) & neutral & opaque & (ndi.distance_transform_edt(opaque) <= 7)
    exterior = white & ndi.binary_dilation(~opaque)
    rgba[ndi.binary_propagation(exterior, mask=white)] = 0
    # Some generated stickers have a second faint gray halo beyond the white
    # line. Reject disconnected pixels before rebuilding the single contour.
    painted = ndi.binary_opening(rgba[:, :, 3] > 200)
    labels, _ = ndi.label(painted)
    counts = np.bincount(labels.ravel()); counts[0] = 0
    if counts.max() > 0:
        connected = labels == counts.argmax()
        rgba[~ndi.binary_dilation(connected)] = 0
    core = Image.fromarray(rgba)
    stroke = Image.new('RGBA', core.size, (255, 255, 255, 0))
    stroke.putalpha(core.getchannel('A').filter(ImageFilter.MaxFilter(3)))
    stroke.alpha_composite(core)
    return stroke


def pose_height(character, bank, action, phase):
    # Only authored bends and crouches change height relative to the seed.
    profiles = {
        ('touch', 'seraphina', 'double_tap'): (1, .98, .95),
        ('touch', 'gothic_red', 'double_tap'): (.98, .96, .88),
        ('touch', 'demon_queen', 'double_tap'): (1, .99, .97),
        ('touch', 'demon_queen', 'repeated_taps'): (1, .95, .94),
        ('reaction', 'demon_queen', 'upset'): (1, .95, .94),
        ('reaction', 'gothic_red', 'listen'): (1, .99, .98),
        ('reaction', 'seraphina', 'shy'): (1, .99, .99),
        ('reaction', 'demon_queen', 'surprised'): (1, .98, .98),
    }
    return profiles.get((bank, character, action), (1, 1, 1))[phase]


def register_cell(sprite, core, width, goal_height, target_x, target_y, factor, queen=False):
    # Use uniform scaling from the original sprite's height and feet. Generated
    # source sheets have different zoom levels even within a row.
    ys, _ = np.nonzero(core)
    scale = min(goal_height * factor / (ys.max() - ys.min() + 1),
                (width - 6) / sprite.width, (H - 6) / sprite.height)
    ax, ay = feet_anchor(core, queen)
    nw, nh = round(sprite.width * scale), round(sprite.height * scale)
    dx = max(2, min(width - nw - 2, round(target_x - ax * scale)))
    dy = max(2, min(H - nh - 2, round(target_y - ay * scale)))
    cel = Image.new('RGBA', (width, H))
    cel.alpha_composite(sprite.resize((nw, nh), Image.Resampling.LANCZOS), (dx, dy))
    return uniform_outline(cel), scale, dx, dy


def pack(character, spec):
    idle_path, w, mouths = spec
    seed = np.array(Image.open(ROOT / "assets/sprites" / idle_path).convert("RGBA"))
    seed_core = seed[:,:,3] > 215
    seed_x, seed_y = feet_anchor(seed_core, character == "demon_queen")
    seed_height = np.ptp(np.where(seed_core)[0])+1
    goal_height = seed_height * H / 600
    target_x = w/2 + (seed_x-230)*H/600
    target_y = seed_y*H/600
    atlas = Image.new("RGBA", (w*3, H*9))
    frames = []
    for phase_index, phase in enumerate(("prep", "entry", "peak")):
        sprites = extract(INPUT / f"{character}-{phase}.png")
        for i, (sprite, core, x0, y0, _) in enumerate(sprites):
            cel,scale,dx,dy = register_cell(sprite, core, w, goal_height, target_x, target_y,
                pose_height(character, 'reaction', IDS[i], phase_index), character == 'demon_queen')
            x=(i%3)*w; y=(phase_index*3+i//3)*H
            atlas.alpha_composite(cel,(x,y))
            mouth = mouths[phase_index][i]
            roi = None
            if mouth:
                cx,cy=mouth
                px=round(dx+(cx-x0)*scale); py=round(dy+(cy-y0)*scale)
                mw,mh=round(28*scale),round(20*scale)
                roi=[px-mw//2,py-mh//2,mw,mh]
                assert 0 <= roi[0] < w-mw and 0 <= roi[1] < H-mh, (character, phase, i, roi)
            frames.append({"x":x,"y":y,"id":IDS[i],"phase":phase,"mouth":roi})
    OUTPUT.mkdir(parents=True,exist_ok=True); QA.mkdir(parents=True,exist_ok=True)
    atlas.save(OUTPUT / f"{character}.webp", "WEBP", quality=94, alpha_quality=100, method=5)
    (OUTPUT / f"{character}.json").write_text(json.dumps({"character":character,"width":w,"height":H,"registered":True,"frames":frames},separators=(",",":")),encoding="utf-8")
    # QA view: actual normalized figures on a dark background, three animation
    # phases plus the original idle. A separate contact sheet marks mouth ROIs.
    preview=Image.new("RGB",(4*180,9*238),"#34303b"); draw=ImageDraw.Draw(preview)
    mouth_view=Image.new("RGB",(3*180,9*100),"#342e3b"); mouth_draw=ImageDraw.Draw(mouth_view)
    for i in range(9):
        idle=Image.open(ROOT / "assets/sprites" / idle_path).convert("RGBA")
        if character == "demon_queen":
            wide=Image.new("RGBA",(660,600)); wide.alpha_composite(idle,(100,0)); idle=wide
        idle.thumbnail((174,215)); preview.paste(idle,((180-idle.width)//2,i*238+20),idle)
        draw.text((4,i*238+3),IDS[i],fill="white")
        for j in range(3):
            f=frames[i+j*9]; cel=atlas.crop((f['x'],f['y'],f['x']+w,f['y']+H))
            thumb=cel.copy(); thumb.thumbnail((176,215))
            preview.paste(thumb,(180*(j+1)+(180-thumb.width)//2,i*238+20),thumb)
            draw.text((180*(j+1)+6,i*238+3),f['phase'],fill="white")
            if f['mouth']:
                mx,my,mw,mh=f['mouth']; area=cel.crop((mx-20,my-20,mx+mw+20,my+mh+20))
                area.thumbnail((170,98)); x=j*180+(180-area.width)//2; y=i*100
                mouth_view.paste(area,(x,y),area)
                mouth_draw.rectangle((x+20,y+20,x+20+mw,y+20+mh),outline="#00f0b0",width=1)
    preview.save(QA/f"{character}-preview.png"); mouth_view.save(QA/f"{character}-mouths.png")
    print(character, atlas.size, (OUTPUT/f"{character}.webp").stat().st_size)

if __name__ == "__main__":
    for character, spec in SPECS.items(): pack(character,spec)
