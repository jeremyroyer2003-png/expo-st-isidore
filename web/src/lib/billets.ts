// Codes QR des billets (migration 0015). Serveur seulement.
//
// Le QR contient : EXPO1.<billet>.<séance>.<signature>
//   - <billet> : identifiant du billet (uuid, en base64url, 22 caractères);
//   - <séance> : la séance pour laquelle il vaut (uuid en base64url), ou « T » pour toutes (forfait);
//   - <signature> : signature Ed25519 de « EXPO1.<billet>.<séance> ».
// Le serveur signe avec une clé PRIVÉE; la page Scanner vérifie avec la clé PUBLIQUE, sans Internet.
// Sans la clé privée, impossible de fabriquer un billet, même en copiant le format.
// La clé est dérivée du secret qui signe déjà les liens (JETON_SECRET, sinon la clé service de Supabase) :
// aucune variable de plus à configurer, et les billets d'essai faits en local valent aussi en production.
import { createPrivateKey, createPublicKey, hkdfSync, sign, type KeyObject } from "node:crypto";

const VERSION = "EXPO1";
let cles: { privee: KeyObject; publique: string } | null = null;

function lesCles() {
  if (cles) return cles;
  const secret = process.env.JETON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Aucune clé pour signer les billets (.env.local)");
  const graine = Buffer.from(hkdfSync("sha256", secret, "expo-billets", "ed25519-v1", 32));
  // Clé privée Ed25519 au format PKCS#8 : en-tête fixe + les 32 octets de la graine
  const privee = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), graine]), format: "der", type: "pkcs8" });
  const brute = createPublicKey(privee).export({ format: "der", type: "spki" }).subarray(-32);
  cles = { privee, publique: brute.toString("base64url") };
  return cles;
}

/** Clé publique (32 octets, base64url) : donnée à la page Scanner pour vérifier les QR hors ligne. */
export const clePubliqueBillets = () => lesCles().publique;

const versB64 = (uuid: string) => Buffer.from(uuid.replace(/-/g, ""), "hex").toString("base64url");

/** Texte du QR d'un billet. `seanceId` vide = valable pour toutes les séances (forfait). */
export function codeBillet(billetId: string, seanceId: string | null) {
  const corps = `${VERSION}.${versB64(billetId)}.${seanceId ? versB64(seanceId) : "T"}`;
  return `${corps}.${sign(null, Buffer.from(corps), lesCles().privee).toString("base64url")}`;
}

/** Numéro lisible : T27-0042 */
export const numeroBillet = (prefixe: string, n: number) => `${prefixe}-${String(n).padStart(4, "0")}`;
