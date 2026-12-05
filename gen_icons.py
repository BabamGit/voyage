# Génère les icônes PWA (à relancer si besoin : python3 gen_icons.py)
from PIL import Image, ImageDraw
def icon(size, path, maskable=False):
    s = size
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # dégradé de fond
    for y in range(s):
        t = y / s
        c = (int(37 + (14-37)*t), int(99 + (165-99)*t), int(235 + (233-235)*t), 255)
        d.line([(0, y), (s, y)], fill=c)
    if not maskable:
        m = Image.new("L", (s, s), 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, s-1, s-1], radius=int(s*0.22), fill=255)
        img.putalpha(m)
    # épingle
    cx, cy, r = s/2, s*0.42, s*0.2 if not maskable else s*0.16
    d.polygon([(cx - r*0.85, cy + r*0.5), (cx + r*0.85, cy + r*0.5), (cx, cy + r*2.1)], fill="white")
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill="white")
    d.ellipse([cx-r*0.42, cy-r*0.42, cx+r*0.42, cy+r*0.42], fill=(37, 99, 235, 255))
    img.save(path)
icon(192, "public/icons/icon-192.png")
icon(512, "public/icons/icon-512.png")
icon(512, "public/icons/icon-maskable-512.png", maskable=True)
icon(180, "public/icons/apple-touch-icon.png", maskable=True)
