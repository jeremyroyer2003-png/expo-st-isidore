// Billetterie (migration 0015) : lecture de l'offre, détail d'une commande, effets du paiement.
// Serveur seulement. Les codes QR et leur signature sont dans lib/billets.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import QRCode from "qrcode";
import { aviser } from "@/lib/avis";
import { codeBillet, numeroBillet } from "@/lib/billets";
import { envoyerCourriel } from "@/lib/courriel";
import * as G from "@/lib/courriel/gabarits";
import { env, supabaseConfigure } from "@/lib/env";
import { argent, dateLongue, heure } from "@/lib/format";
import { lireJeton, signerJeton } from "@/lib/jeton";
import { stripe } from "@/lib/stripe";
import { supabaseService } from "@/lib/supabase/serveur";

export type Seance = { id: string; nom: string; debut: string; places: number | null; ordre: number };
export type Categorie = { id: string; seance_id: string | null; libelle: string; description: string; prix_cents: number; actif: boolean; ordre: number };
export type Billetterie = { id: string; slug: string; nom: string; lieu: string; description: string; ventes_ouvertes: boolean; prefixe: string };
export type Offre = Billetterie & { seances: (Seance & { restantes: number | null })[]; categories: Categorie[] };

/** Offre publique d'une page (ex. « tire-de-tracteurs ») : null si aucune billetterie, ou si la table n'existe pas encore. */
export async function offrePublique(slug: string): Promise<Offre | null> {
  if (!supabaseConfigure()) return null;
  const sb = supabaseService();
  const { data: b, error } = await sb.from("billetteries").select("*").eq("slug", slug).maybeSingle();
  if (error || !b) return null;
  return completerOffre(sb, b as Billetterie);
}

export async function completerOffre(sb: SupabaseClient, b: Billetterie): Promise<Offre> {
  const [{ data: seances }, { data: categories }] = await Promise.all([
    sb.from("seances_billet").select("*").eq("billetterie_id", b.id).order("ordre").order("debut"),
    sb.from("categories_billet").select("*").eq("billetterie_id", b.id).order("ordre"),
  ]);
  const avecPlaces = await Promise.all(((seances ?? []) as Seance[]).map(async (s) => {
    if (s.places == null) return { ...s, restantes: null };
    const { data: prises } = await sb.rpc("places_prises", { p_seance: s.id });
    return { ...s, restantes: Math.max(0, s.places - Number(prises ?? 0)) };
  }));
  return { ...b, seances: avecPlaces, categories: (categories ?? []) as Categorie[] };
}

// ---------- Liens signés ----------
export const cheminBillets = (commandeId: string) => `/billets/${signerJeton("billets", commandeId)}`;
export const lireJetonBillets = (jeton: string) => lireJeton("billets", jeton);
/** Image PNG du QR d'un billet (pour le courriel). */
export const urlQr = (billetId: string) => `${env.urlSite}/api/billets/qr/${signerJeton("qr-billet", billetId)}`;
export const lireJetonQr = (jeton: string) => lireJeton("qr-billet", jeton);

export type BilletDetail = { id: string; numero: string; statut: string; libelle: string; seance: string; seanceId: string | null; code: string };
export type CommandeDetail = {
  id: string; nom: string; courriel: string; telephone: string; montant_cents: number; statut: string; cree_le: string;
  billetterie: Billetterie; billets: BilletDetail[];
};

/** Une commande avec ses billets et leurs codes QR. */
export async function detailCommande(commandeId: string): Promise<CommandeDetail | null> {
  const sb = supabaseService();
  const { data: k } = await sb.from("commandes_billets").select("*, billetteries(*)").eq("id", commandeId).maybeSingle();
  if (!k) return null;
  const b = k.billetteries as Billetterie;
  const { data: billets } = await sb.from("billets").select("id, numero, statut, categories_billet(libelle, seance_id, seances_billet(nom, debut))").eq("commande_id", commandeId).order("numero");
  return {
    id: k.id, nom: k.nom, courriel: k.courriel, telephone: k.telephone, montant_cents: k.montant_cents, statut: k.statut, cree_le: k.cree_le,
    billetterie: b,
    billets: (billets ?? []).map((x) => {
      const c = x.categories_billet as unknown as { libelle: string; seance_id: string | null; seances_billet: { nom: string; debut: string } | null };
      return {
        id: x.id, numero: numeroBillet(b.prefixe, x.numero), statut: x.statut, libelle: c.libelle, seanceId: c.seance_id,
        seance: c.seances_billet ? `${c.seances_billet.nom}, ${heure(c.seances_billet.debut)}` : "Toutes les séances",
        code: codeBillet(x.id, c.seance_id),
      };
    }),
  };
}

