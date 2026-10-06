import os
import sys
from PIL import Image

def verify_christmas_logo():
    print("Running verification checks...")

    # 1. Original backup exists and valid
    orig_path = "frontend/public/download-original.png"
    assert os.path.exists(orig_path), f"Backup file {orig_path} does not exist"
    orig_img = Image.open(orig_path)
    assert orig_img.size == (393, 111), f"Unexpected original size: {orig_img.size}"
    assert orig_img.mode == "RGBA", f"Unexpected original mode: {orig_img.mode}"
    print("[PASS] Original backup verified (393x111 RGBA)")

    # 2. Updated festive logo exists and valid
    festive_path = "frontend/public/download.png"
    assert os.path.exists(festive_path), f"Festive logo {festive_path} does not exist"
    festive_img = Image.open(festive_path)
    assert festive_img.size == (393, 111), f"Unexpected festive size: {festive_img.size}"
    assert festive_img.mode == "RGBA", f"Unexpected festive mode: {festive_img.mode}"
    print("[PASS] Festive logo verified (393x111 RGBA)")

    # 3. Verify Christmas hat colors (red body and white fur) in region x in [345, 390], y in [5, 40]
    pix = festive_img.load()
    red_count = 0
    white_count = 0

    for x in range(345, 392):
        for y in range(5, 40):
            r, g, b, a = pix[x, y]
            if a > 100:
                # Red hat pixels (high red, low green/blue)
                if r > 160 and g < 60 and b < 80:
                    red_count += 1
                # White fur / pom-pom pixels (high brightness across RGB)
                elif r > 220 and g > 220 and b > 220:
                    white_count += 1

    print(f"Detected {red_count} festive red pixels and {white_count} fluffy white fur pixels on the hat.")
    assert red_count > 100, f"Expected red hat pixels, found {red_count}"
    assert white_count > 50, f"Expected white fur pixels, found {white_count}"
    print("[PASS] Festive hat pixel colors and alpha channels verified successfully!")

    # 4. Verify no unexpected clipping on hat margins
    for y in range(0, 3):
        assert all(pix[x, y][3] == 0 for x in range(340, festive_img.width)), f"Top hat padding clipped at y={y}"
    assert all(pix[festive_img.width - 1, y][3] == 0 for y in range(festive_img.height)), "Right padding clipped"
    print("[PASS] Canvas edge padding verified (zero clipping)")

    print("\nALL VERIFICATION CHECKS PASSED SUCCESSFULLY!")

if __name__ == "__main__":
    verify_christmas_logo()
