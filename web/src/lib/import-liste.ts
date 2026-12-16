// Import d'une liste de véhicules (Excel .xlsx ou .csv) dans le plan de remisage.
//
// 1. Lire : chaque feuille devient un tableau de lignes ; la ligne des titres est cherchée dans les 10 premières.
// 2. Reconnaître les colonnes par leur titre (synonymes, accents et majuscules ignorés).
// 3. Valider chaque ligne : longueur obligatoire ; largeur et hauteur par défaut si absentes (avertissement).
// 4. Placer : Grange + Voie + Rang → place exacte (pour refaire l'an passé) ; Grange seule → optimiseur dans
//    cette grange ; rien → optimiseur partout. Les véhicules déjà dans le plan ne bougent pas.
import { DEGAGEMENT, fondDe, lirePieds, sensDe, type Objet } from "./plan-remisage";
import { optimiser } from "./plan-optimiseur";

export const DEFAUT = { w: 8.5, h: 12 };

export type Champ = "nom" | "type" | "modele" | "longueur" | "largeur" | "hauteur" | "grange" | "voie" | "rang" | "paye" | "rentre" | "note";
export const COLONNES_MODELE: { champ: Champ; titre: string; exemple: string; aide: string }[] = [
  { champ: "nom", titre: "Nom", exemple: "Exemple Tremblay", aide: "Nom du client (obligatoire)" },
  { champ: "type", titre: "Type", exemple: "Roulotte", aide: "Roulotte, sellette, motorisé, bateau, auto, moto…" },
  { champ: "modele", titre: "Marque et modèle", exemple: "Jayco 2019", aide: "Facultatif" },
  { champ: "longueur", titre: "Longueur", exemple: "32'6", aide: "Pieds : 32 · 32.5 · 32'6 (obligatoire)" },
  { champ: "largeur", titre: "Largeur", exemple: "8'6", aide: `Vide = ${DEFAUT.w} pi` },
  { champ: "hauteur", titre: "Hauteur", exemple: "11'4", aide: `Vide = ${DEFAUT.h} pi` },
  { champ: "grange", titre: "Grange", exemple: "G3", aide: "Facultatif : G1, G2, Palais…" },
  { champ: "voie", titre: "Voie", exemple: "2", aide: "Facultatif : 1 = première voie" },
  { champ: "rang", titre: "Rang", exemple: "1", aide: "Facultatif : 1 = au fond" },
  { champ: "paye", titre: "Payé", exemple: "oui", aide: "oui / non (vide = oui)" },
  { champ: "rentre", titre: "Rentré", exemple: "", aide: "oui = déjà à sa place, ne bouge plus" },
  { champ: "note", titre: "Note", exemple: "Sortie tôt en mai", aide: "Facultatif" },
];

// Synonymes reconnus dans les titres de colonnes (sans accents, en minuscules)
const SYNONYMES: Record<Champ, string[]> = {
  nom: ["nom", "client", "proprietaire", "nom du client", "nom complet", "locataire"],
  type: ["type", "vehicule", "type de vehicule", "categorie", "genre"],
  modele: ["marque et modele", "marque", "modele", "marque/modele", "description"],
  longueur: ["longueur", "long", "long.", "longueur (pi)", "longueur pi", "pieds", "lg", "l"],
  largeur: ["largeur", "larg", "larg.", "largeur (pi)", "w"],
  hauteur: ["hauteur", "haut", "haut.", "hauteur (pi)", "h"],
  grange: ["grange", "batiment", "bat", "bat.", "emplacement", "endroit", "lieu", "garage"],
  voie: ["voie", "rangee", "allee", "ligne", "rang (voie)"],
  rang: ["rang", "position", "ordre", "rang (1 = fond)", "no", "#"],
  paye: ["paye", "payé", "paiement", "pay", "statut paiement", "depot"],
  rentre: ["rentre", "fait", "en place", "arrive", "place"],
  note: ["note", "notes", "commentaire", "commentaires", "remarque", "remarques"],
};
const normaliser = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Titre de colonne → champ (« Long. (pi) », « LONGUEUR: », « Larg » …). */
export function champDuTitre(titre: string, dejaPris: Champ[] = []): Champ | null {
  const brut = normaliser(titre);
  const t = brut.replace(/\([^)]*\)/g, "").replace(/[.:*]/g, "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const libres = (Object.keys(SYNONYMES) as Champ[]).filter((k) => !dejaPris.includes(k));
  return libres.find((k) => SYNONYMES[k].includes(brut) || SYNONYMES[k].includes(t))
    ?? libres.find((k) => (["longueur", "largeur", "hauteur"] as Champ[]).includes(k) && t.length >= 4 && k.startsWith(t.split(" ")[0]))
    ?? null;
}

