import { redirect } from "next/navigation";
import FormAction from "@/components/admin/FormAction";
import { changerRole, creerCompte, supprimerCompte } from "@/actions/admin/comptes";
import { majResponsables } from "@/actions/admin/avis";
import { Carte, champCls, etiquetteCls, Tableau, Titre } from "@/components/admin/ui";
import { exigerAdmin, MAX_GESTIONNAIRES, NOMS_ROLES, peutGererComptes, type Role } from "@/lib/admin";
import { SECTIONS } from "@/lib/avis";

export const metadata = { title: "Équipe et responsables" };

const DESCRIPTIONS: Record<Role, string> = {
  super_admin: "Tout, y compris les comptes des super-admins.",
  gestionnaire: "Éditeur et gestionnaire des rôles.",
  editeur: "Calendrier, prix, contenu, photos, approbations et remboursements.",
  lecteur: "Tableaux de bord en lecture seule.",
};

type Membre = { id: string; nom: string; courriel: string; role: Role };

export default async function Page() {
  const { sb, profil } = await exigerAdmin();
  if (!peutGererComptes(profil)) redirect("/admin");
  const superAdmin = profil.role === "super_admin";
  const [{ data }, { data: resp }, { data: appareils }] = await Promise.all([
    sb.from("profils").select("id, nom, courriel, role").order("cree_le"),
    sb.from("responsables_sections").select("section, profil_id"),
    sb.from("abonnements_push").select("profil_id"),
  ]);
  const membres = (data ?? []) as Membre[];
  const nbGestionnaires = membres.filter((m) => m.role === "gestionnaire").length;
  // Le gestionnaire ne peut pas nommer de super-admin; plus de gestionnaire une fois la limite atteinte
  const rolesOfferts = (Object.keys(NOMS_ROLES) as Role[]).filter((r) => superAdmin || r !== "super_admin");
  const rolesPour = (actuel?: Role) => rolesOfferts.filter((r) => r !== "gestionnaire" || actuel === "gestionnaire" || nbGestionnaires < MAX_GESTIONNAIRES);

  // Responsabilités : qui reçoit les avis de quelle section (les lecteurs ne traitent rien, ils n'y sont pas)
  const coche = new Set((resp ?? []).map((r) => `${r.section}:${r.profil_id}`));
  const traitants = membres.filter((m) => m.role !== "lecteur");
  const sansResponsable = Object.entries(SECTIONS).filter(([cle]) => !(resp ?? []).some((r) => r.section === cle));
  const avecAppareil = new Set((appareils ?? []).map((a) => a.profil_id));
  const nomDe = (m: Membre) => m.nom || m.courriel;

  return (
    <>
      <Titre sous="Les comptes de l'équipe et qui s'occupe de quelle section. Chaque responsable reçoit sur son cellulaire les avis de ses sections : nouvelles demandes, paiements et messages.">Équipe et responsables</Titre>

      {sansResponsable.length > 0 && (
        <div role="alert" className="mb-5 border-[3px] border-rouge bg-[#F8E1DC] p-4">
          <p className="font-etiquette font-extrabold uppercase tracking-wide text-rouge text-[16px]">
            {sansResponsable.length === 1 ? "Une section n'a pas de responsable" : `${sansResponsable.length} sections n'ont pas de responsable`}
          </p>
          <p className="mt-1 text-[15px]">
            {sansResponsable.map(([, s]) => s.nom).join(", ")} : personne n&apos;est averti sur son cellulaire. En attendant, les avis partent par courriel à l&apos;adresse de l&apos;Expo. Cochez quelqu&apos;un ci-dessous.
          </p>
        </div>
      )}

      <Carte titre="Qui s'occupe de quoi">
        <FormAction action={majResponsables} bouton="Enregistrer les responsabilités" style="succes">
          <div className="overflow-x-auto">
            <table className="w-full text-[15px] border-collapse">
              <thead>
                <tr>
                  <th className="text-left p-2 border-b-2 border-encre">Section</th>
                  {traitants.map((m) => (
                    <th key={m.id} className="p-2 border-b-2 border-encre text-center font-semibold align-bottom">
                      {nomDe(m)}
                      <span className="block font-normal text-[13px] text-gris-brun">{NOMS_ROLES[m.role]}{avecAppareil.has(m.id) ? " · avis activés" : ""}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(SECTIONS).map(([cle, s]) => {
                  const vide = sansResponsable.some(([c]) => c === cle);
                  return (
                    <tr key={cle} className={`border-b border-encre/20 ${vide ? "bg-[#F8E1DC]" : ""}`}>
                      <th scope="row" className="text-left p-2 font-semibold">
                        {s.nom}
                        {vide && <span className="block text-[13px] font-bold text-rouge">Aucun responsable</span>}
                      </th>
                      {traitants.map((m) => (
                        <td key={m.id} className="p-2 text-center">
                          <label className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center cursor-pointer">
                            <input type="checkbox" name="resp" value={`${cle}:${m.id}`} defaultChecked={coche.has(`${cle}:${m.id}`)}
                              className="h-5 w-5 accent-[#8E2A1E]" aria-label={`${nomDe(m)} : ${s.nom}`} />
                          </label>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </FormAction>
        <p className="mt-3 text-[14px] text-gris-brun">« Avis activés » : la personne reçoit les avis sur au moins un appareil (bouton sur son tableau de bord). Sinon, elle les reçoit par courriel.</p>
      </Carte>

      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr] items-start mt-6">
        <Carte titre="Les comptes">
          <Tableau entetes={["Nom", "Courriel", "Rôle", ""]}>
            {membres.map((u) => (
              <tr key={u.id}>
                <td className="font-semibold">{u.nom}</td>
                <td>{u.courriel}</td>
                <td>
                  {u.id === profil.id || (!superAdmin && u.role === "super_admin") ? <span>{NOMS_ROLES[u.role]}{u.id === profil.id ? " (vous)" : ""}</span> : (
                    <FormAction action={changerRole} bouton="Changer" style="secondaire" enLigne>
                      <input type="hidden" name="id" value={u.id} />
                      <select name="role" defaultValue={u.role} aria-label={`Rôle de ${u.nom}`} className={`${champCls} w-auto`}>
                        {rolesPour(u.role).map((r) => <option key={r} value={r}>{NOMS_ROLES[r]}</option>)}
                      </select>
                    </FormAction>
                  )}
                </td>
                <td>{u.id !== profil.id && (superAdmin || u.role !== "super_admin") && <FormAction action={supprimerCompte} bouton="Supprimer" style="danger" enLigne confirmer={`Supprimer le compte de ${u.nom}?`}><input type="hidden" name="id" value={u.id} /></FormAction>}</td>
              </tr>
            ))}
          </Tableau>
          <p className="mt-3 text-[14px] font-semibold">Gestionnaires : {nbGestionnaires} sur {MAX_GESTIONNAIRES} au maximum.</p>
          <ul className="mt-2 grid gap-1 text-[14px] text-gris-brun">
            {(Object.keys(DESCRIPTIONS) as Role[]).map((r) => <li key={r}><strong className="text-encre">{NOMS_ROLES[r]}</strong> : {DESCRIPTIONS[r]}</li>)}
          </ul>
        </Carte>
        <Carte titre="Ajouter un membre">
          <FormAction action={creerCompte} bouton="Créer le compte">
            <label><span className={etiquetteCls}>Nom</span><input name="nom" required className={champCls} /></label>
            <label><span className={etiquetteCls}>Courriel</span><input name="courriel" type="email" required className={champCls} /></label>
            <label><span className={etiquetteCls}>Rôle</span>
              <select name="role" defaultValue="editeur" className={champCls}>{rolesPour().map((r) => <option key={r} value={r}>{NOMS_ROLES[r]}</option>)}</select>
            </label>
            <label><span className={etiquetteCls}>Mot de passe temporaire (10 caractères ou plus)</span><input name="motdepasse" type="text" minLength={10} required autoComplete="off" className={champCls} /></label>
            <p className="text-[14px] text-gris-brun">Transmettez-le de vive voix, jamais par courriel.</p>
          </FormAction>
        </Carte>
      </div>
    </>
  );
}
