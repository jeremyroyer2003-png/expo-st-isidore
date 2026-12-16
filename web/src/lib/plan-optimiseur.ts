// Remplissage automatique du remisage, puis amélioration (déplacer / échanger des véhicules).
//
// Modèle : chaque AIRE (un bâtiment entier, ou chacun de ses secteurs s'il en a) est découpée en VOIES parallèles à son
// sens (pas d'allée), remplies du fond vers la porte. Une voie a la largeur de son premier véhicule + 3 po. Les poteaux,
// zones interdites et véhicules déjà rentrés (« faits ») coupent une voie en SEGMENTS ; sous un plafond bas, le segment
// n'accepte que les véhicules assez bas. Chaque segment est une « boîte » à remplir en longueur, bout à bout.
//
// 1. Glouton : payés d'abord, puis pas payés ; les plus larges puis les plus longs d'abord, dans la voie la plus
//    étroite qui les accepte, là où il restera le moins de perte ; sinon on ouvre une voie (granges, autres, palais).
// 2. Amélioration : (a) caser les véhicules restés dehors, (b) déplacer ou échanger pour leur faire de la place,
//    (c) un payé dehors prend la place d'un pas payé, (d) regrouper les petits restes en grands trous.
// La « marge » ajoute du jeu à chaque véhicule (mesures incertaines) : il est vraiment laissé entre eux.
import { DEGAGEMENT, DEGAGEMENT_HAUT, fondDe, sensDe, type Fond, type Objet, type Sens } from "./plan-remisage";

const D = DEGAGEMENT;
const EPS = 1e-6;

type Aire = { nom: string; bat: Objet; zone: Objet; sens: Sens; fond: Fond; vSuivant: number; vFin: number; n: number; exclus: Objet[] };   // exclus : secteurs à contourner
type Segment = {
  aire: Aire; voie: number;
  u0: number; u1: number;      // début / fin le long de la voie (pieds)
  v0: number; larg: number;    // bande de la voie (à travers)
  hmax: number;
  items: Objet[];
};

export type Trou = { batiment: string; voie: number; longueur: number; largeur: number };   // largeur utile de la voie
export type Rapport = {
  places: number; total: number; nonPlaces: Objet[];
  remplissage: number;                     // % de la longueur des voies occupée (marge comprise)
  trous: Trou[];                           // restes de 15 pi et plus
  parBatiment: { nom: string; vehicules: number; remplissage: number }[];
  ameliorations: { casesApres: number; deplacements: number; echanges: number; evinces: number };
};
export type Options = { exclure?: string[]; marge?: number };

// Coordonnées dans le repère de l'aire (u le long des voies, v à travers)
const uv = (o: Objet, sens: Sens) => sens === "x"
  ? { u: o.x, v: o.y, lu: o.l, lv: o.w }
  : { u: o.y, v: o.x, lu: o.w, lv: o.l };
const centreDans = (o: Objet, b: Objet) => {
  const cx = o.x + o.l / 2, cy = o.y + o.w / 2;
  return cx >= b.x && cx <= b.x + b.l && cy >= b.y && cy <= b.y + b.w;
};

/**
 * Place les véhicules (sauf ceux marqués « faits », qui restent où ils sont et servent d'obstacles).
 * Renvoie les véhicules non faits avec leurs nouvelles coordonnées, et un rapport avant / après amélioration.
 */