/** Lignes de résumé (catégorie × quantité). */
export function resume(d: CommandeDetail): [string, string][] {
  const parCat = new Map<string, number>();
  for (const b of d.billets) { const k = `${b.libelle} · ${b.seance}`; parCat.set(k, (parCat.get(k) ?? 0) + 1); }
  return [["Événement", d.billetterie.nom], ...[...parCat].map(([k, n]): [string, string] => [`${n} ×`, k]), ["Payé", argent(d.montant_cents)]];
}

/** Paiement reçu : billets valides, courriel avec les QR, avis à la section. Remboursé si l'événement s'est rempli entre-temps. */
export async function appliquerPaiementBillets(p: { id: string; objet_id: string; montant_cents: number }, paymentIntent: string | null) {
  const sb = supabaseService();
  const { data: ok, error } = await sb.rpc("confirmer_billets", { p_commande: p.objet_id });
  if (error) throw error;
  const d = await detailCommande(p.objet_id);
  if (!d) return;
  if (!ok) {
    // Payé après l'expiration de la retenue et l'événement est maintenant complet : remboursement complet
    if (paymentIntent) await stripe().refunds.create({ payment_intent: paymentIntent, reason: "duplicate" });
    await sb.from("paiements").update({ statut: "rembourse", rembourse_cents: p.montant_cents }).eq("id", p.id);
    await sb.from("commandes_billets").update({ statut: "remboursee" }).eq("id", d.id);
    await sb.from("billets").update({ statut: "annule" }).eq("commande_id", d.id);
    await aviser("billets", G.paiementRecuAdmin("billets remboursés automatiquement (complet)", [["Client", d.nom], ["Courriel", d.courriel], ["Montant", argent(p.montant_cents)]]),
      { titre: "Billets remboursés (complet)", corps: `${d.nom} : ${argent(p.montant_cents)} remboursé`, url: "/admin/billetterie" });
    return;
  }
  await Promise.all([
    envoyerCourriel({ a: d.courriel, pieces: await piecesQr(d), ...G.billetsConfirmes({
      nom: d.nom, evenement: d.billetterie.nom, montant: d.montant_cents, lignes: resume(d), lien: `${env.urlSite}${cheminBillets(d.id)}`,
      billets: imagesCourriel(d),
    }) }),
    aviser("billets", G.billetsAdmin([["Nom", d.nom], ["Courriel", d.courriel], ["Téléphone", d.telephone], ...resume(d)]),
      { titre: "Billets vendus", corps: `${d.nom} : ${d.billets.length} billet${d.billets.length > 1 ? "s" : ""}, ${argent(d.montant_cents)}`, url: "/admin/billetterie" }),
  ]);
}

export async function recapitulatifBillets(commandeId: string) {
  const d = await detailCommande(commandeId);
  if (!d) return { titre: "Commande introuvable", lignes: [], message: "Appelez le bureau au 418 882-5649." };
  if (d.statut === "remboursee") {
    return { titre: "Paiement remboursé", lignes: [], message: "Le délai pour payer était dépassé et l'événement est maintenant complet. Votre paiement est remboursé au complet." };
  }
  return {
    titre: "Vos billets sont prêts",
    lignes: resume(d),
    message: `Vos billets (un code QR par personne) sont aussi envoyés à ${d.courriel}, en pièces jointes.`,
    avisReseau: true,
    ensuite: ["Maintenant, pendant que vous avez Internet : ouvrez vos billets et enregistrez-les sur votre cellulaire (ou imprimez-les).", "À l'entrée, présentez un code QR par personne au scan.", "La veille, on vous renvoie vos billets par courriel, au cas où."],
    liens: [{ texte: "Ouvrir et enregistrer mes billets", url: cheminBillets(d.id) }],
  };
}

/** Images du courriel (adresse signée vers le PNG du QR) : billets valides seulement. */
const imagesCourriel = (d: CommandeDetail) =>
  d.billets.filter((b) => b.statut === "valide").map((b) => ({ qr: urlQr(b.id), legende: `${b.numero} · ${b.libelle} · ${b.seance}` }));

