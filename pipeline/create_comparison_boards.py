from PIL import Image, ImageDraw, ImageFont
import os

BEFORE_DIR = "tests/visual_review/before"
AFTER_DIR = "tests/visual_review/after"
OUT_DIR = "tests/visual_review"

def add_header(img, text, subtext=""):
    canvas = Image.new("RGBA", (img.width, img.height + 60), (32, 33, 44, 255))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, img.width, 60], fill=(24, 25, 34, 255))
    draw.text((16, 12), text, fill=(255, 255, 255, 255))
    if subtext:
        draw.text((16, 34), subtext, fill=(180, 185, 200, 255))
    canvas.paste(img, (0, 60))
    return canvas

def make_board(panels, out_path, title=""):
    # panels: list of (img_path, label, sublabel)
    loaded = []
    for p, l, s in panels:
        im = Image.open(p)
        loaded.append(add_header(im, l, s))
    
    total_w = sum(im.width for im in loaded)
    max_h = max(im.height for im in loaded)
    
    board = Image.new("RGBA", (total_w, max_h + (50 if title else 0)), (24, 25, 34, 255))
    draw = ImageDraw.Draw(board)
    y_off = 0
    if title:
        draw.text((20, 16), title, fill=(255, 215, 120, 255))
        y_off = 50
        
    x_off = 0
    for im in loaded:
        board.paste(im, (x_off, y_off))
        draw.line([(x_off, y_off), (x_off, y_off + im.height)], fill=(60, 64, 80, 255), width=2)
        x_off += im.width
        
    board.save(out_path)
    print(f"Saved {out_path} ({board.size})")

# 1. Main Face & Outfit Comparison with Seraphina reference
make_board([
    (f"{BEFORE_DIR}/crimson_before_face_closeup.png", "CRIMSON (BEFORE)", "Muddy eye contrast, flat skin, chopped broom hair"),
    (f"{AFTER_DIR}/crimson_after_face_closeup.png", "CRIMSON (AFTER - IMPROVED)", "Ruby eyes, porcelain skin, glossy lips, wavy bob, velvet bow"),
    (f"{BEFORE_DIR}/seraphina_ref_face_closeup.png", "SERAPHINA (QUALITY REFERENCE)", "Established visual benchmark"),
], f"{OUT_DIR}/comparison_face_closeup.png", "Crimson Face & Head Quality Review (1024x512 Irises, Porcelain Skin, Wavy Bob)")

make_board([
    (f"{BEFORE_DIR}/crimson_before_front.png", "CRIMSON (BEFORE)", "Blocky cylinder coat, paper lapels, 17-facet sleeves"),
    (f"{AFTER_DIR}/crimson_after_front.png", "CRIMSON (AFTER - IMPROVED)", "Tailored adult frock coat, waist curve, gold trim, ivory jabot"),
    (f"{BEFORE_DIR}/seraphina_ref_front.png", "SERAPHINA (QUALITY REFERENCE)", "Established visual benchmark"),
], f"{OUT_DIR}/comparison_front_full.png", "Crimson Full-Body Silhouette & Tailoring Review")

make_board([
    (f"{BEFORE_DIR}/crimson_before_outfit_closeup.png", "CRIMSON (BEFORE)", "Untextured matte polygons, floating beads"),
    (f"{AFTER_DIR}/crimson_after_outfit_closeup.png", "CRIMSON (AFTER - IMPROVED)", "Fitted waistcoat, gold dome buttons, ruffled jabot, ruby brooch"),
    (f"{BEFORE_DIR}/seraphina_ref_outfit_closeup.png", "SERAPHINA (QUALITY REFERENCE)", "Established visual benchmark"),
], f"{OUT_DIR}/comparison_outfit_closeup.png", "Crimson Wardrobe Details & Craftsmanship Review")

# 2. Turnaround Comparison (Before vs After)
make_board([
    (f"{BEFORE_DIR}/crimson_before_three_quarter.png", "BEFORE: Three-Quarter", "Stiff blocky silhouette"),
    (f"{AFTER_DIR}/crimson_after_three_quarter.png", "AFTER: Three-Quarter", "Natural adult curves & tailoring"),
    (f"{BEFORE_DIR}/crimson_before_side.png", "BEFORE: Side View", "Dented back, flat front"),
    (f"{AFTER_DIR}/crimson_after_side.png", "AFTER: Side View", "Feminine bust, waist & glute curvature"),
    (f"{BEFORE_DIR}/crimson_before_back.png", "BEFORE: Back View", "Hollow underside, flat coat"),
    (f"{AFTER_DIR}/crimson_after_back.png", "AFTER: Back View", "Wavy bob, dark satin lining, clean coverage"),
], f"{OUT_DIR}/comparison_turnaround.png", "Crimson Multi-Angle Orbit & Turnaround Review")

# 3. Motion & Actions Comparison
make_board([
    (f"{BEFORE_DIR}/crimson_before_walk.png", "BEFORE: Walking Catwalk", "Kinking elbow tube, flat boots"),
    (f"{AFTER_DIR}/crimson_after_walk.png", "AFTER: Walking Catwalk", "Planted sole, natural knee flex & arm swing"),
    (f"{BEFORE_DIR}/crimson_before_dance.png", "BEFORE: Dance Pose", "Faceted sleeves, rigid coat"),
    (f"{AFTER_DIR}/crimson_after_dance.png", "AFTER: Dance Pose", "Fitted drape, full coverage briefs, fluid arms"),
    (f"{BEFORE_DIR}/crimson_before_garden.png", "BEFORE: Gardening", "Can prop attachment"),
    (f"{AFTER_DIR}/crimson_after_garden.png", "AFTER: Gardening", "Preserved raw finger grip & smooth pour"),
], f"{OUT_DIR}/comparison_actions.png", "Crimson Action & Motion Performance Review")

print("All comparison boards generated.")

