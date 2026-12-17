import BoutonImprimer from "@/components/site/BoutonImprimer";
import { clientAdmin, exigerAdmin } from "@/lib/admin";
import { numeroBillet } from "@/lib/billets";
import { dateHeure } from "@/lib/format";

export const metadata = { title: "Liste imprimable des billets" };

// Plan C de la porte : si les cellulaires lâchent, on coche les noms sur papier.
export default async function Page({ searchParams }: { searchParams: Promise<{ b?: string }> }) {
  const sb = await clientAdmin();
  const [, { b }] = await Promise.all([exigerAdmin(), searchParams]);
  const { data: billetterie } = await sb.from("billetteries").select("id, nom, prefixe").eq("id", b ?? "").maybeSingle();
  if (!billetterie) return <p>Billetterie introuvable.</p>;
  const { data: billets } = await sb.from("billets")
    .select("id, numero, statut, commandes_billets!inner(nom, telephone, billetterie_id), categories_billet(libelle, seances_billet(nom))")
    .eq("commandes_billets.billetterie_id", billetterie.id).eq("statut", "valide").limit(20000);
  const lignes = (billets ?? []).map((x) => {
    const k = x.commandes_billets as unknown as { nom: string; telephone: string };
    const c = x.categories_billet as unknown as { libelle: string; seances_billet: { nom: string } | null };
    return { nom: k.nom, telephone: k.telephone, numero: numeroBillet(billetterie.prefixe, x.numero), quoi: `${c.libelle} · ${c.seances_billet?.nom ?? "Toutes"}` };
  }).sort((a, z) => a.nom.localeCompare(z.nom, "fr") || a.numero.localeCompare(z.numero));

  return (
    <div className="bg-white text-encre p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3 print:hidden">
        <p className="text-[15px]">Plan C si les cellulaires ne marchent pas : cochez chaque billet à l&apos;entrée. Imprimez la veille (les achats faits après ne sont pas sur la liste).</p>
        <BoutonImprimer />
      </div>
      <h1 className="font-affiche text-[24px]">{billetterie.nom} · {lignes.length} billets valides</h1>
      <p className="text-[13px] mb-3">Liste du {dateHeure(new Date().toISOString())}, par ordre alphabétique</p>
      <table className="w-full border-collapse text-[13px]">
        <thead><tr className="border-b-2 border-encre text-left"><th className="w-8">✓</th><th>Nom</th><th>Billet</th><th>Type</th><th>Téléphone</th></tr></thead>
        <tbody>
          {lignes.map((l) => (
            <tr key={l.numero} className="border-b border-encre/30 break-inside-avoid">
              <td><span className="inline-block h-4 w-4 border-2 border-encre align-middle" /></td>
              <td className="py-1 font-semibold">{l.nom}</td><td>{l.numero}</td><td>{l.quoi}</td><td className="whitespace-nowrap">{l.telephone}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
