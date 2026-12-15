"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { exigerRole, MAX_GESTIONNAIRES, verifierEcriture, type Role } from "@/lib/admin";
import { supabaseService, supabaseSession } from "@/lib/supabase/serveur";
import { courriel, ErreurSaisie, texte, traiter, type Resultat } from "@/lib/validation";

export async function deconnexion() {
  const sb = await supabaseSession();
  await sb.auth.signOut();
  redirect("/admin/connexion");
}

const ROLES = ["super_admin", "gestionnaire", "editeur", "lecteur"];

/** Au plus 3 gestionnaires : on ne peut pas tous se retirer les accès les uns aux autres. */
async function verifierPlaceGestionnaire(nouveauRole: string, saufId?: string) {
  if (nouveauRole !== "gestionnaire") return;
  let q = supabaseService().from("profils").select("id", { count: "exact", head: true }).eq("role", "gestionnaire");
  if (saufId) q = q.neq("id", saufId);
  const { count } = await q;
  if ((count ?? 0) >= MAX_GESTIONNAIRES) {
    throw new ErreurSaisie(`Il y a déjà ${MAX_GESTIONNAIRES} gestionnaires. Retirez ce rôle à quelqu'un avant d'en nommer un autre.`);
  }
}

/** Le gestionnaire gère les comptes, mais ne touche jamais à un super-admin et n'en nomme pas. */
function verifierPermis(qui: Role, cibleRole: string | null, nouveauRole?: string) {
  if (qui === "super_admin") return;
  if (cibleRole === "super_admin") throw new ErreurSaisie("Seul un super-admin peut modifier ou supprimer le compte d'un super-admin.");
  if (nouveauRole === "super_admin") throw new ErreurSaisie("Seul un super-admin peut nommer un autre super-admin.");
}

/**
 * Gestionnaire ou super-admin : crée un compte admin avec un mot de passe temporaire.
 * La création d'utilisateur exige la clé service; on vérifie donc le rôle AVANT, avec la session.
 */
export async function creerCompte(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { role: qui } = await exigerRole("gestionnaire");
    const c = courriel(fd);
    const nom = texte(fd, "nom", { requis: true, max: 120 });
    const role = texte(fd, "role", { requis: true, max: 20 });
    const mdp = texte(fd, "motdepasse", { requis: true, max: 200 });
    if (!ROLES.includes(role)) throw new ErreurSaisie("Rôle inconnu.");
    verifierPermis(qui, null, role);
    await verifierPlaceGestionnaire(role);
    if (mdp.length < 10) throw new ErreurSaisie("Le mot de passe temporaire doit avoir au moins 10 caractères.");

    const service = supabaseService();
    const { data, error } = await service.auth.admin.createUser({ email: c, password: mdp, email_confirm: true });
    if (error) throw new ErreurSaisie(error.message.includes("already") ? "Ce courriel a déjà un compte." : error.message);
    const { error: e2 } = await service.from("profils").insert({ id: data.user.id, courriel: c, nom, role });
    if (e2) {
      await service.auth.admin.deleteUser(data.user.id);
      throw e2;
    }
    revalidatePath("/admin/utilisateurs");
    return { ok: true, message: `Compte créé. Transmettez le mot de passe temporaire à ${nom} de vive voix.` };
  });
}

export async function changerRole(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId, role: qui } = await exigerRole("gestionnaire");
    const id = texte(fd, "id", { requis: true, max: 40 });
    const role = texte(fd, "role", { requis: true, max: 20 });
    if (!ROLES.includes(role)) throw new ErreurSaisie("Rôle inconnu.");
    if (id === userId) throw new ErreurSaisie("Vous ne pouvez pas changer votre propre rôle.");
    const { data: cible } = await supabaseService().from("profils").select("role").eq("id", id).maybeSingle();
    if (!cible) throw new ErreurSaisie("Compte introuvable.");
    verifierPermis(qui, cible.role, role);
    await verifierPlaceGestionnaire(role, id);
    // Passe par la session : la RLS (profils_super, profils_gestionnaire) refuse aussi ce qui n'est pas permis
    verifierEcriture(await sb.from("profils").update({ role }).eq("id", id).select("id"));
    revalidatePath("/admin/utilisateurs");
    return { ok: true, message: "Rôle modifié." };
  });
}

export async function supprimerCompte(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { userId, role: qui } = await exigerRole("gestionnaire");
    const id = texte(fd, "id", { requis: true, max: 40 });
    if (id === userId) throw new ErreurSaisie("Vous ne pouvez pas supprimer votre propre compte.");
    const service = supabaseService();
    const { data: cible } = await service.from("profils").select("role").eq("id", id).maybeSingle();
    verifierPermis(qui, cible?.role ?? null);
    const { error } = await service.auth.admin.deleteUser(id);
    if (error) throw error;
    revalidatePath("/admin/utilisateurs");
    return { ok: true, message: "Compte supprimé." };
  });
}
