"use server";
// Achat de billets en ligne (tire de tracteurs et autres événements). Voir lib/billetterie.ts et migration 0015.
import { argent } from "@/lib/format";
import { lireJeton, signerJeton } from "@/lib/jeton";
import { creerSessionPaiement } from "@/lib/stripe";
import { supabaseConfigure } from "@/lib/env";
import { supabaseService } from "@/lib/supabase/serveur";
import { revalidatePath } from "next/cache";
import { consentement, courriel, ErreurSaisie, estRobot, telephone, texte, traiter, type Resultat } from "@/lib/validation";

const MAX_PAR_COMMANDE = 20;
const UUID = /^[0-9a-f-]{36}$/;

export async function acheterBillets(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    if (estRobot(fd)) return { ok: true };
    if (!supabaseConfigure()) throw new Error("Supabase n'est pas configuré (.env.local)");
    const billetterieId = texte(fd, "billetterie", { requis: true, max: 40 });
    if (!UUID.test(billetterieId)) throw new ErreurSaisie("Événement inconnu. Rechargez la page.");
    const nom = texte(fd, "nom", { requis: true, max: 120 });
    const c = courriel(fd);
    const tel = telephone(fd);
    consentement(fd);

    const sb = supabaseService();
    const [{ data: b }, { data: cats }] = await Promise.all([
      sb.from("billetteries").select("id, nom, slug, ventes_ouvertes").eq("id", billetterieId).maybeSingle(),
      sb.from("categories_billet").select("id, libelle, prix_cents, actif").eq("billetterie_id", billetterieId),
    ]);
    if (!b || !b.ventes_ouvertes) throw new ErreurSaisie("La vente en ligne est fermée pour cet événement.");

    // Quantités : champs « q_<id de catégorie> ». Les prix viennent de la base, jamais du navigateur.
    const lignes: { categorie: string; quantite: number; prix: number; libelle: string }[] = [];
    for (const cat of cats ?? []) {
      const q = Number(fd.get(`q_${cat.id}`) ?? 0);
      if (!q) continue;
      if (!Number.isInteger(q) || q < 0 || q > MAX_PAR_COMMANDE) throw new ErreurSaisie("Quantité invalide.");
      if (!cat.actif) throw new ErreurSaisie(`« ${cat.libelle} » n'est plus en vente. Rechargez la page.`);
      lignes.push({ categorie: cat.id, quantite: q, prix: cat.prix_cents, libelle: cat.libelle });
    }
    const nb = lignes.reduce((s, l) => s + l.quantite, 0);
    if (!nb) throw new ErreurSaisie("Choisissez au moins un billet.");
    if (nb > MAX_PAR_COMMANDE) throw new ErreurSaisie(`${MAX_PAR_COMMANDE} billets au plus par commande.`);
    const total = lignes.reduce((s, l) => s + l.prix * l.quantite, 0);
    // Les billets gratuits (ex. enfants) accompagnent un billet payant : pas de commande entièrement gratuite
    if (total <= 0) throw new ErreurSaisie("Ajoutez au moins un billet payant (les billets gratuits accompagnent un adulte).");

    const { data: commandeId, error } = await sb.rpc("reserver_billets", {
      p_billetterie: billetterieId, p_lignes: lignes.map(({ categorie, quantite }) => ({ categorie, quantite })),
      p_nom: nom, p_courriel: c, p_telephone: tel, p_minutes: 35,
    });
    if (error) {
      if (error.message.startsWith("COMPLET")) throw new ErreurSaisie(`Plus assez de places pour : ${error.message.replace(/^COMPLET:\s*/, "")}. Réduisez le nombre de billets.`);
      if (error.message.startsWith("FERME")) throw new ErreurSaisie("La vente en ligne est fermée pour cet événement.");
      if (error.message.startsWith("CATEGORIE")) throw new ErreurSaisie("Un type de billet n'est plus en vente. Rechargez la page.");
      throw error;
    }
    revalidatePath(`/${b.slug}`);
    try {
      const url = await creerSessionPaiement({
        type: "billets", objetId: commandeId as string, libelle: `${b.nom} : ${nb} billet${nb > 1 ? "s" : ""}`,
        description: lignes.map((l) => `${l.quantite} × ${l.libelle} (${l.prix ? argent(l.prix) : "gratuit"})`).join(", "),
        montantCents: total, courriel: c,
        // Lien signé : seul l'acheteur peut libérer ses places en revenant de Stripe
        retourAnnulation: `/${b.slug}?annule=${signerJeton("liberer-billets", commandeId as string)}#billets`,
      });
      return { ok: true, redirection: url };
    } catch (e) {
      await libererCommande(commandeId as string);
      throw e;
    }
  });
}

async function libererCommande(commandeId: string) {
  const sb = supabaseService();
  const { data: k } = await sb.from("commandes_billets").update({ statut: "expiree", retenu_jusqua: null }).eq("id", commandeId).eq("statut", "en_paiement").select("id");
  if (k?.[0]) await sb.from("billets").update({ statut: "annule" }).eq("commande_id", commandeId).eq("statut", "en_attente");
}

/** Retour de Stripe sans payer : les places retenues redeviennent libres tout de suite (lien signé). */
export async function libererBillets(jeton: string): Promise<void> {
  const id = supabaseConfigure() ? lireJeton("liberer-billets", jeton) : null;
  if (!id) return;
  const sb = supabaseService();
  const { data: paye } = await sb.from("paiements").select("id").eq("objet_type", "billets").eq("objet_id", id).eq("statut", "paye").maybeSingle();
  if (!paye) await libererCommande(id);
}
