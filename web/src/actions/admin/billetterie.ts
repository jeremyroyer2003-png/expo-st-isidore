"use server";
// Admin de la billetterie (migration 0015) : événement, séances, catégories et prix, ouverture des ventes, remboursement.
import { revalidatePath } from "next/cache";
import { exigerSection, verifierEcriture } from "@/lib/admin";
import { envoyerCourriel } from "@/lib/courriel";
import * as G from "@/lib/courriel/gabarits";
import { argent } from "@/lib/format";
import { auteurAdmin, journaliser } from "@/lib/journal";
import { stripe } from "@/lib/stripe";
import { ErreurSaisie, nombre, texte, traiter, type Resultat } from "@/lib/validation";

const UUID = /^[0-9a-f-]{36}$/;
const PAGES = ["tire-de-tracteurs"];   // pages publiques qui savent afficher une billetterie
function id(fd: FormData, nom = "id") {
  const v = texte(fd, nom, { requis: true, max: 40 });
  if (!UUID.test(v)) throw new ErreurSaisie("Identifiant invalide.");
  return v;
}
const cents = (fd: FormData, nom: string) => Math.round(nombre(fd, nom, { requis: true, min: 0, max: 100_000 })! * 100);
/** « 2027-07-16T18:30 » saisi à l'heure du Québec -> horodatage. */
function dateQuebec(fd: FormData, nom: string) {
  const v = texte(fd, nom, { requis: true, max: 20 });
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) throw new ErreurSaisie("Date et heure invalides.");
  // Décalage du Québec à cette date (été : -04:00, hiver : -05:00)
  const essai = new Date(`${v}:00Z`);
  const local = new Date(essai.toLocaleString("en-US", { timeZone: "America/Toronto" }));
  return new Date(essai.getTime() + (essai.getTime() - local.getTime())).toISOString();
}
const rafraichir = (slug?: string) => { revalidatePath("/admin/billetterie"); if (slug) revalidatePath(`/${slug}`); };

export async function creerBilletterie(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("billets");
    const slug = texte(fd, "slug", { requis: true, max: 60 });
    if (!PAGES.includes(slug)) throw new ErreurSaisie("Page inconnue.");
    const r = await sb.from("billetteries").insert({
      slug, nom: texte(fd, "nom", { requis: true, max: 120 }), lieu: texte(fd, "lieu", { max: 120 }),
      prefixe: texte(fd, "prefixe", { requis: true, max: 6 }).toUpperCase().replace(/[^A-Z0-9]/g, "") || "B",
    }).select("id");
    if (r.error?.code === "23505") throw new ErreurSaisie("Cette page a déjà une billetterie. Modifiez-la plutôt (une par page).");
    verifierEcriture(r);
    rafraichir(slug);
    return { ok: true, message: "Billetterie créée. Ajoutez les séances, puis les types de billets." };
  });
}

export async function majBilletterie(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("billets");
    const bid = id(fd);
    const ouvrir = fd.get("ventes_ouvertes") === "oui";
    if (ouvrir) {
      const { count } = await sb.from("categories_billet").select("id", { count: "exact", head: true }).eq("billetterie_id", bid).eq("actif", true).gt("prix_cents", 0);
      if (!count) throw new ErreurSaisie("Ajoutez au moins un type de billet payant avant d'ouvrir la vente.");
    }
    const r = await sb.from("billetteries").update({
      nom: texte(fd, "nom", { requis: true, max: 120 }), lieu: texte(fd, "lieu", { max: 120 }), ventes_ouvertes: ouvrir,
    }).eq("id", bid).select("slug");
    verifierEcriture(r);
    rafraichir(r.data?.[0]?.slug);
    return { ok: true, message: ouvrir ? "Enregistré. La vente en ligne est OUVERTE." : "Enregistré. La vente en ligne est fermée." };
  });
}

export async function ajouterSeance(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("billets");
    const places = nombre(fd, "places", { min: 1, max: 100_000 });
    const r = await sb.from("seances_billet").insert({
      billetterie_id: id(fd, "billetterie"), nom: texte(fd, "nom", { requis: true, max: 80 }), debut: dateQuebec(fd, "debut"),
      places: places == null ? null : Math.floor(places), ordre: nombre(fd, "ordre", { min: 0, max: 99 }) ?? 0,
    }).select("id");
    verifierEcriture(r);
    rafraichir("tire-de-tracteurs");
    return { ok: true };
  });
}

