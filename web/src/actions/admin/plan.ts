"use server";
// Plan de remisage : sauvegarde partagée dans Supabase (table plans_remisage, migration 0011).
import { exigerSection, verifierEcriture } from "@/lib/admin";
import { planValide } from "@/lib/plan-remisage";
import { ErreurSaisie, traiter, type Resultat } from "@/lib/validation";

export async function enregistrerPlan(nom: string, json: string): Promise<Resultat & { majLe?: string }> {
  let majLe: string | undefined;
  const r = await traiter(async () => {
    const { sb, userId } = await exigerSection("remisage");
    if (!/^[a-z0-9-]{1,40}$/.test(nom)) throw new ErreurSaisie("Nom de plan invalide.");
    if (json.length > 2_000_000) throw new ErreurSaisie("Plan trop gros.");
    let donnees: unknown;
    try { donnees = JSON.parse(json); } catch { throw new ErreurSaisie("Plan illisible."); }
    if (!planValide(donnees)) throw new ErreurSaisie("Plan invalide.");
    // Verrou (migration 0012) : seule la personne qui a la main enregistre. Sans la migration, pas de verrou.
    const v = await sb.rpc("verrou_plan", { p_nom: nom, p_action: "prendre" });
    if (!v.error && v.data && !(v.data as { ok: boolean }).ok) {
      const qui = (v.data as { par_nom?: string }).par_nom;
      throw new ErreurSaisie(`${qui ?? "Quelqu'un d'autre"} a la main sur le plan : vos changements ne sont pas enregistrés (ils restent dans ce navigateur). Attendez qu'il ait fini, rechargez, puis refaites-les.`);
    }
    majLe = new Date().toISOString();
    const r = await sb.from("plans_remisage").upsert({ nom, donnees, maj_le: majLe, maj_par: userId }).select("nom");
    if (r.error?.code === "PGRST205" || r.error?.code === "42P01") throw new ErreurSaisie("Il manque la migration 0011 (plan de remisage) dans Supabase. Le plan reste gardé dans ce navigateur.");
    verifierEcriture(r);
    return { ok: true, message: "Plan enregistré pour toute l'équipe." };
  });
  return r.ok ? { ...r, majLe } : r;
}
