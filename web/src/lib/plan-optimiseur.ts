// Remplissage automatique du remisage, puis amélioration (déplacer / échanger des véhicules).
//
// Modèle : chaque bâtiment est découpé en VOIES parallèles à son grand côté (pas d'allée, on remplit du fond vers la porte).
// Une voie a la largeur de son premier véhicule + 3 po. Les poteaux et zones interdites coupent une voie en SEGMENTS ;
// sous un plafond bas, le segment n'accepte que les véhicules assez bas. Chaque segment est donc une « boîte » à remplir
// en longueur : on y aligne des véhicules bout à bout, 3 po entre chacun, 1,5 po des murs.
//
// 1. Placement glouton : les plus larges puis les plus longs d'abord, dans la voie la plus étroite qui les accepte,
//    là où il restera le moins de perte ; sinon on ouvre une nouvelle voie (granges d'abord, palais en dernier).
// 2. Amélioration : tant que ça aide, on (a) case les véhicules restés dehors, (b) déplace un véhicule ou en échange deux
//    pour libérer la place d'un véhicule dehors, (c) regroupe les petits restes en grands trous réutilisables.
import { DEGAGEMENT, DEGAGEMENT_HAUT, type Objet } from "./plan-remisage";

const D = DEGAGEMENT;
const EPS = 1e-6;

type Sens = "x" | "y";
type Segment = {
  bat: Objet; sens: Sens; voie: number;
  u0: number; u1: number;      // début / fin le long de la voie (pieds)
  v0: number; larg: number;    // bande de la voie (à travers)
  hmax: number;
  items: Objet[];
};
type Voies = { bat: Objet; sens: Sens; vSuivant: number; vFin: number; n: number };

export type Trou = { batiment: string; voie: number; longueur: number; largeur: number };   // largeur utile de la voie
export type Rapport = {
  places: number; total: number; nonPlaces: Objet[];
  remplissage: number;                     // % de la longueur des voies occupée
  trous: Trou[];                           // restes de 15 pi et plus
  parBatiment: { nom: string; vehicules: number; remplissage: number }[];
  ameliorations: { casesApres: number; deplacements: number; echanges: number };
};
export type Options = { exclure?: string[]; sens?: Record<string, Sens> };

const occupe = (v: Objet) => v.l + 2 * D;
const reste = (s: Segment) => s.u1 - s.u0 - s.items.reduce((t, v) => t + occupe(v), 0);
const entre = (s: Segment, v: Objet) => v.w + 2 * D <= s.larg + EPS && v.h <= s.hmax + EPS;
const loge = (s: Segment, v: Objet, libere = 0) => entre(s, v) && occupe(v) <= reste(s) + libere + EPS;

// Coordonnées dans le repère de la voie (u le long, v à travers)
const uv = (o: Objet, sens: Sens) => sens === "x"
  ? { u: o.x, v: o.y, lu: o.l, lv: o.w }
  : { u: o.y, v: o.x, lu: o.w, lv: o.l };

/** Ouvre une voie dans un bâtiment et la découpe en segments selon les obstacles. */
function ouvrirVoie(vs: Voies, larg: number, obstacles: Objet[]): Segment[] {
  const b = uv(vs.bat, vs.sens);
  const v0 = vs.vSuivant, v1 = v0 + larg;
  vs.vSuivant = v1; const voie = ++vs.n;
  const hBat = vs.bat.h - DEGAGEMENT_HAUT;
  // Obstacles qui croisent la bande de la voie
  const touche = obstacles.map((o) => ({ o, ...uv(o, vs.sens) }))
    .filter((r) => r.v < v1 - EPS && r.v + r.lv > v0 + EPS && r.u < b.u + b.lu && r.u + r.lu > b.u);
  const coupes = [...new Set([b.u, b.u + b.lu, ...touche.flatMap((r) => [r.u, r.u + r.lu])])]
    .filter((c) => c >= b.u && c <= b.u + b.lu).sort((p, q) => p - q);
  const morceaux: { u0: number; u1: number; hmax: number }[] = [];
  for (let i = 0; i < coupes.length - 1; i++) {
    const a = coupes[i], c = coupes[i + 1], m = (a + c) / 2;
    const dessus = touche.filter((r) => r.u < m && r.u + r.lu > m);
    if (dessus.some((r) => r.o.type !== "plafond")) continue;                   // poteau ou zone interdite
    const hmax = Math.min(hBat, ...dessus.map((r) => r.o.h - DEGAGEMENT_HAUT)); // plafond bas
    const prec = morceaux[morceaux.length - 1];
    if (prec && Math.abs(prec.u1 - a) < EPS && Math.abs(prec.hmax - hmax) < EPS) prec.u1 = c;
    else morceaux.push({ u0: a, u1: c, hmax });
  }
  return morceaux.map((m) => ({ bat: vs.bat, sens: vs.sens, voie, u0: m.u0, u1: m.u1, v0, larg, hmax: m.hmax, items: [] }));
}

