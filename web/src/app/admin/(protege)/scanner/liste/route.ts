// Liste des billets pour la page Scanner : téléchargée dans le cellulaire, elle sert ensuite hors ligne.
// Tout compte admin (même lecteur) : la porte doit voir la liste. Seulement ce qu'il faut pour l'entrée.
import { NextResponse } from "next/server";
import { supabaseSession } from "@/lib/supabase/serveur";

export const dynamic = "force-dynamic";

export async function GET() {
  const sb = await supabaseSession();
  const { data: c } = await sb.auth.getClaims();
  if (!c?.claims.sub) return NextResponse.json({ erreur: "session" }, { status: 401 });
  const [{ data: bs, error }, { data: seances }, { data: billets }, { data: entrees }] = await Promise.all([
    sb.from("billetteries").select("id, nom, prefixe").order("cree_le", { ascending: false }),
    sb.from("seances_billet").select("id, billetterie_id, nom, debut").order("debut"),
    sb.from("billets").select("id, numero, statut, commandes_billets(nom, billetterie_id), categories_billet(libelle, seance_id)").neq("statut", "en_attente").limit(50000),
    sb.from("entrees_billet").select("billet_id, seance_id, entre_le").limit(100000),
  ]);
  if (error) return NextResponse.json({ erreur: error.message }, { status: 500 });
  const prefixes = new Map((bs ?? []).map((b) => [b.id, b.prefixe as string]));
  return NextResponse.json({
    genere_le: new Date().toISOString(),
    billetteries: (bs ?? []).map((b) => ({ id: b.id, nom: b.nom, seances: (seances ?? []).filter((s) => s.billetterie_id === b.id).map((s) => ({ id: s.id, nom: s.nom, debut: s.debut })) })),
    billets: (billets ?? []).map((x) => {
      const k = x.commandes_billets as unknown as { nom: string; billetterie_id: string };
      const cat = x.categories_billet as unknown as { libelle: string; seance_id: string | null };
      return { id: x.id, n: `${prefixes.get(k.billetterie_id) ?? "B"}-${String(x.numero).padStart(4, "0")}`, nom: k.nom, cat: cat.libelle, s: cat.seance_id, ok: x.statut === "valide" };
    }),
    entrees: (entrees ?? []).map((e) => ({ b: e.billet_id, s: e.seance_id, le: e.entre_le })),
  }, { headers: { "Cache-Control": "no-store" } });
}