export type Cellule = string | number | boolean | Date | null;
export type Feuille = { nom: string; lignes: Cellule[][] };
export type LigneImport = {
  feuille: string; numero: number;           // numéro de ligne dans le fichier (pour retrouver l'erreur)
  nom: string; type: string; modele: string; note: string;
  l: number | null; w: number; h: number;
  grange: Objet | null; grangeTexte: string; voie: number | null; rang: number | null;
  paye: boolean; rentre: boolean;
  erreurs: string[]; avertissements: string[];
};
export type Analyse = { lignes: LigneImport[]; colonnes: { champ: Champ; titre: string; feuilles: string[] }[]; ignorees: string[]; feuillesSansTitres: string[] };

/** Mesure en pieds : nombre, « 32'6 », « 32 pi 6 po », ou en mètres (« 9,9 m »). */
export function lireMesure(v: Cellule): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v > 0 ? v : null;
  const t = String(v).trim().toLowerCase().replace(",", ".");
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(m|metres?|mètres?)$/);
  if (m) return Math.round(Number(m[1]) * 3.28084 * 1000) / 1000;
  const p = lirePieds(t.replace(/’|′/g, "'").replace(/″|”|''/g, '"'));
  return p != null && p > 0 ? p : null;
}
const oui = (v: Cellule) => /^(o|oui|y|yes|x|vrai|true|1|✓|✔|paye|payé)$/i.test(String(v ?? "").trim());
const non = (v: Cellule) => /^(n|non|no|faux|false|0|pas paye|pas payé|impaye|impayé)$/i.test(String(v ?? "").trim());

/** Retrouve un bâtiment à partir de ce qui est écrit (« G3 », « grange 3 », « 3 », « Palais »…). */
export function trouverBatiment(texte: string, batiments: Objet[]): Objet | null {
  const t = normaliser(texte).replace(/^grange\s*/, "g").replace(/\s+/g, "");
  if (!t) return null;
  const parNom = batiments.find((b) => normaliser(b.nom).replace(/\s+/g, "") === t);
  if (parNom) return parNom;
  if (/^\d+$/.test(t)) return batiments.find((b) => normaliser(b.nom) === `g${t}`) ?? null;
  return batiments.find((b) => normaliser(b.nom).replace(/\s+/g, "").startsWith(t)) ?? null;
}

