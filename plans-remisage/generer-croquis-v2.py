# Croquis v2 : tout d'équerre avec l'aréna et le palais (axes du dessin = axes des bâtiments),
# granges alignées en rangées propres, hauteurs présumées (à ajuster). Unités : pieds.
# Utilisation : python generer-croquis-v2.py <dossier de sortie>
import math, sys, os
from PIL import Image, ImageDraw, ImageFont
OUT = sys.argv[1]
FT = 3.28084
S1, S2 = 0.2074, 0.2565          # m par pixel des captures satellite
k = S2 / S1
de716 = lambda p: (803 + (p[0]-790)*k, 270 + (p[1]-562)*k)
de228 = lambda p: (1035 + (p[0]-515)*k, 500 + (p[1]-385)*k)
m = lambda p: (p[0]*S1, p[1]*S1)

def centre(tl, ang, L, W):
    a = math.radians(ang)
    return (tl[0] + L/2*math.cos(a) - W/2*math.sin(a), tl[1] + L/2*math.sin(a) + W/2*math.cos(a))

# Repère final : on tourne tout de -15° (angle de l'aréna) pour que les bâtiments soient d'équerre.
R = math.radians(15)
def local(p):  # m, x vers l'est du site, y vers le sud du site
    return (p[0]*math.cos(R) + p[1]*math.sin(R), -p[0]*math.sin(R) + p[1]*math.cos(R))

# (code, nom, centre local en m, longueur m (x), largeur m (y), hauteur des murs pi, hauteur du faîte pi ou None)
bats = []
G = [(803,270),(795,345),(782,407),(770,470),(757,532),(743,607),(733,670)]
for i, tl in enumerate(G):
    L = 28.0 if i == 6 else 35.7
    bats.append([f"G{i+1}", local(centre(m(tl), 10.3, L, 12.2)), L, 12.2, 14, 20])
for i, tl in enumerate([(515,385),(492,462),(478,525)]):
    bats.append([f"D{i+1}", local(centre(m(de228(tl)), 10.5, 37.5, 12.2)), 37.5, 12.2, 14, 20])
bats.append(["P", local(centre(m(de716((615,372))), 15, 30.5, 35)), 30.5, 35, 20, None])
bats.append(["A", local(centre(m(de716((240,272))), 15, 96, 33)), 96, 33, 30, None])

# Rangées propres : même bord ouest pour toute une rangée (on garde l'ordre et l'espacement nord-sud)
for prefixe in ("G", "D"):
    rang = [b for b in bats if b[0].startswith(prefixe)]
    ouest = sum(b[1][0] - b[2]/2 for b in rang) / len(rang)
    for b in rang: b[1] = (ouest + b[2]/2, b[1][1])
# Espaces réguliers dans la rangée de gauche (granges collées à ~1 m)
rang = [b for b in bats if b[0].startswith("G")]
pas = (rang[-1][1][1] - rang[0][1][1]) / (len(rang) - 1)
for i, b in enumerate(rang): b[1] = (b[1][0], rang[0][1][1] + i*pas)

# Conversion en rectangles en pieds, origine au coin nord-ouest, y vers le nord (convention CAO)
rects = []
for code, c, L, W, hm, hf in bats:
    x0, y0 = (c[0]-L/2)*FT, (c[1]-W/2)*FT
    rects.append(dict(code=code, x=x0, y=y0, L=L*FT, W=W*FT, hm=hm, hf=hf))
minx = min(r["x"] for r in rects); miny = min(r["y"] for r in rects)
for r in rects:
    r["x"] = round(r["x"] - minx, 1); r["y"] = round(r["y"] - miny, 1)
    r["L"] = round(r["L"]); r["W"] = round(r["W"])
maxy = max(r["y"] + r["W"] for r in rects)
def cao(x, y): return (x, maxy - y)     # y vers le nord

# ---- STL 3D : murs + toit (pignon sur les granges, plat ailleurs)
tri = []
def quad(a, b, c, d): tri.extend([(a, b, c), (a, c, d)])
def ecrire_stl(chemin, triangles):
    with open(chemin, "w") as f:
        f.write("solid expo\n")
        for t in triangles:
            f.write(" facet normal 0 0 0\n  outer loop\n")
            for v in t: f.write(f"   vertex {v[0]:.2f} {v[1]:.2f} {v[2]:.2f}\n")
            f.write("  endloop\n endfacet\n")
        f.write("endsolid expo\n")
