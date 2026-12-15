// Photos de la programmation : les mêmes règles pour le site et pour l'admin (qui montre d'où vient chaque photo).
// Ordre de priorité pour une activité :
//   1. la photo choisie dans l'admin (champ « photo » de l'événement);
//   2. une règle sur le titre (ci-dessous);
//   3. la photo de sa catégorie.
// Bandeau du jour : la photo choisie dans l'admin pour cette journée, sinon celle de l'activité vedette.
import type { Evenement } from "@/lib/donnees";

// Photo générique de chaque catégorie (dernier recours)
export const PHOTOS_CATEGORIE: Record<string, string> = {
  animaux: "/images/photos/jugement-ayrshire-800.webp",
  tire: "/images/photos/tire-flammes-800.webp",
  spectacles: "/images/photos/spectacle-bras-leves-800.webp",
  famille: "/images/photos/paon-800.webp",
  kiosques: "/images/photos/bbq-poulet-800.webp",
  autres: "/images/photos/tracteur-balles-foin-800.webp",
};

// Photo propre à chaque activité, reconnue par son titre (la photo réglée dans l'admin a priorité,
// la photo de catégorie ne sert qu'en dernier recours). L'ordre compte : le premier motif gagne
// (« La Grand-Messe » est un spectacle, pas la messe du dimanche).
// Photos de l'Expo (page Facebook, ancien site) quand elles existent; sinon photos libres de
// Wikimedia Commons, créditées dans docs/CREDITS-PHOTOS.md. Plusieurs fichiers = une par jour.
export const PHOTOS_ACTIVITE: [RegExp, string[]][] = [
  [/bingo/, ["bingo-soiree"]],
  [/feux d.artifice/, ["feux-artifice"]],
  [/cin[ée]ma/, ["cinema-exterieur"]],
  [/chiens? de berger/, ["chiens-berger"]],
  [/tonte/, ["preparation-genisse"]],
  [/latino/, ["danse-latino"]],
  [/pique-nique/, ["pique-nique-chapiteau"]],
  [/mascotte/, ["mascottes"]],
  [/place de la famille/, ["jeux-gonflables"]],
  [/parcel/, ["parcelles-essai"]],
  [/mini-tracteur/, ["tracteur-pedales"]],
  [/tire de tracteurs/, ["tire-bleu-nuit", "tire-wild-thing", "tire-flammes", "tire-chrome"]],
  [/grand-messe/, ["spectacle-scene"]],
  [/\bmesse\b/, ["chapiteau-public"]],
  [/danse country|dancers/, ["danse-country"]],
  [/bar country/, ["soiree-saloon"]],
  [/social/, ["bbq-saucisses"]],
  [/jeunes [ée]leveurs/, ["holstein-arene"]],
  [/championne/, ["holstein-championne"]],
  [/jugement/, ["holstein-jugement"]],
  [/kiosques/, ["kiosques-interieurs", "kiosques-allee"]],
  [/agri.?culture/, ["agri-culture"]],
  [/grill|bbq/, ["bbq-poulet"]],
  [/beach/, ["spectacle-bras-leves"]],
  [/lex roses/, ["spectacle-chapiteau"]],
  [/that.?s hit/, ["spectacle-foule"]],
  [/hit the road/, ["chapiteau-foule"]],
  [/show|spectacle/, ["spectacle-scene"]],
];

export function photoActivite(e: Pick<Evenement, "titre" | "jour">, taille: 400 | 800): string | null {
  const titre = e.titre.toLowerCase();
  const regle = PHOTOS_ACTIVITE.find(([motif]) => motif.test(titre));
  if (!regle) return null;
  const fichiers = regle[1];
  const fichier = fichiers[new Date(e.jour + "T12:00:00").getDate() % fichiers.length];
  return `/images/photos/${fichier}-${taille}.webp`;
}

export type SourcePhoto = "choisie" | "titre" | "categorie";

/** La photo d'une activité, et d'où elle vient (pour l'aperçu de l'admin). */
export function photoEvenement(e: Pick<Evenement, "titre" | "jour" | "categories" | "photo">): { url: string; source: SourcePhoto } {
  if (e.photo) return { url: e.photo, source: "choisie" };
  const parTitre = photoActivite(e, 800);
  if (parTitre) return { url: parTitre, source: "titre" };
  const cat = e.categories?.[0] ?? "autres";
  return { url: PHOTOS_CATEGORIE[cat] ?? PHOTOS_CATEGORIE.autres, source: "categorie" };
}

// Bandeau du jour : la photo de l'activité vedette de la journée (dans cet ordre de priorité)
const VEDETTES = [/feux d.artifice/, /tire de tracteurs/, /jugement des bovins/, /chiens? de berger/, /bingo/, /danse country/];

/** Le bandeau d'une journée : la photo choisie dans l'admin, sinon celle de l'activité vedette. */
export function photoDuJour(liste: Evenement[], choisie?: string): string {
  if (choisie) return choisie;
  for (const motif of VEDETTES) {
    const e = liste.find((x) => motif.test(x.titre.toLowerCase()));
    if (e) return photoEvenement(e).url;
  }
  for (const e of liste) {
    const p = photoActivite(e, 800) || e.photo;
    if (p) return p;
  }
  return "/images/photos/chapiteau-foule-800.webp";
}

/** Clé du texte (table contenus) qui garde la photo du bandeau d'une journée. */
export const cleBandeau = (jour: string) => `bandeau_programmation_${jour}`;