export function optimiser(objets: Objet[], vehicules: Objet[], options: Options = {}): { vehicules: Objet[]; rapport: Rapport; avant: Rapport } {
  const exclure = new Set(options.exclure ?? ["Aréna"]);
  const marge = Math.max(0, options.marge ?? 0);
  const occupe = (v: Objet) => v.l + 2 * D + marge;
  const reste = (s: Segment) => s.u1 - s.u0 - s.items.reduce((t, v) => t + occupe(v), 0);
  const entre = (s: Segment, v: Objet) => v.w + 2 * D <= s.larg + EPS && v.h <= s.hmax + EPS;
  const loge = (s: Segment, v: Objet, libere = 0) => entre(s, v) && occupe(v) <= reste(s) + libere + EPS;

  const fixes = vehicules.filter((v) => v.fait);
  const mobiles = vehicules.filter((v) => !v.fait);
  // Obstacles : poteaux, zones, plafonds, et véhicules faits agrandis de 1,5 po (3 po avec leurs voisins)
  const obstacles: Objet[] = [
    ...objets.filter((o) => o.type === "poteau" || o.type === "interdit" || o.type === "plafond"),
    ...fixes.map((v) => ({ ...v, type: "interdit" as const, x: v.x - D, y: v.y - D, l: v.l + 2 * D, w: v.w + 2 * D })),
  ];

  // Aires : chaque secteur dans son sens, puis le reste du bâtiment (secteurs contournés) dans le sens du bâtiment.
  // Granges, autres, palais en dernier.
  const rang = (o: Objet) => (/^G\d+$/.test(o.nom) ? 0 : o.nom.startsWith("Palais") ? 2 : 1);
  const batiments = objets.filter((o) => o.type === "batiment" && !exclure.has(o.nom))
    .sort((a, b) => rang(a) - rang(b) || a.nom.localeCompare(b.nom, "fr", { numeric: true }));
  const secteurs = objets.filter((o) => o.type === "secteur");
  const aires: Aire[] = batiments.flatMap((b) => {
    const siens = secteurs.filter((s) => centreDans(s, b));
    return [...siens, b].map((z) => {
      // Un secteur ne dépasse pas les murs de son bâtiment
      const x0 = Math.max(z.x, b.x), y0 = Math.max(z.y, b.y);
      const zone = { ...z, x: x0, y: y0, l: Math.min(z.x + z.l, b.x + b.l) - x0, w: Math.min(z.y + z.w, b.y + b.w) - y0 };
      const sens = sensDe(z), r = uv(zone, sens);
      const reste = z === b && siens.length > 0;
      return { nom: z === b ? (reste ? `${b.nom} · hors secteurs` : b.nom) : `${b.nom} · ${z.nom}`, bat: b, zone, sens, fond: fondDe(z), vSuivant: r.v, vFin: r.v + r.lv, n: 0,
        exclus: reste ? siens.map((s2) => ({ ...s2, type: "interdit" as const })) : [] };
    });
  });

  const segments: Segment[] = [];
  // null : plus de largeur pour une voie dans cette aire
  const ouvrirVoie = (a: Aire, largVoulue: number): Segment[] | null => {
    const z = uv(a.zone, a.sens);
    const v0 = a.vSuivant;
    // S'enligner sur les véhicules faits qui commencent ici (même voie qu'avant)
    const alignes = obstacles.filter((o) => o.type === "interdit" && o.fait && Math.abs(uv(o, a.sens).v - v0) < 0.05 && centreDans(o, a.zone));
    const larg = Math.max(largVoulue, ...alignes.map((o) => uv(o, a.sens).lv));
    if (v0 + larg > a.vFin + EPS) return null;
    const v1 = v0 + larg;
    a.vSuivant = v1; const voie = ++a.n;
    const hBat = a.bat.h - DEGAGEMENT_HAUT;
    const touche = [...obstacles, ...a.exclus].map((o) => ({ o, ...uv(o, a.sens) }))
      .filter((r) => r.v < v1 - EPS && r.v + r.lv > v0 + EPS && r.u < z.u + z.lu && r.u + r.lu > z.u);
    const coupes = [...new Set([z.u, z.u + z.lu, ...touche.flatMap((r) => [r.u, r.u + r.lu])])]
      .filter((c) => c >= z.u && c <= z.u + z.lu).sort((p, q) => p - q);
    const morceaux: { u0: number; u1: number; hmax: number }[] = [];
    for (let i = 0; i < coupes.length - 1; i++) {
      const c0 = coupes[i], c1 = coupes[i + 1], m = (c0 + c1) / 2;
      const dessus = touche.filter((r) => r.u < m && r.u + r.lu > m);
      if (dessus.some((r) => r.o.type !== "plafond")) continue;                   // poteau, zone interdite, véhicule fait
      const hmax = Math.min(hBat, ...dessus.map((r) => r.o.h - DEGAGEMENT_HAUT)); // plafond bas
      const prec = morceaux[morceaux.length - 1];
      if (prec && Math.abs(prec.u1 - c0) < EPS && Math.abs(prec.hmax - hmax) < EPS) prec.u1 = c1;
      else morceaux.push({ u0: c0, u1: c1, hmax });
    }
    return morceaux.map((m) => ({ aire: a, voie, u0: m.u0, u1: m.u1, v0, larg, hmax: m.hmax, items: [] }));
  };

  // ---------- 1. Glouton ----------
  const dehors: Objet[] = [];
  const ordre = [...mobiles].sort((a, b) => Number(a.paye === false) - Number(b.paye === false) || b.w - a.w || b.l - a.l);
  for (const v of ordre) {
    const candidats = segments.filter((s) => loge(s, v));
    if (candidats.length) {
      // Voie la plus étroite (ne pas gaspiller une voie large), puis celle où il restera le moins
      candidats.sort((a, b) => a.larg - b.larg || reste(a) - reste(b));
      candidats[0].items.push(v);
      continue;
    }
    let place = false;
    for (const a of aires) {
      if (v.h > a.bat.h - DEGAGEMENT_HAUT + EPS || occupe(v) > uv(a.zone, a.sens).lu + EPS) continue;   // trop haut ou trop long pour l'aire
      // Ouvrir des voies tant qu'il reste de la largeur et que le véhicule n'a pas trouvé de segment
      while (!place && a.vSuivant + v.w + 2 * D <= a.vFin + EPS) {
        const nouveaux = ouvrirVoie(a, v.w + 2 * D);
        if (!nouveaux) break;
        segments.push(...nouveaux);
        const s = nouveaux.filter((n) => loge(n, v)).sort((p, q) => reste(p) - reste(q))[0];
        if (s) { s.items.push(v); place = true; }
      }
      if (place) break;
    }
    if (!place) dehors.push(v);
  }
  const stats = { casesApres: 0, deplacements: 0, echanges: 0, evinces: 0 };
  const avant = rapport(segments, dehors, vehicules.length, { ...stats }, occupe, reste);

  // ---------- 2. Amélioration ----------
  const caserDehors = () => {
    let fait = false;
    dehors.sort((a, b) => Number(a.paye === false) - Number(b.paye === false) || b.l - a.l);
    for (let i = 0; i < dehors.length; i++) {
      const v = dehors[i];
      const s = segments.filter((x) => loge(x, v)).sort((a, b) => reste(a) - reste(b))[0];
      if (s) { s.items.push(v); dehors.splice(i--, 1); stats.casesApres++; fait = true; }
    }
    return fait;
  };
  const pourDehors = (s: Segment, libere: number) => dehors.findIndex((d) => loge(s, d, libere));

  for (let tour = 0; tour < 50; tour++) {
    let ameliore = caserDehors();

    if (dehors.length) {
      // (b) Déplacer un véhicule de S vers T pour qu'un véhicule dehors entre dans S
      for (const s of segments) for (const a of [...s.items]) {
        const k = pourDehors(s, occupe(a)); if (k < 0) continue;
        const t = segments.find((x) => x !== s && loge(x, a)); if (!t) continue;
        s.items.splice(s.items.indexOf(a), 1); t.items.push(a);
        s.items.push(dehors.splice(k, 1)[0]); stats.deplacements++; stats.casesApres++; ameliore = true;
      }
      // Échanger a (dans S) et b (dans T) pour faire de la place à un véhicule dehors dans S
      for (const s of segments) for (const t of segments) {
        if (s === t || !dehors.length) continue;
        for (const a of [...s.items]) for (const b of [...t.items]) {
          if (!s.items.includes(a) || !t.items.includes(b)) continue;
          const gainS = occupe(a) - occupe(b);
          if (gainS <= EPS || !loge(t, a, occupe(b)) || !entre(s, b)) continue;
          const k = pourDehors(s, gainS); if (k < 0) continue;
          s.items.splice(s.items.indexOf(a), 1, b); t.items.splice(t.items.indexOf(b), 1, a);
          s.items.push(dehors.splice(k, 1)[0]); stats.echanges++; stats.casesApres++; ameliore = true;
        }
      }
      // (c) Un payé dehors prend la place d'un pas payé (qui sort, ou va ailleurs s'il entre)
      for (const p of dehors.filter((d) => d.paye !== false)) {
        for (const s of segments) {
          if (!entre(s, p)) continue;
          const u = s.items.filter((x) => x.paye === false).sort((x, y) => occupe(x) - occupe(y)).find((x) => loge(s, p, occupe(x)));
          if (!u) continue;
          s.items.splice(s.items.indexOf(u), 1, p); dehors.splice(dehors.indexOf(p), 1, u);
          stats.evinces++; ameliore = true; break;
        }
      }
    }

    // (d) Regrouper les restes : déplacer un véhicule s'il agrandit les trous (somme des carrés des restes)
    for (const s of segments) for (const a of [...s.items]) {
      for (const t of segments) {
        if (t === s || !loge(t, a)) continue;
        const rs = reste(s), rt = reste(t), o = occupe(a);
        if ((rs + o) ** 2 + (rt - o) ** 2 - rs ** 2 - rt ** 2 > 1) {
          s.items.splice(s.items.indexOf(a), 1); t.items.push(a); stats.deplacements++; ameliore = true; break;
        }
      }
    }
    if (!ameliore) break;
  }

  // ---------- 3. Coordonnées : du fond vers la porte, la marge répartie entre les véhicules ----------
  const resultat: Objet[] = [];
  for (const s of segments) {
    const fin = s.aire.fond === "fin";
    let u = fin ? s.u1 : s.u0;
    for (const v of [...s.items].sort((a, b) => b.l - a.l)) {
      const debut = fin ? u - D - marge / 2 - v.l : u + D + marge / 2;
      const vv = s.v0 + D;
      const pos = s.aire.sens === "x" ? { x: debut, y: vv, l: v.l, w: v.w } : { x: vv, y: debut, l: v.w, w: v.l };
      resultat.push({ ...v, x: Math.round(pos.x * 1000) / 1000, y: Math.round(pos.y * 1000) / 1000, l: pos.l, w: pos.w });
      u += (fin ? -1 : 1) * occupe(v);
    }
  }
  // Véhicules sans place : rangés à droite du plan
  const maxX = Math.max(0, ...objets.filter((o) => o.type === "batiment").map((o) => o.x + o.l));
  let yDehors = 0;
  for (const v of dehors) { resultat.push({ ...v, x: maxX + 30, y: yDehors }); yDehors += Math.min(v.l, v.w) + 2; }
  return { vehicules: resultat, rapport: rapport(segments, dehors, vehicules.length, stats, occupe, reste), avant };
}

