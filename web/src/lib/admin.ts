// Garde des pages et actions admin. La vraie barrière reste la RLS de Postgres :
// toutes les écritures admin passent par le client de session (supabaseSession), jamais par la clé service,
// sauf ce que la RLS ne peut pas faire (création de comptes, boîte d'envoi), et seulement après vérification du rôle.
import { cache } from "react";
import { redirect } from "next/navigation";
import { supabaseConfigure } from "@/lib/env";
import { supabaseSession } from "@/lib/supabase/serveur";
import { ErreurSaisie } from "@/lib/validation";

export type Role = "super_admin" | "gestionnaire" | "editeur" | "lecteur";
export type Profil = { id: string; courriel: string; nom: string; role: Role };

/** Au plus 3 gestionnaires (la base le vérifie aussi, migration 0008). */
export const MAX_GESTIONNAIRES = 3;
export const NOMS_ROLES: Record<Role, string> = { super_admin: "Super-admin", gestionnaire: "Gestionnaire", editeur: "Éditeur", lecteur: "Lecteur" };

/**
 * Pour les pages : renvoie le profil ou redirige vers la connexion.
 * cache() : le layout et la page appellent tous deux exigerAdmin; une seule vérification par chargement de page.
 * getClaims() vérifie la signature du jeton (localement avec les clés asymétriques, sinon auprès de Supabase Auth);
 * le proxy a déjà rafraîchi la session et la RLS reste la vraie barrière.
 */
export const exigerAdmin = cache(async (): Promise<{ sb: Awaited<ReturnType<typeof supabaseSession>>; profil: Profil }> => {
  if (!supabaseConfigure()) redirect("/admin/connexion?erreur=config");
  const sb = await supabaseSession();
  const { data: c } = await sb.auth.getClaims();
  const id = c?.claims.sub;
  if (!id) redirect("/admin/connexion");
  const { data: profil } = await sb.from("profils").select("id, courriel, nom, role").eq("id", id).maybeSingle();
  if (!profil) redirect("/admin/connexion?erreur=acces");
  return { sb, profil: profil as Profil };
});

// Ordre des rôles : chacun peut tout ce que font ceux d'en dessous
const NIVEAU: Record<Role, number> = { lecteur: 0, editeur: 1, gestionnaire: 2, super_admin: 3 };

/** Pour les actions : vérifie le rôle (éditeur, gestionnaire ou super-admin) avant toute écriture. */
export async function exigerRole(min: "editeur" | "gestionnaire" | "super_admin") {
  const sb = await supabaseSession();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) throw new ErreurSaisie("Votre session a expiré. Reconnectez-vous.");
  const { data: role } = await sb.rpc("role_admin");
  const ok = (NIVEAU[role as Role] ?? -1) >= NIVEAU[min];
  if (!ok) throw new ErreurSaisie("Votre rôle ne permet pas cette action (lecture seule).");
  return { sb, userId: u.user.id, role: role as Role };
}

export const peutEditer = (p: Profil) => NIVEAU[p.role] >= NIVEAU.editeur;
/** Gestionnaire ou super-admin : peut gérer les comptes (le gestionnaire, sauf ceux des super-admins). */
export const peutGererComptes = (p: Profil) => NIVEAU[p.role] >= NIVEAU.gestionnaire;

/** Vérifie qu'une écriture a bien touché une ligne (sinon la RLS l'a refusée). */
export function verifierEcriture(r: { error: { message: string } | null; data?: unknown[] | null }) {
  if (r.error) throw new Error(r.error.message);
  if (Array.isArray(r.data) && r.data.length === 0) throw new ErreurSaisie("Rien n'a été modifié (accès refusé ou élément introuvable).");
}