/**
 * Place tous les véhicules donnés dans les bâtiments du plan (les véhicules déjà dans `objets` sont ignorés :
 * on repart de zéro avec la liste fournie). Renvoie les véhicules avec leurs nouvelles coordonnées et un rapport.
 */
export function optimiser(objets: Objet[], vehicules: Objet[], options: Options = {}): { vehicules: Objet[]; rapport: Rapport; avant: Rapport } {
  const exclure = new Set(options.exclure ?? ["Aréna"]);
  const obstacles = objets.filter((o) => o.type === "poteau" || o.type === "interdit" || o.type === "plafond");
  // Granges d'abord (dans l'ordre du nom), autres bâtiments, palais en dernier
  const batiments = objets.filter((o) => o.type === "batiment" && !exclure.has(o.nom)).sort((a, b) => {
    const r = (o: Objet) => (/^G\d+$/.test(o.nom) ? 0 : o.nom.startsWith("Palais") ? 2 : 1);
    return r(a) - r(b) || a.nom.localeCompare(b.nom, "fr", { numeric: true });
  });
  const voies: Voies[] = batiments.map((b) => {
    const sens = options.sens?.[b.nom] ?? (b.l >= b.w ? "x" : "y");
    const r = uv(b, sens);
    return { bat: b, sens, vSuivant: r.v, vFin: r.v + r.lv, n: 0 };
  });
  const segments: Segment[] = [];
  const dehors: Objet[] = [];

  // ---------- 1. Glouton ----------
  const ordre = [...vehicules].sort((a, b) => b.w - a.w || b.l - a.l);
  for (const v of ordre) {
    const candidats = segments.filter((s) => loge(s, v));
    if (candidats.length) {
      // Voie la plus étroite (ne pas gaspiller une voie large), puis celle où il restera le moins
      candidats.sort((a, b) => a.larg - b.larg || reste(a) - reste(b));
      candidats[0].items.push(v);
      continue;
    }
    const larg = v.w + 2 * D;
    let place = false;
    for (const vs of voies) {
      if (vs.vSuivant + larg > vs.vFin + EPS || v.h > vs.bat.h - DEGAGEMENT_HAUT + EPS) continue;
      const nouveaux = ouvrirVoie(vs, larg, obstacles);
      segments.push(...nouveaux);
      const s = nouveaux.filter((n) => loge(n, v)).sort((a, b) => reste(a) - reste(b))[0];
      if (s) { s.items.push(v); place = true; break; }
    }
    if (!place) dehors.push(v);
  }
  const avant = rapport(segments, dehors, vehicules.length, { casesApres: 0, deplacements: 0, echanges: 0 });

  // ---------- 2. Amélioration ----------
  const stats = { casesApres: 0, deplacements: 0, echanges: 0 };
  const caserDehors = () => {
    let fait = false;
    dehors.sort((a, b) => b.l - a.l);
    for (let i = 0; i < dehors.length; i++) {
      const v = dehors[i];
      const s = segments.filter((x) => loge(x, v)).sort((a, b) => reste(a) - reste(b))[0];
      if (s) { s.items.push(v); dehors.splice(i--, 1); stats.casesApres++; fait = true; }
    }
    return fait;
  };
  // Une case pour `v` en libérant `libere` pieds dans `s` ?
  const pourDehors = (s: Segment, libere: number) => dehors.findIndex((d) => loge(s, d, libere));

  for (let tour = 0; tour < 50; tour++) {
    let ameliore = caserDehors();

    // (b) Déplacer un véhicule de S vers T pour qu'un véhicule dehors entre dans S
    if (dehors.length) {
      for (const s of segments) for (const a of [...s.items]) {
        const k = pourDehors(s, occupe(a)); if (k < 0) continue;
        const t = segments.find((x) => x !== s && loge(x, a)); if (!t) continue;
        s.items.splice(s.items.indexOf(a), 1); t.items.push(a);
        s.items.push(dehors.splice(k, 1)[0]); stats.deplacements++; stats.casesApres++; ameliore = true;
      }
      // Échanger a (dans S) et b (dans T) pour faire de la place à un véhicule dehors dans S ou T
      for (const s of segments) for (const t of segments) {
        if (s === t || !dehors.length) continue;
        for (const a of [...s.items]) for (const b of [...t.items]) {
          if (!s.items.includes(a) || !t.items.includes(b)) continue;
          const gainS = occupe(a) - occupe(b);                 // place libérée dans S après l'échange
          if (gainS <= EPS || !loge(t, a, occupe(b)) || !entre(s, b)) continue;
          const k = pourDehors(s, gainS); if (k < 0) continue;
          s.items.splice(s.items.indexOf(a), 1, b); t.items.splice(t.items.indexOf(b), 1, a);
          s.items.push(dehors.splice(k, 1)[0]); stats.echanges++; stats.casesApres++; ameliore = true;
        }
      }
    }

    // (c) Regrouper les restes : déplacer un véhicule s'il agrandit les trous (somme des carrés des restes)
    for (const s of segments) for (const a of [...s.items]) {
      for (const t of segments) {
        if (t === s || !loge(t, a)) continue;
        const rs = reste(s), rt = reste(t), o = occupe(a);
        const gain = (rs + o) ** 2 + (rt - o) ** 2 - rs ** 2 - rt ** 2;
        if (gain > 1) { s.items.splice(s.items.indexOf(a), 1); t.items.push(a); stats.deplacements++; ameliore = true; break; }
      }
    }
    if (!ameliore) break;
  }

  // ---------- 3. Coordonnées : du fond (début de voie) vers la porte ----------
  const resultat: Objet[] = [];
  for (const s of segments) {
    let u = s.u0 + D;
    for (const v of [...s.items].sort((a, b) => b.l - a.l)) {
      const vv = s.v0 + D;
      const pos = s.sens === "x" ? { x: u, y: vv, l: v.l, w: v.w } : { x: vv, y: u, l: v.w, w: v.l };
      resultat.push({ ...v, x: Math.ceil(pos.x * 1000) / 1000, y: Math.ceil(pos.y * 1000) / 1000, l: pos.l, w: pos.w });
      u += occupe(v);
    }
  }
  // Véhicules sans place : rangés à droite du plan, comme « Placer tout »
  const maxX = Math.max(0, ...objets.filter((o) => o.type === "batiment").map((o) => o.x + o.l));
  dehors.forEach((v, i) => resultat.push({ ...v, x: maxX + 30, y: i * (v.w + 2) }));
  return { vehicules: resultat, rapport: rapport(segments, dehors, vehicules.length, stats), avant };
}

