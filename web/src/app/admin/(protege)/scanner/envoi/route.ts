// Entrées barrées par la page Scanner (souvent hors ligne), envoyées dès que le réseau revient.
// Renvoie les doublons et les billets refusés pour que la porte les voie.
import { NextResponse } from "next/server";
import { supabaseSession } from "@/lib/supabase/serveur";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/;

export async function POST(req: Request) {
  const sb = await supabaseSession();
  const { data: c } = await sb.auth.getClaims();
  if (!c?.claims.sub) return NextResponse.json({ erreur: "session" }, { status: 401 });
  const corps = await req.json().catch(() => null) as { entrees?: { billet: string; seance: string; le: string; appareil?: string }[] } | null;
  const entrees = (corps?.entrees ?? []).filter((e) => UUID.test(e.billet) && UUID.test(e.seance) && !Number.isNaN(Date.parse(e.le))).slice(0, 2000);
  if (!entrees.length) return NextResponse.json({ recues: 0, problemes: [] });
  const { data, error } = await sb.rpc("entrer_billets", { p_entrees: entrees });
  if (error) return NextResponse.json({ erreur: error.message }, { status: 500 });
  return NextResponse.json({ recues: entrees.length, problemes: data ?? [] });
}
