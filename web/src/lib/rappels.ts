// Rappels selon le temps d'attente (migration 0013). Lancé chaque heure par la fonction planifiée Netlify
// (netlify/functions/rappels.mts), qui appelle /api/rappels.
//
// Règles :
//  - Une demande qui attend une action depuis 24 h : avis aux responsables de sa section.
//  - Toujours là après 3 jours : avis aussi aux gestionnaires et au super-admin (ça traîne).
//  - Paiement pas reçu 7 jours après l'approbation : avis aux responsables (relancer le client).
//  - Billetterie : la veille d'une soirée, chaque acheteur reçoit ses billets de nouveau (lib/billetterie.ts).
// Un seul avis par section et par règle à chaque passage (« 3 demandes de remisage attendent… »),
// jamais deux fois pour la même demande, et rien entre 21 h et 7 h (ce qui attend part le matin).
import { envoyerCourriel } from "@/lib/courriel";
import { rappelAttente } from "@/lib/courriel/gabarits";
import { env } from "@/lib/env";
import { pousser, SECTIONS, type Section } from "@/lib/avis";
import { rappelsVeilleBillets } from "@/lib/billetterie";
import { supabaseService } from "@/lib/supabase/serveur";

const H = 3600 * 1000;
export const NUIT = { debut: 21, fin: 7 };   // heures du Québec

type Regle = {
  cle: string;                 // nom unique, gardé dans rappels_envoyes
  section: Section;
  table: "demandes_remisage" | "demandes_kiosque" | "messages";
  statuts?: string[];          // pour les messages : non traités
  depuis: "cree_le" | "maj_le";
  delai: number;               // en millisecondes
  jusqua?: number;             // plus vieux que ça : c'est la règle suivante (l'escalade) qui s'en occupe
  aussiGestionnaires?: boolean;
  quoi: (n: number) => string; // « 2 demandes de remisage attendent votre approbation »
  depuisTexte: string;         // « depuis plus de 24 h »
};

export const REGLES: Regle[] = [
  { cle: "remisage-attente-24h", section: "remisage", table: "demandes_remisage", statuts: ["en_attente"], depuis: "cree_le", delai: 24 * H, jusqua: 72 * H,
    quoi: (n) => `${n} demande${n > 1 ? "s" : ""} à approuver`, depuisTexte: "depuis plus de 24 h" },
  { cle: "remisage-attente-3j", section: "remisage", table: "demandes_remisage", statuts: ["en_attente"], depuis: "cree_le", delai: 72 * H, aussiGestionnaires: true,
    quoi: (n) => `${n} demande${n > 1 ? "s" : ""} toujours pas approuvée${n > 1 ? "s" : ""}`, depuisTexte: "depuis plus de 3 jours" },
  { cle: "remisage-paiement-7j", section: "remisage", table: "demandes_remisage", statuts: ["approuvee"], depuis: "maj_le", delai: 7 * 24 * H,
    quoi: (n) => `${n} dépôt${n > 1 ? "s" : ""} pas encore payé${n > 1 ? "s" : ""} : relancer le client`, depuisTexte: "approuvé il y a plus de 7 jours" },

  { cle: "kiosques-attente-24h", section: "kiosques", table: "demandes_kiosque", statuts: ["en_attente", "entente"], depuis: "cree_le", delai: 24 * H, jusqua: 72 * H,
    quoi: (n) => `${n} demande${n > 1 ? "s" : ""} à traiter`, depuisTexte: "depuis plus de 24 h" },
  { cle: "kiosques-attente-3j", section: "kiosques", table: "demandes_kiosque", statuts: ["en_attente", "entente"], depuis: "cree_le", delai: 72 * H, aussiGestionnaires: true,
    quoi: (n) => `${n} demande${n > 1 ? "s" : ""} toujours pas traitée${n > 1 ? "s" : ""}`, depuisTexte: "depuis plus de 3 jours" },
  { cle: "kiosques-paiement-7j", section: "kiosques", table: "demandes_kiosque", statuts: ["approuvee", "facturee"], depuis: "maj_le", delai: 7 * 24 * H,
    quoi: (n) => `${n} kiosque${n > 1 ? "s" : ""} pas encore payé${n > 1 ? "s" : ""} : relancer le client`, depuisTexte: "approuvé ou facturé il y a plus de 7 jours" },

  { cle: "messages-attente-24h", section: "messages", table: "messages", depuis: "cree_le", delai: 24 * H, jusqua: 72 * H,
    quoi: (n) => `${n} message${n > 1 ? "s" : ""} sans réponse`, depuisTexte: "depuis plus de 24 h" },
  { cle: "messages-attente-3j", section: "messages", table: "messages", depuis: "cree_le", delai: 72 * H, aussiGestionnaires: true,
    quoi: (n) => `${n} message${n > 1 ? "s" : ""} toujours sans réponse`, depuisTexte: "depuis plus de 3 jours" },
];

