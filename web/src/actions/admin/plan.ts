"use server";
// Plan de remisage : sauvegarde partagée dans Supabase (table plans_remisage, migration 0011).
import { exigerRole, verifierEcriture } from "@/lib/admin";
import { planValide } from "@/lib/plan-remisage";
import { ErreurSaisie, traiter, type Resultat } from "@/lib/validation";

export async function enregistrerPlan(nom: string, json: string): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerRole("editeur");
    if (!/^[a-z0-9-]{1,40}$/.test(nom)) throw new ErreurSaisie("Nom de plan invalide.");
    if (json.length > 2_000_000) throw new ErreurSaisie("Plan trop gros.");
    let donnees: unknown;
    try { donnees = JSON.parse(json); } catch { throw new ErreurSaisie("Plan illisible."); }
    if (!planValide(donnees)) throw new ErreurSaisie("Plan invalide.");
    const r = await sb.from("plans_remisage").upsert({ nom, donnees, maj_le: new Date().toISOString(), maj_par: userId }).select("nom");
    if (r.error?.code === "PGRST205" || r.error?.code === "42P01") throw new ErreurSaisie("Il manque la migration 0011 (plan de remisage) dans Supabase. Le plan reste gardé dans ce navigateur.");
    verifierEcriture(r);
    return { ok: true, message: "Plan enregistré pour toute l'équipe." };
  });
}