function rapport(segments: Segment[], dehors: Objet[], total: number, ameliorations: Rapport["ameliorations"],
  occupe: (v: Objet) => number, reste: (s: Segment) => number): Rapport {
  const long = (ss: Segment[]) => ss.reduce((t, s) => t + s.u1 - s.u0, 0);
  const pris = (ss: Segment[]) => ss.reduce((t, s) => t + s.items.reduce((u, v) => u + occupe(v), 0), 0);
  const noms = [...new Set(segments.map((s) => s.aire.bat.nom))];
  return {
    places: total - dehors.length, total, nonPlaces: [...dehors],
    remplissage: Math.round((pris(segments) / (long(segments) || 1)) * 1000) / 10,
    trous: segments.filter((s) => reste(s) >= 15).map((s) => ({ batiment: s.aire.nom, voie: s.voie, longueur: Math.round(reste(s) * 10) / 10, largeur: Math.round((s.larg - 2 * D) * 10) / 10 }))
      .sort((a, b) => b.longueur - a.longueur),
    parBatiment: noms.map((nom) => {
      const ss = segments.filter((s) => s.aire.bat.nom === nom);
      return { nom, vehicules: ss.reduce((t, s) => t + s.items.length, 0), remplissage: Math.round((pris(ss) / (long(ss) || 1)) * 1000) / 10 };
    }),
    ameliorations: { ...ameliorations },
  };
}