/** Heure actuelle au Québec (0-23). */
export function heureQuebec(d = new Date()) {
  return Number(new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(d));
}
export const estLaNuit = (d = new Date()) => { const h = heureQuebec(d); return h >= NUIT.debut || h < NUIT.fin; };

type Envoi = { regle: string; section: Section; titre: string; corps: string; depuis: string; noms: string[]; destinataires: string[]; ids: string[] };
export type Bilan = { nuit: boolean; essai: boolean; envois: Envoi[]; billets?: { aEnvoyer: number; envoyes: number } };

/**
 * Cherche ce qui attend trop longtemps et avertit. `essai` : calcule seulement (rien n'est envoyé ni noté).
 */
export async function lancerRappels({ essai = false, maintenant = new Date() } = {}): Promise<Bilan> {
  const nuit = estLaNuit(maintenant);
  if (nuit && !essai) return { nuit, essai, envois: [] };
  const sb = supabaseService();
  const [{ data: profils }, { data: resp }, { data: deja }] = await Promise.all([
    sb.from("profils").select("id, nom, courriel, role"),
    sb.from("responsables_sections").select("section, profil_id"),
    sb.from("rappels_envoyes").select("objet_id, regle"),
  ]);
  const dejaFait = new Set((deja ?? []).map((r) => `${r.objet_id}|${r.regle}`));
  const gestion = (profils ?? []).filter((p) => p.role === "gestionnaire" || p.role === "super_admin").map((p) => p.id as string);

  const envois: Envoi[] = [];
  for (const r of REGLES) {
    const limite = new Date(maintenant.getTime() - r.delai).toISOString();
    let q = sb.from(r.table).select(`id, nom, ${r.depuis}`).lt(r.depuis, limite).order(r.depuis).limit(200);
    q = r.table === "messages" ? q.eq("traite", false) : q.in("statut", r.statuts!);
    if (r.jusqua) q = q.gte(r.depuis, new Date(maintenant.getTime() - r.jusqua).toISOString());
    const { data } = await q;
    const enAttente = ((data ?? []) as unknown as { id: string; nom: string }[]).filter((x) => !dejaFait.has(`${x.id}|${r.cle}`));
    if (!enAttente.length) continue;
    const responsables = (resp ?? []).filter((x) => x.section === r.section).map((x) => x.profil_id as string);
    const destinataires = [...new Set([...responsables, ...(r.aussiGestionnaires ? gestion : [])])];
    const noms = enAttente.map((x) => x.nom);
    const depuis = `${r.depuisTexte.charAt(0).toUpperCase()}${r.depuisTexte.slice(1)}`;
    envois.push({ depuis,
      regle: r.cle, section: r.section, ids: enAttente.map((x) => x.id), noms, destinataires,
      titre: `${SECTIONS[r.section].nom} : ${r.quoi(enAttente.length)}`,
      corps: `${depuis} · ${noms.slice(0, 3).join(", ")}${noms.length > 3 ? ` et ${noms.length - 3} autre(s)` : ""}`,
    });
  }
  // Courriels « vos billets, la veille » aux acheteurs (une erreur ici ne bloque pas les autres rappels)
  const billets = await rappelsVeilleBillets({ essai, maintenant }).catch((e) => { console.error("[rappels] billets :", (e as Error).message); return undefined; });
  if (essai) return { nuit, essai, envois, billets };

  for (const e of envois) {
    await envoyer(e, profils ?? []);
    // Noté seulement après l'envoi : un échec sera retenté au prochain passage
    await sb.from("rappels_envoyes").upsert(e.ids.map((id) => ({ objet_id: id, regle: e.regle })), { onConflict: "objet_id,regle", ignoreDuplicates: true });
  }
  return { nuit, essai, envois, billets };
}

async function envoyer(e: Envoi, profils: { id: string; courriel: string; nom: string }[]) {
  const sb = supabaseService();
  const url = SECTIONS[e.section].page;
  const gabarit = rappelAttente({ titre: e.titre, depuis: e.depuis, noms: e.noms, page: url });
  const courriel = (a: string) => envoyerCourriel({ a, ...gabarit });
  // Personne de responsable (ni gestionnaire pour une escalade) : à l'adresse admin, comme les autres avis
  if (!e.destinataires.length) { await courriel(env.courrielAdmin); return; }
  const { data: abos } = await sb.from("abonnements_push").select("id, profil_id, endpoint, p256dh, auth").in("profil_id", e.destinataires);
  await pousser(abos ?? [], { titre: e.titre, corps: e.corps, url, etiquette: `rappel-${e.regle}` });
  // Courriel de secours pour qui n'a aucun appareil branché
  const avecAppareil = new Set((abos ?? []).map((a) => a.profil_id));
  await Promise.all(profils.filter((p) => e.destinataires.includes(p.id) && !avecAppareil.has(p.id) && p.courriel).map((p) => courriel(p.courriel)));
}
