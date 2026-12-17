"use client";

import Link from "next/link";
import { useState } from "react";
import FormulaireSimple from "@/components/formulaires/FormulaireSimple";
import { acheterBillets } from "@/actions/billets";
import AvisReseau from "@/components/reservation/AvisReseau";

export type OffreBillets = {
  id: string;
  seances: { id: string; nom: string; quand: string; restantes: number | null }[];
  categories: { id: string; seance_id: string | null; libelle: string; description: string; prix_cents: number }[];
};

const argent = (c: number) =>
  c === 0 ? "Gratuit" : new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD", minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);

/** Achat de billets : une ligne par type de billet, groupée par séance (les forfaits à part). */
export default function FormulaireBillets({ offre }: { offre: OffreBillets }) {
  const [q, setQ] = useState<Record<string, number>>({});
  const total = offre.categories.reduce((s, c) => s + c.prix_cents * (q[c.id] ?? 0), 0);
  const nb = Object.values(q).reduce((s, n) => s + n, 0);
  const changer = (id: string, n: number) => setQ((x) => ({ ...x, [id]: Math.max(0, Math.min(20, n)) }));

  // Un forfait prend une place dans chaque soirée : il est limité par la soirée la plus pleine.
  const limites = offre.seances.flatMap((s) => (s.restantes == null ? [] : [s.restantes]));
  const groupes = [
    ...offre.seances.map((s) => ({ cle: s.id, titre: s.nom, sous: s.quand, restantes: s.restantes, cats: offre.categories.filter((c) => c.seance_id === s.id) })),
    { cle: "forfaits", titre: "Forfaits", sous: "Valables pour toutes les soirées", restantes: limites.length ? Math.min(...limites) : null, cats: offre.categories.filter((c) => !c.seance_id) },
  ].filter((g) => g.cats.length);

  return (
    <FormulaireSimple action={acheterBillets} id="form-billets" className="formulaire formulaire--etroit billetterie"
      bouton={total > 0 ? `Payer ${argent(total)} (${nb} billet${nb > 1 ? "s" : ""})` : "Choisir mes billets"} boutonEnCours="Ouverture du paiement sécurisé…">
      <input type="hidden" name="billetterie" value={offre.id} />
      <fieldset className="etape">
        <legend className="etape__titre">Vos billets</legend>
        {groupes.map((g) => {
          const complet = g.restantes === 0;
          return (
            <div key={g.cle} className="billetterie__groupe">
              <p className="billetterie__seance"><strong>{g.titre}</strong> <span>{g.sous}</span>
                {g.restantes != null && <span className="billetterie__places">{complet ? "Complet" : g.restantes <= 50 ? `${g.restantes} places restantes` : ""}</span>}</p>
              <ul className="billetterie__liste">
                {g.cats.map((c) => (
                  <li key={c.id} className="billetterie__ligne">
                    <span className="billetterie__libelle">{c.libelle}{c.description && <small>{c.description}</small>}</span>
                    <span className="billetterie__prix">{argent(c.prix_cents)}</span>
                    <span className="billetterie__qte">
                      <button type="button" onClick={() => changer(c.id, (q[c.id] ?? 0) - 1)} disabled={!q[c.id]} aria-label={`Un billet ${c.libelle} de moins`}>−</button>
                      <input type="number" name={`q_${c.id}`} min={0} max={20} inputMode="numeric" value={q[c.id] ?? 0} disabled={complet}
                        onChange={(e) => changer(c.id, Math.floor(Number(e.target.value)) || 0)} aria-label={`Nombre de billets ${c.libelle}`} />
                      <button type="button" onClick={() => changer(c.id, (q[c.id] ?? 0) + 1)} disabled={complet} aria-label={`Un billet ${c.libelle} de plus`}>+</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </fieldset>
      <fieldset className="etape">
        <legend className="etape__titre">Vos coordonnées</legend>
        <div className="coordonnees">
          <label className="champ"><span className="champ__etiquette">Nom complet</span><input type="text" name="nom" required autoComplete="name" /></label>
          <label className="champ"><span className="champ__etiquette">Téléphone</span><input type="tel" name="telephone" required autoComplete="tel" inputMode="tel" placeholder="418 555-1234" /></label>
          <label className="champ"><span className="champ__etiquette">Courriel (vos billets y sont envoyés)</span><input type="email" name="courriel" required autoComplete="email" /></label>
        </div>
        <label className="consentement">
          <input type="checkbox" name="consentement" value="oui" required />
          <span>J&apos;accepte que l&apos;Expo St-Isidore utilise ces renseignements pour mes billets, selon sa <Link href="/confidentialite">politique de confidentialité</Link>.</span>
        </label>
      </fieldset>
      <AvisReseau className="mb-5" />
      <p className="note">Paiement sécurisé par Stripe. Vous recevez un code QR par billet, par courriel.</p>
    </FormulaireSimple>
  );
}