function rapport(segments: Segment[], dehors: Objet[], total: number, ameliorations: Rapport["ameliorations"]): Rapport {
  const long = (ss: Segment[]) => ss.reduce((t, s) => t + s.u1 - s.u0, 0);
  const pris = (ss: Segment[]) => ss.reduce((t, s) => t + s.items.reduce((u, v) => u + occupe(v), 0), 0);
  const noms = [...new Set(segments.map((s) => s.bat.nom))];
  return {
    places: total - dehors.length, total, nonPlaces: [...dehors],
    remplissage: Math.round((pris(segments) / (long(segments) || 1)) * 1000) / 10,
    trous: segments.filter((s) => reste(s) >= 15).map((s) => ({ batiment: s.bat.nom, voie: s.voie, longueur: Math.round(reste(s) * 10) / 10, largeur: Math.round((s.larg - 2 * D) * 10) / 10 }))
      .sort((a, b) => b.longueur - a.longueur),
    parBatiment: noms.map((nom) => {
      const ss = segments.filter((s) => s.bat.nom === nom);
      return { nom, vehicules: ss.reduce((t, s) => t + s.items.length, 0), remplissage: Math.round((pris(ss) / (long(ss) || 1)) * 1000) / 10 };
    }),
    ameliorations,
  };
}
