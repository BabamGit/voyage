#!/usr/bin/env python3
"""Génère l'icône pastel de Voyage (avion en papier blanc + trace pointillée, fond Sunrise/Cloud Line)
et toutes ses déclinaisons : sources Capacitor (assets/), PWA (public/icons/), logo de chargement.
Usage : python3 scripts/gen_pastel_icons.py   puis   npm run assets   (ressources Android/iOS natives).
ATTENTION : « npm run assets » réécrit mipmap-anydpi-v26/ic_launcher*.xml avec un inset de 16,7 % sur le FOND aussi ;
remettre alors  <background android:drawable="@mipmap/ic_launcher_background" />  (fond plein cadre, sans inset).
Dessin vectoriel reconstitué d'après l'icône validée (coordonnées d'origine 957x957, recadrées sans marge blanche)."""
import math, os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024          # taille de travail logique
SS = 2            # sur-échantillonnage
# Repère d'origine : carré utile de (33,33) à (990,990) → 0..1024
K = 1024 / 957.0
T = lambda p: ((p[0] - 33) * K, (p[1] - 33) * K)

# Palettes validées
CLOUD = ['#B7E3FB', '#ABE0FD', '#B7CAFA', '#E4C3EA']
SUNRISE = ['#FEE2CE', '#FDD2C7', '#FCA3A4', '#E78DA5']
hexrgb = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))

def lerp(a, b, t): return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
def ramp(stops, t):
    t = max(0.0, min(1.0, t)); n = len(stops) - 1
    i = min(int(t * n), n - 1)
    return lerp(stops[i], stops[i + 1], t * n - i)

def background(size):
    """Dégradé diagonal : bleu ciel (haut droit) → lavande → pêche (bas gauche), lueur corail en bas."""
    stops = [hexrgb('#A9CBF4'), hexrgb('#CFC7E8'), hexrgb('#FBC4BC'), hexrgb('#FDB896')]
    im = Image.new('RGB', (size, size))
    px = im.load()
    for y in range(size):
        for x in range(size):
            u = x / (size - 1); v = y / (size - 1)
            t = ((1 - u) * 0.5 + v * 0.5) * 1.08 - 0.04      # 0 en haut à droite, 1 en bas à gauche
            c = ramp(stops, t)
            # lueur corail/rose en bas
            d = math.hypot((u - 0.62) / 0.75, (v - 1.05) / 0.5)
            g = max(0.0, 1 - d) ** 1.4 * 0.75
            c = lerp(c, hexrgb('#FCA3A4'), g)
            # touche rose vers le coin bas droit
            d2 = math.hypot((u - 1.0) / 0.55, (v - 0.85) / 0.55)
            c = lerp(c, hexrgb('#EDB3C6'), max(0.0, 1 - d2) ** 1.2 * 0.55)
            px[x, y] = tuple(int(round(k)) for k in c)
    return im

def plane_layer(size, scale=1.0, dx=0.0, dy=0.0, with_trail=True):
    """Calque RGBA transparent : avion en papier + trace pointillée (coordonnées 0..1024 mises à l'échelle)."""
    W = size * SS
    im = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    def tx(p):
        x, y = T(p)
        # recentrage autour du centre de la boîte englobante pour l'icône adaptative
        x = (x - 512) * scale + 512 + dx; y = (y - 512) * scale + 512 + dy
        return (x * W / S, y * W / S)
    # ombre douce
    sh = Image.new('RGBA', (W, W), (0, 0, 0, 0)); sd = ImageDraw.Draw(sh)
    body = [(745, 292), (623, 652), (500, 537), (443, 511), (333, 450)]
    sd.polygon([tx(p) for p in body], fill=(190, 110, 130, 70))
    sh = sh.filter(ImageFilter.GaussianBlur(W * 0.012)).transform(sh.size, Image.AFFINE, (1, 0, -W * 0.004, 0, 1, -W * 0.010))
    im.alpha_composite(sh)
    d = ImageDraw.Draw(im)
    r = max(2, int(W * 0.011))
    def poly(pts, fill):
        P = [tx(p) for p in pts]
        d.polygon(P, fill=fill)
        d.line(P + [P[0]], fill=fill, width=r * 2, joint='curve')
        for q in P: d.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=fill)
    poly([(338, 444), (738, 295), (446, 511)], (255, 255, 255, 255))            # aile haute
    poly([(745, 297), (619, 650), (503, 538), (447, 513)], (255, 255, 255, 255))   # corps droit
    poly([(447, 512), (684, 354), (505, 537)], (250, 240, 241, 255))              # pli ombré
    poly([(447, 513), (476, 619), (537, 570), (503, 538)], (253, 246, 246, 255))  # queue
    if with_trail:
        dots = [(453, 646, 9, 255), (429, 674, 8, 245), (403, 698, 8, 235), (375, 720, 8, 225), (346, 740, 7, 210),
                (316, 755, 7, 195), (286, 769, 6.5, 175), (256, 779, 6, 150), (227, 788, 5.5, 120), (201, 793, 5, 90), (176, 797, 4.2, 55)]
        for x, y, rad, a in dots:
            cx, cy = tx((x, y)); rr = rad * K * scale * W / S
            d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(255, 255, 255, a))
    return im.resize((size, size), Image.LANCZOS)

