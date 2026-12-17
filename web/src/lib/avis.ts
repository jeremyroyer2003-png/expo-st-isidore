// Avis aux responsables (point 33 du plan).
// Une nouvelle demande, un paiement ou un message avertit seulement les responsables de sa section :
// - par une notification sur chacun de leurs appareils (l'admin installée comme application, Web Push, gratuit);
// - par courriel, seulement pour un responsable qui n'a encore aucun appareil branché;
// - si personne n'est responsable de la section, le courriel part à l'adresse admin (comme avant).
import webpush from "web-push";
import { envoyerCourriel } from "@/lib/courriel";
import type { Gabarit } from "@/lib/courriel/gabarits";
import { env, supabaseConfigure } from "@/lib/env";
import { supabaseService } from "@/lib/supabase/serveur";

export const SECTIONS = {
  kiosques: { nom: "Kiosques", page: "/admin/kiosques" },
  remisage: { nom: "Remisage", page: "/admin/remisage" },
  location: { nom: "Location de salle", page: "/admin/reservations" },
  danse: { nom: "Danse", page: "/admin/danse" },
  messages: { nom: "Messages", page: "/admin/messages" },
  photos: { nom: "Photos des visiteurs", page: "/admin/medias" },
  billets: { nom: "Billetterie", page: "/admin/billetterie" },
} as const;
export type Section = keyof typeof SECTIONS;

/** Les notifications sont-elles configurées (clés VAPID dans les variables d'environnement) ? */
export function pushConfigure() {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

let pret = false;
function preparer() {
  if (pret || !pushConfigure()) return pushConfigure();
  webpush.setVapidDetails(
    process.env.VAPID_SUJET || "mailto:info@expobassinchaudiere.com",
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  pret = true;
  return true;
}

type Abonnement = { id: string; profil_id: string; endpoint: string; p256dh: string; auth: string };
export type Notification = { titre: string; corps: string; url: string; etiquette?: string };

/** Envoie une notification à une liste d'appareils; retire ceux qui n'existent plus. Renvoie le nombre réussi. */
export async function pousser(abonnements: Abonnement[], n: Notification): Promise<number> {
  if (!abonnements.length || !preparer()) return 0;
  const sb = supabaseService();
  const charge = JSON.stringify({ titre: n.titre, corps: n.corps, url: n.url, etiquette: n.etiquette ?? n.url });
  const resultats = await Promise.all(abonnements.map(async (a) => {
    try {
      await webpush.sendNotification({ endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } }, charge, { TTL: 86400, urgency: "high" });
      return true;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // 404 / 410 : l'appareil a retiré la permission ou l'application : on l'oublie
      if (code === 404 || code === 410) await sb.from("abonnements_push").delete().eq("id", a.id);
      else console.error("[avis] notification refusée :", code, (e as Error).message);
      return false;
    }
  }));
  return resultats.filter(Boolean).length;
}

/**
 * Avertit les responsables d'une section. `gabarit` sert au courriel de secours;
 * `notification` est le texte court affiché sur le cellulaire (par défaut, le sujet du courriel).
 * Ne lance jamais d'erreur : un avis raté ne doit pas faire échouer la demande du client.
 */
export async function aviser(section: Section, gabarit: Gabarit, notification?: Partial<Notification>) {
  try {
    const n: Notification = {
      titre: notification?.titre ?? gabarit.sujet,
      corps: notification?.corps ?? SECTIONS[section].nom,
      url: notification?.url ?? SECTIONS[section].page,
    };
    if (!supabaseConfigure()) {
      await envoyerCourriel({ a: env.courrielAdmin, ...gabarit });
      return;
    }
    const sb = supabaseService();
    const { data: resp } = await sb.from("responsables_sections").select("profil_id, profils(courriel)").eq("section", section);
    const responsables = (resp ?? []).map((r) => ({ id: r.profil_id as string, courriel: (r.profils as unknown as { courriel: string } | null)?.courriel ?? "" }));
    if (!responsables.length) {
      // Personne n'est responsable de cette section : comme avant, à l'adresse admin
      await envoyerCourriel({ a: env.courrielAdmin, ...gabarit });
      return;
    }
    const { data: abos } = await sb.from("abonnements_push").select("id, profil_id, endpoint, p256dh, auth").in("profil_id", responsables.map((r) => r.id));
    const liste = (abos ?? []) as Abonnement[];
    await pousser(liste, n);
    // Courriel de secours pour les responsables sans aucun appareil branché
    const avecAppareil = new Set(liste.map((a) => a.profil_id));
    await Promise.all(responsables.filter((r) => !avecAppareil.has(r.id) && r.courriel)
      .map((r) => envoyerCourriel({ a: r.courriel, ...gabarit })));
  } catch (e) {
    console.error("[avis]", (e as Error).message);
  }
}
