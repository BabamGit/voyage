# Sources pour @capacitor/assets (icônes et écrans de démarrage natifs), même dessin que gen_icons.py.
# Usage : python3 scripts/gen_native_assets.py && npm run assets
from PIL import Image, ImageDraw
import os
os.makedirs("assets", exist_ok=True)

def gradient(s):
    img = Image.new("RGBA", (s, s))
    d = ImageDraw.Draw(img)
    for y in range(s):
        t = y / s
        d.line([(0, y), (s, y)], fill=(int(37 + (14-37)*t), int(99 + (165-99)*t), int(235 + (233-235)*t), 255))
    return img

def pin(d, s, r_ratio, hole=(37, 99, 235, 255)):
    cx, cy, r = s/2, s*0.42, s*r_ratio
    d.polygon([(cx - r*0.85, cy + r*0.5), (cx + r*0.85, cy + r*0.5), (cx, cy + r*2.1)], fill="white")
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill="white")
    d.ellipse([cx-r*0.42, cy-r*0.42, cx+r*0.42, cy+r*0.42], fill=hole)

S = 1024
# icône pleine (iOS : sans transparence)
img = gradient(S); pin(ImageDraw.Draw(img), S, 0.18); img.convert("RGB").save("assets/icon-only.png")
# Android adaptatif : fond + premier plan (zone sûre ≈ 66 % central)
gradient(S).convert("RGB").save("assets/icon-background.png")
fg = Image.new("RGBA", (S, S), (0, 0, 0, 0)); pin(ImageDraw.Draw(fg), S, 0.13, hole=(0, 0, 0, 0)); fg.save("assets/icon-foreground.png")

# écrans de démarrage : icône arrondie centrée
def splash(bg, path):
    W = 2732
    out = Image.new("RGB", (W, W), bg)
    s = 560
    ic = gradient(s); pin(ImageDraw.Draw(ic), s, 0.2)
    m = Image.new("L", (s, s), 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, s-1, s-1], radius=int(s*0.22), fill=255)
    out.paste(ic, ((W-s)//2, (W-s)//2), m)
    out.save(path)
splash((246, 247, 251), "assets/splash.png")
splash((10, 15, 29), "assets/splash-dark.png")
print("ok")

# Petite icône de notification Android (silhouette blanche sur fond transparent, 24 dp)
for folder, px in {"mdpi": 24, "hdpi": 36, "xhdpi": 48, "xxhdpi": 72, "xxxhdpi": 96}.items():
    S2 = px * 8
    im = Image.new("RGBA", (S2, S2), (0, 0, 0, 0))
    cx, cy, r = S2/2, S2*0.36, S2*0.3
    d = ImageDraw.Draw(im)
    d.polygon([(cx - r*0.85, cy + r*0.5), (cx + r*0.85, cy + r*0.5), (cx, cy + r*2.1)], fill="white")
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill="white")
    d.ellipse([cx-r*0.42, cy-r*0.42, cx+r*0.42, cy+r*0.42], fill=(0, 0, 0, 0))
    out = f"android/app/src/main/res/drawable-{folder}"
    os.makedirs(out, exist_ok=True)
    im.resize((px, px), Image.LANCZOS).save(f"{out}/ic_stat_voyage.png")
print("ok")
