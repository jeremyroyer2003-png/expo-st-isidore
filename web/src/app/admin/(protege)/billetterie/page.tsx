import Link from "next/link";
import Exporter from "@/components/admin/Exporter";
import FormAction from "@/components/admin/FormAction";
import Historique from "@/components/admin/Historique";
import LectureSeuleSection from "@/components/admin/LectureSeuleSection";
import { Carte, champCls, Chiffre, etiquetteCls, Statut, Tableau, Titre } from "@/components/admin/ui";
import { ajouterCategorie, ajouterSeance, creerBilletterie, majBilletterie, majCategorie, majSeance, rembourserCommande } from "@/actions/admin/billetterie";
import { clientAdmin, droitsSection, exigerAdmin } from "@/lib/admin";
import { completerOffre, type Billetterie } from "@/lib/billetterie";
import { argent, dateCourte, dateHeure } from "@/lib/format";
import { lireJournalType } from "@/lib/journal";

export const metadata = { title: "Billetterie" };

/** ISO -> « 2027-07-16T18:30 » à l'heure du Québec (champ datetime-local). */
const pourChamp = (iso: string) => new Date(iso).toLocaleString("sv-SE", { timeZone: "America/Toronto" }).replace(" ", "T").slice(0, 16);

export default async function Page() {
  const sb = await clientAdmin();
  const [{ profil }, { data: bs, error }, journal] = await Promise.all([
    exigerAdmin(),
    sb.from("billetteries").select("*").order("cree_le", { ascending: false }),
    lireJournalType(sb, "billets"),
  ]);
  const { edition, responsables } = await droitsSection(profil, "billets");
  if (error) {
    return (<><Titre>Billetterie</Titre><Carte><p>La billetterie n&apos;est pas encore installée dans la base : roulez la migration 0015 dans Supabase (SQL Editor).</p></Carte></>);
  }
  const offres = await Promise.all(((bs ?? []) as Billetterie[]).map((b) => completerOffre(sb, b)));
  const { data: commandes } = await sb.from("commandes_billets").select("*, billets(id, statut)").in("statut", ["payee", "remboursee", "en_paiement"]).order("cree_le", { ascending: false }).limit(2000);
  const { data: entrees } = await sb.from("entrees_billet").select("seance_id");

  return (
    <>
      <Titre sous={<>Vente de billets en ligne avec un code QR par billet. À l&apos;entrée, les bénévoles utilisent <Link href="/admin/scanner">Scanner les billets</Link> sur leur cellulaire, même sans Internet.</>}>Billetterie</Titre>
      {!edition && <LectureSeuleSection role={profil.role} responsables={responsables} />}

      {offres.map((o) => {
        const ks = (commandes ?? []).filter((k) => k.billetterie_id === o.id);
        const payees = ks.filter((k) => k.statut === "payee");
        const vendus = payees.reduce((s, k) => s + (k.billets as { statut: string }[]).filter((b) => b.statut === "valide").length, 0);
        return (
          <div key={o.id} className="grid gap-6 mb-10">
            <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
              <Chiffre valeur={o.ventes_ouvertes ? "Ouverte" : "Fermée"} libelle="Vente en ligne" alerte={!o.ventes_ouvertes} />
              <Chiffre valeur={vendus} libelle="Billets vendus" />
              <Chiffre valeur={argent(payees.reduce((s, k) => s + k.montant_cents, 0))} libelle="Total payé" />
              <Chiffre valeur={(entrees ?? []).filter((e) => o.seances.some((s) => s.id === e.seance_id)).length} libelle="Entrées scannées" />
            </div>

            <Carte titre={o.nom} action={<span className="flex flex-wrap gap-2"><Exporter type="billets" /><Link href={`/admin/billetterie/liste?b=${o.id}`} className="px-3 min-h-[40px] inline-flex items-center border-2 border-encre bg-[#FBF6EC] text-encre font-etiquette font-bold no-underline hover:bg-kraft">Liste imprimable</Link></span>}>
              {edition ? (
                <FormAction action={majBilletterie} bouton="Enregistrer" style="secondaire">
                  <input type="hidden" name="id" value={o.id} />
                  <div className="grid gap-3 md:grid-cols-2">
                    <label><span className={etiquetteCls}>Nom de l&apos;événement</span><input name="nom" defaultValue={o.nom} required className={champCls} /></label>
                    <label><span className={etiquetteCls}>Lieu</span><input name="lieu" defaultValue={o.lieu} className={champCls} /></label>
                  </div>
                  <label className="flex items-center gap-2 min-h-[44px] font-bold text-[17px]"><input type="checkbox" name="ventes_ouvertes" value="oui" defaultChecked={o.ventes_ouvertes} className="h-5 w-5" /> Vente en ligne ouverte (le formulaire d&apos;achat apparaît sur la page publique)</label>
                </FormAction>
              ) : <p>{o.lieu}</p>}
              <p className="mt-2 text-[14px] text-gris-brun">Page publique : <Link href={`/${o.slug}#billets`}>/{o.slug}</Link> · numéros des billets : {o.prefixe}-0001, {o.prefixe}-0002…</p>
            </Carte>

            <Carte titre="Séances (soirées)">
              <p className="text-[15px] mb-3">Chaque séance a son nombre de places (vide : sans limite). Un forfait compte une place dans chaque séance.</p>
              <ul className="grid gap-3">
                {o.seances.map((s) => (
                  <li key={s.id} className="border-2 border-encre/30 bg-white p-3">
                    {edition ? (
                      <FormAction action={majSeance} bouton="Enregistrer" style="secondaire">
                        <input type="hidden" name="id" value={s.id} />
                        <div className="grid gap-3 md:grid-cols-[1.4fr_1fr_140px]">
                          <label><span className={etiquetteCls}>Nom</span><input name="nom" defaultValue={s.nom} required className={champCls} /></label>
                          <label><span className={etiquetteCls}>Début</span><input name="debut" type="datetime-local" defaultValue={pourChamp(s.debut)} required className={champCls} /></label>
                          <label><span className={etiquetteCls}>Places</span><input name="places" type="number" min={1} defaultValue={s.places ?? ""} className={champCls} /></label>
                        </div>
                      </FormAction>
                    ) : <p><strong>{s.nom}</strong> · {dateHeure(s.debut)}</p>}
                    <p className="mt-1 text-[14px] text-gris-brun">{s.places == null ? "Sans limite de places" : `${s.restantes} place(s) restante(s) sur ${s.places}`}</p>
                  </li>
                ))}
              </ul>
              {edition && (
                <details className="mt-4"><summary className="cursor-pointer font-bold">+ Ajouter une séance</summary>
                  <FormAction action={ajouterSeance} bouton="Ajouter la séance" className="mt-3">
                    <input type="hidden" name="billetterie" value={o.id} />
                    <div className="grid gap-3 md:grid-cols-[1.4fr_1fr_140px_100px]">
                      <label><span className={etiquetteCls}>Nom (ex. Vendredi 16 juillet)</span><input name="nom" required className={champCls} /></label>
                      <label><span className={etiquetteCls}>Début</span><input name="debut" type="datetime-local" required className={champCls} /></label>
                      <label><span className={etiquetteCls}>Places</span><input name="places" type="number" min={1} className={champCls} /></label>
                      <label><span className={etiquetteCls}>Ordre</span><input name="ordre" type="number" min={0} defaultValue={o.seances.length + 1} className={champCls} /></label>
                    </div>
                  </FormAction>
                </details>
              )}
            </Carte>

            <Carte titre="Types de billets et prix">
              <p className="text-[15px] mb-3">Un billet vaut pour une séance, ou pour toutes (forfait). Prix 0 = gratuit : un billet gratuit doit accompagner au moins un billet payant.</p>
              <ul className="grid gap-3">
                {o.categories.map((c) => (
                  <li key={c.id} className={`border-2 p-3 ${c.actif ? "border-encre/30 bg-white" : "border-dashed border-encre/30 bg-kraft/40"}`}>
                    <p className="text-[14px] font-bold text-gris-brun mb-2">{c.seance_id ? o.seances.find((s) => s.id === c.seance_id)?.nom : "Forfait : toutes les séances"}</p>
                    {edition ? (
                      <FormAction action={majCategorie} bouton="Enregistrer" style="secondaire">
                        <input type="hidden" name="id" value={c.id} />
                        <div className="grid gap-3 md:grid-cols-[1.2fr_120px_1.6fr]">
                          <label><span className={etiquetteCls}>Nom</span><input name="libelle" defaultValue={c.libelle} required className={champCls} /></label>
                          <label><span className={etiquetteCls}>Prix ($)</span><input name="prix" type="number" step="0.01" min={0} defaultValue={(c.prix_cents / 100).toFixed(2)} required className={champCls} /></label>
                          <label><span className={etiquetteCls}>Description</span><input name="description" defaultValue={c.description} className={champCls} /></label>
                        </div>
                        <label className="flex items-center gap-2 min-h-[40px]"><input type="checkbox" name="actif" value="oui" defaultChecked={c.actif} /> En vente</label>
                      </FormAction>
                    ) : <p><strong>{c.libelle}</strong> : {c.prix_cents ? argent(c.prix_cents) : "gratuit"}{!c.actif && " (retiré de la vente)"}</p>}
                  </li>
                ))}
              </ul>
              {edition && (
                <details className="mt-4" open={!o.categories.length}><summary className="cursor-pointer font-bold">+ Ajouter un type de billet</summary>
                  <FormAction action={ajouterCategorie} bouton="Ajouter" className="mt-3">
                    <input type="hidden" name="billetterie" value={o.id} />
                    <div className="grid gap-3 md:grid-cols-[1.2fr_1.2fr_120px_1.4fr]">
                      <label><span className={etiquetteCls}>Vaut pour</span>
                        <select name="seance" className={champCls}>
                          {o.seances.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
                          <option value="">Toutes les séances (forfait)</option>
                        </select></label>
                      <label><span className={etiquetteCls}>Nom (ex. Adulte)</span><input name="libelle" required className={champCls} /></label>
                      <label><span className={etiquetteCls}>Prix ($)</span><input name="prix" type="number" step="0.01" min={0} required className={champCls} /></label>
                      <label><span className={etiquetteCls}>Description (ex. 16 ans et plus)</span><input name="description" className={champCls} /></label>
                    </div>
                  </FormAction>
                </details>
              )}
            </Carte>

            <Carte titre="Commandes">
              <Tableau entetes={["Quand", "Nom", "Billets", "Montant", "Statut", ""]} vide={!ks.length}>
                {ks.map((k) => (
                  <tr key={k.id}>
                    <td className="whitespace-nowrap" title={dateHeure(k.cree_le)}>{dateCourte(k.cree_le)}</td>
                    <td className="min-w-[160px]">{k.nom}<span className="block text-[13px] text-gris-brun whitespace-nowrap">{k.telephone}</span><span className="block text-[13px] text-gris-brun break-all">{k.courriel}</span></td>
                    <td>{(k.billets as unknown[]).length}</td>
                    <td className="whitespace-nowrap">{argent(k.montant_cents)}</td>
                    <td><Statut s={k.statut === "remboursee" ? "rembourse" : k.statut} /></td>
                    <td className="text-[14px]">
                      {edition && k.statut === "payee" && (
                        <FormAction action={rembourserCommande} bouton="Rembourser" style="danger" petit confirmer={`Rembourser ${argent(k.montant_cents)} à ${k.nom}? Ses billets seront refusés à l'entrée.`}>
                          <input type="hidden" name="id" value={k.id} />
                        </FormAction>
                      )}
                      <Historique entrees={journal.get(k.id)} recue={k.cree_le} libelleRecue="Commande commencée" />
                    </td>
                  </tr>
                ))}
              </Tableau>
            </Carte>
          </div>
        );
      })}

      {edition && !offres.some((o) => o.slug === "tire-de-tracteurs") && (
        <Carte titre="Créer la billetterie de la tire de tracteurs">
          <FormAction action={creerBilletterie} bouton="Créer">
            <input type="hidden" name="slug" value="tire-de-tracteurs" />
            <div className="grid gap-3 md:grid-cols-[1.4fr_1.2fr_120px]">
              <label><span className={etiquetteCls}>Nom</span><input name="nom" required defaultValue={`Tire de tracteurs ${new Date().getFullYear() + 1}`} className={champCls} /></label>
              <label><span className={etiquetteCls}>Lieu</span><input name="lieu" defaultValue="Piste de tire, Expo St-Isidore" className={champCls} /></label>
              <label><span className={etiquetteCls}>Préfixe des numéros</span><input name="prefixe" required defaultValue={`T${String(new Date().getFullYear() + 1).slice(2)}`} maxLength={6} className={champCls} /></label>
            </div>
          </FormAction>
        </Carte>
      )}
    </>
  );
}
