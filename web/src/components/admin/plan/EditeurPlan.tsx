"use client";
// Éditeur du plan de remisage, façon logiciel de dessin : outils, cotes, aimantation, annuler/refaire,
// propriétés tapées au clavier, vérification des dégagements, vue 3D, export DXF.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { enregistrerPlan } from "@/actions/admin/plan";
import {
  batimentDe, DEGAGEMENT, fondDe, lirePieds, PLAN_DEPART, piedsPouces, premierePlace, sensDe, surfaceUtile, verifier, versDxf,
  type Objet, type Plan,
} from "@/lib/plan-remisage";
import Vue3D from "./Vue3D";
import ImportListe from "./ImportListe";
import { EVENEMENT_PLAN_RECU, useVerrouPlan, type EtatVerrou, type PlanRecu } from "./useVerrouPlan";
import { ajuster, optimiser, type Rapport } from "@/lib/plan-optimiseur";

export type DemandePlan = { id: string; nom: string; type: string; modele: string; l: number; w: number | null; h: number | null; statut: string };
type Outil = "choisir" | "batiment" | "vehicule" | "interdit" | "plafond" | "poteau" | "secteur" | "mesure";
type Vue = { z: number; px: number; py: number };
type Pt = { x: number; y: number };
type Guides = { x: number | null; y: number | null };   // lignes d'alignement affichées pendant un geste
const SANS_GUIDE: Guides = { x: null, y: null };
type Glisse =
  | { mode: "pan"; depart: Pt; vue: Vue }
  | { mode: "deplacer"; depart: Pt; origines: Map<string, Pt>; bouge: boolean }
  | { mode: "poignee"; id: string; coin: number; origine: Objet }
  | { mode: "dessin"; depart: Pt; fin: Pt }
  | { mode: "boite"; depart: Pt; fin: Pt; surId?: string }
  | { mode: "pince"; d0: number; c0: Pt; vue: Vue };   // deux doigts : zoom et déplacement de la vue

const CLE_BROUILLON = "plan-remisage-brouillon";
const NOM_PLAN = "principal";
const uid = () => Math.random().toString(36).slice(2, 10);
const arrondi = (v: number) => Math.round(v * 1000) / 1000;
const NOMS_TYPES: Record<Objet["type"], string> = { batiment: "Bâtiment", vehicule: "Véhicule", interdit: "Zone interdite", plafond: "Plafond bas", poteau: "Poteau", secteur: "Secteur" };
const VEHICULE_DEFAUT = { l: 35, w: 8.5, h: 12 };
const POTEAU_DEFAUT = 8 / 12;   // 8 po × 8 po
const au = (a: number, b: number) => a + Math.round(Math.random() * (b - a) * 2) / 2;   // au hasard, au ½ pied

export type Position = { batiment: Objet; aire: Objet; voie: number; rang: number };
/** Voie et rang (1 = au fond) de chaque véhicule, d'après le sens et le fond de son bâtiment ou secteur. */
function positions(objets: Objet[]): Map<string, Position> {
  const res = new Map<string, Position>();
  const secteurs = objets.filter((o) => o.type === "secteur");
  const groupes = new Map<string, { aire: Objet; bat: Objet; vs: Objet[] }>();
  for (const v of objets) {
    if (v.type !== "vehicule") continue;
    const bat = batimentDe(v, objets); if (!bat) continue;
    const cx = v.x + v.l / 2, cy = v.y + v.w / 2;
    const touche = (s: Objet) => v.x < s.x + s.l && s.x < v.x + v.l && v.y < s.y + s.w && s.y < v.y + v.w;
    const aire = secteurs.find((s) => !s.souple && cx >= s.x && cx <= s.x + s.l && cy >= s.y && cy <= s.y + s.w)
      ?? secteurs.find((s) => !s.souple && touche(s))                                       // dépasse dans une zone souple
      ?? secteurs.find((s) => s.souple && cx >= s.x && cx <= s.x + s.l && cy >= s.y && cy <= s.y + s.w)
      ?? bat;
    const g = groupes.get(aire.id) ?? { aire, bat, vs: [] };
    g.vs.push(v); groupes.set(aire.id, g);
  }
  for (const { aire, bat, vs } of groupes.values()) {
    const sens = aire.souple ? (vs[0].l >= vs[0].w ? "x" : "y") : sensDe(aire), fin = !aire.souple && fondDe(aire) === "fin";
    const travers = (v: Objet) => (sens === "x" ? v.y : v.x), long = (v: Objet) => (sens === "x" ? v.x : v.y);
    const bandes: number[] = [];
    for (const t of vs.map(travers).sort((a, b) => a - b)) if (!bandes.length || t - bandes[bandes.length - 1] > 0.3) bandes.push(t);
    const voieDe = (v: Objet) => bandes.findIndex((b) => Math.abs(travers(v) - b) <= 0.3) + 1;
    const parVoie = new Map<number, Objet[]>();
    for (const v of vs) parVoie.set(voieDe(v), [...(parVoie.get(voieDe(v)) ?? []), v]);
    for (const [voie, liste] of parVoie) {
      liste.sort((a, b) => (fin ? long(b) + (sens === "x" ? b.l : b.w) - long(a) - (sens === "x" ? a.l : a.w) : long(a) - long(b)));
      liste.forEach((v, i) => res.set(v.id, { batiment: bat, aire, voie, rang: i + 1 }));
    }
  }
  return res;
}

const TYPES_ESSAI: [string, number, () => { l: number; w: number; h: number }][] = [
  ["Roulotte", 0.45, () => ({ l: au(18, 38), w: 8, h: au(10, 11.5) })],
  ["Sellette", 0.2, () => ({ l: au(28, 42), w: 8.5, h: au(12.5, 13.4) })],
  ["Motorisé", 0.1, () => ({ l: au(24, 40), w: 8.5, h: au(11, 12.5) })],
  ["Bateau", 0.1, () => ({ l: au(16, 26), w: au(7.5, 8.5), h: au(7, 9) })],
  ["Auto", 0.1, () => ({ l: au(15, 20), w: au(6, 7), h: au(5, 6.5) })],
  ["Moto", 0.05, () => ({ l: au(7, 9), w: au(3, 5.5), h: 4.5 })],
];
/** Véhicules inventés (nommés « ESSAI ») pour voir l'optimiseur travailler avant d'avoir la vraie liste. */
function flotteEssai(n: number, paye: boolean, depart = 1): Objet[] {
  return Array.from({ length: n }, (_, i): Objet => {
    let r = Math.random(), k = TYPES_ESSAI[0];
    for (const x of TYPES_ESSAI) { if (r < x[1]) { k = x; break; } r -= x[1]; }
    return { id: uid(), type: "vehicule", nom: `ESSAI ${paye ? "" : "pas payé · "}${k[0]} ${depart + i}`, x: 0, y: 0, paye, ...k[2]() };
  });
}

