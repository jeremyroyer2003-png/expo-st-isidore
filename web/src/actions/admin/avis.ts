"use server";

// Avis aux responsables (point 33) : appareils branchés et responsables par section.
import { revalidatePath } from "next/cache";
import { exigerAdmin, exigerRole } from "@/lib/admin";
import { pousser, pushConfigure, SECTIONS, type Section } from "@/lib/avis";
import { supabaseService } from "@/lib/supabase/serveur";
import { ErreurSaisie, traiter, type Resultat } from "@/lib/validation";

type AbonnementNavigateur = { endpoint: string; keys: { p256dh: string; auth: string } };

// Table absente (migration 0006 pas encore exécutée) : un message clair plutôt que « L'envoi n'a pas fonctionné »
function verifier(e: { code?: string; message: string } | null) {
  if (!e) return;
  if (e.code === "PGRST205" || e.code === "42P01") {
    throw new ErreurSaisie("La base n'a pas encore les tables des avis : exécutez la migration 0006_avis_responsables.sql dans Supabase (SQL Editor), puis réessayez.");
  }
  throw e;
}

/** Garde l'appareil courant de l'admin connecté (appelé après « Autoriser les notifications »). */
export async function enregistrerAppareil(abo: AbonnementNavigateur, appareil: string): Promise<Resultat> {
  return traiter(async () => {
    const { sb, profil } = await exigerAdmin();
    if (!abo?.endpoint?.startsWith("https://") || !abo.keys?.p256dh || !abo.keys?.auth) throw new ErreurSaisie("Appareil non reconnu.");
    const r = await sb.from("abonnements_push").upsert({
      profil_id: profil.id, endpoint: abo.endpoint, p256dh: abo.keys.p256dh, auth: abo.keys.auth, appareil: appareil.slice(0, 120),
    }, { onConflict: "endpoint" });
    verifier(r.error);
    revalidatePath("/admin");
    return { ok: true, message: "Cet appareil recevra les avis de vos sections." };
  });
}

/** Retire un appareil (bouton « Ne plus recevoir sur cet appareil » ou liste des appareils). */
export async function retirerAppareil(endpoint: string): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerAdmin();
    const r = await sb.from("abonnements_push").delete().eq("endpoint", endpoint);
    if (r.error) throw r.error;
    revalidatePath("/admin");
    return { ok: true, message: "Cet appareil ne recevra plus d'avis." };
  });
}

/** Envoie un avis d'essai sur tous les appareils de l'admin connecté. */
export async function envoyerAvisEssai(): Promise<Resultat> {
  return traiter(async () => {
    const { profil } = await exigerAdmin();
    if (!pushConfigure()) throw new ErreurSaisie("Les notifications ne sont pas configurées sur le serveur (clés VAPID manquantes).");
    const { data } = await supabaseService().from("abonnements_push").select("id, profil_id, endpoint, p256dh, auth").eq("profil_id", profil.id);
    if (!data?.length) throw new ErreurSaisie("Aucun appareil branché. Touchez d'abord « Recevoir les avis sur cet appareil ».");
    const n = await pousser(data, { titre: "Avis d'essai", corps: `Bonjour ${profil.nom || ""} : les avis fonctionnent sur cet appareil.`.replace("  ", " "), url: "/admin" });
    return { ok: true, message: `Avis envoyé à ${n} appareil${n > 1 ? "s" : ""} sur ${data.length}.` };
  });
}

/** Enregistre qui est responsable de quelle section (cases cochées « section:profil »). */
export async function majResponsables(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("gestionnaire");
    const lignes = fd.getAll("resp").map(String).map((v) => {
      const [section, profil_id] = v.split(":");
      return { section, profil_id };
    }).filter((l) => l.section in SECTIONS && /^[0-9a-f-]{36}$/.test(l.profil_id)) as { section: Section; profil_id: string }[];
    const efface = await sb.from("responsables_sections").delete().in("section", Object.keys(SECTIONS));
    verifier(efface.error);
    if (lignes.length) {
      const r = await sb.from("responsables_sections").insert(lignes);
      verifier(r.error);
    }
    revalidatePath("/admin/utilisateurs");
    revalidatePath("/admin");
    return { ok: true, message: "Responsabilités enregistrées." };
  });
}

/** Allume ou éteint une seule responsabilité (étiquette cliquée dans la page Équipe), enregistrée tout de suite. */
export async function basculerResponsabilite(section: string, profilId: string, actif: boolean): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("gestionnaire");
    if (!(section in SECTIONS) || !/^[0-9a-f-]{36}$/.test(profilId)) throw new ErreurSaisie("Section ou membre inconnu.");
    const r = actif
      ? await sb.from("responsables_sections").upsert({ section, profil_id: profilId }, { onConflict: "section,profil_id" })
      : await sb.from("responsables_sections").delete().eq("section", section).eq("profil_id", profilId);
    verifier(r.error);
    revalidatePath("/admin/utilisateurs");
    return { ok: true };
  });
}
