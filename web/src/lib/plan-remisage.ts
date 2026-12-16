// Plan de remisage : types, bâtiments de départ (croquis satellite v2) et règles de vérification.
// Toutes les mesures sont en pieds. x vers l'est, y vers le sud (comme l'écran).

/**
 * batiment · vehicule · interdit (zone sans véhicule) · plafond (zone plus basse, h = hauteur libre) · poteau ·
 * secteur (partie d'un bâtiment remplie dans son propre sens)
 */
export type TypeObjet = "batiment" | "vehicule" | "interdit" | "plafond" | "poteau" | "secteur";
export const TYPES: TypeObjet[] = ["batiment", "vehicule", "interdit", "plafond", "poteau", "secteur"];
/** Sens des voies : x = est-ouest, y = nord-sud. Fond : « debut » = ouest ou nord, « fin » = est ou sud (la porte est en face). */
export type Sens = "x" | "y";
export type Fond = "debut" | "fin";

export type Objet = {
  id: string;
  type: TypeObjet;
  nom: string;
  x: number;          // coin nord-ouest
  y: number;
  l: number;          // longueur (sur x)
  w: number;          // largeur (sur y)
  h: number;          // bâtiment : hauteur libre ; véhicule : hauteur
  faite?: number | null; // bâtiment : hauteur du faîte (toit en pignon), sinon toit plat
  demandeId?: string; // véhicule lié à une demande de remisage
  note?: string;
  sens?: Sens;        // bâtiment ou secteur : sens des voies (défaut : le long du grand côté)
  fond?: Fond;        // bâtiment ou secteur : côté du fond (défaut : ouest ou nord)
  fait?: boolean;     // véhicule rentré pour vrai : l'optimiseur ne le bouge plus
  paye?: boolean;     // véhicule : false = demande pas encore payée (place provisoire)
  souple?: boolean;   // secteur « les deux sens » : utilisable par les secteurs voisins, sens choisi par le calcul
};

/** Sens et fond d'un bâtiment ou d'un secteur, avec les valeurs par défaut. */
export const sensDe = (o: Objet): Sens => o.sens ?? (o.l >= o.w ? "x" : "y");
export const fondDe = (o: Objet): Fond => o.fond ?? "debut";

export type Plan = { version: 1; objets: Objet[] };

/** Dégagement autour de chaque véhicule : 1,5 po (donc 3 po entre deux véhicules). */
export const DEGAGEMENT = 1.5 / 12;
/** Dégagement sous le point le plus bas du plafond : ½ po. */
export const DEGAGEMENT_HAUT = 0.5 / 12;

// Bâtiments mesurés sur la vue satellite : à corriger avec les vraies mesures (REMISAGE-MESURES.md).
const B = (nom: string, x: number, y: number, l: number, w: number, h: number, faite: number | null): Objet =>
  ({ id: `b-${nom}`, type: "batiment", nom, x, y, l, w, h, faite });
export const PLAN_DEPART: Plan = {
  version: 1,
  objets: [
    B("Aréna", 0, 0.4, 315, 108, 30, null),
    B("Palais des commerces", 326.6, 0, 100, 115, 20, null),
    B("G1", 524.8, 111.5, 117, 40, 14, 20),
    B("G2", 524.8, 157.5, 117, 40, 14, 20),
    B("G3", 524.8, 203.6, 117, 40, 14, 20),
    B("G4", 524.8, 249.6, 117, 40, 14, 20),
    B("G5", 524.8, 295.6, 117, 40, 14, 20),
    B("G6", 524.8, 341.7, 117, 40, 14, 20),
    B("G7", 524.8, 387.7, 92, 40, 14, 20),
    // Rangée de droite : D3 = G8, D2 = G9 (confirmé par Jérémy le 16 déc. 2026) ; D1 n'existe pas.
    B("G9", 704.1, 289.4, 123, 40, 14, 20),
    B("G8", 704.1, 343.6, 123, 40, 14, 20),
  ],
};

