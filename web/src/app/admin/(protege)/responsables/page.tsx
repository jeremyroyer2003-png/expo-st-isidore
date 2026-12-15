import type { Metadata } from "next";
import AvisAppareil from "@/components/admin/AvisAppareil";
import FormAction from "@/components/admin/FormAction";
import { Carte, LectureSeule, Titre } from "@/components/admin/ui";
import { exigerAdmin, peutEditer } from "@/lib/admin";
import { pushConfigure, SECTIONS } from "@/lib/avis";
import { majResponsables } from "@/actions/admin/avis";

export const metadata: Metadata = { title: "Avis et responsables" };
export const dynamic = "force-dynamic";

type Ligne = { section: string; profil_id: string };
type Personne = { id: string; nom: string; courriel: string; role: string };
type Appareil = { profil_id: string; appareil: string; cree_le: string };

export default async function Page() {
  const { sb, profil } = await exigerAdmin();
  const edition = peutEditer(profil);
  const [{ data: personnes }, { data: resp, error: erreurTable }, { data: appareils }] = await Promise.all([
    sb.from("profils").select("id, nom, courriel, role").order("nom"),
    sb.from("responsables_sections").select("section, profil_id"),
    sb.from("abonnements_push").select("profil_id, appareil, cree_le"),
  ]);
  const liste = (personnes ?? []) as Personne[];
  const coche = new Set(((resp ?? []) as Ligne[]).map((r) => `${r.section}:${r.profil_id}`));
  const mesAppareils = ((appareils ?? []) as Appareil[]).filter((a) => a.profil_id === profil.id);
  const nomDe = (p: Personne) => p.nom || p.courriel;

  return (
    <>
      <Titre sous="Chaque nouvelle demande, paiement ou message avertit seulement les responsables de sa section, par une notification sur leur cellulaire. Si personne n'est responsable d'une section, l'avis part par courriel à l'adresse de l'Expo, comme avant.">Avis et responsables</Titre>

      {erreurTable && (
        <Carte><p className="text-rouge font-semibold">La base n&apos;a pas encore les tables des avis. Exécutez la migration <code>0006_avis_responsables.sql</code> dans Supabase (SQL Editor).</p></Carte>
      )}
      {!pushConfigure() && (
        <Carte><p className="font-semibold">Les notifications ne sont pas configurées sur ce serveur : il manque les clés VAPID (NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUJET) dans les variables d&apos;environnement.</p></Carte>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-start">
        <Carte titre="1. Cet appareil">
          <p className="text-[15px] mb-3">Pour recevoir les avis de vos sections sur votre cellulaire, <strong>ajoutez l&apos;admin à votre écran d&apos;accueil</strong> (elle devient l&apos;application « Expo admin »), puis touchez le bouton ci-dessous.</p>
          <AvisAppareil />
          <h3 className="mt-5 font-etiquette font-bold uppercase tracking-wide text-[14px] text-gris-brun">Vos appareils branchés</h3>
          {mesAppareils.length ? (
            <ul className="mt-1 grid gap-1 text-[15px]">
              {mesAppareils.map((a, i) => <li key={i}>{a.appareil || "Appareil"} <span className="text-gris-brun">· depuis le {new Date(a.cree_le).toLocaleDateString("fr-CA")}</span></li>)}
            </ul>
          ) : <p className="text-[15px] text-gris-brun">Aucun pour l&apos;instant : les avis de vos sections vous arrivent par courriel.</p>}
        </Carte>

        <Carte titre="2. Qui s'occupe de quoi">
          {!edition && <LectureSeule />}
          <FormAction action={majResponsables} bouton="Enregistrer les responsables" style="succes">
            <div className="overflow-x-auto">
              <table className="w-full text-[15px] border-collapse">
                <thead>
                  <tr>
                    <th className="text-left p-2 border-b-2 border-encre">Section</th>
                    {liste.map((p) => <th key={p.id} className="p-2 border-b-2 border-encre text-center font-semibold">{nomDe(p)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(SECTIONS).map(([cle, s]) => (
                    <tr key={cle} className="border-b border-encre/20">
                      <th scope="row" className="text-left p-2 font-semibold">{s.nom}</th>
                      {liste.map((p) => (
                        <td key={p.id} className="p-2 text-center">
                          <label className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center cursor-pointer">
                            <input type="checkbox" name="resp" value={`${cle}:${p.id}`} defaultChecked={coche.has(`${cle}:${p.id}`)} disabled={!edition}
                              className="h-5 w-5 accent-[#8E2A1E]" aria-label={`${nomDe(p)} : ${s.nom}`} />
                          </label>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!liste.length && <p className="text-gris-brun">Aucun compte admin. Ajoutez des personnes dans « Utilisateurs ».</p>}
          </FormAction>
          <p className="mt-3 text-[14px] text-gris-brun">Une personne cochée reçoit les avis sur tous les appareils où elle les a activés. Si elle n&apos;en a aucun, elle les reçoit par courriel.</p>
        </Carte>
      </div>
    </>
  );
}
