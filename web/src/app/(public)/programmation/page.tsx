import type { Metadata } from "next";
import Contenu, { meta } from "@/contenu-statique/programmation";
import { bandeauxProgrammation, evenements } from "@/lib/donnees";
import { jourLocal } from "@/lib/format";
import { evenementExpo, jsonLd } from "@/lib/referencement";

export const metadata: Metadata = {
  title: meta.titre.replace(" | Expo St-Isidore", ""),
  description: meta.description,
};

// Relue toutes les 5 minutes : un événement ajouté dans l'admin apparaît vite
export const revalidate = 300;

export default async function Page() {
  const [{ annee, liste }, bandeaux] = await Promise.all([evenements(), bandeauxProgrammation()]);
  const expo = evenementExpo(annee, [...new Set(liste.map((e) => e.jour))].sort(), jourLocal(new Date()));
  return (
    <>
      {expo && <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(expo)} />}
      <Contenu annee={annee} evenements={liste} bandeaux={bandeaux} />
    </>
  );
}