/** Analyse toutes les feuilles : colonnes reconnues, lignes validées. Rien n'est placé ici. */
export function analyser(feuilles: Feuille[], objets: Objet[]): Analyse {
  const batiments = objets.filter((o) => o.type === "batiment");
  const lignes: LigneImport[] = [];
  const colonnes = new Map<Champ, { titre: string; feuilles: string[] }>();
  const ignorees = new Set<string>();
  const feuillesSansTitres: string[] = [];
  for (const f of feuilles) {
    // Ligne des titres : la première des 10 où l'on reconnaît une colonne de longueur et une de nom ou de type
    let idxTitres = -1; let carte = new Map<number, Champ>();
    for (let i = 0; i < Math.min(10, f.lignes.length); i++) {
      const c = new Map<number, Champ>();
      f.lignes[i].forEach((cel, j) => {
        const champ = champDuTitre(String(cel ?? ""), [...c.values()]);
        if (champ) c.set(j, champ);
      });
      const champs = [...c.values()];
      if (champs.includes("longueur") && (champs.includes("nom") || champs.includes("type"))) { idxTitres = i; carte = c; break; }
    }
    if (idxTitres < 0) { if (f.lignes.some((l) => l.some((c) => c != null && c !== ""))) feuillesSansTitres.push(f.nom); continue; }
    f.lignes[idxTitres].forEach((cel, j) => {
      const titre = String(cel ?? "").trim();
      const champ = carte.get(j);
      if (champ) { const e = colonnes.get(champ) ?? { titre, feuilles: [] }; e.feuilles.push(f.nom); colonnes.set(champ, e); }
      else if (titre) ignorees.add(titre);
    });
    const grangeFeuille = carte.size && ![...carte.values()].includes("grange") ? trouverBatiment(f.nom, batiments) : null;
    for (let i = idxTitres + 1; i < f.lignes.length; i++) {
      const brut = f.lignes[i];
      if (!brut.some((c) => c != null && String(c).trim() !== "")) continue;   // ligne vide
      const val = (champ: Champ): Cellule => { for (const [j, c] of carte) if (c === champ) return brut[j] ?? null; return null; };
      const txt = (champ: Champ) => String(val(champ) ?? "").trim();
      const erreurs: string[] = [], avertissements: string[] = [];
      const l = lireMesure(val("longueur"));
      if (l == null) erreurs.push(txt("longueur") ? `Longueur illisible : « ${txt("longueur")} »` : "Longueur manquante");
      else if (l > 60) avertissements.push(`Longueur de ${Math.round(l)} pi : vérifier (pieds?)`);
      let w = lireMesure(val("largeur")), h = lireMesure(val("hauteur"));
      if (w == null) { w = DEFAUT.w; if (txt("largeur")) avertissements.push(`Largeur illisible, ${DEFAUT.w} pi utilisé`); }
      if (h == null) { h = DEFAUT.h; if (txt("hauteur")) avertissements.push(`Hauteur illisible, ${DEFAUT.h} pi utilisé`); }
      if (w > 12) avertissements.push(`Largeur de ${Math.round(w)} pi : vérifier`);
      const nom = txt("nom") || txt("type") || `Ligne ${i + 1}`;
      if (!txt("nom")) avertissements.push("Pas de nom");
      const grangeTexte = txt("grange") || (grangeFeuille ? f.nom : "");
      const grange = txt("grange") ? trouverBatiment(txt("grange"), batiments) : grangeFeuille;
      if (grangeTexte && !grange) avertissements.push(`Grange « ${grangeTexte} » inconnue : placement automatique`);
      const entier = (champ: Champ) => { const n = Number(String(val(champ) ?? "").replace(/[^\d]/g, "")); return n > 0 ? n : null; };
      const voie = grange ? entier("voie") : null, rang = grange ? entier("rang") : null;
      if (grange && (voie == null) !== (rang == null)) avertissements.push("Voie ou rang manquant : placé automatiquement dans la grange");
      lignes.push({
        feuille: f.nom, numero: i + 1, nom, type: txt("type"), modele: txt("modele"), note: txt("note"),
        l, w, h, grange, grangeTexte, voie: voie && rang ? voie : null, rang: voie && rang ? rang : null,
        paye: !non(val("paye")), rentre: oui(val("rentre")), erreurs, avertissements,
      });
    }
  }
  // Même nom et même longueur deux fois : probablement un doublon
  const vus = new Map<string, LigneImport>();
  for (const li of lignes) {
    const cle = `${normaliser(li.nom)}|${li.l}`;
    const avant = vus.get(cle);
    if (avant && li.erreurs.length === 0) li.avertissements.push(`Doublon possible de la ligne ${avant.numero}${avant.feuille !== li.feuille ? ` (${avant.feuille})` : ""}`);
    vus.set(cle, li);
  }
  const ordre = COLONNES_MODELE.map((c) => c.champ);
  return {
    lignes,
    colonnes: [...colonnes.entries()].map(([champ, e]) => ({ champ, ...e })).sort((a, b) => ordre.indexOf(a.champ) - ordre.indexOf(b.champ)),
    ignorees: [...ignorees], feuillesSansTitres,
  };
}

/** Petit lecteur CSV (séparateur ; ou , détecté, guillemets doublés). */
export function lireCsv(texte: string): Cellule[][] {
  const t = texte.replace(/^﻿/, "");
  const premiere = t.split(/\r?\n/)[0] ?? "";
  const sep = (premiere.match(/;/g)?.length ?? 0) >= (premiere.match(/,/g)?.length ?? 0) ? ";" : ",";
  const lignes: Cellule[][] = []; let ligne: Cellule[] = []; let cel = ""; let guil = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (guil) {
      if (c === '"' && t[i + 1] === '"') { cel += '"'; i++; } else if (c === '"') guil = false; else cel += c;
    } else if (c === '"') guil = true;
    else if (c === sep) { ligne.push(cel); cel = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; ligne.push(cel); lignes.push(ligne); ligne = []; cel = ""; }
    else cel += c;
  }
  if (cel || ligne.length) { ligne.push(cel); lignes.push(ligne); }
  return lignes;
}

/** Modèle à remplir (CSV pour Excel : point-virgule, accents gardés). */
export function modeleCsv(): string {
  const e = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return "﻿" + [COLONNES_MODELE.map((c) => e(c.titre)).join(";"), COLONNES_MODELE.map((c) => e(c.exemple)).join(";")].join("\r\n") + "\r\n";
}

let compteur = 0;
const nouvelId = () => `imp-${Date.now().toString(36)}-${(compteur++).toString(36)}`;

/**
 * Place les lignes valides. Les véhicules déjà dans `objets` restent où ils sont (traités comme fixes).
 * Renvoie les nouveaux véhicules et ceux qui n'ont pas trouvé de place (mis à droite du plan).
 */