def rounded(im, radius_ratio=0.2237):
    m = Image.new('L', (im.width * 4, im.height * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, m.width - 1, m.height - 1], radius=int(m.width * radius_ratio), fill=255)
    out = im.convert('RGBA'); out.putalpha(m.resize(im.size, Image.LANCZOS)); return out

def sunrise_gradient(w, h):
    """Dégradé Sunrise 180° (haut → bas)."""
    st = [hexrgb(c) for c in SUNRISE]
    im = Image.new('RGB', (w, h)); d = ImageDraw.Draw(im)
    for y in range(h): d.line([(0, y), (w, y)], fill=tuple(int(k) for k in ramp(st, y / (h - 1))))
    return im

def save(im, rel):
    p = os.path.join(ROOT, rel); os.makedirs(os.path.dirname(p), exist_ok=True); im.save(p, optimize=True); print('écrit', rel, im.size, im.mode)

if __name__ == '__main__':
    bg = background(S // 2).resize((S, S), Image.BICUBIC)        # dégradé lisse calculé à 512 puis agrandi
    fg = plane_layer(S)
    master = bg.convert('RGBA'); master.alpha_composite(fg); master = master.convert('RGB')
    # --- Sources Capacitor (Android adaptatif + iOS 1024 sans transparence) ---
    save(master, 'assets/icon-only.png')
    save(bg, 'assets/icon-background.png')
    save(plane_layer(S, scale=1.0, dx=10, dy=6), 'assets/icon-foreground.png')   # zone sûre adaptative (cercle 66 %)
    # --- PWA ---
    for s, n in ((192, 'icon-192'), (512, 'icon-512')):
        save(rounded(master.resize((s, s), Image.LANCZOS)), f'public/icons/{n}.png')
    # maskable : plein cadre, avion dans la zone sûre (80 %)
    mk = bg.convert('RGBA'); mk.alpha_composite(plane_layer(S, scale=0.88, dx=8, dy=4)); 
    save(mk.convert('RGB').resize((512, 512), Image.LANCZOS), 'public/icons/icon-maskable-512.png')
    save(master.resize((180, 180), Image.LANCZOS), 'public/icons/apple-touch-icon.png')   # iOS arrondit lui-même
    save(rounded(master.resize((48, 48), Image.LANCZOS)), 'public/icons/favicon-48.png')
    # logo de chargement : avion seul sur transparent (affiché sur une pastille dégradée par index.html)
    save(plane_layer(S, scale=0.9, dx=14, dy=-10).resize((256, 256), Image.LANCZOS), 'public/icons/logo.png')
    # --- Splash : Sunrise 180° + avion blanc centré (clair) ; nuit bleu + lueur (sombre) ---
    SP = 2732
    sun = sunrise_gradient(SP, SP).convert('RGBA')
    pl = plane_layer(1100, scale=0.95, dx=14, dy=-10)
    sun.alpha_composite(pl, ((SP - 1100) // 2, (SP - 1100) // 2 - 40))
    save(sun.convert('RGB'), 'assets/splash.png')
    night = Image.new('RGB', (SP, SP), hexrgb('#0e1530'))
    glow = Image.new('RGB', (SP, SP)); gp = glow.load()
    for y in range(0, SP):
        for x in range(0, SP):
            pass
    ng = Image.new('RGBA', (SP, SP), (14, 21, 48, 255)); gd = ImageDraw.Draw(ng)
    # lueur corail/lavande douce en bas, via cercles floutés
    lay = Image.new('RGBA', (SP, SP), (0, 0, 0, 0)); ld = ImageDraw.Draw(lay)
    ld.ellipse([SP * 0.1, SP * 0.62, SP * 0.9, SP * 1.45], fill=(231, 141, 165, 120))
    ld.ellipse([SP * 0.35, SP * -0.3, SP * 1.15, SP * 0.35], fill=(183, 202, 250, 60))
    lay = lay.filter(ImageFilter.GaussianBlur(380)); ng.alpha_composite(lay)
    ng.alpha_composite(pl, ((SP - 1100) // 2, (SP - 1100) // 2 - 40))
    save(ng.convert('RGB'), 'assets/splash-dark.png')
