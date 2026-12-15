import { redirect } from "next/navigation";
import FormAction from "@/components/admin/FormAction";
import { PucesSections, RoleMembre } from "@/components/admin/equipe/Equipe";
import { creerCompte, supprimerCompte } from "@/actions/admin/comptes";
import { Titre, champCls, etiquetteCls } from "@/components/admin/ui";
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

/**
 * Page Équipe : une seule liste, une ligne par membre (rôle, sections, avis), et en haut la couverture des sections.
 * Pensée pour une quinzaine de personnes : tout s'ajuste sur la ligne, sans grand tableau.
 */
export default async function Page() {
  const { sb, profil } = await exigerAdmin();
  if (!peutGererComptes(profil)) redirect("/admin");
  const superAdmin = profil.role === "super_admin";
  const [{ data }, { data: resp }, { data: appareils }] = await Promise.all([
    sb.from("profils").select("id, nom, courriel, role").order("nom"),
    sb.from("responsables_sections").select("section, profil_id"),
    sb.from("abonnements_push").select("profil_id"),
  ]);
  const membres = (data ?? []) as Membre[];
  const responsabilites = resp ?? [];
  const avecAppareil = new Set((appareils ?? []).map((a) => a.profil_id));
  const nbGestionnaires = membres.filter((m) => m.role === "gestionnaire").length;
  const nomDe = (m: Membre) => m.nom || m.courriel;
  const sections = Object.entries(SECTIONS).map(([cle, s]) => ({ cle, nom: s.nom }));

  // Rôles offerts : jamais super-admin pour un gestionnaire; plus de gestionnaire une fois la limite atteinte
  const rolesPour = (actuel?: Role) => (Object.keys(NOMS_ROLES) as Role[])
    .filter((r) => superAdmin || r !== "super_admin")
    .filter((r) => r !== "gestionnaire" || actuel === "gestionnaire" || nbGestionnaires < MAX_GESTIONNAIRES)
    .map((r) => ({ cle: r, nom: NOMS_ROLES[r] }));

  // Couverture : qui s'occupe de chaque section
  const couverture = sections.map((s) => ({
    ...s,
    noms: responsabilites.filter((r) => r.section === s.cle).map((r) => membres.find((m) => m.id === r.profil_id)).filter(Boolean).map((m) => nomDe(m!)),
  }));
  const manquantes = couverture.filter((c) => !c.noms.length).length;

  return (
    <>
      <Titre sous={`${membres.length} membre${membres.length > 1 ? "s" : ""} · ${nbGestionnaires} gestionnaire${nbGestionnaires > 1 ? "s" : ""} sur ${MAX_GESTIONNAIRES} au maximum`}>Équipe et responsables</Titre>

      {/* Couverture des sections : rouge s'il n'y a personne */}
      <section aria-labelledby="titre-couverture" className="mb-6">
        <h2 id="titre-couverture" className="mb-2 font-etiquette font-bold uppercase tracking-wide text-[14px] text-gris-brun">
          Qui reçoit les avis {manquantes > 0 && <span className="text-rouge">· {manquantes} section{manquantes > 1 ? "s" : ""} sans responsable</span>}
        </h2>
        <ul className="grid gap-2 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
          {couverture.map((c) => (
            <li key={c.cle} className={`border-2 p-2.5 ${c.noms.length ? "border-encre bg-[#FBF6EC]" : "border-rouge bg-[#F8E1DC]"}`}>
              <p className="font-etiquette font-extrabold uppercase tracking-wide text-[13px]">{c.nom}</p>
              <p className={`mt-0.5 text-[14px] leading-snug ${c.noms.length ? "" : "font-semibold text-rouge"}`}>{c.noms.length ? c.noms.join(", ") : "Personne"}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Les membres : une ligne chacun */}
      <section aria-labelledby="titre-membres" className="border-2 border-encre bg-[#FBF6EC]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-encre p-3">
          <h2 id="titre-membres" className="font-etiquette font-extrabold uppercase tracking-wide text-[16px]">Membres</h2>
          <details className="group">
            <summary className="list-none cursor-pointer min-h-[40px] inline-flex items-center px-4 border-2 border-encre bg-rouge text-creme font-etiquette font-bold uppercase tracking-wide text-[14px]">+ Ajouter un membre</summary>
            <div className="mt-3 p-3 border-2 border-encre bg-creme sm:w-[420px]">
              <FormAction action={creerCompte} bouton="Créer le compte">
                <label><span className={etiquetteCls}>Nom</span><input name="nom" required className={champCls} /></label>
                <label><span className={etiquetteCls}>Courriel</span><input name="courriel" type="email" required className={champCls} /></label>
                <label><span className={etiquetteCls}>Rôle</span>
                  <select name="role" defaultValue="editeur" className={champCls}>{rolesPour().map((r) => <option key={r.cle} value={r.cle}>{r.nom}</option>)}</select>
                </label>
                <label><span className={etiquetteCls}>Mot de passe temporaire (10 caractères ou plus)</span><input name="motdepasse" type="text" minLength={10} required autoComplete="off" className={champCls} /></label>
                <p className="text-[13px] text-gris-brun">Transmettez-le de vive voix, jamais par courriel. Ses sections se cochent ensuite sur sa ligne.</p>
              </FormAction>
            </div>
          </details>
        </div>

        <ul className="divide-y-2 divide-encre/15">
          {membres.map((m) => {
            const moi = m.id === profil.id;
            const intouchable = moi || (!superAdmin && m.role === "super_admin");
            const actives = responsabilites.filter((r) => r.profil_id === m.id).map((r) => r.section);
            return (
              <li key={m.id} className="grid gap-3 p-3 md:grid-cols-[minmax(0,1.1fr)_170px_minmax(0,2.2fr)_auto] md:items-center">
                <div className="min-w-0">
                  <p className="font-semibold truncate">{nomDe(m)}{moi && <span className="font-normal text-gris-brun"> (vous)</span>}</p>
                  <p className="text-[13px] text-gris-brun truncate">{m.courriel}</p>
                  <p className="mt-0.5 text-[12px] font-etiquette font-bold uppercase tracking-wide">
                    {avecAppareil.has(m.id)
                      ? <span className="text-olive-fonce">● Avis sur son cellulaire</span>
                      : <span className="text-gris-brun">○ Avis par courriel</span>}
                  </p>
                </div>
                <div>
                  {intouchable
                    ? <p className="font-semibold text-[15px]">{NOMS_ROLES[m.role]}</p>
                    : <RoleMembre membreId={m.id} nom={nomDe(m)} role={m.role} options={rolesPour(m.role)} />}
                </div>
                <div>
                  {m.role === "lecteur"
                    ? <p className="text-[14px] text-gris-brun">Lecture seule : aucune section.</p>
                    : <PucesSections membreId={m.id} nom={nomDe(m)} sections={sections} actives={actives} />}
                </div>
                <div className="md:text-right">
                  {!intouchable && (
                    <FormAction action={supprimerCompte} bouton="Supprimer" style="secondaire" enLigne confirmer={`Supprimer le compte de ${nomDe(m)} ? Il ne pourra plus se connecter.`}>
                      <input type="hidden" name="id" value={m.id} />
                    </FormAction>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <details className="mt-4 text-[14px] text-gris-brun">
        <summary className="cursor-pointer font-semibold text-encre min-h-[40px] inline-flex items-center">Ce que chaque rôle peut faire</summary>
        <ul className="mt-1 grid gap-1">
          {(Object.keys(DESCRIPTIONS) as Role[]).map((r) => <li key={r}><strong className="text-encre">{NOMS_ROLES[r]}</strong> : {DESCRIPTIONS[r]}</li>)}
        </ul>
      </details>
    </>
  );
}
