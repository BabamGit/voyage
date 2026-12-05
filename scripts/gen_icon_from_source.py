# Icône de l'app à partir de icone-source.jpg (épingle dorée, avion, fond marine).
# Produit : sources @capacitor/assets (assets/), icônes PWA (public/icons/), logo de l'écran de chargement (public/icons/logo.png).
# Puis : npm run assets (mipmaps Android adaptatives/rondes, iOS, splash).
from PIL import Image, ImageDraw, ImageFilter
SRC = Image.open("icone-source.jpg").convert("RGB")
BG = (0, 23, 54)  # fond marine de la source (#001736)

def isolate(im):
    """Épingle sur fond transparent : pixels proches du fond → transparents (bord adouci)."""
    im = im.convert("RGBA"); px = im.load(); w, h = im.size
    mask = Image.new("L", im.size, 0); m = mask.load()
    for y in range(h):
        for x in range(w):
            r, g, b, _ = px[x, y]
            d = abs(r - BG[0]) + abs(g - BG[1]) + abs(b - BG[2])
            m[x, y] = 0 if d < 40 else 255 if d > 90 else int((d - 40) * 255 / 50)
    mask = mask.filter(ImageFilter.GaussianBlur(0.6))
    im.putalpha(mask)
    return im.crop(mask.getbbox())

def place(fg, size, ratio, bg=None):
    out = Image.new("RGBA", (size, size), bg + (255,) if bg else (0, 0, 0, 0))
    s = ratio * size / max(fg.size)
    f = fg.resize((max(1, round(fg.size[0] * s)), max(1, round(fg.size[1] * s))), Image.LANCZOS)
    out.alpha_composite(f, ((size - f.size[0]) // 2, (size - f.size[1]) // 2))
    return out

pin = isolate(SRC.resize((1024, 1024), Image.LANCZOS))
S = 1024
place(pin, S, 0.78, BG).convert("RGB").save("assets/icon-only.png")          # icône classique (iOS, anciens Android)
Image.new("RGB", (S, S), BG).save("assets/icon-background.png")              # adaptative : fond
place(pin, S, 0.56).save("assets/icon-foreground.png")                         # adaptative : épingle dans la zone sûre (66 %)
for path in ("assets/splash.png", "assets/splash-dark.png"):
    place(pin, 2732, 0.22, BG).convert("RGB").save(path)
# PWA
place(pin, 192, 0.78, BG).convert("RGB").save("public/icons/icon-192.png")
place(pin, 512, 0.78, BG).convert("RGB").save("public/icons/icon-512.png")
place(pin, 512, 0.6, BG).convert("RGB").save("public/icons/icon-maskable-512.png")
place(pin, 180, 0.76, BG).convert("RGB").save("public/icons/apple-touch-icon.png")
place(pin, 48, 0.86, BG).convert("RGB").save("public/icons/favicon-48.png")
place(pin, 256, 0.96).save("public/icons/logo.png")                            # écran de chargement (transparent)
print("ok", pin.size)

# ---- Android (sans @capacitor/assets) : mipmaps toutes densités, adaptative (fond marine + épingle en zone sûre), ronde, splash
import glob, os
RES = "android/app/src/main/res"
for name, sc in {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}.items():
    d = f"{RES}/mipmap-{name}"; os.makedirs(d, exist_ok=True)
    n, a = round(48 * sc), round(108 * sc)
    place(pin, n, 0.74, BG).convert("RGB").save(f"{d}/ic_launcher.png")
    rnd = place(pin, n, 0.66, BG); m = Image.new("L", (n * 4, n * 4), 0); ImageDraw.Draw(m).ellipse((0, 0, n * 4 - 1, n * 4 - 1), fill=255)
    rnd.putalpha(m.resize((n, n), Image.LANCZOS)); rnd.save(f"{d}/ic_launcher_round.png")
    place(pin, a, 0.58).save(f"{d}/ic_launcher_foreground.png")   # 63 dp sur 108 : dans le cercle sûr de 66 dp
    Image.new("RGB", (a, a), BG).save(f"{d}/ic_launcher_background.png")
xml = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
"""
for f in ("ic_launcher.xml", "ic_launcher_round.xml"):
    open(f"{RES}/mipmap-anydpi-v26/{f}", "w").write(xml)
open(f"{RES}/values/ic_launcher_background.xml", "w").write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#001736</color>\n</resources>\n')
for f in glob.glob(f"{RES}/drawable*/splash.png"):
    w, h = Image.open(f).size
    out = Image.new("RGBA", (w, h), BG + (255,)); p = place(pin, min(w, h), 0.3)
    out.alpha_composite(p, ((w - p.size[0]) // 2, (h - p.size[1]) // 2)); out.convert("RGB").save(f)
print("android ok")
