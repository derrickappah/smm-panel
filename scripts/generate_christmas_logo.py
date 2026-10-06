import math
import os
from PIL import Image, ImageDraw, ImageFilter

def create_christmas_logo(input_path, output_path, preview_path=None):
    orig = Image.open(input_path).convert("RGBA")
    w_orig, h_orig = orig.size # 393, 111

    # Render at 16x supersampling for flawless anti-aliasing
    scale = 16
    W, H = w_orig * scale, h_orig * scale

    hat = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(hat)

    def S(x, y):
        return (x * scale, y * scale)

    def bezier(p0, p1, p2, p3, steps=100):
        pts = []
        for i in range(steps + 1):
            t = i / steps
            u = 1 - t
            x = u**3 * p0[0] + 3*u**2*t * p1[0] + 3*u*t**2 * p2[0] + t**3 * p3[0]
            y = u**3 * p0[1] + 3*u**2*t * p1[1] + 3*u*t**2 * p2[1] + t**3 * p3[1]
            pts.append(S(x, y))
        return pts

    # Shift offset to fit perfectly on 'H' (352 to 382) with comfortable padding from canvas edge
    # dx = -3.5
    dx = -3.5

    # --- 1. RED HAT BODY ---
    outer_curve = bezier(
        (350.5 + dx, 34.0),
        (352.5 + dx, 20.0),
        (358.5 + dx, 6.0),
        (367.0 + dx, 5.5),
        steps=80
    )
    fold_over_curve = bezier(
        (367.0 + dx, 5.5),
        (376.5 + dx, 5.5),
        (386.0 + dx, 13.0),
        (389.5 + dx, 28.0),
        steps=80
    )
    tip_round = bezier(
        (389.5 + dx, 28.0),
        (389.0 + dx, 31.0),
        (386.5 + dx, 31.0),
        (384.5 + dx, 28.5),
        steps=40
    )
    inner_fold = bezier(
        (384.5 + dx, 28.5),
        (382.0 + dx, 22.0),
        (377.5 + dx, 17.0),
        (374.0 + dx, 14.5),
        steps=60
    )
    inner_back = bezier(
        (374.0 + dx, 14.5),
        (374.5 + dx, 22.0),
        (380.0 + dx, 29.0),
        (382.5 + dx, 35.5),
        steps=60
    )
    brim_bottom = bezier(
        (382.5 + dx, 35.5),
        (372.0 + dx, 35.0),
        (361.0 + dx, 34.2),
        (350.5 + dx, 34.0),
        steps=60
    )

    hat_poly = outer_curve + fold_over_curve + tip_round + inner_fold + inner_back + brim_bottom
    
    # Base deep crimson shadow
    draw.polygon(hat_poly, fill=(185, 28, 28, 255))

    # Main bright holiday red body (inset)
    outer_inset = bezier(
        (352.0 + dx, 33.5),
        (354.0 + dx, 21.0),
        (359.5 + dx, 8.0),
        (366.5 + dx, 7.5),
        steps=80
    )
    fold_inset = bezier(
        (366.5 + dx, 7.5),
        (375.0 + dx, 7.5),
        (384.0 + dx, 14.5),
        (387.5 + dx, 27.5),
        steps=80
    )
    tip_inset = bezier(
        (387.5 + dx, 27.5),
        (387.0 + dx, 29.5),
        (385.5 + dx, 29.5),
        (384.0 + dx, 27.5),
        steps=30
    )
    inner_inset = bezier(
        (384.0 + dx, 27.5),
        (381.0 + dx, 21.5),
        (376.5 + dx, 16.5),
        (373.0 + dx, 13.5),
        steps=60
    )
    inner_back_inset = bezier(
        (373.0 + dx, 13.5),
        (373.5 + dx, 21.5),
        (378.5 + dx, 28.5),
        (381.0 + dx, 34.5),
        steps=60
    )
    brim_inset = bezier(
        (381.0 + dx, 34.5),
        (371.0 + dx, 34.2),
        (361.0 + dx, 33.5),
        (352.0 + dx, 33.5),
        steps=60
    )
    inset_poly = outer_inset + fold_inset + tip_inset + inner_inset + inner_back_inset + brim_inset
    draw.polygon(inset_poly, fill=(225, 29, 72, 255))

    # Soft highlight across crown crest
    crest_pts = bezier(
        (355.0 + dx, 22.0),
        (360.0 + dx, 10.5),
        (365.5 + dx, 9.5),
        (372.0 + dx, 10.0),
        steps=50
    )
    for i in range(len(crest_pts)-1):
        draw.line([crest_pts[i], crest_pts[i+1]], fill=(251, 113, 133, 230), width=int(2.8 * scale))

    # Crease shadow in fold
    shadow_pts = bezier(
        (374.0 + dx, 14.5),
        (377.5 + dx, 20.0),
        (382.0 + dx, 26.0),
        (384.5 + dx, 28.5),
        steps=40
    )
    for i in range(len(shadow_pts)-1):
        draw.line([shadow_pts[i], shadow_pts[i+1]], fill=(136, 19, 55, 255), width=int(2.2 * scale))

    # --- 2. FLUFFY WHITE BRIM ---
    brim_puffs = [
        (348.5 + dx, 34.2, 3.8),
        (352.2 + dx, 34.5, 4.0),
        (356.2 + dx, 34.9, 4.2),
        (360.5 + dx, 35.3, 4.3),
        (365.0 + dx, 35.7, 4.3),
        (369.5 + dx, 36.0, 4.2),
        (374.0 + dx, 36.3, 4.2),
        (378.5 + dx, 36.6, 4.1),
        (382.5 + dx, 36.8, 4.0),
        (386.0 + dx, 37.0, 3.7),
    ]

    # Subtle bottom shadow behind puffs
    for px, py, r in brim_puffs:
        sx, sy = S(px, py + 0.8)
        sr = r * scale
        draw.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=(203, 213, 225, 255))

    # Main white puffs
    for px, py, r in brim_puffs:
        sx, sy = S(px, py)
        sr = r * scale
        draw.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=(255, 255, 255, 255))

    # Highlight puff centers
    for px, py, r in brim_puffs:
        sx, sy = S(px - 0.2, py - 0.5)
        sr = (r * 0.7) * scale
        draw.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=(255, 255, 255, 255))

    # --- 3. FLUFFY WHITE POM-POM ---
    pom_center = (384.5, 31.0)
    pom_clusters = [
        (384.5, 31.0, 4.6),
        (383.0, 30.0, 3.6),
        (386.0, 30.0, 3.6),
        (383.0, 32.0, 3.6),
        (386.0, 32.0, 3.6),
        (384.5, 29.2, 3.2),
        (384.5, 32.8, 3.2),
    ]

    # Shadow pass
    for px, py, r in pom_clusters:
        sx, sy = S(px, py + 0.8)
        sr = r * scale
        draw.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=(203, 213, 225, 255))

    # White puff pass
    for px, py, r in pom_clusters:
        sx, sy = S(px, py)
        sr = r * scale
        draw.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=(255, 255, 255, 255))

    # Highlight puff
    sx, sy = S(pom_center[0] - 0.7, pom_center[1] - 0.7)
    sr = 2.6 * scale
    draw.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=(255, 255, 255, 255))

    # Downsample hat layer with high-quality Lanczos resampling
    hat_downsampled = hat.resize((w_orig, h_orig), Image.Resampling.LANCZOS)

    # Composite hat onto the original logo
    final_logo = Image.alpha_composite(orig, hat_downsampled)
    final_logo.save(output_path, "PNG")
    print(f"Saved festive logo to {output_path}")

    if preview_path:
        preview = Image.new("RGBA", (w_orig * 2 + 40, h_orig + 40), (248, 250, 252, 255))
        preview.paste(orig, (15, 20), orig)
        preview.paste(final_logo, (w_orig + 25, 20), final_logo)
        preview.save(preview_path, "PNG")
        print(f"Saved side-by-side preview to {preview_path}")

if __name__ == "__main__":
    create_christmas_logo(
        "frontend/public/download-original.png",
        "frontend/public/download.png",
        "scripts/christmas_logo_comparison.png"
    )
