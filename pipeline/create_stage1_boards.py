from PIL import Image, ImageDraw
import os

BEFORE_DIR = "tests/visual_review/before"
REFINED_DIR = "tests/visual_review/stage1_refined"
OUT_DIR = "tests/visual_review"

def add_header(img, text, subtext=""):
    canvas = Image.new("RGBA", (img.width, img.height + 50), (30, 32, 40, 255))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, img.width, 50], fill=(22, 24, 30, 255))
    draw.text((14, 10), text, fill=(240, 240, 240, 255))
    if subtext:
        draw.text((14, 28), subtext, fill=(160, 165, 175, 255))
    canvas.paste(img, (0, 50))
    return canvas

def make_board(panels, out_path, title=""):
    loaded = []
    for p, l, s in panels:
        if os.path.exists(p):
            im = Image.open(p)
            loaded.append(add_header(im, l, s))
        else:
            print("Missing panel:", p)
    
    if not loaded:
        return
    total_w = sum(im.width for im in loaded)
    max_h = max(im.height for im in loaded)
    
    board = Image.new("RGBA", (total_w, max_h + (40 if title else 0)), (20, 22, 28, 255))
    draw = ImageDraw.Draw(board)
    y_off = 0
    if title:
        draw.text((18, 12), title, fill=(220, 225, 235, 255))
        y_off = 40
        
    x_off = 0
    for im in loaded:
        board.paste(im, (x_off, y_off))
        draw.line([(x_off, y_off), (x_off, y_off + im.height)], fill=(50, 55, 68, 255), width=2)
        x_off += im.width
        
    board.save(out_path)
    print(f"Saved {out_path} ({board.size})")

def main():
    # 1. Full Body Front & Closeup
    make_board([
        (f"{BEFORE_DIR}/crimson_before_front.png", "Baseline (adafc7e)", "Original wardrobe and tailoring"),
        (f"{REFINED_DIR}/refined_front.png", "Refined (Stage 1)", "Sculpted cravat, bow, boots"),
        (f"{BEFORE_DIR}/seraphina_ref_front.png", "Seraphina Reference", "Proportions and style benchmark"),
    ], f"{OUT_DIR}/stage1_comparison_front.png", "Crimson Silhouette and Full Front View")

    make_board([
        (f"{BEFORE_DIR}/crimson_before_outfit_closeup.png", "Baseline (adafc7e)", "Flat 11-vert cravat, baseline boots"),
        (f"{REFINED_DIR}/refined_outfit_closeup.png", "Refined (Stage 1)", "3-tier fluted ruffled cravat, wing collar"),
        (f"{BEFORE_DIR}/seraphina_ref_outfit_closeup.png", "Seraphina Reference", "Fabric texture and jewelry benchmark"),
    ], f"{OUT_DIR}/stage1_comparison_outfit.png", "Crimson Blouse, Cravat and Wardrobe Detail")

    make_board([
        (f"{BEFORE_DIR}/crimson_before_face_closeup.png", "Baseline (adafc7e)", "Head, eyes, and hair palette"),
        (f"{REFINED_DIR}/refined_face_closeup.png", "Refined (Stage 1)", "Velvet bow loops, knot cushion, ribbon tails"),
        (f"{BEFORE_DIR}/seraphina_ref_face_closeup.png", "Seraphina Reference", "Facial structure and shading benchmark"),
    ], f"{OUT_DIR}/stage1_comparison_face.png", "Crimson Face and Hair Accessories")

    # 2. Turnaround (Baseline vs Refined)
    make_board([
        (f"{BEFORE_DIR}/crimson_before_three_quarter.png", "Baseline: 3/4 View", "Restored baseline geometry"),
        (f"{REFINED_DIR}/refined_three_quarter.png", "Refined: 3/4 View", "Refined cravat depth and boots"),
        (f"{BEFORE_DIR}/crimson_before_side.png", "Baseline: Side View", "Profile silhouette"),
        (f"{REFINED_DIR}/refined_side.png", "Refined: Side View", "Arch and heel profile"),
        (f"{BEFORE_DIR}/crimson_before_back.png", "Baseline: Back View", "Coat tails and hair"),
        (f"{REFINED_DIR}/refined_back.png", "Refined: Back View", "Hair bow tails and heel"),
    ], f"{OUT_DIR}/stage1_comparison_turnaround.png", "Crimson Multi-Angle Inspection")

    # 3. Actions (Baseline vs Refined)
    make_board([
        (f"{BEFORE_DIR}/crimson_before_walk.png", "Baseline: Walk", "Leg stride and boot placement"),
        (f"{REFINED_DIR}/refined_walk.png", "Refined: Walk", "Ankle flexion and boot geometry"),
        (f"{BEFORE_DIR}/crimson_before_dance.png", "Baseline: Dance", "Torso flexion and coat"),
        (f"{REFINED_DIR}/refined_dance.png", "Refined: Dance", "Cravat deformation and coat coverage"),
        (f"{BEFORE_DIR}/crimson_before_garden.png", "Baseline: Garden", "Arm and can positioning"),
        (f"{REFINED_DIR}/refined_garden.png", "Refined: Garden", "Can grip and shoulder joints"),
    ], f"{OUT_DIR}/stage1_comparison_actions.png", "Crimson Motion and Action Review")

if __name__ == '__main__':
    main()

