import { redirect } from "next/navigation";
import FormAction from "@/components/admin/FormAction";
import { AjoutMembre, CaseSection, RoleMembre } from "@/components/admin/equipe/Equipe";
import { supprimerCompte } from "@/actions/admin/comptes";
import { Titre } from "@/components/admin/ui";
import { exigerAdmin, MAX_GESTIONNAIRES, NOMS_ROLES, peutGererComptes, type Role } from "@/lib/admin";
import { SECTIONS } from "@/lib/avis";
import { supabaseService } from "@/lib/supabase/serveur";

export const metadata = { title: "Équipe et responsables" };

const DESCRIPTIONS: Record<Role, string> = {
  super_admin: "Programmeur et chargé de projet.",
  gestionnaire: "Éditeur et gestionnaire des rôles.",
  editeur: "Calendrier, prix, contenu, photos, approbations et remboursements.",
  lecteur: "Tableaux de bord en lecture seule.",
};

// Noms courts pour les en-têtes de colonnes du tableau
const COURTS: Record<string, string> = { kiosques: "Kiosques", remisage: "Remisage", location: "Location", danse: "Danse", messages: "Messages", photos: "Photos", billets: "Billetterie" };
// En-têtes du tableau, abrégés pour que tout tienne sans défiler de côté (le nom complet est dans l'infobulle)
const ABREGES: Record<string, string> = { kiosques: "Kiosq.", remisage: "Remis.", location: "Loc.", danse: "Danse", messages: "Mess.", photos: "Photos", billets: "Billets" };
// Rôles abrégés dans le tableau (le nom complet reste dans la légende et pour les lecteurs d'écran)
const ROLES_COURTS: Record<Role, string> = { super_admin: "Admin", gestionnaire: "Gest.", editeur: "Édit.", lecteur: "Lect." };

type Membre = { id: string; nom: string; courriel: string; role: Role };

/**
 * Page Équipe, en tableau type Excel : une ligne par membre, une colonne par section (case à cocher),
 * et en haut la couverture des sections (rouge s'il n'y a personne).
 */