export function placerLignes(objets: Objet[], lignes: LigneImport[], marge: number): { nouveaux: Objet[]; sansPlace: Objet[]; exacts: number; auto: number } {
  const D = DEGAGEMENT;
  const valides = lignes.filter((l) => !l.erreurs.length && l.l != null);
  const rentres = new Set<string>();
  const versObjet = (li: LigneImport): Objet => {
    const id = nouvelId();
    if (li.rentre) rentres.add(id);
    return {
      id, type: "vehicule", nom: li.type && li.nom !== li.type ? `${li.nom} · ${li.type}` : li.nom,
      x: 0, y: 0, l: li.l!, w: li.w, h: li.h, paye: li.paye,
      ...(li.note || li.modele ? { note: [li.modele, li.note].filter(Boolean).join(" · ") } : {}),
    };
  };
  const deja = objets.filter((o) => o.type === "vehicule");
  const nouveaux: Objet[] = [];

  // A. Places exactes : par grange et par voie, du fond vers la porte, voies empilées depuis le premier mur
  const exacts = valides.filter((l) => l.grange && l.voie && l.rang);
  const parGrange = new Map<string, LigneImport[]>();
  for (const li of exacts) parGrange.set(li.grange!.id, [...(parGrange.get(li.grange!.id) ?? []), li]);
  for (const liste of parGrange.values()) {
    const b = liste[0].grange!, sens = sensDe(b), fin = fondDe(b) === "fin";
    const voies = [...new Set(liste.map((l) => l.voie!))].sort((a, c) => a - c);
    let travers = sens === "x" ? b.y : b.x;
    for (const n of voies) {
      const dansVoie = liste.filter((l) => l.voie === n).sort((a, c) => a.rang! - c.rang!);
      const larg = Math.max(...dansVoie.map((l) => l.w)) + 2 * D;
      let long = fin ? (sens === "x" ? b.x + b.l : b.y + b.w) : (sens === "x" ? b.x : b.y);
      for (const li of dansVoie) {
        const o = versObjet(li), occ = li.l! + 2 * D + marge;
        const debut = fin ? long - D - marge / 2 - li.l! : long + D + marge / 2;
        Object.assign(o, sens === "x" ? { x: debut, y: travers + D, l: li.l!, w: li.w } : { x: travers + D, y: debut, l: li.w, w: li.l! });
        o.x = Math.round(o.x * 1000) / 1000; o.y = Math.round(o.y * 1000) / 1000;
        nouveaux.push(o); long += (fin ? -1 : 1) * occ;
      }
      travers += larg;
    }
  }

  // B. Grange connue sans place exacte, puis C. tout le reste : l'optimiseur, les autres véhicules fixes
  const fixes = () => [...deja, ...nouveaux].map((v) => ({ ...v, fait: true }));
  const sansPlace: Objet[] = [];
  const lancer = (liste: LigneImport[], seulement?: Objet) => {
    if (!liste.length) return;
    const objetsCalc = seulement ? objets.filter((o) => o.type !== "batiment" || o.id === seulement.id) : objets;
    const vs = liste.map(versObjet);
    const r = optimiser(objetsCalc, [...fixes(), ...vs], { marge, exclure: seulement ? [] : undefined });
    const dehors = new Set(r.rapport.nonPlaces.map((v) => v.id));
    for (const v of r.vehicules) {
      if (!vs.some((x) => x.id === v.id)) continue;
      if (dehors.has(v.id)) sansPlace.push(v); else nouveaux.push(v);
    }
  };
  const grangeSeule = valides.filter((l) => l.grange && !(l.voie && l.rang));
  for (const b of new Set(grangeSeule.map((l) => l.grange!))) lancer(grangeSeule.filter((l) => l.grange === b), b);
  // Ceux qui n'entraient pas dans leur grange retentent partout
  const retente = sansPlace.splice(0);
  lancer(valides.filter((l) => !l.grange));
  if (retente.length) {
    const r = optimiser(objets, [...fixes(), ...retente], { marge });
    const dehors = new Set(r.rapport.nonPlaces.map((v) => v.id));
    for (const v of r.vehicules) if (retente.some((x) => x.id === v.id)) (dehors.has(v.id) ? sansPlace : nouveaux).push(v);
  }
  // « Rentré » seulement pour ceux qui l'étaient dans le fichier (et qui ont une place)
  for (const v of [...nouveaux, ...sansPlace]) { delete v.fait; if (rentres.has(v.id) && !sansPlace.includes(v)) v.fait = true; }
  return { nouveaux, sansPlace, exacts: exacts.length, auto: valides.length - exacts.length };
}