os.makedirs(os.path.join(OUT, "par-batiment"), exist_ok=True)
for r in rects:
    debut = len(tri)
    x, y, L, W, hm, hf = r["x"], r["y"], r["L"], r["W"], r["hm"], r["hf"]
    P = [cao(x, y), cao(x+L, y), cao(x+L, y+W), cao(x, y+W)]
    b = [(px, py, 0) for px, py in P]; h = [(px, py, hm) for px, py in P]
    quad(b[0], b[3], b[2], b[1])                       # plancher
    for i in range(4): quad(b[i], b[(i+1) % 4], h[(i+1) % 4], h[i])   # murs
    if hf:   # faîte au centre, sur la longueur
        f0 = (*cao(x, y + W/2), hf); f1 = (*cao(x+L, y + W/2), hf)
        quad(h[0], h[1], f1, f0); quad(h[3], f0, f1, h[2])         # deux pans
        tri.extend([(h[0], f0, h[3]), (h[1], h[2], f1)])           # pignons
    else:
        quad(h[0], h[1], h[2], h[3])
    # Un fichier par bâtiment, même origine : importés un à un, ils tombent à leur place
    ecrire_stl(os.path.join(OUT, "par-batiment", f"{r['code']}.stl"), tri[debut:])
ecrire_stl(os.path.join(OUT, "batiments-3d-v2.stl"), tri)

# ---- DXF 2D (pieds)
with open(os.path.join(OUT, "batiments-v2.dxf"), "w") as f:
    w = lambda *a: f.write("\n".join(str(v) for v in a) + "\n")
    w(0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 2, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES")
    for r in rects:
        P = [cao(r["x"], r["y"]), cao(r["x"]+r["L"], r["y"]), cao(r["x"]+r["L"], r["y"]+r["W"]), cao(r["x"], r["y"]+r["W"])]
        w(0, "POLYLINE", 8, "BATIMENTS", 66, 1, 70, 1)
        for px, py in P: w(0, "VERTEX", 8, "BATIMENTS", 10, px, 20, py, 30, 0)
        w(0, "SEQEND", 8, "BATIMENTS")
        cx, cy = cao(r["x"] + r["L"]/2, r["y"] + r["W"]/2)
        w(0, "TEXT", 8, "NOMS", 10, cx-6, 20, cy, 30, 0, 40, 6, 1, r["code"])
    w(0, "ENDSEC", 0, "EOF")

# ---- PNG coté
E = 5; M = 90
maxx = max(r["x"] + r["L"] for r in rects)
img = Image.new("RGB", (int(maxx*E) + 2*M + 40, int(maxy*E) + 2*M + 120), "#F3EAD8"); d = ImageDraw.Draw(img)
try:
    fB = ImageFont.truetype("arialbd.ttf", 22); fS = ImageFont.truetype("arial.ttf", 16); fT = ImageFont.truetype("arialbd.ttf", 28)
except OSError:
    fB = fS = fT = ImageFont.load_default()
X = lambda x: M + x*E; Y = lambda y: M + 80 + y*E
d.text((M, 25), "Croquis v2 - bâtiments d'équerre, cotes en pieds (approximatives)", fill="#1E140D", font=fT)
d.text((M, 62), "Hauteurs présumées : granges murs 14 pi / faîte 20 pi · palais 20 pi · aréna 30 pi. À ajuster.", fill="#3B2A1E", font=fS)
ROUGE = "#8E2A1E"
for r in rects:
    x0, y0, x1, y1 = X(r["x"]), Y(r["y"]), X(r["x"]+r["L"]), Y(r["y"]+r["W"])
    d.rectangle((x0, y0, x1, y1), fill="#D8D2C4" if r["code"] == "A" else "#E8D9BA", outline="#2A1D14", width=3)
    if r["hf"]: d.line((x0, (y0+y1)/2, x1, (y0+y1)/2), fill="#B8A98A", width=1)
    d.text(((x0+x1)/2, (y0+y1)/2 - 12), r["code"], fill=ROUGE, font=fB, anchor="mm")
    haut = f"{r['hm']}/{r['hf']} pi" if r["hf"] else f"{r['hm']} pi"
    d.text(((x0+x1)/2, (y0+y1)/2 + 12), f"h {haut}", fill="#3B2A1E", font=fS, anchor="mm")
    d.text(((x0+x1)/2, y0 + 4), f"{r['L']} pi", fill="#1E140D", font=fS, anchor="ma")         # longueur, en haut
    d.text((x0 + 6, (y0+y1)/2), f"{r['W']}", fill="#1E140D", font=fS, anchor="lm")           # largeur, à gauche
# Espaces entre granges voisines
for p in ("G", "D"):
    rang = sorted([r for r in rects if r["code"].startswith(p)], key=lambda r: r["y"])
    for a, b in zip(rang, rang[1:]):
        e = b["y"] - (a["y"] + a["W"])
        d.text((X(a["x"] + a["L"]) + 8, Y(a["y"] + a["W"] + e/2)), f"↕ {e:.0f} pi", fill=ROUGE, font=fS, anchor="lm")
yb = img.height - 40
d.line((M, yb, M + 100*E, yb), fill="#1E140D", width=4); d.text((M, yb - 24), "100 pi", fill="#1E140D", font=fS)
img.save(os.path.join(OUT, "plan-terrain-v2.png"))
for r in rects: print(r)
