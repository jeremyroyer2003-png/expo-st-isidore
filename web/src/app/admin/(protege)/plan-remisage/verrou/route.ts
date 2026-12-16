// Verrou du plan de remisage (migration 0012) : une seule personne le modifie à la fois.
// Route plutôt qu'action serveur : les actions passent une à la fois, et le battement de cœur
// ne doit pas attendre derrière un enregistrement. Accepte aussi navigator.sendBeacon (corps texte) en quittant la page.
import { NextResponse } from "next/server";
import { supabaseSession } from "@/lib/supabase/serveur";

const NOM = "principal";
const ACTIONS = new Set(["etat", "prendre", "forcer", "relacher"]);

export async function POST(req: Request) {
  let corps: { action?: string; majLe?: string | null } = {};
  try { corps = JSON.parse(await req.text()); } catch { /* corps vide */ }
  const action = corps.action ?? "etat";
  if (!ACTIONS.has(action)) return NextResponse.json({ erreur: "action" }, { status: 400 });

  const sb = await supabaseSession();
  const { data: c } = await sb.auth.getClaims();
  if (!c?.claims.sub) return NextResponse.json({ erreur: "session" }, { status: 401 });

  const { data, error } = await sb.rpc("verrou_plan", { p_nom: NOM, p_action: action });
  // Migration 0012 pas encore exécutée : pas de verrou, comme avant
  if (error && (error.code === "PGRST202" || error.code === "42883")) return NextResponse.json({ ok: true, moi: true, sansVerrou: true });
  if (error) return NextResponse.json({ erreur: error.message }, { status: 500 });

  // Le plan a changé depuis ce que l'écran affiche : on renvoie la nouvelle version
  let plan: { donnees: unknown; maj_le: string } | null = null;
  if (action !== "relacher") {
    const { data: p } = await sb.from("plans_remisage").select("maj_le").eq("nom", NOM).maybeSingle();
    if (p && new Date(p.maj_le).getTime() > (corps.majLe ? new Date(corps.majLe).getTime() : 0)) {
      const { data: complet } = await sb.from("plans_remisage").select("donnees, maj_le").eq("nom", NOM).maybeSingle();
      plan = complet;
    }
  }
  return NextResponse.json({ ...(data as object), plan }, { headers: { "Cache-Control": "no-store" } });
}
