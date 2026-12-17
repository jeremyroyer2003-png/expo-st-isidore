import type { Metadata } from "next";
import Contenu, { meta } from "@/contenu-statique/tire-de-tracteurs";
import FormulaireBillets from "@/components/reservation/FormulaireBillets";
import { libererBillets } from "@/actions/billets";
import { dateSeance, offrePublique } from "@/lib/billetterie";

export const metadata: Metadata = {
  title: meta.titre.replace(" | Expo St-Isidore", ""),
  description: meta.description,
};

export default async function Page({ searchParams }: { searchParams: Promise<{ annule?: string }> }) {
  const { annule } = await searchParams;
  // Retour de Stripe sans payer : les places retenues redeviennent libres tout de suite
  if (annule) await libererBillets(annule);
  const offre = await offrePublique("tire-de-tracteurs");
  const categories = offre?.categories.filter((c) => c.actif) ?? [];
  const ouverte = offre?.ventes_ouvertes && categories.length > 0;
  return (
    <Contenu billetterie={ouverte ? (
      <div className="grid gap-4">
        <p className="texte-nuit"><strong>Billetterie en ligne&nbsp;:</strong> achetez maintenant, recevez un code QR par billet et entrez sans attendre.</p>
        <FormulaireBillets offre={{
          id: offre!.id,
          seances: offre!.seances.map((s) => ({ id: s.id, nom: s.nom, quand: dateSeance(s), restantes: s.restantes })),
          categories: categories.map(({ id, seance_id, libelle, description, prix_cents }) => ({ id, seance_id, libelle, description, prix_cents })),
        }} />
      </div>
    ) : undefined} />
  );
}