/**
 * Ajuster sans tout chambouler. Essais, dans l'ordre, jusqu'à ce que tout le monde entre :
 *  1. garder chaque véhicule déjà bien placé où il est, caser seulement les nouveaux dans l'espace libre ;
 *  2. libérer un bâtiment à la fois (celui qui a le plus d'espace libre d'abord) et le réorganiser ;
 *  3. tout réorganiser (sauf les « faits », qui ne bougent jamais).
 * Si rien ne case tout le monde : le résultat qui en place le plus, puis celui qui en bouge le moins.
 */
export function ajuster(objets: Objet[], vehicules: Objet[], dejaBienPlaces: Set<string>, options: Options = {}) {
  const batiments = objets.filter((o) => o.type === "batiment" && !(options.exclure ?? ["Aréna"]).includes(o.nom));
  const dans = (v: Objet) => batiments.find((b) => centreDans(v, b));
  const libre = (b: Objet) => b.l * b.w - vehicules.filter((v) => dans(v)?.id === b.id).reduce((t, v) => t + v.l * v.w, 0);
  const ordre = [...batiments].sort((a, b) => libre(b) - libre(a));
  const essai = (liberes: Set<string> | null, mode: "doux" | "partiel" | "reorganise") => {
    const garde = (v: Objet) => !v.fait && dejaBienPlaces.has(v.id) && (liberes ? !liberes.has(dans(v)?.id ?? "") : false);
    const gardes = mode === "reorganise" ? [] : vehicules.filter(garde);
    const r = optimiser(objets, vehicules.map((v) => (gardes.includes(v) ? { ...v, fait: true } : v)), options);
    const tous = [...gardes, ...r.vehicules];
    const avant = new Map(vehicules.map((v) => [v.id, v]));
    const bouges = r.vehicules.filter((v) => { const a = avant.get(v.id)!; return dejaBienPlaces.has(v.id) && (Math.abs(a.x - v.x) > 0.01 || Math.abs(a.y - v.y) > 0.01); }).length;
    return { ...r, vehicules: tous, mode, bouges, liberes: liberes ? batiments.filter((b) => liberes.has(b.id)).map((b) => b.nom) : [] };
  };
  const essais = [essai(new Set(), "doux")];
  const liberes = new Set<string>();
  for (const b of ordre) {
    if (!essais[essais.length - 1].rapport.nonPlaces.length) break;
    liberes.add(b.id); essais.push(essai(new Set(liberes), "partiel"));
  }
  if (essais[essais.length - 1].rapport.nonPlaces.length) essais.push(essai(null, "reorganise"));
  return essais.find((e) => !e.rapport.nonPlaces.length)
    ?? essais.sort((a, b) => b.rapport.places - a.rapport.places || a.bouges - b.bouges)[0];
}