/** Lit une mesure tapée à la main : « 35 », « 35.5 », « 35,5 », « 35'6 », « 35' 6" », « 35 pi 6 po ». */
export function lirePieds(texte: string): number | null {
  const t = texte.trim().toLowerCase().replace(",", ".");
  if (!t) return null;
  const m = t.match(/^(-?\d+(?:\.\d+)?)\s*(?:'|pi|pieds?)?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|po|pouces?)?)?$/);
  if (!m) return null;
  const pieds = Number(m[1]);
  const pouces = m[2] ? Number(m[2]) : 0;
  return pieds + Math.sign(pieds || 1) * pouces / 12;
}

/** Affiche des pieds en « 35' 6" ». */
export function piedsPouces(v: number): string {
  const signe = v < 0 ? "-" : "";
  const a = Math.abs(v);
  let pi = Math.floor(a);
  let po = Math.round((a - pi) * 12 * 2) / 2;
  if (po >= 12) { pi += 1; po = 0; }
  return po ? `${signe}${pi}' ${po}"` : `${signe}${pi}'`;
}

const chevauche = (a: Objet, b: Objet, marge = 0) =>
  a.x < b.x + b.l + marge - 1e-3 && b.x < a.x + a.l + marge - 1e-3 && a.y < b.y + b.w + marge - 1e-3 && b.y < a.y + a.w + marge - 1e-3;

// Tolérance d'un millième de pied pour les arrondis
const EPS = 1e-3;
const contient = (b: Objet, v: Objet, marge = 0) =>
  v.x >= b.x + marge - EPS && v.y >= b.y + marge - EPS && v.x + v.l <= b.x + b.l - marge + EPS && v.y + v.w <= b.y + b.w - marge + EPS;

/** Bâtiment qui contient le centre d'un véhicule. */
export function batimentDe(v: Objet, objets: Objet[]): Objet | undefined {
  const cx = v.x + v.l / 2, cy = v.y + v.w / 2;
  return objets.find((b) => b.type === "batiment" && cx >= b.x && cx <= b.x + b.l && cy >= b.y && cy <= b.y + b.w);
}

/**
 * Surface où l'on peut mettre des véhicules dans un bâtiment (pi²) : le bâtiment moins les zones interdites
 * et les poteaux, sans compter deux fois les morceaux qui se chevauchent.
 */
export function surfaceUtile(b: Objet, objets: Objet[]): number {
  const bloques = objets.filter((o) => o.type === "interdit" || o.type === "poteau").map((o) => {
    const x0 = Math.max(o.x, b.x), y0 = Math.max(o.y, b.y), x1 = Math.min(o.x + o.l, b.x + b.l), y1 = Math.min(o.y + o.w, b.y + b.w);
    return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
  }).filter((r): r is { x0: number; y0: number; x1: number; y1: number } => r !== null);
  if (!bloques.length) return b.l * b.w;
  // Union des rectangles : grille formée par tous leurs bords, on additionne les cases couvertes
  const xs = [...new Set(bloques.flatMap((r) => [r.x0, r.x1]))].sort((p, q) => p - q);
  const ys = [...new Set(bloques.flatMap((r) => [r.y0, r.y1]))].sort((p, q) => p - q);
  let couvert = 0;
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
    if (bloques.some((r) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1)) couvert += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
  }
  return Math.max(0, b.l * b.w - couvert);
}

/** Problèmes de chaque véhicule : hors bâtiment, trop près d'un mur, trop haut, chevauchement. */
export function verifier(objets: Objet[]): Map<string, string[]> {
  const pb = new Map<string, string[]>();
  const ajouter = (id: string, t: string) => pb.set(id, [...(pb.get(id) ?? []), t]);
  const vehicules = objets.filter((o) => o.type === "vehicule");
  for (const v of vehicules) {
    const b = batimentDe(v, objets);
    if (!b) { ajouter(v.id, "Hors bâtiment"); continue; }
    if (!contient(b, v, DEGAGEMENT)) ajouter(v.id, `Dépasse ou touche un mur de ${b.nom}`);
    if (v.h > b.h - DEGAGEMENT_HAUT) ajouter(v.id, `Trop haut pour ${b.nom} (${piedsPouces(v.h)} > ${piedsPouces(b.h - DEGAGEMENT_HAUT)})`);
  }
  for (let i = 0; i < vehicules.length; i++) {
    for (let j = i + 1; j < vehicules.length; j++) {
      const a = vehicules[i], b = vehicules[j];
      if (chevauche(a, b, 2 * DEGAGEMENT)) {
        ajouter(a.id, `Trop près de ${b.nom}`);
        ajouter(b.id, `Trop près de ${a.nom}`);
      }
    }
  }
  // Zones interdites, plafonds bas et poteaux
  const obstacles = objets.filter((o) => o.type === "interdit" || o.type === "plafond" || o.type === "poteau");
  for (const v of vehicules) {
    for (const z of obstacles) {
      if (z.type === "poteau" && chevauche(v, z, DEGAGEMENT)) ajouter(v.id, `Touche ${z.nom}`);
      else if (z.type === "interdit" && chevauche(v, z)) ajouter(v.id, `Dans ${z.nom}`);
      else if (z.type === "plafond" && chevauche(v, z) && v.h > z.h - DEGAGEMENT_HAUT) ajouter(v.id, `Trop haut sous ${z.nom} (${piedsPouces(v.h)} > ${piedsPouces(z.h - DEGAGEMENT_HAUT)})`);
    }
  }
  return pb;
}

/**
 * Cherche la première place libre pour un véhicule dans un bâtiment, du fond vers la porte.
 * Faute de connaître la porte, le « fond » est le côté ouest (x minimal), rangée par rangée.
 */
export function premierePlace(v: Objet, b: Objet, objets: Objet[], pas = 0.5): { x: number; y: number } | null {
  if (v.h > b.h - DEGAGEMENT_HAUT) return null;
  const autres = objets.filter((o) => o.type === "vehicule" && o.id !== v.id);
  // Obstacles : marge à respecter pour chacun (véhicule 3 po, poteau 1,5 po, zones 0)
  const bloque = (e: Objet) =>
    autres.some((o) => chevauche(e, o, 2 * DEGAGEMENT)) ||
    objets.some((o) => (o.type === "poteau" && chevauche(e, o, DEGAGEMENT)) || (o.type === "interdit" && chevauche(e, o)) ||
      (o.type === "plafond" && v.h > o.h - DEGAGEMENT_HAUT && chevauche(e, o)));
  for (let x = b.x + DEGAGEMENT; x + v.l <= b.x + b.l - DEGAGEMENT + 1e-9; x += pas) {
    for (let y = b.y + DEGAGEMENT; y + v.w <= b.y + b.w - DEGAGEMENT + 1e-9; y += pas) {
      const essai = { ...v, x, y };
      if (!bloque(essai)) return { x: Math.ceil(x * 1000 - 1e-6) / 1000, y: Math.ceil(y * 1000 - 1e-6) / 1000 };
    }
  }
  return null;
}

/** Export DXF R12 (pieds) : contours et noms, calques séparés pour bâtiments et véhicules. */
export function versDxf(objets: Objet[]): string {
  const maxY = Math.max(0, ...objets.map((o) => o.y + o.w));
  const l: (string | number)[] = [0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 2, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES"];
  for (const o of objets) {
    const calque = { batiment: "BATIMENTS", vehicule: "VEHICULES", interdit: "ZONES_INTERDITES", plafond: "PLAFONDS_BAS", poteau: "POTEAUX", secteur: "SECTEURS" }[o.type];
    const Y = (y: number) => (maxY - y).toFixed(3);
    l.push(0, "POLYLINE", 8, calque, 66, 1, 70, 1);
    for (const [x, y] of [[o.x, o.y], [o.x + o.l, o.y], [o.x + o.l, o.y + o.w], [o.x, o.y + o.w]]) l.push(0, "VERTEX", 8, calque, 10, x.toFixed(3), 20, Y(y), 30, 0);
    l.push(0, "SEQEND", 8, calque);
    l.push(0, "TEXT", 8, "NOMS", 10, (o.x + 1).toFixed(3), 20, Y(o.y + o.w / 2), 30, 0, 40, o.type === "batiment" ? 4 : 1.5, 1, o.nom);
  }
  l.push(0, "ENDSEC", 0, "EOF");
  return l.join("\n") + "\n";
}

export function planValide(x: unknown): x is Plan {
  if (!x || typeof x !== "object") return false;
  const p = x as Plan;
  return p.version === 1 && Array.isArray(p.objets) && p.objets.every((o) =>
    o && typeof o.id === "string" && TYPES.includes(o.type) && typeof o.nom === "string" &&
    [o.x, o.y, o.l, o.w, o.h].every((n) => typeof n === "number" && Number.isFinite(n)));
}
