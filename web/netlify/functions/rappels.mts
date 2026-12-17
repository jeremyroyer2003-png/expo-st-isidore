// Fonction planifiée Netlify : chaque heure, demande au site d'envoyer les rappels des demandes qui attendent
// (règles dans src/lib/rappels.ts). Rien ne part entre 21 h et 7 h; le passage de 7 h rattrape la nuit.
import { createHmac } from "node:crypto";

export default async () => {
  const cle = process.env.JETON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const site = process.env.URL;
  if (!cle || !site) { console.error("[rappels] URL du site ou clé manquante"); return; }
  const ts = String(Date.now());
  const sig = createHmac("sha256", cle).update(`rappels:${ts}`).digest("hex");
  const r = await fetch(`${site}/api/rappels`, { method: "POST", headers: { "x-rappels": `${ts}.${sig}` } });
  console.log("[rappels]", r.status, await r.text());
};

export const config = { schedule: "@hourly" };
