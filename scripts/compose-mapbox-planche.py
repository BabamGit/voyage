#!/usr/bin/env python3
"""Planche comparative des ambiances Mapbox (clair / sombre)."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "map-voyage-captures")
DEST = Path(sys.argv[2] if len(sys.argv) > 2 else OUT / "custom-planche.png")

ROWS = [
    ("voyage", "Voyage"),
    ("pastel", "Pastel"),
    ("minimal", "Minimal"),
    ("carnet", "Carnet"),
]
CELL_W, CELL_H = 960, 780
LABEL_H = 56
GAP = 16
MARGIN = 28
HEADER_H = 72
FOOTER_H = 36
COLS = 2  # clair | sombre

def font(size, bold=False):
    candidates = [
        "/usr/share/fonts/truetype/inter/Inter_18pt-SemiBold.ttf" if bold else "/usr/share/fonts/truetype/inter/Inter_18pt-Regular.ttf",
        "/usr/share/fonts/truetype/inter/Inter-SemiBold.ttf" if bold else "/usr/share/fonts/truetype/inter/Inter-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def cover(im, w, h):
    iw, ih = im.size
    scale = max(w / iw, h / ih)
    nw, nh = int(iw * scale), int(ih * scale)
    im = im.convert("RGB").resize((nw, nh), Image.Resampling.LANCZOS)
    left = (nw - w) // 2
    top = (nh - h) // 2
    return im.crop((left, top, left + w, top + h))

title_font = font(28, True)
label_font = font(18, True)
sub_font = font(15, False)
foot_font = font(13, False)

width = MARGIN * 2 + COLS * CELL_W + GAP
height = MARGIN + HEADER_H + len(ROWS) * (LABEL_H + CELL_H) + (len(ROWS) - 1) * GAP + FOOTER_H + MARGIN
board = Image.new("RGB", (width, height), "#0f172a")
draw = ImageDraw.Draw(board)

title = "Ambiances Mapbox Standard — Voyage"
draw.text((MARGIN, MARGIN + 8), title, fill="#f8fafc", font=title_font)
draw.text((MARGIN, MARGIN + 42), "Même vue de Paris  ·  jour (gauche)  /  crépuscule ou nuit (droite)", fill="#94a3b8", font=sub_font)

y = MARGIN + HEADER_H
missing = []
for key, label in ROWS:
    for col, (suffix, tone) in enumerate((("clair", "Clair"), ("sombre", "Sombre"))):
        x = MARGIN + col * (CELL_W + GAP)
        src = OUT / f"custom-{key}-{suffix}.png"
        # label bar
        bar = Image.new("RGB", (CELL_W, LABEL_H), "#1e293b" if col == 1 else "#1e293b")
        board.paste(bar, (x, y))
        d2 = ImageDraw.Draw(board)
        d2.text((x + 16, y + 16), f"{label}  ·  {tone}", fill="#e2e8f0", font=label_font)
        cell_y = y + LABEL_H
        if src.exists():
            im = Image.open(src)
            board.paste(cover(im, CELL_W, CELL_H), (x, cell_y))
        else:
            missing.append(src.name)
            d2.rectangle([x, cell_y, x + CELL_W, cell_y + CELL_H], fill="#334155")
            d2.text((x + 24, cell_y + CELL_H // 2), f"manquant : {src.name}", fill="#fca5a5", font=sub_font)
    y += LABEL_H + CELL_H + GAP

draw = ImageDraw.Draw(board)
draw.text((MARGIN, height - MARGIN - 22), "Fonds configurés via setConfigProperty (theme, lightPreset, couleurs, polices, POI). Marqueurs et tracés Leaflet inchangés.", fill="#64748b", font=foot_font)
DEST.parent.mkdir(parents=True, exist_ok=True)
board.save(DEST, "PNG", optimize=True)
print(f"planche écrite : {DEST} ({width}x{height})" + (f" manquants={missing}" if missing else ""))
