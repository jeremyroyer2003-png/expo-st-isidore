// Rappels selon le temps d'attente : appelé chaque heure par la fonction planifiée Netlify (netlify/functions/rappels.mts).
// Protégé par une signature HMAC de l'heure d'appel (même clé que les liens signés), valide 5 minutes.
// ?essai=1 : renvoie ce qui serait envoyé, sans rien envoyer ni noter.
import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { lancerRappels } from "@/lib/rappels";

export const dynamic = "force-dynamic";

function signatureValide(entete: string | null) {
  const cle = process.env.JETON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const [ts, sig] = (entete ?? "").split(".");
  if (!cle || !ts || !sig || Math.abs(Date.now() - Number(ts)) > 5 * 60 * 1000) return false;
  const attendue = Buffer.from(createHmac("sha256", cle).update(`rappels:${ts}`).digest("hex"));
  const recue = Buffer.from(sig);
  return attendue.length === recue.length && timingSafeEqual(attendue, recue);
}

export async function POST(req: Request) {
  if (!signatureValide(req.headers.get("x-rappels"))) return NextResponse.json({ erreur: "refusé" }, { status: 401 });
  const essai = new URL(req.url).searchParams.get("essai") === "1";
  try {
    const bilan = await lancerRappels({ essai });
    // Les noms des clients restent hors des journaux : seulement les comptes
    return NextResponse.json({ ...bilan, envois: bilan.envois.map((e) => essai ? e : { regle: e.regle, nombre: e.ids.length, destinataires: e.destinataires.length }) });
  } catch (e) {
    console.error("[rappels]", (e as Error).message);
    return NextResponse.json({ erreur: "échec" }, { status: 500 });
  }
}
