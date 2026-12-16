# Croquis initial des bâtiments de l'Expo, mesuré sur la vue satellite Google Maps (approximatif).
import math, sys, os
from PIL import Image, ImageDraw, ImageFont
OUT = sys.argv[1]
S4268 = 0.2074            # m par pixel, capture zoom 19 (1232 px)
S716 = 0.2565             # m par pixel, captures zoom 19 réduites (996 px)
k = S716 / S4268
def de716(p):  return (803 + (p[0]-790)*k, 270 + (p[1]-562)*k)
def de228(p):  return (1035 + (p[0]-515)*k, 500 + (p[1]-385)*k)
def m(p):      return (p[0]*S4268, p[1]*S4268)
FT = 3.28084

def rect(tl, angle, L, W):
    a = math.radians(angle); u = (math.cos(a), math.sin(a)); v = (-math.sin(a), math.cos(a))
    p1 = (tl[0]+L*u[0], tl[1]+L*u[1])
    return [tl, p1, (p1[0]+W*v[0], p1[1]+W*v[1]), (tl[0]+W*v[0], tl[1]+W*v[1])]

bats = []  # (code, nom, coins en m (x est, y sud), L, W, contexte?)
tls = [(803,270),(795,345),(782,407),(770,470),(757,532),(743,607),(733,670)]
for i, tl in enumerate(tls):
    L = 28.0 if i == 6 else 35.7
    bats.append((f"G{i+1}", f"Rangée de gauche {i+1}", rect(m(tl), 10.3, L, 12.2), L, 12.2, False))
for i, tl in enumerate([(515,385),(492,462),(478,525)]):
    bats.append((f"D{i+1}", f"Rangée de droite {i+1}", rect(m(de228(tl)), 10.5, 37.5, 12.2), 37.5, 12.2, False))
bats.append(("P", "Palais des commerces (forme à confirmer)", rect(m(de716((615,372))), 15, 30.5, 35), 30.5, 35, False))
bats.append(("A", "Aréna / Centre municipal (contexte)", rect(m(de716((240,272))), 15, 96, 33), 96, 33, True))

xs = [p[0] for b in bats for p in b[2]]; ys = [p[1] for b in bats for p in b[2]]
x0, y0 = min(xs), min(ys)
def ft(p): return ((p[0]-x0)*FT, -(p[1]-y0)*FT)

def ecrire_stl(nom, triangles):
    with open(os.path.join(OUT, nom), "w") as f:
        f.write("solid expo\n")
        for tri in triangles:
            f.write(" facet normal 0 0 0\n  outer loop\n")
            for v in tri: f.write(f"   vertex {v[0]:.3f} {v[1]:.3f} {v[2]:.3f}\n")
            f.write("  endloop\n endfacet\n")
        f.write("endsolid expo\n")

plats = []
for b in bats:
    c = [(*ft(p), 0) for p in b[2]]
    plats += [(c[0], c[1], c[2]), (c[0], c[2], c[3])]
ecrire_stl("batiments-empreintes.stl", plats)

vol = []
for b in bats:
    c = [ft(p) for p in b[2]]; h = 16
    bas = [(x, y, 0) for x, y in c]; haut = [(x, y, h) for x, y in c]
    vol += [(bas[0], bas[2], bas[1]), (bas[0], bas[3], bas[2]), (haut[0], haut[1], haut[2]), (haut[0], haut[2], haut[3])]
    for i in range(4):
        j = (i + 1) % 4
        vol += [(bas[i], bas[j], haut[j]), (bas[i], haut[j], haut[i])]
ecrire_stl("batiments-volumes.stl", vol)

with open(os.path.join(OUT, "batiments.dxf"), "w") as f:
    w = lambda *a: f.write("\n".join(str(x) for x in a) + "\n")
    w(0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 2, 0, "ENDSEC")
    w(0, "SECTION", 2, "ENTITIES")
    for b in bats:
        c = [ft(p) for p in b[2]]
        calque = "CONTEXTE" if b[5] else "BATIMENTS"
        w(0, "POLYLINE", 8, calque, 66, 1, 70, 1)
        for x, y in c: w(0, "VERTEX", 8, calque, 10, f"{x:.3f}", 20, f"{y:.3f}", 30, 0)
        w(0, "SEQEND", 8, calque)
        cx = sum(p[0] for p in c) / 4; cy = sum(p[1] for p in c) / 4
        w(0, "TEXT", 8, "NOMS", 10, f"{cx-6:.3f}", 20, f"{cy:.3f}", 30, 0, 40, 6, 1, b[0])
    w(0, "ENDSEC", 0, "EOF")

E = 5
mx = max(ft(p)[0] for b in bats for p in b[2]); my = min(ft(p)[1] for b in bats for p in b[2])
Wpx, Hpx = int(mx*E) + 120, int(-my*E) + 220
img = Image.new("RGB", (Wpx, Hpx), "#F3EAD8"); d = ImageDraw.Draw(img)
try:
    fg = ImageFont.truetype("arialbd.ttf", 22); fs = ImageFont.truetype("arial.ttf", 17); fT = ImageFont.truetype("arialbd.ttf", 28)
except OSError:
    fg = fs = fT = ImageFont.load_default()
px = lambda p: (60 + ft(p)[0]*E, 130 - ft(p)[1]*E)
d.text((60, 30), "Croquis initial des bâtiments - Expo St-Isidore", fill="#1E140D", font=fT)
d.text((60, 72), "Mesuré sur la vue satellite Google Maps : approximatif (± 1-2 m). Nord en haut. Mesures réelles à prendre au ruban, à l'intérieur.", fill="#3B2A1E", font=fs)
for b in bats:
    poly = [px(p) for p in b[2]]
    d.polygon(poly, fill="#D8D2C4" if b[5] else "#E8D9BA", outline="#2A1D14", width=3)
    cx = sum(p[0] for p in poly) / 4; cy = sum(p[1] for p in poly) / 4
    d.text((cx, cy - 11), b[0], fill="#8E2A1E", font=fg, anchor="mm")
    d.text((cx, cy + 12), f"≈ {b[3]*FT:.0f} × {b[4]*FT:.0f} pi", fill="#1E140D", font=fs, anchor="mm")
y = Hpx - 45
d.line((60, y, 60 + 100*E, y), fill="#1E140D", width=4); d.text((60, y - 26), "100 pi", fill="#1E140D", font=fs)
d.text((60 + 100*E + 40, y - 26), "G = rangée de gauche (1 = nord) · D = rangée de droite · P = palais des commerces · A = aréna (contexte)", fill="#3B2A1E", font=fs)
img.save(os.path.join(OUT, "plan-terrain.png"))
for b in bats: print(b[0], f"{b[3]*FT:.0f} x {b[4]*FT:.0f} pi")
print("ensemble", round(mx), "x", round(-my), "pi")