/** Codes QR en pièces jointes PNG : une fois le courriel reçu, ils s'ouvrent sans Internet. */
async function piecesQr(d: CommandeDetail) {
  return Promise.all(d.billets.filter((b) => b.statut === "valide").map(async (b) => ({
    nom: `Billet ${b.numero} - ${b.libelle}`.replace(/[^\p{L}\p{N} .-]/gu, "") + ".png",
    contenu: (await QRCode.toBuffer(b.code, { type: "png", errorCorrectionLevel: "M", margin: 2, width: 600 })).toString("base64"),
  })));
}

// ---------- Rappel la veille ----------
const H = 3600 * 1000;
/** Fenêtre : séances qui commencent dans les 40 prochaines heures (avec la pause de nuit, ça part la veille). */
const VEILLE = 40 * H;
/** Achats trop récents : le courriel de confirmation vient de partir. */
const TROP_RECENT = 6 * H;
/** Par passage (chaque heure) : garde l'appel court et respecte la limite d'envoi du fournisseur de courriel. */
const PAR_PASSAGE = 12;
export const REGLE_VEILLE = "billets-veille";

/**
 * Renvoie les billets par courriel la veille de l'événement (une fois par commande, même pour un forfait 2 soirs).
 * Appelé par lancerRappels (lib/rappels.ts), donc jamais la nuit. `essai` : compte seulement, rien n'est envoyé ni noté.
 */
export async function rappelsVeilleBillets({ essai = false, maintenant = new Date() } = {}): Promise<{ aEnvoyer: number; envoyes: number }> {
  const sb = supabaseService();
  const { data: seances, error } = await sb.from("seances_billet").select("id, billetterie_id, nom, debut")
    .gt("debut", maintenant.toISOString()).lte("debut", new Date(maintenant.getTime() + VEILLE).toISOString()).order("debut");
  if (error || !seances?.length) return { aEnvoyer: 0, envoyes: 0 };
  const [{ data: commandes }, { data: deja }] = await Promise.all([
    sb.from("commandes_billets").select("id, billetterie_id").eq("statut", "payee")
      .in("billetterie_id", [...new Set(seances.map((s) => s.billetterie_id as string))])
      .lt("cree_le", new Date(maintenant.getTime() - TROP_RECENT).toISOString()).order("cree_le").limit(2000),
    sb.from("rappels_envoyes").select("objet_id").eq("regle", REGLE_VEILLE),
  ]);
  const fait = new Set((deja ?? []).map((r) => r.objet_id as string));
  const restantes = (commandes ?? []).filter((k) => !fait.has(k.id as string));
  let envoyes = 0, aEnvoyer = 0;
  for (const k of restantes) {
    if (envoyes >= PAR_PASSAGE) { aEnvoyer++; continue; }
    const d = await detailCommande(k.id as string);
    if (!d) continue;
    // La première séance proche pour laquelle cette commande a un billet valide (un forfait vaut pour toutes)
    const valides = d.billets.filter((b) => b.statut === "valide");
    const premiere = seances.find((s) => s.billetterie_id === d.billetterie.id && valides.some((b) => b.seanceId === null || b.seanceId === s.id));
    if (!premiere) continue;
    aEnvoyer++;
    if (essai) continue;
    const quand = `${dateLongue(premiere.debut as string)}, ${heure(premiere.debut as string)}`;
    const ok = await envoyerCourriel({ a: d.courriel, pieces: await piecesQr(d), ...G.billetsRappel({
      nom: d.nom, evenement: d.billetterie.nom, quand, lien: `${env.urlSite}${cheminBillets(d.id)}`, billets: imagesCourriel(d),
    }) });
    // Noté seulement si le courriel est parti : un échec sera retenté au prochain passage
    if (ok) {
      await sb.from("rappels_envoyes").upsert({ objet_id: d.id, regle: REGLE_VEILLE }, { onConflict: "objet_id,regle", ignoreDuplicates: true });
      envoyes++;
      aEnvoyer--;
      await new Promise((r) => setTimeout(r, 550));
    }
  }
  return { aEnvoyer, envoyes };
}

export const dateSeance = (s: { debut: string }) => `${dateLongue(s.debut)}, ${heure(s.debut)}`;
