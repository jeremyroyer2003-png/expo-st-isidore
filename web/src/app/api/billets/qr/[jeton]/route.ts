// Image PNG du code QR d'un billet (pour le courriel : les images intégrées sont souvent bloquées).
// L'adresse est signée : impossible de deviner celle d'un autre billet.
import QRCode from "qrcode";
import { codeBillet } from "@/lib/billets";
import { lireJetonQr } from "@/lib/billetterie";
import { supabaseConfigure } from "@/lib/env";
import { supabaseService } from "@/lib/supabase/serveur";

export async function GET(_req: Request, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const id = supabaseConfigure() ? lireJetonQr(jeton) : null;
  if (!id) return new Response("Introuvable", { status: 404 });
  const { data: b } = await supabaseService().from("billets").select("statut, categories_billet(seance_id)").eq("id", id).maybeSingle();
  if (!b || b.statut !== "valide") return new Response("Introuvable", { status: 404 });
  const seance = (b.categories_billet as unknown as { seance_id: string | null }).seance_id;
  const png = await QRCode.toBuffer(codeBillet(id, seance), { type: "png", errorCorrectionLevel: "M", margin: 2, width: 440 });
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" } });
}
