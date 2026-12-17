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

type Resp = { section: string; profil_id: string; profils: { nom: string; courriel: string; role: Role } | null };

/** Responsables de chaque section (lu une fois par requête). */
const responsables = cache(async (): Promise<Resp[]> => {
  const sb = await clientAdmin();
  const { data } = await sb.from("responsables_sections").select("section, profil_id, profils(nom, courriel, role)");
  return (data ?? []) as unknown as Resp[];
});

/**
 * Client Supabase de la session, sans attente réseau. Les pages lancent leurs requêtes avec lui
 * EN MÊME TEMPS que exigerAdmin() : la RLS ne renvoie rien à qui n'est pas admin, et exigerAdmin redirige.
 */
export const clientAdmin = cache(supabaseSession);

/**
 * Pour les pages : renvoie le profil ou redirige vers la connexion.
 * cache() : le layout et la page appellent tous deux exigerAdmin; une seule vérification par chargement de page.
 * getClaims() vérifie la signature du jeton (localement avec les clés asymétriques, sinon auprès de Supabase Auth);
 * le proxy a déjà rafraîchi la session et la RLS reste la vraie barrière.
 */
export const exigerAdmin = cache(async (): Promise<{ sb: Awaited<ReturnType<typeof supabaseSession>>; profil: Profil }> => {
  if (!supabaseConfigure()) redirect("/admin/connexion?erreur=config");
  const sb = await clientAdmin();
  const { data: c } = await sb.auth.getClaims();
  const id = c?.claims.sub;
  if (!id) redirect("/admin/connexion");
  // Les responsables des sections partent en même temps (presque toutes les pages en ont besoin)
  const [{ data: profil }] = await Promise.all([
    sb.from("profils").select("id, courriel, nom, role").eq("id", id).maybeSingle(),
    responsables(),
  ]);
  if (!profil) redirect("/admin/connexion?erreur=acces");
  return { sb, profil: profil as Profil };
});

// Ordre des rôles : chacun peut tout ce que font ceux d'en dessous
const NIVEAU: Record<Role, number> = { lecteur: 0, editeur: 1, gestionnaire: 2, super_admin: 3 };

/** Pour les actions : vérifie le rôle (éditeur, gestionnaire ou super-admin) avant toute écriture. */
export async function exigerRole(min: "editeur" | "gestionnaire" | "super_admin") {
  const sb = await supabaseSession();
  const { data: c } = await sb.auth.getClaims();
  const userId = c?.claims.sub;
  if (!userId) throw new ErreurSaisie("Votre session a expiré. Reconnectez-vous.");
  const { data: role } = await sb.rpc("role_admin");
  const ok = (NIVEAU[role as Role] ?? -1) >= NIVEAU[min];
  if (!ok) throw new ErreurSaisie("Votre rôle ne permet pas cette action (lecture seule).");
  return { sb, userId, role: role as Role };
}

export const peutEditer = (p: Profil) => NIVEAU[p.role] >= NIVEAU.editeur;

// =====================================================================
// Sections (migration 0012) : un éditeur modifie une section s'il en est responsable,
// ou si aucun éditeur n'en est responsable. Gestionnaires et super-admin : partout.
// La base applique la même règle (peut_editer_section); ceci sert à cacher les boutons et à donner un message clair.
// =====================================================================
export type SectionAdmin = "kiosques" | "remisage" | "location" | "danse" | "messages" | "photos" | "billets";
/** Sections dont la personne est responsable (déjà lues avec le profil : aucune requête de plus). */
export async function sectionsDuProfil(profilId: string): Promise<string[]> {
  return (await responsables()).filter((r) => r.profil_id === profilId).map((r) => r.section);
}

/** Peut modifier la section? Et sinon, qui en est responsable (pour le message). */
export async function droitsSection(p: Profil, section: SectionAdmin): Promise<{ edition: boolean; responsables: string[] }> {
  if (NIVEAU[p.role] < NIVEAU.editeur) return { edition: false, responsables: [] };
  const editeurs = (await responsables()).filter((r) => r.section === section && r.profils?.role === "editeur");
  const noms = editeurs.map((r) => r.profils!.nom || r.profils!.courriel);
  if (NIVEAU[p.role] >= NIVEAU.gestionnaire) return { edition: true, responsables: noms };
  return { edition: !editeurs.length || editeurs.some((r) => r.profil_id === p.id), responsables: noms };
}

/** Pour les actions d'une section : rôle d'éditeur ET droit sur la section. */
export async function exigerSection(section: SectionAdmin) {
  const r = await exigerRole("editeur");
  if (r.role === "editeur") {
    const { data: ok, error } = await r.sb.rpc("peut_editer_section", { s: section });
    // Sans la migration 0012, la fonction n'existe pas encore : on garde l'ancienne règle (tous les éditeurs)
    if (!error && ok === false) throw new ErreurSaisie("Un autre éditeur est responsable de cette section : vous pouvez la consulter, pas la modifier. Un gestionnaire peut changer les responsables.");
  }
  return r;
}

/** Section d'un type d'objet (paiements, annulations, relances). */
export const SECTION_DU_TYPE: Record<string, SectionAdmin> = { kiosque: "kiosques", remisage: "remisage", salle: "location", danse: "danse", billets: "billets" };
/** Gestionnaire ou super-admin : peut gérer les comptes (le gestionnaire, sauf ceux des super-admins). */
export const peutGererComptes = (p: Profil) => NIVEAU[p.role] >= NIVEAU.gestionnaire;

/** Vérifie qu'une écriture a bien touché une ligne (sinon la RLS l'a refusée). */
export function verifierEcriture(r: { error: { message: string } | null; data?: unknown[] | null }) {
  if (r.error) throw new Error(r.error.message);
  if (Array.isArray(r.data) && r.data.length === 0) throw new ErreurSaisie("Rien n'a été modifié : quelqu'un d'autre vient peut-être de traiter cet élément, ou votre rôle ne le permet pas. Rechargez la page pour voir son état actuel.");
}