export default async function Page() {
  const { sb, profil } = await exigerAdmin();
  if (!peutGererComptes(profil)) redirect("/admin");
  const superAdmin = profil.role === "super_admin";
  const [{ data }, { data: resp }, { data: appareils }] = await Promise.all([
    sb.from("profils").select("id, nom, courriel, role").order("nom"),
    sb.from("responsables_sections").select("section, profil_id"),
    // Les appareils des autres ne sont visibles que par le serveur (règle de confidentialité de la base)
    supabaseService().from("abonnements_push").select("profil_id"),
  ]);
  const membres = (data ?? []) as Membre[];
  const responsabilites = resp ?? [];
  const avecAppareil = new Set((appareils ?? []).map((a) => a.profil_id));
  const nbGestionnaires = membres.filter((m) => m.role === "gestionnaire").length;
  const nomDe = (m: Membre) => m.nom || m.courriel;
  const sections = Object.entries(SECTIONS).map(([cle, s]) => ({ cle, nom: s.nom }));
  const estResponsable = (section: string, id: string) => responsabilites.some((r) => r.section === section && r.profil_id === id);

  const rolesPour = (actuel?: Role) => (Object.keys(NOMS_ROLES) as Role[])
    .filter((r) => superAdmin || r !== "super_admin")
    .filter((r) => r !== "gestionnaire" || actuel === "gestionnaire" || nbGestionnaires < MAX_GESTIONNAIRES)
    .map((r) => ({ cle: r, nom: NOMS_ROLES[r], court: ROLES_COURTS[r] }));

  const couverture = sections.map((s) => ({
    ...s,
    noms: responsabilites.filter((r) => r.section === s.cle).map((r) => membres.find((m) => m.id === r.profil_id)).filter(Boolean).map((m) => nomDe(m!)),
  }));
  const manquantes = couverture.filter((c) => !c.noms.length);

  const th = "px-1 py-2 text-left font-etiquette font-bold uppercase tracking-wide text-[11px] text-gris-brun border-b-2 border-encre bg-kraft";
  const td = "px-1 py-1 border-b border-encre/15 align-middle";

  return (
    <>
      <Titre sous={`${membres.length} membres · ${nbGestionnaires} gestionnaire${nbGestionnaires > 1 ? "s" : ""} sur ${MAX_GESTIONNAIRES} au maximum`}>Équipe et responsables</Titre>

      {/* Couverture : qui reçoit les avis de chaque section */}
      <section aria-labelledby="titre-couverture" className="mb-5">
        <h2 id="titre-couverture" className="mb-2 font-etiquette font-bold uppercase tracking-wide text-[13px] text-gris-brun">
          Qui reçoit les avis
          {manquantes.length > 0 && <span className="ml-2 text-rouge">· {manquantes.length} section{manquantes.length > 1 ? "s" : ""} sans responsable</span>}
        </h2>
        <ul className="grid gap-1.5 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
          {couverture.map((c) => (
            <li key={c.cle} className={`border px-2.5 py-1.5 ${c.noms.length ? "border-encre/40 bg-[#FBF6EC]" : "border-rouge border-2 bg-[#F8E1DC]"}`}>
              <p className="font-etiquette font-extrabold uppercase tracking-wide text-[12px]">{COURTS[c.cle]}</p>
              <p className={`text-[13px] leading-snug truncate ${c.noms.length ? "" : "font-semibold text-rouge"}`} title={c.noms.join(", ")}>
                {c.noms.length ? c.noms.join(", ") : "Personne"}
              </p>
            </li>
          ))}
        </ul>
      </section>

      {/* Le tableau des membres */}
      <section aria-labelledby="titre-membres">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
          <h2 id="titre-membres" className="font-etiquette font-extrabold uppercase tracking-wide text-[15px]">Membres</h2>
          <AjoutMembre roles={rolesPour()} />
        </div>

        <div className="overflow-x-auto border-2 border-encre bg-[#FBF6EC]">
          <table className="w-full min-w-[600px] table-fixed border-collapse text-[14px]">
            {/* Largeurs fixes pour le membre, le rôle, les avis et le bouton; l'espace qui reste va aux sections, à parts égales */}
            <colgroup>
              <col className="w-[210px]" />
              <col className="w-[84px]" />
              {sections.map((s) => <col key={s.cle} />)}
              <col className="w-[72px]" />
              <col className="w-[84px]" />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr>
                <th scope="col" className={`${th} sticky left-0 z-20 pl-2`}>Membre</th>
                <th scope="col" className={th}>Rôle</th>
                {sections.map((s) => (
                  <th key={s.cle} scope="col" className={`${th} text-center ${manquantes.some((m) => m.cle === s.cle) ? "text-rouge" : ""}`} title={s.nom}><abbr title={s.nom} className="no-underline">{ABREGES[s.cle]}</abbr></th>
                ))}
                <th scope="col" className={`${th} text-center`}>Avis</th>
                <th scope="col" className={th}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {membres.map((m, i) => {
                const moi = m.id === profil.id;
                const intouchable = moi || (!superAdmin && m.role === "super_admin");
                const fond = i % 2 ? "bg-[#F4EBDA]" : "bg-[#FBF6EC]";
                return (
                  <tr key={m.id} className={`${fond} hover:bg-[#F1E3C4]`}>
                    <th scope="row" className={`${td} ${fond} sticky left-0 text-left font-normal pl-2`}>
                      <span className="block font-semibold truncate">{nomDe(m)}{moi && <span className="font-normal text-gris-brun"> (vous)</span>}</span>
                      <span className="block text-[12px] text-gris-brun truncate">{m.courriel}</span>
                    </th>
                    <td className={td}>
                      {intouchable
                        ? <span className="font-semibold text-[13px]" title={NOMS_ROLES[m.role]}>{ROLES_COURTS[m.role]}</span>
                        : <RoleMembre membreId={m.id} nom={nomDe(m)} role={m.role} options={rolesPour(m.role)} />}
                    </td>
                    {sections.map((s) => (
                      <td key={s.cle} className={`${td} text-center`}>
                        {m.role === "lecteur"
                          ? <span className="text-encre/25" aria-label="Lecture seule">–</span>
                          : <CaseSection membreId={m.id} nom={nomDe(m)} section={s.cle} nomSection={s.nom} actif={estResponsable(s.cle, m.id)} />}
                      </td>
                    ))}
                    <td className={`${td} text-center`}>
                      {avecAppareil.has(m.id)
                        ? <span className="inline-flex items-center gap-1 text-[11px] font-bold text-olive-fonce" title="Reçoit les avis sur son cellulaire"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-olive" />Cell.</span>
                        : <span className="text-[11px] text-gris-brun" title="Reçoit les avis par courriel">Courr.</span>}
                    </td>
                    <td className={`${td} text-right`}>
                      {!intouchable && (
                        <FormAction action={supprimerCompte} bouton="Retirer" style="secondaire" enLigne petit confirmer={`Retirer le compte de ${nomDe(m)} ? Il ne pourra plus se connecter.`}>
                          <input type="hidden" name="id" value={m.id} />
                        </FormAction>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[13px] text-gris-brun">Cochez une case pour rendre la personne responsable de la section : c&apos;est enregistré tout de suite. Rôles : Admin = super-admin, Gest. = gestionnaire, Édit. = éditeur, Lect. = lecteur (–, ne traite rien). Avis : Cell. = sur son cellulaire, Courr. = par courriel.</p>
      </section>

      {/* Tâches attitrées : toujours visibles, une tuile par rôle */}
      <section aria-labelledby="titre-taches" className="mt-5">
        <h2 id="titre-taches" className="mb-2 font-etiquette font-extrabold uppercase tracking-wide text-[15px]">Tâches attitrées</h2>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {(Object.keys(DESCRIPTIONS) as Role[]).map((r) => (
            <li key={r} className="border border-encre/40 bg-[#FBF6EC] px-3 py-2">
              <p className="font-etiquette font-extrabold uppercase tracking-wide text-[13px]">{NOMS_ROLES[r]} <span className="font-bold text-gris-brun">· {ROLES_COURTS[r]}</span></p>
              <p className="mt-0.5 text-[14px] leading-snug">{DESCRIPTIONS[r]}</p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