export default function EditeurPlan({ initial, majLe: majLeInitial, peutModifier: droitModifier, peutForcer = false, demandes, tableManquante }: {
  initial: Plan | null; majLe: string | null; peutModifier: boolean; peutForcer?: boolean; demandes: DemandePlan[]; tableManquante: boolean;
}) {
  const [objets, setObjets] = useState<Objet[]>(() => (initial ?? PLAN_DEPART).objets);
  const [majLe, setMajLe] = useState(majLeInitial);
  const modifieRef = useRef(false);
  // ---------- Verrou : une seule personne modifie le plan à la fois ----------
  const verrou = useVerrouPlan({ droit: droitModifier && !tableManquante, majLe });
  const assurerRef = useRef(verrou.assurer);
  useEffect(() => { assurerRef.current = verrou.assurer; });
  // Quelqu'un d'autre a la main : lecture seule
  const peutModifier = droitModifier && verrou.etat.mode !== "autre";
  const objetsRef = useRef(objets);
  const passe = useRef<Objet[][]>([]);
  const futur = useRef<Objet[][]>([]);
  const [selection, setSelection] = useState<string[]>([]);
  const [outil, setOutil] = useState<Outil>("choisir");
  const [voir3d, setVoir3d] = useState(true);
  // Plein écran (cellulaire en paysage) : le plan seul, gros boutons, doigts
  const [pleinEcran, setPleinEcran] = useState(false);
  const pointeurs = useRef(new Map<number, Pt>());   // doigts posés sur le plan (position écran)
  // Le dessin ne capte la molette et le clavier qu'après un clic dedans ; un clic ailleurs le libère
  const [actif, setActif] = useState(false);
  const actifRef = useRef(false);
  const travailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const appui = (e: PointerEvent) => {
      const dedans = !!travailRef.current?.contains(e.target as Node);
      actifRef.current = dedans; setActif(dedans);
    };
    document.addEventListener("pointerdown", appui, true);
    return () => document.removeEventListener("pointerdown", appui, true);
  }, []);
  const [aimant, setAimant] = useState(0.5);
  const [aimantObjets, setAimantObjets] = useState(true);
  const [vue, setVue] = useState<Vue>({ z: 1.4, px: 40, py: 40 });
  const [curseur, setCurseur] = useState<Pt | null>(null);
  const [mesure, setMesure] = useState<Pt[]>([]);
  const [guides, setGuides] = useState<Guides>(SANS_GUIDE);
  const [glisse, setGlisse] = useState<Glisse | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [rapport, setRapport] = useState<(Rapport & { avant: Rapport }) | null>(null);
  const [marge, setMarge] = useState(1);                          // jeu ajouté à chaque véhicule (pieds)
  const [bouges, setBouges] = useState<Set<string>>(new Set());   // réajustés par le dernier calcul (en orange)
  const [modifie, setModifie] = useState(false);
  const [brouillon, setBrouillon] = useState<Plan | null>(null);
  const [envoi, setEnvoi] = useState(false);
  useEffect(() => { objetsRef.current = objets; modifieRef.current = modifie; });
  // Toute modification (outil, glisser, calcul, import…) : on prend la main si on ne l'a pas déjà
  useEffect(() => {
    if (!modifie || !droitModifier) return;
    assurerRef.current().then((ok) => { if (!ok) setMessage({ ok: false, texte: "Quelqu’un d’autre a la main sur le plan : vos changements ne pourront pas être enregistrés." }); });
  }, [objets, modifie, droitModifier]);
  // Quelqu'un d'autre a enregistré : on affiche sa version. Nos changements non enregistrés restent proposés en brouillon.
  useEffect(() => {
    const recu = (e: Event) => {
      const { donnees, majLe: quand } = (e as CustomEvent<PlanRecu>).detail;
      if (modifieRef.current) setBrouillon({ version: 1, objets: objetsRef.current });
      setObjets(donnees.objets); passe.current = []; futur.current = []; setModifie(false); setMajLe(quand);
    };
    window.addEventListener(EVENEMENT_PLAN_RECU, recu);
    return () => window.removeEventListener(EVENEMENT_PLAN_RECU, recu);
  }, []);
  const svgRef = useRef<SVGSVGElement>(null);
  const zone2dRef = useRef<HTMLDivElement>(null);
  const fichierRef = useRef<HTMLInputElement>(null);
  // La barre Propriétés garde sa plus grande hauteur : sinon le dessin saute sous la souris à chaque sélection
  const proprietesRef = useRef<HTMLDivElement>(null);
  const [hautProps, setHautProps] = useState(0);
  useEffect(() => {
    const el = proprietesRef.current; if (!el) return;
    let max = 0;
    const obs = new ResizeObserver(() => {
      const h = el.offsetHeight; if (h <= max) return;
      // Première fois que la barre grandit pendant qu'on dessine : on défile d'autant, le dessin reste sous la souris
      if (max && actifRef.current) window.scrollBy(0, h - max);
      max = h; setHautProps(h);
    });
    obs.observe(el);
    const largeur = () => { max = 0; setHautProps(0); };   // nouvelle largeur d'écran : on remesure
    window.addEventListener("resize", largeur);
    return () => { obs.disconnect(); window.removeEventListener("resize", largeur); };
  }, []);

  // ---------- Historique ----------
  const changer = useCallback((suivant: Objet[] | ((o: Objet[]) => Objet[]), memoriser = true) => {
    setObjets((avant) => {
      const apres = typeof suivant === "function" ? suivant(avant) : suivant;
      if (memoriser) { passe.current.push(avant); if (passe.current.length > 200) passe.current.shift(); futur.current = []; }
      return apres;
    });
    setModifie(true);
  }, []);
  const annuler = useCallback(() => {
    const p = passe.current.pop(); if (!p) return;
    setObjets((a) => { futur.current.push(a); return p; }); setModifie(true);
  }, []);
  const refaire = useCallback(() => {
    const f = futur.current.pop(); if (!f) return;
    setObjets((a) => { passe.current.push(a); return f; }); setModifie(true);
  }, []);

  // ---------- Brouillon local ----------
  useEffect(() => {
    try {
      const b = localStorage.getItem(CLE_BROUILLON);
      if (!b) return;
      const p = JSON.parse(b) as Plan & { enregistreLe?: string };
      // Lecture du navigateur au montage seulement
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (JSON.stringify(p.objets) !== JSON.stringify((initial ?? PLAN_DEPART).objets)) setBrouillon(p);
    } catch { /* brouillon illisible : on l'ignore */ }
  }, [initial]);
  useEffect(() => {
    if (!modifie) return;
    const t = setTimeout(() => localStorage.setItem(CLE_BROUILLON, JSON.stringify({ version: 1, objets, enregistreLe: new Date().toISOString() })), 400);
    return () => clearTimeout(t);
  }, [objets, modifie]);

  const problemes = useMemo(() => verifier(objets), [objets]);
  const choisis = useMemo(() => objets.filter((o) => selection.includes(o.id)), [objets, selection]);
  const seul = choisis.length === 1 ? choisis[0] : null;

  // ---------- Conversions écran <-> pieds ----------
  const versPieds = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - vue.px) / vue.z, y: (e.clientY - r.top - vue.py) / vue.z };
  }, [vue]);
  const caler = useCallback((v: number) => (aimant ? Math.round(v / aimant) * aimant : v), [aimant]);

  // Point de dessin : grille, puis coins et murs des objets proches (zones collées au mur sans viser au pouce près)
  // Bords ET centres de tous les objets, même loin : on s'enligne sur une rangée de poteaux à l'autre bout du bâtiment
  const caserPoint = useCallback((p: Pt, sauf?: string): Pt & { guides: Guides } => {
    let x = caler(p.x), y = caler(p.y);
    const guides: Guides = { x: null, y: null };
    if (!aimantObjets) return { x, y, guides };
    let bx = 8 / vue.z, by = 8 / vue.z;
    for (const o of objets) {
      if (o.id === sauf) continue;
      for (const c of [o.x, o.x + o.l / 2, o.x + o.l]) if (Math.abs(c - p.x) < bx) { bx = Math.abs(c - p.x); x = c; guides.x = c; }
      for (const c of [o.y, o.y + o.w / 2, o.y + o.w]) if (Math.abs(c - p.y) < by) { by = Math.abs(c - p.y); y = c; guides.y = c; }
    }
    return { x, y, guides };
  }, [aimantObjets, caler, objets, vue.z]);

  // Aimantation aux bords des autres objets (véhicules : 3 po entre eux, 1,5 po des murs)
  // Chaque candidat = [position de l'objet, ligne de guide]. Centres alignés sur centres, bords sur bords.
  const aimanter = useCallback((o: Objet, autres: Objet[]): Pt & { guides: Guides } => {
    let { x, y } = o;
    const guides: Guides = { x: null, y: null };
    if (!aimantObjets) return { x, y, guides };
    const tol = 8 / vue.z;
    let meilleurX = tol, meilleurY = tol;
    const axe = (debut: number, long: number, aDebut: number, aLong: number, ecart: number, interieur: number | null): [number, number][] =>
      interieur != null
        ? [[aDebut + interieur, aDebut], [aDebut + aLong - interieur - long, aDebut + aLong]]
        : [
            [aDebut, aDebut], [aDebut + aLong - long, aDebut + aLong],                 // mêmes bords
            [aDebut + aLong + ecart, aDebut + aLong], [aDebut - long - ecart, aDebut], // collés bout à bout
            [aDebut + aLong / 2 - long / 2, aDebut + aLong / 2],                       // centres alignés
          ];
    for (const a of autres) {
      const ecart = o.type === "vehicule" && a.type === "vehicule" ? 2 * DEGAGEMENT : 0;
      const interieur = o.type === "vehicule" && a.type === "batiment" ? DEGAGEMENT : null;
      for (const [c, g] of axe(o.x, o.l, a.x, a.l, ecart, interieur)) if (Math.abs(c - o.x) < meilleurX) { meilleurX = Math.abs(c - o.x); x = c; guides.x = g; }
      for (const [c, g] of axe(o.y, o.w, a.y, a.w, ecart, interieur)) if (Math.abs(c - o.y) < meilleurY) { meilleurY = Math.abs(c - o.y); y = c; guides.y = g; }
    }
    return { x, y, guides };
  }, [aimantObjets, vue.z]);

  // ---------- Actions ----------
  const supprimer = useCallback(() => {
    if (!peutModifier || !selection.length) return;
    changer((os) => os.filter((o) => !selection.includes(o.id))); setSelection([]);
  }, [changer, peutModifier, selection]);
  const dupliquer = useCallback(() => {
    if (!peutModifier || !choisis.length) return;
    const copies = choisis.map((o) => ({ ...o, id: uid(), nom: `${o.nom} (copie)`, x: o.x + (o.type === "vehicule" ? 0 : 10), y: o.y + (o.type === "vehicule" ? o.w + 2 * DEGAGEMENT : 10), demandeId: undefined }));
    changer((os) => [...os, ...copies]); setSelection(copies.map((c) => c.id));
  }, [changer, choisis, peutModifier]);
  const pivoter = useCallback(() => {
    if (!peutModifier || !choisis.length) return;
    changer((os) => os.map((o) => selection.includes(o.id) ? { ...o, x: arrondi(o.x + o.l / 2 - o.w / 2), y: arrondi(o.y + o.w / 2 - o.l / 2), l: o.w, w: o.l } : o));
  }, [changer, choisis.length, peutModifier, selection]);
  const deplacer = useCallback((dx: number, dy: number) => {
    if (!peutModifier || !selection.length) return;
    changer((os) => os.map((o) => selection.includes(o.id) ? { ...o, x: arrondi(o.x + dx), y: arrondi(o.y + dy) } : o));
  }, [changer, peutModifier, selection]);
  const majObjet = (id: string, champs: Partial<Objet>) => changer((os) => os.map((o) => o.id === id ? { ...o, ...champs } : o));
  const aligner = (cote: "gauche" | "haut") => changer((os) => {
    const ref = cote === "gauche" ? Math.min(...choisis.map((o) => o.x)) : Math.min(...choisis.map((o) => o.y));
    return os.map((o) => selection.includes(o.id) ? (cote === "gauche" ? { ...o, x: ref } : { ...o, y: ref }) : o);
  });
  // Centres sur une même ligne : « colonne » = même x (rangée nord-sud), « rangée » = même y (est-ouest). Référence : le premier choisi.
  const centrer = (sens: "colonne" | "rangee") => changer((os) => {
    const r = choisis[0];
    const cx = r.x + r.l / 2, cy = r.y + r.w / 2;
    return os.map((o) => selection.includes(o.id) ? (sens === "colonne" ? { ...o, x: arrondi(cx - o.l / 2) } : { ...o, y: arrondi(cy - o.w / 2) }) : o);
  });
  // Même distance entre les centres, les deux bouts restent en place
  const repartir = (sens: "x" | "y") => changer((os) => {
    const centre = (o: Objet) => (sens === "x" ? o.x + o.l / 2 : o.y + o.w / 2);
    const tries = [...choisis].sort((a, b) => centre(a) - centre(b));
    const debut = centre(tries[0]), pas = (centre(tries[tries.length - 1]) - debut) / (tries.length - 1);
    const cible = new Map(tries.map((o, i) => [o.id, debut + i * pas]));
    return os.map((o) => { const c = cible.get(o.id); if (c == null) return o; return sens === "x" ? { ...o, x: arrondi(c - o.l / 2) } : { ...o, y: arrondi(c - o.w / 2) }; });
  });

  const toutVoir = useCallback(() => {
    const r = svgRef.current?.getBoundingClientRect(); if (!r || !objets.length) return;
    const minX = Math.min(...objets.map((o) => o.x)), maxX = Math.max(...objets.map((o) => o.x + o.l));
    const minY = Math.min(...objets.map((o) => o.y)), maxY = Math.max(...objets.map((o) => o.y + o.w));
    const z = Math.min((r.width - 80) / (maxX - minX || 1), (r.height - 80) / (maxY - minY || 1));
    setVue({ z, px: 40 - minX * z + (r.width - 80 - (maxX - minX) * z) / 2, py: 40 - minY * z });
  }, [objets]);
  const zoomerSur = (o: Objet) => {
    const r = svgRef.current?.getBoundingClientRect(); if (!r) return;
    const z = Math.min((r.width - 120) / o.l, (r.height - 120) / o.w);
    setVue({ z, px: r.width / 2 - (o.x + o.l / 2) * z, py: r.height / 2 - (o.y + o.w / 2) * z });
  };
  useEffect(() => { toutVoir(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Afficher ou cacher la 3D change la largeur du plan : on recadre sur tous les bâtiments une fois la mise en page faite
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const r = svgRef.current?.getBoundingClientRect(); const bats = objets.filter((o) => o.type === "batiment");
      if (!r || !bats.length) return;
      const minX = Math.min(...bats.map((o) => o.x)), maxX = Math.max(...bats.map((o) => o.x + o.l));
      const minY = Math.min(...bats.map((o) => o.y)), maxY = Math.max(...bats.map((o) => o.y + o.w));
      const z = Math.min((r.width - 80) / (maxX - minX || 1), (r.height - 80) / (maxY - minY || 1));
      setVue({ z, px: 40 - minX * z + (r.width - 80 - (maxX - minX) * z) / 2, py: 40 - minY * z + (r.height - 80 - (maxY - minY) * z) / 2 });
    });
    return () => cancelAnimationFrame(id);
  }, [voir3d, pleinEcran]); // eslint-disable-line react-hooks/exhaustive-deps
  // Plein écran : la page derrière ne défile plus
  useEffect(() => {
    if (!pleinEcran) return;
    const avant = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = avant; };
  }, [pleinEcran]);
  const basculerPleinEcran = (oui: boolean) => {
    setPleinEcran(oui);
    actifRef.current = oui; setActif(oui);   // en plein écran, le dessin est actif d'office
    if (oui) setVoir3d(false);
  };

  // Placer une demande de remisage : première place libre (bâtiment choisi, sinon le premier qui a de la place)
  const placerDemandes = (liste: DemandePlan[]) => {
    if (!peutModifier) return;
    let os = [...objets];
    // Granges d'abord, le palais en dernier, jamais l'aréna
    const batiments = seul?.type === "batiment" ? [seul] : os.filter((o) => o.type === "batiment" && o.nom !== "Aréna")
      .sort((a, b) => Number(a.nom.startsWith("Palais")) - Number(b.nom.startsWith("Palais")));
    const rates: string[] = [];
    const nouveaux: string[] = [];
    for (const d of [...liste].sort((a, b) => b.l - a.l)) {        // les plus longs d'abord
      const v: Objet = { id: uid(), type: "vehicule", nom: `${d.nom} · ${d.type}`, x: 0, y: 0, l: d.l, w: d.w ?? VEHICULE_DEFAUT.w, h: d.h ?? VEHICULE_DEFAUT.h, demandeId: d.id, note: d.modele, paye: d.statut === "depot_paye" };
      const place = batiments.map((b) => premierePlace(v, b, os)).find(Boolean);
      if (place) Object.assign(v, place);
      else {
        rates.push(d.nom);
        const maxX = Math.max(...os.map((o) => o.x + o.l));
        Object.assign(v, { x: maxX + 30, y: os.filter((o) => o.type === "vehicule" && o.x > maxX - 1).length * 12 });
      }
      os = [...os, v]; nouveaux.push(v.id);
    }
    changer(os); setSelection(nouveaux);
    setMessage(rates.length ? { ok: false, texte: `Pas de place trouvée pour : ${rates.join(", ")}. Ils sont mis à droite du plan.` } : { ok: true, texte: `${liste.length} véhicule(s) placé(s).` });
  };
  // Nouvelle grange standard, numérotée à la suite (G10, G11…), sous la plus au sud de la rangée G
  const ajouterGrange = () => {
    const granges = objets.filter((o) => o.type === "batiment" && /^G\d+$/.test(o.nom));
    const num = Math.max(0, ...granges.map((g) => Number(g.nom.slice(1)))) + 1;
    const bas = granges.reduce<Objet | null>((m, g) => (!m || g.y > m.y ? g : m), null);
    const o: Objet = { id: uid(), type: "batiment", nom: `G${num}`, x: bas?.x ?? 0, y: bas ? arrondi(bas.y + bas.w + 6) : 0, l: 117, w: 40, h: 14, faite: 20 };
    changer((os) => [...os, o]); setSelection([o.id]); zoomerSur(o);
  };
 // Zone collée exactement aux 4 murs d'un bâtiment
  const couvrir = (b: Objet, type: "interdit" | "plafond") => {
    const o: Objet = { id: uid(), type, nom: `${type === "interdit" ? "Interdit" : "Plafond bas"} · ${b.nom}`, x: b.x, y: b.y, l: b.l, w: b.w, h: type === "plafond" ? 10 : 0 };
    changer((os) => [...os, o]); setSelection([o.id]);
  };
  const remplir = (z: Objet) => {
    const aire = (b: Objet) => Math.max(0, Math.min(z.x + z.l, b.x + b.l) - Math.max(z.x, b.x)) * Math.max(0, Math.min(z.y + z.w, b.y + b.w) - Math.max(z.y, b.y));
    const b = objets.filter((o) => o.type === "batiment").sort((a, c) => aire(c) - aire(a))[0];
    if (!b || !aire(b)) { setMessage({ ok: false, texte: "Cette zone n'est dans aucun bâtiment." }); return; }
    majObjet(z.id, { x: b.x, y: b.y, l: b.l, w: b.w });
  };
 // Remplir : véhicules du plan + demandes pas encore placées (+ véhicules d'essai).
  // « ajuster » garde les places quand c'est possible ; « tout » réorganise tout ce qui n'est pas encore rentré.
  const lancer = (mode: "ajuster" | "tout", extra: Objet[] = [], sansEssai = false) => {
    if (!peutModifier) return;
    const nouveaux = demandesLibres.map((d): Objet => ({ id: uid(), type: "vehicule", nom: `${d.nom} · ${d.type}`, x: 0, y: 0, l: d.l, w: d.w ?? VEHICULE_DEFAUT.w, h: d.h ?? VEHICULE_DEFAUT.h, demandeId: d.id, note: d.modele, paye: d.statut === "depot_paye" }));
    const base = objets.filter((o) => o.type === "vehicule" && !(sansEssai && o.nom.startsWith("ESSAI ")));
    const vehicules = [...base, ...nouveaux, ...extra];
    if (!vehicules.length) { setMessage({ ok: false, texte: "Aucun véhicule à placer." }); return; }
    const bien = new Set(base.filter((v) => batimentDe(v, objets) && !problemes.has(v.id)).map((v) => v.id));
    const r = mode === "ajuster" ? ajuster(objets, vehicules, bien, { marge }) : { ...optimiser(objets, vehicules, { marge }), mode: "reorganise" as const, liberes: [] as string[] };
    const avant = new Map(vehicules.map((v) => [v.id, v]));
    const deplaces = r.vehicules.filter((v) => bien.has(v.id) && (Math.abs(avant.get(v.id)!.x - v.x) > 0.01 || Math.abs(avant.get(v.id)!.y - v.y) > 0.01));
    const faits = vehicules.filter((v) => v.fait);
    changer((os) => [...os.filter((o) => o.type !== "vehicule"), ...faits, ...r.vehicules]);
    setSelection([]); setBouges(new Set(deplaces.map((v) => v.id))); setRapport({ ...r.rapport, avant: r.avant });
    const dehors = r.rapport.nonPlaces;
    const nouvCases = vehicules.length - base.length - dehors.filter((v) => !bien.has(v.id)).length;
    const quoi = !bien.size ? "Plan rempli."
      : r.mode === "doux" ? `Personne n’a changé de place${nouvCases ? ` ; ${nouvCases} nouveau(x) casé(s) dans l’espace libre` : ""}.`
      : r.mode === "partiel" ? `Réajusté seulement dans : ${r.liberes.join(", ")}. ${deplaces.length} véhicule(s) pas encore rentré(s) changent de place (contour orange).`
      : `Tout réorganisé : ${deplaces.length} véhicule(s) pas encore rentré(s) changent de place (contour orange).`;
    const manque = dehors.length ? ` ${dehors.length} sans place (${dehors.filter((v) => v.paye === false).length} pas payés) : ils sont à droite du plan et comptent dans « à corriger ».` : "";
    setMessage({ ok: !dehors.length, texte: `${r.rapport.places} sur ${r.rapport.total} placés${faits.length ? `, dont ${faits.length} déjà rentrés (jamais bougés)` : ""}. ${quoi}${manque} Ctrl+Z pour revenir en arrière.` });
  };
  // Scénario d'essai en 3 étapes
  const essaiEtape1 = () => lancer("tout", flotteEssai(170, true), true);
  const essaiEtape2 = () => {
    // Les 2 véhicules du fond de chaque voie sont rentrés pour vrai
    const pos = positions(objets);
    changer((os) => os.map((o) => (o.type === "vehicule" && (pos.get(o.id)?.rang ?? 99) <= 2 ? { ...o, fait: true } : o)));
    setBouges(new Set());
    setMessage({ ok: true, texte: `${[...pos.values()].filter((p) => p.rang <= 2).length} véhicules marqués « rentrés » (les 2 du fond de chaque voie). Ils ne bougeront plus.` });
  };
  const essaiEtape3 = () => lancer("ajuster", flotteEssai(8, false, objets.filter((o) => o.nom.startsWith("ESSAI pas payé")).length + 1));
  const effacerEssai = () => { changer((os) => os.filter((o) => !(o.type === "vehicule" && o.nom.startsWith("ESSAI ")))); setRapport(null); setBouges(new Set()); setMessage(null); };
  const demandesLibres = demandes.filter((d) => !objets.some((o) => o.demandeId === d.id));

  // ---------- Enregistrer / exporter ----------
  const enregistrer = async () => {
    setEnvoi(true);
    const r = await enregistrerPlan(NOM_PLAN, JSON.stringify({ version: 1, objets }));
    setEnvoi(false);
    setMessage(r.ok ? { ok: true, texte: r.message ?? "Enregistré." } : { ok: false, texte: r.erreur });
    if (r.ok) { setModifie(false); localStorage.removeItem(CLE_BROUILLON); if (r.majLe) setMajLe(r.majLe); }
  };
  const telecharger = (nom: string, contenu: string, type: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([contenu], { type })); a.download = nom; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importer = async (f: File) => {
    try {
      const p = JSON.parse(await f.text()) as Plan;
      if (p.version !== 1 || !Array.isArray(p.objets)) throw new Error();
      changer(p.objets); setSelection([]); setMessage({ ok: true, texte: "Plan importé. Cliquez Enregistrer pour le partager." });
    } catch { setMessage({ ok: false, texte: "Ce fichier n'est pas un plan valide." }); }
  };

  // ---------- Clavier ----------
  useEffect(() => {
    const touche = (e: KeyboardEvent) => {
      const cible = e.target as HTMLElement;
      if (cible instanceof Element && cible.closest("input, textarea, select")) return;
      if (!actifRef.current) return;       // raccourcis seulement quand le dessin est actif
      if (e.key === "Escape" && !selection.length) { if (pleinEcran) { setPleinEcran(false); return; } actifRef.current = false; setActif(false); return; }
      const ctrl = e.ctrlKey || e.metaKey;
      const pas = e.shiftKey ? 10 : e.altKey ? 1 / 12 : 1;
      if (ctrl && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) refaire(); else annuler(); }
      else if (ctrl && e.key.toLowerCase() === "y") { e.preventDefault(); refaire(); }
      else if (ctrl && e.key.toLowerCase() === "d") { e.preventDefault(); dupliquer(); }
      else if (ctrl && e.key.toLowerCase() === "a") { e.preventDefault(); setSelection(objets.map((o) => o.id)); }
      else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); supprimer(); }
      else if (e.key === "Escape") { setSelection([]); setOutil("choisir"); setMesure([]); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); deplacer(-pas, 0); }
      else if (e.key === "ArrowRight") { e.preventDefault(); deplacer(pas, 0); }
      else if (e.key === "ArrowUp") { e.preventDefault(); deplacer(0, -pas); }
      else if (e.key === "ArrowDown") { e.preventDefault(); deplacer(0, pas); }
      else if (!ctrl && e.key.toLowerCase() === "r") pivoter();
      else if (!ctrl && e.key.toLowerCase() === "v") setOutil("choisir");
      else if (!ctrl && e.key.toLowerCase() === "b" && peutModifier) setOutil("batiment");
      else if (!ctrl && e.key.toLowerCase() === "t" && peutModifier) setOutil("vehicule");
      else if (!ctrl && e.key.toLowerCase() === "z" && peutModifier) setOutil("interdit");
      else if (!ctrl && e.key.toLowerCase() === "h" && peutModifier) setOutil("plafond");
      else if (!ctrl && e.key.toLowerCase() === "p" && peutModifier) setOutil("poteau");
      else if (!ctrl && e.key.toLowerCase() === "s" && peutModifier) setOutil("secteur");
      else if (!ctrl && e.key.toLowerCase() === "m") { setOutil("mesure"); setMesure([]); }
      else if (!ctrl && e.key.toLowerCase() === "f") toutVoir();
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  }, [annuler, refaire, dupliquer, supprimer, deplacer, pivoter, toutVoir, objets, peutModifier, selection.length, pleinEcran]);

  // ---------- Souris ----------
  // Molette : écouteur natif non passif, sinon la page défile en même temps que le zoom (effet « en double »)
  useEffect(() => {
    const svg = svgRef.current, zone = zone2dRef.current; if (!svg || !zone) return;
    const molette = (e: WheelEvent) => {
      if (!actifRef.current) return;       // dessin inactif : la molette fait défiler la page
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;           // lignes -> pixels
      const f = Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.0018);   // zoom doux, pavé tactile compris
      setVue((v) => { const z = Math.min(60, Math.max(0.2, v.z * f)); return { z, px: mx - (mx - v.px) * (z / v.z), py: my - (my - v.py) * (z / v.z) }; });
    };
    zone.addEventListener("wheel", molette, { passive: false });
    return () => zone.removeEventListener("wheel", molette);
  }, []);
  const surAppui = (e: React.PointerEvent) => {
    try { svgRef.current!.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
    pointeurs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointeurs.current.size >= 2) {
      // Deuxième doigt : on passe au pincement (zoom + déplacement de la vue)
      const [a, b] = [...pointeurs.current.values()];
      setGlisse({ mode: "pince", d0: Math.hypot(b.x - a.x, b.y - a.y) || 1, c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, vue });
      return;
    }
    const p = versPieds(e);
    const el = (e.target as Element).closest("[data-id], [data-poignee]");
    if (e.button === 1 || (e.button === 0 && e.altKey)) { setGlisse({ mode: "pan", depart: { x: e.clientX, y: e.clientY }, vue }); return; }
    if (outil === "mesure") {
      const { x, y } = caserPoint(p); const q = { x, y };
      setMesure((m) => (m.length >= 2 ? [q] : [...m, q])); return;
    }
    if (outil === "poteau" && peutModifier) {
      const c = POTEAU_DEFAUT;
      const q = caserPoint(p);
      const o: Objet = { id: uid(), type: "poteau", nom: `Poteau ${objets.filter((x) => x.type === "poteau").length + 1}`, x: arrondi(q.x - c / 2), y: arrondi(q.y - c / 2), l: c, w: c, h: 0 };
      changer((os) => [...os, o]); setSelection([o.id]); return;   // l'outil reste actif pour en poser plusieurs
    }
    if ((outil === "batiment" || outil === "vehicule" || outil === "interdit" || outil === "plafond" || outil === "secteur") && peutModifier) {
      const { x, y } = caserPoint(p); const q = { x, y };
      setGlisse({ mode: "dessin", depart: q, fin: q }); return;
    }
    const poignee = el?.getAttribute("data-poignee");
    if (poignee && seul && peutModifier) {
      passe.current.push(objets); futur.current = [];
      setGlisse({ mode: "poignee", id: seul.id, coin: Number(poignee), origine: seul }); return;
    }
    const id = el?.getAttribute("data-id");
    // Au doigt, toucher un objet pas encore choisi le choisit seulement : glisser déplace alors la vue.
    // Il faut le choisir d'abord pour le traîner (sinon on déplace des véhicules en voulant se promener).
    if (id && e.pointerType === "touch" && !selection.includes(id)) {
      setSelection([id]);
      setGlisse({ mode: "pan", depart: { x: e.clientX, y: e.clientY }, vue });
      return;
    }
    // Ctrl (ou Cmd, ou Maj) : ajouter ou retirer de la sélection, comme dans Windows
    const ajout = e.shiftKey || e.ctrlKey || e.metaKey;
    // Ctrl + glisser qui part d'un bâtiment (ou d'une zone) trace une boîte : on veut choisir les véhicules dedans, pas le bâtiment
    if (id && ajout && objets.find((o) => o.id === id)?.type !== "vehicule") {
      setGlisse({ mode: "boite", depart: p, fin: p, surId: id }); return;
    }
    if (id) {
      let sel = selection;
      if (ajout) sel = selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id];
      else if (!selection.includes(id)) sel = [id];
      setSelection(sel);
      if (peutModifier && !ajout) {
        const origines = new Map(objets.filter((o) => sel.includes(o.id)).map((o) => [o.id, { x: o.x, y: o.y }]));
        setGlisse({ mode: "deplacer", depart: p, origines, bouge: false });
      }
      return;
    }
    if (ajout) { setGlisse({ mode: "boite", depart: p, fin: p }); return; }
    setSelection([]);
    setGlisse({ mode: "pan", depart: { x: e.clientX, y: e.clientY }, vue });
  };
  const surMouvement = (e: React.PointerEvent) => {
    if (pointeurs.current.has(e.pointerId)) pointeurs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (glisse?.mode === "pince") {
      if (pointeurs.current.size < 2) return;
      const [a, b] = [...pointeurs.current.values()];
      const r = svgRef.current!.getBoundingClientRect();
      const d = Math.hypot(b.x - a.x, b.y - a.y), c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const v = glisse.vue, z = Math.min(60, Math.max(0.2, v.z * d / glisse.d0));
      // Le point du plan qui était sous les doigts reste sous les doigts
      const wx = (glisse.c0.x - r.left - v.px) / v.z, wy = (glisse.c0.y - r.top - v.py) / v.z;
      setVue({ z, px: c.x - r.left - wx * z, py: c.y - r.top - wy * z });
      return;
    }
    const p = versPieds(e);
    setCurseur(p);
    if (!glisse) {
      // Survol avec un outil de dessin : on montre d'avance sur quoi le point va s'enligner
      setGuides(outil !== "choisir" && peutModifier ? caserPoint(p).guides : SANS_GUIDE);
      return;
    }
    if (glisse.mode === "pan") {
      setVue({ ...glisse.vue, px: glisse.vue.px + e.clientX - glisse.depart.x, py: glisse.vue.py + e.clientY - glisse.depart.y });
    } else if (glisse.mode === "deplacer") {
      const dx = p.x - glisse.depart.x, dy = p.y - glisse.depart.y;
      if (!glisse.bouge && Math.hypot(dx, dy) * vue.z < (e.pointerType === "touch" ? 8 : 3)) return;
      if (!glisse.bouge) { passe.current.push(objets); futur.current = []; setGlisse({ ...glisse, bouge: true }); }
      // L'objet sous la souris sert de référence pour l'aimantation
      const [refId, ref] = [...glisse.origines.entries()][0];
      const refObj = objets.find((o) => o.id === refId)!;
      let nx = caler(ref.x + dx), ny = caler(ref.y + dy);
      if (glisse.origines.size === 1) {
        const a = aimanter({ ...refObj, x: nx, y: ny }, objets.filter((o) => o.id !== refId));
        nx = a.x; ny = a.y; setGuides(a.guides);
      }
      const ddx = nx - ref.x, ddy = ny - ref.y;
      setObjets((os) => os.map((o) => { const or = glisse.origines.get(o.id); return or ? { ...o, x: arrondi(or.x + ddx), y: arrondi(or.y + ddy) } : o; }));
      setModifie(true);
    } else if (glisse.mode === "poignee") {
      const o = glisse.origine; const q = caserPoint(p, o.id); setGuides(q.guides);
      const x0 = glisse.coin === 0 || glisse.coin === 3 ? q.x : o.x;
      const x1 = glisse.coin === 1 || glisse.coin === 2 ? q.x : o.x + o.l;
      const y0 = glisse.coin === 0 || glisse.coin === 1 ? q.y : o.y;
      const y1 = glisse.coin === 2 || glisse.coin === 3 ? q.y : o.y + o.w;
      setObjets((os) => os.map((x) => x.id === o.id ? { ...x, x: arrondi(Math.min(x0, x1)), y: arrondi(Math.min(y0, y1)), l: arrondi(Math.max(0.5, Math.abs(x1 - x0))), w: arrondi(Math.max(0.5, Math.abs(y1 - y0))) } : x));
      setModifie(true);
    } else if (glisse.mode === "dessin") {
      const q = caserPoint(p); setGuides(q.guides);
      setGlisse({ ...glisse, fin: { x: q.x, y: q.y } });
    } else if (glisse.mode === "boite") {
      setGlisse({ ...glisse, fin: p });
    }
  };
  const surRelache = (e: React.PointerEvent) => {
    pointeurs.current.delete(e.pointerId);
    if (glisse?.mode === "pince") { if (pointeurs.current.size < 2) setGlisse(null); return; }
    if (glisse?.mode === "dessin") {
      // Position finale prise au relâchement (un glissé rapide peut sauter des mouvements)
      const p = versPieds(e);
      const a = glisse.depart, { x: bx, y: by } = caserPoint(p), b = { x: bx, y: by };
      let l = Math.abs(b.x - a.x), w = Math.abs(b.y - a.y);
      let x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      const type = outil as "batiment" | "vehicule" | "interdit" | "plafond" | "secteur";
      if (l < 1 || w < 1) { // simple clic : taille par défaut
        [l, w] = type === "vehicule" ? [VEHICULE_DEFAUT.l, VEHICULE_DEFAUT.w] : type === "batiment" ? [40, 100] : [10, 10];
        x = a.x; y = a.y;
      }
      const n = objets.filter((o) => o.type === type).length + 1;
      const o: Objet =
        type === "vehicule" ? { id: uid(), type, nom: `Véhicule ${n}`, x, y, l, w, h: VEHICULE_DEFAUT.h }
        : type === "batiment" ? { id: uid(), type, nom: `Bâtiment ${n}`, x, y, l, w, h: 14, faite: 20 }
        : type === "interdit" ? { id: uid(), type, nom: `Zone interdite ${n}`, x, y, l, w, h: 0 }
        : type === "secteur" ? { id: uid(), type, nom: `Secteur ${n}`, x, y, l, w, h: 0, sens: l >= w ? "x" : "y", fond: "debut" }
        : { id: uid(), type, nom: `Plafond bas ${n}`, x, y, l, w, h: 10 };
      changer((os) => [...os, o]); setSelection([o.id]); setOutil("choisir");
    } else if (glisse?.mode === "boite") {
      const a = glisse.depart, b = versPieds(e);
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      const surId = glisse.surId;
      if (surId && Math.hypot(x1 - x0, y1 - y0) * vue.z < 4) {
        // Simple Ctrl + clic sur un bâtiment : l'ajouter ou le retirer
        setSelection((sel) => sel.includes(surId) ? sel.filter((s) => s !== surId) : [...sel, surId]);
      } else {
        // La boîte s'ajoute à ce qui était déjà choisi (Ctrl + boîte, puis encore Ctrl + boîte…)
        const dedans = objets.filter((o) => o.x >= x0 && o.y >= y0 && o.x + o.l <= x1 && o.y + o.w <= y1).map((o) => o.id);
        setSelection((sel) => [...new Set([...sel, ...dedans])]);
      }
    }
    setGlisse(null); setGuides(SANS_GUIDE);
  };

  // ---------- Rendu 2D ----------
  const z = vue.z;
  const t = (px: number) => px / z;   // taille écran -> pieds
  const grille = z > 6 ? 1 : z > 1.2 ? 10 : 50;
  const curseurOutil = outil === "choisir" ? (glisse?.mode === "pan" ? "cursor-grabbing" : "cursor-default") : "cursor-crosshair";
  const bouton = (actif = false) => `min-h-[36px] px-2.5 border-2 border-encre font-etiquette font-bold text-[14px] ${actif ? "bg-encre text-creme" : "bg-white hover:bg-kraft"} disabled:opacity-40`;

  const cotes = (o: Objet) => {
    const d = t(16);
    const fs = t(12);
    const lignes = [
      <g key="l"><line x1={o.x} y1={o.y - d} x2={o.x + o.l} y2={o.y - d} /><line x1={o.x} y1={o.y - d - t(4)} x2={o.x} y2={o.y - d + t(4)} /><line x1={o.x + o.l} y1={o.y - d - t(4)} x2={o.x + o.l} y2={o.y - d + t(4)} />
        <text x={o.x + o.l / 2} y={o.y - d - t(4)} fontSize={fs} textAnchor="middle" stroke="none">{piedsPouces(o.l)}</text></g>,
      <g key="w"><line x1={o.x - d} y1={o.y} x2={o.x - d} y2={o.y + o.w} /><line x1={o.x - d - t(4)} y1={o.y} x2={o.x - d + t(4)} y2={o.y} /><line x1={o.x - d - t(4)} y1={o.y + o.w} x2={o.x - d + t(4)} y2={o.y + o.w} />
        <text x={o.x - d - t(5)} y={o.y + o.w / 2} fontSize={fs} textAnchor="end" dominantBaseline="middle" stroke="none">{piedsPouces(o.w)}</text></g>,
    ];
    if (o.type === "vehicule") {
      const b = batimentDe(o, objets);
      if (b) {
        const dist = [
          { v: o.x - b.x, x1: b.x, y1: o.y + o.w / 2, x2: o.x, y2: o.y + o.w / 2 },
          { v: b.x + b.l - o.x - o.l, x1: o.x + o.l, y1: o.y + o.w / 2, x2: b.x + b.l, y2: o.y + o.w / 2 },
          { v: o.y - b.y, x1: o.x + o.l / 2, y1: b.y, x2: o.x + o.l / 2, y2: o.y },
          { v: b.y + b.w - o.y - o.w, x1: o.x + o.l / 2, y1: o.y + o.w, x2: o.x + o.l / 2, y2: b.y + b.w },
        ];
        dist.forEach((q, i) => lignes.push(
          <g key={`d${i}`} stroke="#C8622A" strokeDasharray={`${t(3)} ${t(3)}`}><line x1={q.x1} y1={q.y1} x2={q.x2} y2={q.y2} />
            <text x={(q.x1 + q.x2) / 2 + t(3)} y={(q.y1 + q.y2) / 2 - t(3)} fontSize={fs} fill="#C8622A" stroke="none">{piedsPouces(q.v)}</text></g>,
        ));
      }
    }
    return <g stroke="#8E2A1E" strokeWidth={t(1)} fill="#8E2A1E" pointerEvents="none">{lignes}</g>;
  };

  const vehicules = objets.filter((o) => o.type === "vehicule");
  const batiments = objets.filter((o) => o.type === "batiment");
  const zones = objets.filter((o) => o.type === "interdit" || o.type === "plafond");
  const poteaux = objets.filter((o) => o.type === "poteau");
  const secteurs = objets.filter((o) => o.type === "secteur");
  const pos = positions(objets);
  // FOND et PORTE écrits dans le bâtiment ou le secteur, selon son sens
  const marqueurs = (o: Objet, couleur: string) => {
    const sens = sensDe(o), fin = fondDe(o) === "fin";
    if ((sens === "x" ? o.l : o.w) * z < 120 || (sens === "x" ? o.w : o.l) * z < 60) return null;   // assez zoomé seulement
    const fs = t(10), m = t(4);
    const deb = sens === "x" ? { x: o.x + m, y: o.y + o.w / 2, a: "start" } : { x: o.x + o.l / 2, y: o.y + m + fs, a: "middle" };
    const fi = sens === "x" ? { x: o.x + o.l - m, y: o.y + o.w / 2, a: "end" } : { x: o.x + o.l / 2, y: o.y + o.w - m, a: "middle" };
    const [f, p] = fin ? [fi, deb] : [deb, fi];
    const fleche = sens === "x" ? (fin ? "◂" : "▸") : (fin ? "▴" : "▾");
    return (
      <g pointerEvents="none" fontSize={fs} fontWeight={800} fill={couleur} fillOpacity={0.75} dominantBaseline="middle">
        <text x={f.x} y={f.y} textAnchor={f.a as "start"}>FOND {fleche}</text>
        <text x={p.x} y={p.y} textAnchor={p.a as "start"}>{fleche} PORTE</text>
      </g>
    );
  };
  const nbProblemes = problemes.size;

  return (
    <div className="grid gap-4 2xl:grid-cols-[1fr_320px]">
      <div className="min-w-0">
        {tableManquante && <p className="mb-3 border-2 border-encre bg-moutarde px-3 py-2 text-[14px]">La table du plan n’existe pas encore dans Supabase (migration 0011). Le plan est gardé dans ce navigateur seulement.</p>}
        <BandeauVerrou etat={verrou.etat} droit={droitModifier} peutForcer={peutForcer} modifie={modifie}
          prendre={async (forcer) => { const ok = await verrou.assurer(forcer); if (!ok && forcer) setMessage({ ok: false, texte: "Impossible de prendre la main." }); }} />
        {brouillon && (
          <p className="mb-3 flex flex-wrap items-center gap-3 border-2 border-encre bg-[#FFF3D1] px-3 py-2 text-[14px]">
            Un brouillon non enregistré existe dans ce navigateur.
            <button type="button" className={bouton()} onClick={() => { changer(brouillon.objets); setBrouillon(null); }}>Reprendre le brouillon</button>
            <button type="button" className={bouton()} onClick={() => { localStorage.removeItem(CLE_BROUILLON); setBrouillon(null); }}>L’ignorer</button>
          </p>
        )}

        {/* Barre d'outils */}
        <div className="flex flex-wrap items-center gap-1.5 border-[3px] border-encre bg-[#FBF6EC] p-2">
          <button type="button" className={bouton(outil === "choisir")} onClick={() => setOutil("choisir")} title="Choisir et déplacer (V)">↖ Choisir</button>
          {peutModifier && <button type="button" className={bouton(outil === "batiment")} onClick={() => setOutil("batiment")} title="Dessiner un bâtiment (B)">▭ Bâtiment</button>}
          {peutModifier && <button type="button" className={bouton(outil === "vehicule")} onClick={() => setOutil("vehicule")} title="Ajouter un véhicule (T)">▬ Véhicule</button>}
          {peutModifier && <button type="button" className={bouton(outil === "interdit")} onClick={() => setOutil("interdit")} title="Zone où on ne met pas de véhicule (Z)">⊘ Zone interdite</button>}
          {peutModifier && <button type="button" className={bouton(outil === "plafond")} onClick={() => setOutil("plafond")} title="Zone où le plafond est plus bas (H)">⤓ Plafond bas</button>}
          {peutModifier && <button type="button" className={bouton(outil === "poteau")} onClick={() => setOutil("poteau")} title="Poser des poteaux, un clic chacun (P)">▪ Poteau</button>}
          {peutModifier && <button type="button" className={bouton(outil === "secteur")} onClick={() => setOutil("secteur")} title="Partie d’un bâtiment remplie dans son propre sens (S)">▤ Secteur (sens)</button>}
          <button type="button" className={bouton(outil === "mesure")} onClick={() => { setOutil("mesure"); setMesure([]); }} title="Mesurer (M)">↔ Mesurer</button>
          <span className="mx-1 h-7 w-px bg-encre/30" />
          <button type="button" className={bouton()} onClick={annuler} title="Annuler (Ctrl+Z)">↶</button>
          <button type="button" className={bouton()} onClick={refaire} title="Refaire (Ctrl+Y)">↷</button>
          <span className="mx-1 h-7 w-px bg-encre/30" />
          <button type="button" className={bouton()} onClick={toutVoir} title="Tout voir (F)">Tout voir</button>
          <label className="inline-flex items-center gap-1 text-[14px]">Grille
            <select value={aimant} onChange={(e) => setAimant(Number(e.target.value))} className="border-2 border-encre bg-white min-h-[36px] px-1">
              <option value={0}>libre</option><option value={1 / 12}>1 po</option><option value={0.5}>6 po</option><option value={1}>1 pi</option><option value={5}>5 pi</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1 text-[14px]"><input type="checkbox" checked={aimantObjets} onChange={(e) => setAimantObjets(e.target.checked)} /> Coller aux objets</label>
          <span className="mx-1 h-7 w-px bg-encre/30" />
          <button type="button" className={bouton(voir3d)} onClick={() => setVoir3d((v) => !v)} title="Afficher la vue 3D à côté du plan">3D {voir3d ? "✓" : ""}</button>
          <button type="button" className={bouton()} onClick={() => basculerPleinEcran(true)} title="Le plan seul sur tout l’écran : pratique sur un cellulaire tourné de côté">⛶ Plein écran</button>
          <span className="ml-auto" />
          {peutModifier && <button type="button" className="min-h-[36px] px-3 border-2 border-encre bg-rouge text-creme font-etiquette font-bold uppercase text-[14px] disabled:opacity-50" onClick={enregistrer} disabled={envoi || tableManquante}>{envoi ? "Envoi…" : modifie ? "Enregistrer ●" : "Enregistrer"}</button>}
        </div>
        <section className="mt-2 border-[3px] border-encre bg-[#FBF6EC] px-3 py-2" aria-label="Propriétés" style={{ minHeight: hautProps ? hautProps + 22 : undefined }}>
          <div ref={proprietesRef}>
          {!choisis.length && <p className="text-[14px] text-gris-brun"><b>Propriétés :</b> cliquez un objet dans le plan pour changer son nom, sa position, ses mesures et sa hauteur. Les mesures se tapent comme « 35 », « 35.5 » ou « 35’6 ».</p>}
          {seul && <Proprietes o={seul} modifiable={peutModifier} majObjet={majObjet} problemes={problemes.get(seul.id)} ajouter={(nv) => { changer((os) => [...os, ...nv]); setSelection([seul.id, ...nv.map((x) => x.id)]); }} />}
          {choisis.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-[14px]">
              <p><b>{choisis.length}</b> objets choisis <span className="text-gris-brun">(Ctrl + clic pour en ajouter ou en retirer, Ctrl + glisser une boîte, puis glissez-en un pour déplacer le groupe)</span>.</p>
              {peutModifier && (
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={bouton()} onClick={() => centrer("rangee")} title="Met tous les centres à la même hauteur que le premier choisi">⟷ Enligner en rangée</button>
                  <button type="button" className={bouton()} onClick={() => centrer("colonne")} title="Met tous les centres dans la même colonne que le premier choisi">↕ Enligner en colonne</button>
                  {choisis.length > 2 && <button type="button" className={bouton()} onClick={() => repartir("x")} title="Même distance entre chaque objet, de gauche à droite">Espacer égal ⟷</button>}
                  {choisis.length > 2 && <button type="button" className={bouton()} onClick={() => repartir("y")} title="Même distance entre chaque objet, de haut en bas">Espacer égal ↕</button>}
                  <button type="button" className={bouton()} onClick={() => aligner("gauche")}>Bords à gauche</button>
                  <button type="button" className={bouton()} onClick={() => aligner("haut")}>Bords en haut</button>
                </div>
              )}
            </div>
          )}
          {peutModifier && !!choisis.length && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {seul?.type === "batiment" && <button type="button" className={bouton()} onClick={() => couvrir(seul, "interdit")} title="Crée une zone interdite exactement aux murs du bâtiment">⊘ Interdire tout le bâtiment</button>}
              {seul?.type === "batiment" && <button type="button" className={bouton()} onClick={() => couvrir(seul, "plafond")} title="Crée un plafond bas exactement aux murs du bâtiment">⤓ Plafond bas sur tout</button>}
              {(seul?.type === "interdit" || seul?.type === "plafond") && <button type="button" className={bouton()} onClick={() => remplir(seul)} title="Colle la zone aux 4 murs du bâtiment où elle se trouve">Remplir le bâtiment</button>}
              <button type="button" className={bouton()} onClick={pivoter}>Pivoter 90°</button>
              <button type="button" className={bouton()} onClick={dupliquer}>Dupliquer</button>
              <button type="button" className="min-h-[36px] px-2.5 border-2 border-rouge text-rouge bg-white font-etiquette font-bold text-[14px]" onClick={supprimer}>Effacer</button>
            </div>
          )}
          </div>
        </section>
        {message && <p role="status" className={`mt-2 border-l-4 px-3 py-1.5 text-[14px] ${message.ok ? "border-olive bg-[#EEF1DF]" : "border-rouge bg-[#F7E3DE]"}`}>{message.texte}</p>}

        {/* Zone de dessin */}
        <div ref={travailRef} className={`mt-2 grid gap-2 p-1 transition-colors ${actif ? "bg-rouge" : "bg-transparent"} ${voir3d ? "lg:grid-cols-2" : ""}`}>
        <p className={`${voir3d ? "lg:col-span-2" : ""} px-1 text-[13px] font-etiquette font-bold ${actif ? "text-creme" : "text-gris-brun"}`}>
          {actif ? "Dessin actif : molette = zoom, raccourcis clavier. Cliquez à l’extérieur (ou Échap) pour revenir à la page." : "Cliquez dans le dessin pour travailler dedans. Avant ça, la molette fait défiler la page normalement."}
        </p>
        <div ref={zone2dRef} className={pleinEcran ? "fixed inset-0 z-[70] bg-white overflow-hidden" : "h-[62vh] min-h-[320px] sm:min-h-[420px] border-[3px] border-encre bg-white relative overflow-hidden"}>
          {!pleinEcran && <span className="pointer-events-none absolute right-2 top-2 z-10 bg-white/80 px-1.5 font-etiquette font-bold text-[12px] uppercase">Plan 2D</span>}
          {pleinEcran && <BarresPleinEcran seul={seul} pos={pos} problemes={problemes} modifiable={peutModifier}
            fermer={() => basculerPleinEcran(false)} toutVoir={toutVoir} annuler={annuler} refaire={refaire} pivoter={pivoter}
            deselectionner={() => setSelection([])} basculerFait={(o) => majObjet(o.id, { fait: !o.fait })} />}
            {/* Inactif : un doigt fait défiler la page ; actif : les doigts travaillent dans le plan */}
            <svg ref={svgRef} className={`h-full w-full select-none ${actif || pleinEcran ? "touch-none" : "touch-pan-y"} ${curseurOutil}`}
              onPointerDown={surAppui} onPointerMove={surMouvement} onPointerUp={surRelache} onPointerCancel={surRelache} onPointerLeave={() => setCurseur(null)}
              onDoubleClick={(e) => { const id = (e.target as Element).closest("[data-id]")?.getAttribute("data-id"); const o = objets.find((x) => x.id === id); if (o) zoomerSur(o); }}>
              <defs>
                {/* Hachures : tailles en pieds (utilisées dans le groupe mis à l'échelle), donc divisées par le zoom */}
                <pattern id="hachures-interdit" width={10 / z} height={10 / z} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width={10 / z} height={10 / z} fill="#F4D9D2" fillOpacity={0.7} /><line x1={0} y1={0} x2={0} y2={10 / z} stroke="#B4432F" strokeWidth={3 / z} />
                </pattern>
                <pattern id="hachures-plafond" width={10 / z} height={10 / z} patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                  <rect width={10 / z} height={10 / z} fill="#D6E6EA" fillOpacity={0.7} /><line x1={0} y1={0} x2={0} y2={10 / z} stroke="#6A97A3" strokeWidth={2 / z} />
                </pattern>
                <pattern id="grille" width={grille * z} height={grille * z} patternUnits="userSpaceOnUse" x={vue.px} y={vue.py}>
                  <path d={`M ${grille * z} 0 L 0 0 0 ${grille * z}`} fill="none" stroke="#E8E1D2" strokeWidth={1} />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#grille)" />
              <g transform={`translate(${vue.px} ${vue.py}) scale(${z})`}>
                {batiments.map((o) => {
                  const choisi = selection.includes(o.id);
                  return (
                    <g key={o.id} data-id={o.id}>
                      <rect x={o.x} y={o.y} width={o.l} height={o.w} fill={o.nom === "Aréna" ? "#E4DFD4" : "#F3EAD8"} stroke={choisi ? "#8E2A1E" : "#2A1D14"} strokeWidth={t(choisi ? 3 : 2)} />
                      {o.faite != null && <line x1={o.l >= o.w ? o.x : o.x + o.l / 2} y1={o.l >= o.w ? o.y + o.w / 2 : o.y} x2={o.l >= o.w ? o.x + o.l : o.x + o.l / 2} y2={o.l >= o.w ? o.y + o.w / 2 : o.y + o.w} stroke="#C9BBA0" strokeWidth={t(1)} strokeDasharray={`${t(6)} ${t(4)}`} pointerEvents="none" />}
                    </g>
                  );
                })}
                {batiments.filter((b) => b.nom !== "Aréna" && !secteurs.some((s) => batimentDe(s, objets)?.id === b.id)).map((b) => <g key={`m${b.id}`}>{marqueurs(b, "#8A7A5C")}</g>)}
                {secteurs.map((o) => {
                  const choisi = selection.includes(o.id);
                  return (
                    <g key={o.id} data-id={o.id} className="cursor-move">
                      <title>{o.souple ? `${o.nom} : zone souple, les deux sens` : `${o.nom} : voies ${sensDe(o) === "x" ? "est-ouest" : "nord-sud"}`}</title>
                      <rect x={o.x} y={o.y} width={o.l} height={o.w} fill={o.souple ? "#6A97A3" : "#8A9A4B"} fillOpacity={o.souple ? 0.12 : 0.08} stroke={choisi ? "#8E2A1E" : o.souple ? "#2F5C68" : "#5E6B2E"} strokeWidth={t(choisi ? 2.5 : 1.5)} strokeDasharray={`${t(10)} ${t(4)} ${t(2)} ${t(4)}`} />
                      {!o.souple && marqueurs(o, "#5E6B2E")}
                      {o.w * z > 30 && <text x={o.x + t(4)} y={o.y + t(12)} fontSize={t(11)} fontWeight={700} fill={o.souple ? "#2F5C68" : "#5E6B2E"} pointerEvents="none">{o.souple ? "⇄" : "▤"} {o.nom}{o.souple ? " · les deux sens" : ""}</text>}
                    </g>
                  );
                })}
                {zones.map((o) => {
                  const choisi = selection.includes(o.id), interdit = o.type === "interdit";
                  return (
                    <g key={o.id} data-id={o.id} className="cursor-move">
                      <title>{`${o.nom}${interdit ? " : aucun véhicule ici" : ` : hauteur libre ${piedsPouces(o.h)}`}`}</title>
                      <rect x={o.x} y={o.y} width={o.l} height={o.w} fill={interdit ? "url(#hachures-interdit)" : "url(#hachures-plafond)"}
                        stroke={choisi ? "#8E2A1E" : interdit ? "#B4432F" : "#2F5C68"} strokeWidth={t(choisi ? 2.5 : 1.5)} strokeDasharray={`${t(6)} ${t(3)}`} />
                      {o.w * z > 14 && <text x={o.x + t(4)} y={o.y + t(13)} fontSize={t(11)} fontWeight={700} fill={interdit ? "#8E2A1E" : "#2F5C68"} pointerEvents="none">{interdit ? "⊘ interdit" : `⤓ ${piedsPouces(o.h)}`}</text>}
                    </g>
                  );
                })}
                {poteaux.map((o) => {
                  const choisi = selection.includes(o.id);
                  const m = Math.max(0, t(6) - o.l) / 2;   // reste visible et cliquable de loin
                  return (
                    <g key={o.id} data-id={o.id} className="cursor-move">
                      <title>{`${o.nom} · ${piedsPouces(o.l)} × ${piedsPouces(o.w)}`}</title>
                      <rect x={o.x - m} y={o.y - m} width={o.l + 2 * m} height={o.w + 2 * m} fill="#1E140D" stroke={choisi ? "#D9A441" : "none"} strokeWidth={t(2)} />
                    </g>
                  );
                })}
                {vehicules.map((o) => {
                  const choisi = selection.includes(o.id), pb = problemes.has(o.id), bouge = bouges.has(o.id);
                  const fond = pb ? "#E9B8AC" : o.fait ? "#8DB39C" : o.paye === false ? "#F6E3B0" : "#B9D3DA";
                  const p = pos.get(o.id);
                  return (
                    <g key={o.id} data-id={o.id} className="cursor-move">
                      <title>{`${o.nom}${o.note ? ` (${o.note})` : ""} · ${piedsPouces(o.l)} × ${piedsPouces(o.w)} × ${piedsPouces(o.h)}${p ? `\n${p.batiment.nom} · voie ${p.voie} · ${p.rang}e du fond` : ""}${o.fait ? "\n✓ Rentré (ne bouge plus)" : ""}${o.paye === false ? "\nPas encore payé" : ""}${bouge ? "\n↻ Changé de place au dernier calcul" : ""}${pb ? `\n⚠ ${problemes.get(o.id)!.join("\n⚠ ")}` : ""}`}</title>
                      <rect x={o.x} y={o.y} width={o.l} height={o.w} fill={fond} stroke={choisi ? "#8E2A1E" : pb ? "#B4432F" : bouge ? "#C8622A" : o.fait ? "#2F5A3C" : "#2F5C68"} strokeWidth={t(choisi || bouge ? 2.5 : 1.2)} strokeDasharray={o.paye === false ? `${t(4)} ${t(2)}` : undefined} />
                      {o.w * z > 10 && <text x={o.x + o.l / 2} y={o.y + o.w / 2} fontSize={Math.min(o.w * 0.45, t(12))} textAnchor="middle" dominantBaseline="middle" fill="#1E140D" pointerEvents="none">{o.fait ? "✓ " : ""}{o.nom.length * Math.min(o.w * 0.45, t(12)) * 0.55 > o.l ? o.nom.slice(0, Math.max(3, Math.floor(o.l / (Math.min(o.w * 0.45, t(12)) * 0.55)))) + "…" : o.nom}</text>}
                    </g>
                  );
                })}
                {batiments.map((o) => (
                  <g key={`n${o.id}`} pointerEvents="none">
                    <text x={o.x + t(6)} y={o.y + o.w - t(8)} fontSize={t(14)} fontWeight={800} fill="#8E2A1E" stroke="#F3EAD8" strokeWidth={t(3)} paintOrder="stroke">{o.nom}{z > 2 ? ` · h ${piedsPouces(o.h)}` : ""}</text>
                  </g>
                ))}
                {choisis.map((o) => <g key={`c${o.id}`}>{cotes(o)}</g>)}
                {seul && peutModifier && [[seul.x, seul.y], [seul.x + seul.l, seul.y], [seul.x + seul.l, seul.y + seul.w], [seul.x, seul.y + seul.w]].map(([x, y], i) => (
                  <rect key={i} data-poignee={i} x={x - t(5)} y={y - t(5)} width={t(10)} height={t(10)} fill="#D9A441" stroke="#1E140D" strokeWidth={t(1)} className={i % 2 ? "cursor-nesw-resize" : "cursor-nwse-resize"} />
                ))}
                {glisse?.mode === "dessin" && (
                  <g pointerEvents="none">
                    <rect x={Math.min(glisse.depart.x, glisse.fin.x)} y={Math.min(glisse.depart.y, glisse.fin.y)} width={Math.abs(glisse.fin.x - glisse.depart.x)} height={Math.abs(glisse.fin.y - glisse.depart.y)} fill="#D9A441" fillOpacity={0.3} stroke="#8E2A1E" strokeWidth={t(1.5)} strokeDasharray={`${t(5)} ${t(3)}`} />
                    <text x={Math.max(glisse.depart.x, glisse.fin.x) + t(6)} y={Math.max(glisse.depart.y, glisse.fin.y)} fontSize={t(13)} fill="#8E2A1E">{piedsPouces(Math.abs(glisse.fin.x - glisse.depart.x))} × {piedsPouces(Math.abs(glisse.fin.y - glisse.depart.y))}</text>
                  </g>
                )}
                {(guides.x != null || guides.y != null) && (
                  <g pointerEvents="none" stroke="#C2185B" strokeWidth={t(1)} strokeDasharray={`${t(6)} ${t(4)}`}>
                    {guides.x != null && <line x1={guides.x} y1={-1e5} x2={guides.x} y2={1e5} />}
                    {guides.y != null && <line x1={-1e5} y1={guides.y} x2={1e5} y2={guides.y} />}
                  </g>
                )}
                {outil === "poteau" && peutModifier && curseur && !glisse && (() => {
                  const q = caserPoint(curseur), c = POTEAU_DEFAUT;
                  return <rect x={q.x - c / 2} y={q.y - c / 2} width={c} height={c} fill="#1E140D" fillOpacity={0.35} stroke="#C2185B" strokeWidth={t(1)} pointerEvents="none" />;
                })()}
                {glisse?.mode === "boite" && <rect x={Math.min(glisse.depart.x, glisse.fin.x)} y={Math.min(glisse.depart.y, glisse.fin.y)} width={Math.abs(glisse.fin.x - glisse.depart.x)} height={Math.abs(glisse.fin.y - glisse.depart.y)} fill="#6A97A3" fillOpacity={0.15} stroke="#2F5C68" strokeWidth={t(1)} pointerEvents="none" />}
                {outil === "mesure" && mesure.length > 0 && (() => {
                  const a = mesure[0], b = mesure[1] ?? (curseur ? { x: caler(curseur.x), y: caler(curseur.y) } : a);
                  return (
                    <g pointerEvents="none" stroke="#8E2A1E" strokeWidth={t(2)}>
                      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                      <circle cx={a.x} cy={a.y} r={t(4)} fill="#8E2A1E" /><circle cx={b.x} cy={b.y} r={t(4)} fill="#8E2A1E" />
                      <text x={(a.x + b.x) / 2 + t(8)} y={(a.y + b.y) / 2 - t(8)} fontSize={t(15)} fontWeight={800} fill="#8E2A1E" stroke="#fff" strokeWidth={t(3)} paintOrder="stroke">
                        {piedsPouces(Math.hypot(b.x - a.x, b.y - a.y))}  (↔ {piedsPouces(Math.abs(b.x - a.x))}, ↕ {piedsPouces(Math.abs(b.y - a.y))})
                      </text>
                    </g>
                  );
                })()}
              </g>
            </svg>
        </div>
        {voir3d && !pleinEcran && (
          <div className="h-[62vh] min-h-[320px] sm:min-h-[420px] border-[3px] border-encre bg-white relative overflow-hidden">
            <Vue3D objets={objets} selection={selection} problemes={problemes} actifRef={actifRef} />
          </div>
        )}
        </div>
        {/* Barre d'état */}
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-x-[3px] border-b-[3px] border-encre bg-[#FBF6EC] px-3 py-1.5 text-[13px] font-etiquette">
          <span>{curseur ? `x ${piedsPouces(curseur.x)} · y ${piedsPouces(curseur.y)}` : "—"}</span>
          <span>{batiments.length} bâtiments · {vehicules.length} véhicules</span>
          <span className={nbProblemes ? "font-bold text-rouge" : "text-olive-fonce"}>{nbProblemes ? `⚠ ${nbProblemes} véhicule(s) à corriger` : "✓ Aucun conflit"}</span>
          {majLe && <span className="text-gris-brun">Enregistré le {new Date(majLe).toLocaleString("fr-CA", { dateStyle: "medium", timeStyle: "short" })}</span>}
        </div>
        <details className="mt-2 text-[14px]">
          <summary className="cursor-pointer font-bold">Raccourcis clavier et souris</summary>
          <ul className="mt-1 grid gap-0.5 sm:grid-cols-2">
            <li><b>Glisser le fond</b> : déplacer la vue · <b>molette</b> : zoom</li>
            <li><b>Double-clic</b> sur un objet : zoomer dessus · <b>F</b> : tout voir</li>
            <li><b>Ctrl + clic</b> (ou Maj + clic) : ajouter ou retirer de la sélection · <b>Ctrl + glisser</b> : sélection en boîte, même dans un bâtiment · glisser un objet choisi déplace tout le groupe</li>
            <li><b>Flèches</b> : 1 pi · <b>Maj + flèches</b> : 10 pi · <b>Alt + flèches</b> : 1 po</li>
            <li><b>R</b> : pivoter 90° · <b>Ctrl+D</b> : dupliquer · <b>Suppr</b> : effacer</li>
            <li><b>Ctrl+Z / Ctrl+Y</b> : annuler / refaire · <b>Échap</b> : désélectionner</li>
            <li><b>V</b> choisir · <b>B</b> bâtiment · <b>T</b> véhicule · <b>Z</b> zone interdite · <b>H</b> plafond bas · <b>P</b> poteau · <b>S</b> secteur · <b>M</b> mesurer</li>
            <li>Bâtiment ou véhicule : <b>cliquer-glisser</b> pour dessiner, ou <b>un clic</b> pour la taille par défaut</li>
          </ul>
        </details>
        <ListeParBatiment objets={objets} pos={pos} bouges={bouges} problemes={problemes} modifiable={peutModifier} selection={selection}
          basculer={(id, fait) => changer((os) => os.map((o) => (o.id === id ? { ...o, fait } : o)))}
          voir={(o) => { setSelection([o.id]); zoomerSur(o); svgRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }}
          telecharger={telecharger} />
      </div>

      {/* Panneau de droite */}
      <aside className="grid content-start gap-4 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-1">

        <section className="border-[3px] border-encre bg-[#FBF6EC] p-3">
          <h2 className="font-etiquette font-extrabold text-[18px]">Remplir automatiquement</h2>
          <p className="text-[13px] text-gris-brun mb-2">Voies collées dans le <b>sens</b> de chaque bâtiment ou secteur (pas d’allée), du <b>fond</b> vers la porte. Évite poteaux, zones interdites et plafonds trop bas. Les payés passent avant les pas payés. Les véhicules <b>rentrés</b> (✓) ne bougent jamais. Jamais dans l’aréna.</p>
          {peutModifier && (
            <div className="grid gap-1.5">
              <label className="flex items-center justify-between gap-2 text-[14px]">Jeu par véhicule (mesures incertaines)
                <select value={marge} onChange={(e) => setMarge(Number(e.target.value))} className="border-2 border-encre bg-white min-h-[36px] px-1">
                  <option value={0}>aucun</option><option value={0.5}>6 po</option><option value={1}>1 pi</option><option value={2}>2 pi</option><option value={3}>3 pi</option>
                </select>
              </label>
              <button type="button" className={`${bouton()} w-full`} onClick={() => lancer("ajuster")} title="Garde les places déjà données si possible ; sinon réajuste le moins de bâtiments possible">Ajuster (garder les places)</button>
              <button type="button" className={`${bouton()} w-full`} onClick={() => lancer("tout")} title="Recalcule tout ce qui n’est pas encore rentré">Tout réorganiser</button>
              <fieldset className="mt-1 border-2 border-encre/30 p-2">
                <legend className="px-1 font-etiquette font-bold text-[14px]">Essai avec des véhicules inventés</legend>
                <div className="grid gap-1.5">
                  <button type="button" className={bouton()} onClick={essaiEtape1}>1. Recevoir 170 demandes payées</button>
                  <button type="button" className={bouton()} onClick={essaiEtape2}>2. Les 2 du fond de chaque voie sont rentrés</button>
                  <button type="button" className={bouton()} onClick={essaiEtape3}>3. 8 nouvelles demandes pas payées</button>
                  {objets.some((o) => o.nom.startsWith("ESSAI ")) && <button type="button" className="min-h-[36px] px-2.5 border-2 border-rouge text-rouge bg-white font-etiquette font-bold text-[14px]" onClick={effacerEssai}>Effacer l’essai</button>}
                </div>
                <p className="mt-1 text-[12px] text-gris-brun">Ne pas enregistrer le plan avec les véhicules ESSAI.</p>
              </fieldset>
              <p className="text-[12px] text-gris-brun">Couleurs : <span className="bg-[#B9D3DA] px-1">payé</span> <span className="border border-dashed border-encre bg-[#F6E3B0] px-1">pas payé</span> <span className="bg-[#8DB39C] px-1">✓ rentré</span> <span className="border-2 border-rouille px-1">changé de place</span></p>
            </div>
          )}
          {rapport && (
            <div className="mt-2 text-[13px] grid gap-1">
              <p><b>{rapport.places}/{rapport.total}</b> placés · voies remplies à <b>{rapport.remplissage} %</b></p>
              <p className="text-gris-brun">Avant l’amélioration : {rapport.avant.places} placés. Amélioration : {rapport.ameliorations.casesApres} casés en plus, {rapport.ameliorations.deplacements} déplacés, {rapport.ameliorations.echanges} échangés.</p>
              {!!rapport.trous.length && <p><b>Trous de 15 pi et plus :</b> {rapport.trous.slice(0, 6).map((t) => `${t.batiment} voie ${t.voie} : ${piedsPouces(t.longueur)} long × ${piedsPouces(t.largeur)} large`).join(" · ")}</p>}
              {!!rapport.nonPlaces.length && <p className="text-rouge"><b>Pas de place ({rapport.nonPlaces.length}) :</b> {rapport.nonPlaces.slice(0, 12).map((v) => `${v.nom} (${piedsPouces(v.l)})`).join(", ")}{rapport.nonPlaces.length > 12 ? "…" : ""}. Ils sont à droite du plan.</p>}
              {!!rapport.souples?.length && <p><b>Zones souples :</b> {rapport.souples.join(" · ")}</p>}
              <p className="text-gris-brun">{rapport.parBatiment.map((b) => `${b.nom} : ${b.vehicules}`).join(" · ")}</p>
            </div>
          )}
        </section>

        <section className="border-[3px] border-encre bg-[#FBF6EC] p-3">
          <h2 className="font-etiquette font-extrabold text-[18px]">Demandes à placer</h2>
          <p className="text-[13px] text-gris-brun mb-2">Demandes de remisage approuvées ou payées. « Placer » cherche la première place libre, du fond (ouest) vers l’avant{seul?.type === "batiment" ? `, dans ${seul.nom}` : ""}.</p>
          {!demandesLibres.length && <p className="text-[14px]">Aucune demande en attente de place.</p>}
          {peutModifier && demandesLibres.length > 1 && <button type="button" className={`${bouton()} mb-2 w-full`} onClick={() => placerDemandes(demandesLibres)}>Placer les {demandesLibres.length} (les plus longs d’abord)</button>}
          <ul className="grid gap-1.5 max-h-[300px] overflow-auto">
            {demandesLibres.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 border-2 border-encre/20 bg-white px-2 py-1 text-[14px]">
                <span className="min-w-0"><b className="block truncate">{d.nom}</b><span className="text-gris-brun">{d.type} · {piedsPouces(d.l)}{d.w ? ` × ${piedsPouces(d.w)}` : ""}{d.h ? ` × ${piedsPouces(d.h)}` : ""}</span></span>
                {peutModifier && <button type="button" className={bouton()} onClick={() => placerDemandes([d])}>Placer</button>}
              </li>
            ))}
          </ul>
        </section>

        <section className="border-[3px] border-encre bg-[#FBF6EC] p-3">
          <h2 className="font-etiquette font-extrabold text-[18px] mb-2">Bâtiments</h2>
          {peutModifier && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              <button type="button" className={bouton()} onClick={ajouterGrange} title="Grange de 117 × 40 pi sous la dernière grange G">+ Grange</button>
              <button type="button" className={bouton()} onClick={() => setOutil("batiment")} title="Dessiner un bâtiment de la taille voulue">+ Autre bâtiment</button>
            </div>
          )}
          <ul className="grid gap-1 text-[14px]">
            {/* Aréna et palais d'abord, puis les granges dans l'ordre des numéros (G8 avant G9, G10 après G9) */}
            {[...batiments].sort((a, c) => Number(/^G\d+$/.test(a.nom)) - Number(/^G\d+$/.test(c.nom)) || a.nom.localeCompare(c.nom, "fr", { numeric: true })).map((b) => {
              const dedans = vehicules.filter((v) => batimentDe(v, objets)?.id === b.id);
              const utile = surfaceUtile(b, objets);
              const occ = utile > 0 ? dedans.reduce((s, v) => s + v.l * v.w, 0) / utile : 0;
              return (
                <li key={b.id}>
                  <button type="button" className="flex w-full items-center justify-between gap-2 px-1.5 py-1 text-left hover:bg-kraft" onClick={() => { setSelection([b.id]); zoomerSur(b); }}>
                    <span><b>{b.nom}</b> <span className="text-gris-brun">{piedsPouces(b.l)} × {piedsPouces(b.w)}</span></span>
                    <span className="text-[13px]" title={`${Math.round(utile)} pi² utilisables (zones interdites et poteaux retirés)`}>{utile > 0 ? `${dedans.length} · ${Math.round(occ * 100)} %` : "interdit"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="border-[3px] border-encre bg-[#FBF6EC] p-3">
          <h2 className="font-etiquette font-extrabold text-[18px] mb-2">Fichiers</h2>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={bouton()} onClick={() => telecharger("plan-remisage.dxf", versDxf(objets), "application/dxf")}>Exporter DXF (AutoCAD)</button>
            <button type="button" className={bouton()} onClick={() => telecharger("plan-remisage.json", JSON.stringify({ version: 1, objets }, null, 1), "application/json")}>Copie de sauvegarde</button>
            {peutModifier && <button type="button" className={bouton()} onClick={() => fichierRef.current?.click()}>Importer une copie</button>}
            {peutModifier && <ImportListe objets={objets} marge={marge} bouton={bouton} appliquer={(os, texte, ok) => { changer(os); setSelection([]); setRapport(null); setBouges(new Set()); setMessage({ ok, texte }); }} />}
            {peutModifier && <button type="button" className={bouton()} onClick={() => { if (confirm("Revenir aux bâtiments de départ? Les véhicules placés seront retirés.")) { changer(PLAN_DEPART.objets); setSelection([]); } }}>Repartir du croquis</button>}
            <input ref={fichierRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importer(f); e.target.value = ""; }} />
          </div>
        </section>
      </aside>
    </div>
  );
}

/** Champs des propriétés d'un objet : chaque mesure se tape au clavier (Entrée ou quitter le champ pour appliquer). */
function Proprietes({ o, modifiable, majObjet, problemes, ajouter }: { o: Objet; modifiable: boolean; majObjet: (id: string, c: Partial<Objet>) => void; problemes?: string[]; ajouter: (os: Objet[]) => void }) {
  const champ = "w-full min-h-[36px] border-2 border-encre bg-white px-2 text-[15px]";
  const etiq = "block font-etiquette font-bold uppercase text-[12px] text-gris-brun";
  return (
    <div className="flex flex-wrap items-end gap-2">
      <span className="self-center border-2 border-encre bg-kraft px-1.5 py-0.5 font-etiquette font-bold uppercase text-[12px]">{NOMS_TYPES[o.type]}</span>
      <label className="w-[190px]"><span className={etiq}>Nom</span>
        <input key={`${o.id}-nom-${o.nom}`} defaultValue={o.nom} disabled={!modifiable} className={champ}
          onBlur={(e) => e.target.value.trim() && e.target.value !== o.nom && majObjet(o.id, { nom: e.target.value.trim() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
      </label>
      <div className="contents">
        <Mesure key={`${o.id}-1008-${o.x}`} etiquette="X (ouest → est)" valeur={o.x} modifiable={modifiable} surChange={(v) => v != null && majObjet(o.id, { x: v })} />
        <Mesure key={`${o.id}-3389-${o.y}`} etiquette="Y (nord → sud)" valeur={o.y} modifiable={modifiable} surChange={(v) => v != null && majObjet(o.id, { y: v })} />
        <Mesure key={`${o.id}-8266-${o.l}`} etiquette="Longueur" valeur={o.l} min={0.5} modifiable={modifiable} surChange={(v) => v != null && majObjet(o.id, { l: v })} />
        <Mesure key={`${o.id}-212-${o.w}`} etiquette="Largeur" valeur={o.w} min={0.5} modifiable={modifiable} surChange={(v) => v != null && majObjet(o.id, { w: v })} />
        {(o.type === "batiment" || o.type === "vehicule" || o.type === "plafond") && <Mesure key={`${o.id}-5002-${o.h}`} etiquette={o.type === "vehicule" ? "Hauteur" : "Hauteur libre"} valeur={o.h} min={0.5} modifiable={modifiable} surChange={(v) => v != null && majObjet(o.id, { h: v })} />}
        {o.type === "batiment" && <Mesure key={`${o.id}-9340-${o.faite ?? null}`} etiquette="Faîte (vide = plat)" valeur={o.faite ?? null} min={0} modifiable={modifiable} vide surChange={(v) => majObjet(o.id, { faite: v })} />}
      </div>
      {(o.type === "batiment" || o.type === "secteur") && (
        <>
          <label className="w-[150px]"><span className={etiq}>Sens des voies</span>
            <select value={o.souple ? "souple" : sensDe(o)} disabled={!modifiable} className={champ}
              onChange={(e) => majObjet(o.id, e.target.value === "souple" ? { souple: true } : { souple: false, sens: e.target.value as "x" | "y" })}>
              <option value="x">⟷ est-ouest</option><option value="y">↕ nord-sud</option>
              {o.type === "secteur" && <option value="souple">⇄ les deux (zone souple)</option>}
            </select>
          </label>
          {!o.souple && <label className="w-[150px]"><span className={etiq}>Fond (porte en face)</span>
            <select value={fondDe(o)} disabled={!modifiable} onChange={(e) => majObjet(o.id, { fond: e.target.value as "debut" | "fin" })} className={champ}>
              {sensDe(o) === "x" ? <><option value="debut">à l’ouest</option><option value="fin">à l’est</option></> : <><option value="debut">au nord</option><option value="fin">au sud</option></>}
            </select>
          </label>}
        </>
      )}
      {o.type === "secteur" && o.souple && <p className="basis-full text-[13px] text-gris-brun"><b>Zone souple :</b> pas de sens imposé. Le calcul essaie des voies est-ouest, nord-sud, avec le reste du bâtiment, ou en prolongement d’un secteur qui la touche (ses voies continuent dedans, un véhicule peut dépasser dessus), et garde ce qui place le plus de véhicules.</p>}
      {o.type === "secteur" && !o.souple && <p className="basis-full text-[13px] text-gris-brun">Un bâtiment qui a des secteurs est rempli secteur par secteur, chacun dans son sens. Ce qui n’est dans aucun secteur est rempli ensuite dans le sens du bâtiment, en contournant les secteurs.</p>}
      {o.type === "vehicule" && (
        <div className="flex flex-wrap items-center gap-3 self-center text-[14px]">
          <label className="inline-flex items-center gap-1"><input type="checkbox" checked={!!o.fait} disabled={!modifiable} onChange={(e) => majObjet(o.id, { fait: e.target.checked })} /> Rentré (ne bouge plus)</label>
          <label className="inline-flex items-center gap-1"><input type="checkbox" checked={o.paye !== false} disabled={!modifiable} onChange={(e) => majObjet(o.id, { paye: e.target.checked })} /> Payé</label>
        </div>
      )}
      {o.type === "interdit" && <p className="basis-full text-[13px] text-gris-brun">Aucun véhicule ne peut être placé ici (allée, porte, panneau électrique…).</p>}
      {o.type === "plafond" && <p className="basis-full text-[13px] text-gris-brun">Seuls les véhicules plus bas que cette hauteur (moins ½ po) peuvent aller dessous.</p>}
      {o.type === "poteau" && modifiable && <Repeter o={o} ajouter={ajouter} />}
      {o.note && <p className="basis-full text-[13px] text-gris-brun">{o.note}</p>}
      {problemes?.length ? <ul className="basis-full border-l-4 border-rouge bg-[#F7E3DE] px-2 py-1 text-[13px]">{problemes.map((p) => <li key={p}>⚠ {p}</li>)}</ul> : o.type === "vehicule" ? <p className="self-center text-[13px] text-olive-fonce">✓ Dégagements respectés</p> : null}
    </div>
  );
}

function Mesure({ etiquette, valeur, surChange, modifiable, min, vide }: { etiquette: string; valeur: number | null; surChange: (v: number | null) => void; modifiable: boolean; min?: number; vide?: boolean }) {
  const [texte, setTexte] = useState(valeur == null ? "" : piedsPouces(valeur));
  const [erreur, setErreur] = useState(false);
  const appliquer = () => {
    if (vide && !texte.trim()) { if (valeur != null) surChange(null); return; }
    const v = lirePieds(texte);
    if (v == null || (min != null && v < min)) { setErreur(true); return; }
    setErreur(false);
    if (Math.abs(v - (valeur ?? NaN)) > 1e-6 || valeur == null) surChange(Math.round(v * 1000) / 1000);
  };
  return (
    <label className="w-[118px]">
      <span className="block font-etiquette font-bold uppercase text-[12px] text-gris-brun truncate">{etiquette}</span>
      <input value={texte} disabled={!modifiable} onChange={(e) => setTexte(e.target.value)} onBlur={appliquer}
        onKeyDown={(e) => { if (e.key === "Enter") appliquer(); if (e.key === "Escape") setTexte(valeur == null ? "" : piedsPouces(valeur)); }}
        aria-invalid={erreur} className={`w-full min-h-[36px] border-2 bg-white px-2 text-[15px] ${erreur ? "border-rouge" : "border-encre"}`} />
    </label>
  );
}

/** Répète un poteau à intervalle régulier (une rangée de poteaux en un clic). */
function Repeter({ o, ajouter }: { o: Objet; ajouter: (os: Objet[]) => void }) {
  const [n, setN] = useState("3");
  const [pas, setPas] = useState("20");
  const [sens, setSens] = useState<"est" | "sud">("est");
  const champ = "w-full min-h-[36px] border-2 border-encre bg-white px-2 text-[15px]";
  const etiq = "block font-etiquette font-bold uppercase text-[12px] text-gris-brun";
  const faire = () => {
    const nb = Math.min(50, Math.max(1, Math.floor(Number(n) || 0)));
    const d = lirePieds(pas);
    if (!d || d <= 0) return;
    const base = o.nom.replace(/\s*\d+$/, "");
    ajouter(Array.from({ length: nb }, (_, i) => ({
      ...o, id: Math.random().toString(36).slice(2, 10), nom: `${base} ${i + 2}`,
      x: Math.round((o.x + (sens === "est" ? d * (i + 1) : 0)) * 1000) / 1000,
      y: Math.round((o.y + (sens === "sud" ? d * (i + 1) : 0)) * 1000) / 1000,
    })));
  };
  return (
    <fieldset className="basis-full sm:basis-auto border-2 border-encre/30 p-2">
      <legend className="px-1 font-etiquette font-bold text-[14px]">Répéter ce poteau</legend>
      <div className="grid grid-cols-3 gap-2">
        <label><span className={etiq}>Copies</span><input value={n} onChange={(e) => setN(e.target.value)} inputMode="numeric" className={champ} /></label>
        <label><span className={etiq}>Aux (pi)</span><input value={pas} onChange={(e) => setPas(e.target.value)} className={champ} /></label>
        <label><span className={etiq}>Vers</span>
          <select value={sens} onChange={(e) => setSens(e.target.value as "est" | "sud")} className={champ}><option value="est">l’est</option><option value="sud">le sud</option></select>
        </label>
      </div>
      <button type="button" onClick={faire} className="mt-2 w-full min-h-[36px] border-2 border-encre bg-white font-etiquette font-bold text-[14px] hover:bg-kraft">Créer les copies</button>
    </fieldset>
  );
}

/** Liste à suivre sur le terrain : bâtiment par bâtiment, voie par voie, du fond vers la porte. Cocher = rentré (barré). */
function ListeParBatiment({ objets, pos, bouges, problemes, modifiable, selection, basculer, voir, telecharger }: {
  objets: Objet[]; pos: Map<string, Position>; bouges: Set<string>; problemes: Map<string, string[]>; modifiable: boolean; selection: string[];
  basculer: (id: string, fait: boolean) => void; voir: (o: Objet) => void; telecharger: (nom: string, contenu: string, type: string) => void;
}) {
  const vehicules = objets.filter((o) => o.type === "vehicule");
  if (!vehicules.length) return null;
  const batiments = objets.filter((o) => o.type === "batiment" && vehicules.some((v) => pos.get(v.id)?.batiment.id === o.id))
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr", { numeric: true }));
  const dehors = vehicules.filter((v) => !pos.has(v.id));
  const lignes = (b: Objet) => vehicules.filter((v) => pos.get(v.id)?.batiment.id === b.id).sort((a, c) => {
    const p = pos.get(a.id)!, q = pos.get(c.id)!;
    return p.aire.nom.localeCompare(q.aire.nom) || p.voie - q.voie || p.rang - q.rang;
  });
  const csv = () => {
    const echap = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rangées = [["Bâtiment", "Secteur", "Voie", "Rang (1 = fond)", "Véhicule", "Longueur", "Largeur", "Hauteur", "Payé", "Rentré", "Note"]];
    for (const b of batiments) for (const v of lignes(b)) {
      const p = pos.get(v.id)!;
      rangées.push([b.nom, p.aire.id === b.id ? "" : p.aire.nom, String(p.voie), String(p.rang), v.nom, piedsPouces(Math.max(v.l, v.w)), piedsPouces(Math.min(v.l, v.w)), piedsPouces(v.h), v.paye === false ? "non" : "oui", v.fait ? "oui" : "", v.note ?? ""]);
    }
    for (const v of dehors) rangées.push(["SANS PLACE", "", "", "", v.nom, piedsPouces(Math.max(v.l, v.w)), piedsPouces(Math.min(v.l, v.w)), piedsPouces(v.h), v.paye === false ? "non" : "oui", "", v.note ?? ""]);
    telecharger("liste-remisage.csv", "\uFEFF" + rangées.map((r) => r.map(echap).join(";")).join("\r\n"), "text/csv");
  };
  const faits = vehicules.filter((v) => v.fait).length;
  return (
    <section className="mt-4 border-[3px] border-encre bg-[#FBF6EC] p-3" aria-label="Liste par bâtiment">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-etiquette font-extrabold text-[20px]">Liste par bâtiment</h2>
        <p className="text-[14px]"><b>{faits}</b> rentrés sur <b>{vehicules.length}</b> · cochez quand le véhicule est à sa place pour vrai : la ligne est barrée et le calcul ne le bougera plus.</p>
        <button type="button" onClick={csv} className="min-h-[36px] px-2.5 border-2 border-encre bg-white font-etiquette font-bold text-[14px] hover:bg-kraft">Télécharger pour Excel</button>
      </div>
      <div className="mt-2 grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {batiments.map((b) => {
          const ls = lignes(b);
          const n = ls.filter((v) => v.fait).length;
          return (
            <details key={b.id} open className="border-2 border-encre bg-white">
              <summary className="cursor-pointer bg-kraft px-2 py-1 font-etiquette font-bold text-[15px]">
                {b.nom} · {ls.length} véhicule(s) · {surfaceUtile(b, objets) > 0 ? Math.round(ls.reduce((t, v) => t + v.l * v.w, 0) / surfaceUtile(b, objets) * 100) : 0} % rempli · {n} rentré(s) · voies {sensDe(b) === "x" ? "⟷" : "↕"}, fond {sensDe(b) === "x" ? (fondDe(b) === "fin" ? "à l’est" : "à l’ouest") : (fondDe(b) === "fin" ? "au sud" : "au nord")}
              </summary>
              <table className="w-full text-[13px]">
                <thead><tr className="text-left font-etiquette uppercase text-[11px] text-gris-brun"><th className="px-1.5">✓</th><th className="px-1">Voie</th><th className="px-1">Rang</th><th className="px-1">Véhicule</th><th className="px-1">Long.</th><th className="px-1"></th></tr></thead>
                <tbody>
                  {ls.map((v, i) => {
                    const p = pos.get(v.id)!;
                    const nouvelleVoie = i === 0 || pos.get(ls[i - 1].id)!.voie !== p.voie || pos.get(ls[i - 1].id)!.aire.id !== p.aire.id;
                    return (
                      <tr key={v.id} data-ligne={v.id} className={`${nouvelleVoie ? "border-t-2 border-encre/20" : ""} ${v.fait ? "text-gris-brun line-through" : ""} ${selection.includes(v.id) ? "bg-moutarde/60 outline outline-2 -outline-offset-2 outline-rouge" : bouges.has(v.id) ? "bg-[#FBE3D3]" : ""}`}>
                        <td className="px-1.5"><input type="checkbox" checked={!!v.fait} disabled={!modifiable} onChange={(e) => basculer(v.id, e.target.checked)} aria-label={`${v.nom} rentré`} /></td>
                        <td className="px-1">{p.aire.id === b.id ? "" : `${p.aire.nom} · `}{p.voie}</td>
                        <td className="px-1">{p.rang}{p.rang === 1 ? " (fond)" : ""}</td>
                        <td className="px-1"><button type="button" onClick={() => voir(v)} className="text-left underline decoration-dotted hover:text-rouge">{v.nom}</button></td>
                        <td className="px-1 whitespace-nowrap">{piedsPouces(Math.max(v.l, v.w))}</td>
                        <td className="px-1 whitespace-nowrap no-underline">{v.paye === false && <span className="border border-dashed border-encre bg-[#F6E3B0] px-1 text-[11px]">pas payé</span>} {bouges.has(v.id) && <span className="text-[11px] text-rouille font-bold">↻ déplacé</span>} {problemes.has(v.id) && <span className="text-[11px] text-rouge font-bold">⚠</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </details>
          );
        })}
        {!!dehors.length && (
          <div className="border-2 border-rouge bg-white p-2 text-[13px]">
            <b className="text-rouge">Sans place ({dehors.length})</b>
            <ul className="mt-1">{dehors.map((v) => <li key={v.id}>{v.nom} · {piedsPouces(Math.max(v.l, v.w))}{v.paye === false ? " · pas payé" : ""}</li>)}</ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** Gros boutons par-dessus le plan en plein écran (cellulaire) : quitter, cadrer, annuler ; véhicule choisi : rentré, pivoter. */
function BarresPleinEcran({ seul, pos, problemes, modifiable, fermer, toutVoir, annuler, refaire, pivoter, deselectionner, basculerFait }: {
  seul: Objet | null; pos: Map<string, Position>; problemes: Map<string, string[]>; modifiable: boolean;
  fermer: () => void; toutVoir: () => void; annuler: () => void; refaire: () => void; pivoter: () => void;
  deselectionner: () => void; basculerFait: (o: Objet) => void;
}) {
  const gros = "min-h-[44px] min-w-[44px] px-3 border-2 border-encre font-etiquette font-bold text-[15px] shadow-[2px_2px_0_#1E140D] active:translate-y-px";
  const p = seul ? pos.get(seul.id) : undefined;
  const pb = seul ? problemes.get(seul.id) : undefined;
  return (
    <>
      <div className="absolute left-2 top-2 z-10 flex flex-wrap gap-1.5">
        <button type="button" className={`${gros} bg-encre text-creme`} onClick={fermer}>✕ Quitter</button>
        <button type="button" className={`${gros} bg-white`} onClick={toutVoir}>Tout voir</button>
        {modifiable && <button type="button" className={`${gros} bg-white`} onClick={annuler} aria-label="Annuler">↶</button>}
        {modifiable && <button type="button" className={`${gros} bg-white`} onClick={refaire} aria-label="Refaire">↷</button>}
      </div>
      {!seul && <p className="pointer-events-none absolute bottom-2 left-2 right-2 z-10 bg-white/90 px-2 py-1 text-center text-[13px]">2 doigts : zoomer · 1 doigt : se déplacer · toucher un véhicule pour le choisir, puis le glisser pour le bouger</p>}
      {seul && (
        <div className="absolute bottom-2 left-2 right-2 z-10 flex flex-wrap items-center gap-1.5 border-2 border-encre bg-[#FBF6EC]/95 p-1.5">
          <p className="mr-auto min-w-0 px-1 text-[14px] leading-tight">
            <b className="block truncate">{seul.fait ? "✓ " : ""}{seul.nom}</b>
            <span className="text-gris-brun">{p ? `${p.batiment.nom} · voie ${p.voie} · ${p.rang}${p.rang === 1 ? "er (fond)" : "e"}` : seul.type === "vehicule" ? "Hors bâtiment" : ""}{pb ? ` · ⚠ ${pb[0]}` : ""}</span>
          </p>
          {modifiable && seul.type === "vehicule" && (
            <button type="button" className={`${gros} ${seul.fait ? "bg-[#8DB39C]" : "bg-white"}`} onClick={() => basculerFait(seul)}>{seul.fait ? "✓ Rentré" : "Marquer rentré"}</button>
          )}
          {modifiable && <button type="button" className={`${gros} bg-white`} onClick={pivoter}>⟲ Pivoter</button>}
          <button type="button" className={`${gros} bg-white`} onClick={deselectionner} aria-label="Fermer">✕</button>
        </div>
      )}
    </>
  );
}

/** Qui modifie le plan en ce moment (verrou, migration 0012). */
function BandeauVerrou({ etat, droit, peutForcer, modifie, prendre }: { etat: EtatVerrou; droit: boolean; peutForcer: boolean; modifie: boolean; prendre: (forcer: boolean) => void }) {
  if (!droit || etat.mode === "sansVerrou" || etat.mode === "inconnu") return null;
  const cadre = "mb-3 flex flex-wrap items-center gap-3 border-2 border-encre px-3 py-2 text-[14px]";
  const btn = "min-h-[36px] px-2.5 border-2 border-encre bg-white font-etiquette font-bold text-[14px] hover:bg-kraft";
  if (etat.mode === "autre") {
    const depuis = etat.depuis ? new Date(etat.depuis).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) : null;
    return (
      <p className={`${cadre} bg-[#F6D6CF]`} role="status">
        <span>🔒 <strong>{etat.parNom ?? "Quelqu’un"}</strong> modifie le plan en ce moment{depuis ? ` (actif à ${depuis})` : ""}. Vous le voyez en <strong>lecture seule</strong>; il se libère après 1 minute sans activité et la page se met à jour toute seule.</span>
        {peutForcer && <button type="button" className={btn} onClick={() => { if (confirm("Prendre la main? L’autre personne ne pourra plus enregistrer ses changements.")) prendre(true); }}>Prendre la main quand même</button>}
      </p>
    );
  }
  if (etat.mode === "libre" && etat.perdu) {
    return (
      <p className={`${cadre} bg-[#FFF3D1]`} role="status">
        <span>Après 1 minute sans activité, vous avez laissé la main sur le plan.{modifie ? " Vos changements non enregistrés sont gardés : cliquez Enregistrer (ou continuez à modifier) pour reprendre la main." : " Elle revient dès que vous modifiez quelque chose."}</span>
      </p>
    );
  }
  if (etat.mode === "moi") return <p className={`${cadre} bg-[#E3EDD5]`} role="status">✎ Vous avez la main sur le plan : les autres le voient en lecture seule. Elle se libère après 1 minute sans activité.</p>;
  return null;
}