export async function majSeance(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("billets");
    const places = nombre(fd, "places", { min: 1, max: 100_000 });
    const r = await sb.from("seances_billet").update({
      nom: texte(fd, "nom", { requis: true, max: 80 }), debut: dateQuebec(fd, "debut"), places: places == null ? null : Math.floor(places),
    }).eq("id", id(fd)).select("id");
    verifierEcriture(r);
    rafraichir("tire-de-tracteurs");
    return { ok: true, message: "Séance enregistrée." };
  });
}

export async function ajouterCategorie(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("billets");
    const seance = texte(fd, "seance", { max: 40 });
    if (seance && !UUID.test(seance)) throw new ErreurSaisie("Séance invalide.");
    const r = await sb.from("categories_billet").insert({
      billetterie_id: id(fd, "billetterie"), seance_id: seance || null, libelle: texte(fd, "libelle", { requis: true, max: 60 }),
      description: texte(fd, "description", { max: 160 }), prix_cents: cents(fd, "prix"), ordre: nombre(fd, "ordre", { min: 0, max: 99 }) ?? 0,
    }).select("id");
    verifierEcriture(r);
    rafraichir("tire-de-tracteurs");
    return { ok: true };
  });
}

export async function majCategorie(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("billets");
    const r = await sb.from("categories_billet").update({
      libelle: texte(fd, "libelle", { requis: true, max: 60 }), description: texte(fd, "description", { max: 160 }),
      prix_cents: cents(fd, "prix"), actif: fd.get("actif") === "oui",
    }).eq("id", id(fd)).select("id");
    verifierEcriture(r);
    rafraichir("tire-de-tracteurs");
    return { ok: true, message: "Type de billet enregistré. Les billets déjà vendus gardent leur prix." };
  });
}

/** Rembourse une commande au complet (ex. client qui ne peut plus venir, ou soirée annulée). Ses billets ne passent plus à l'entrée. */
export async function rembourserCommande(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerSection("billets");
    const cid = id(fd);
    const { data: k } = await sb.from("commandes_billets").select("id, nom, courriel, statut, montant_cents, billetteries(nom)").eq("id", cid).maybeSingle();
    if (!k) throw new ErreurSaisie("Commande introuvable.");
    if (k.statut !== "payee") throw new ErreurSaisie("Seule une commande payée se rembourse.");
    const { data: p } = await sb.from("paiements").select("id, stripe_payment_intent, montant_cents").eq("objet_type", "billets").eq("objet_id", cid).eq("statut", "paye").maybeSingle();
    if (!p?.stripe_payment_intent) throw new ErreurSaisie("Paiement Stripe introuvable : remboursez dans le tableau de bord Stripe, puis appelez le client.");
    await stripe().refunds.create({ payment_intent: p.stripe_payment_intent });
    verifierEcriture(await sb.from("paiements").update({ statut: "rembourse", rembourse_cents: p.montant_cents }).eq("id", p.id).select("id"));
    // Commande et billets : écrits par le serveur (pas d'écriture directe permise aux admins sur ces tables)
    const { supabaseService } = await import("@/lib/supabase/serveur");
    await supabaseService().from("commandes_billets").update({ statut: "remboursee" }).eq("id", cid);
    await supabaseService().from("billets").update({ statut: "annule" }).eq("commande_id", cid);
    const evenement = (k.billetteries as unknown as { nom: string }).nom;
    await Promise.all([
      envoyerCourriel({ a: k.courriel, ...G.annulation({ nom: k.nom, quoi: `vos billets pour ${evenement}`, paye: k.montant_cents, frais: 0, rembourse: k.montant_cents, parQui: "expo" }) }),
      journaliser(sb, "billets", cid, "Remboursé par l'Expo", await auteurAdmin(sb, userId), argent(k.montant_cents)),
    ]);
    rafraichir();
    return { ok: true, message: `Remboursé : ${argent(k.montant_cents)}. Les billets de cette commande sont refusés à l'entrée.` };
  });
}
