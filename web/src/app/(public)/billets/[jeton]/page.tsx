import type { Metadata } from "next";
import QRCode from "qrcode";
import { detailCommande, lireJetonBillets } from "@/lib/billetterie";
import { supabaseConfigure } from "@/lib/env";
import { argent } from "@/lib/format";
import AvisReseau from "@/components/reservation/AvisReseau";
import EnregistrerBillets from "@/components/reservation/EnregistrerBillets";
import BoutonImprimer from "@/components/site/BoutonImprimer";

export const metadata: Metadata = { title: "Mes billets", robots: { index: false } };
export const dynamic = "force-dynamic";

const ETAT: Record<string, string> = { en_paiement: "Paiement pas encore reçu", expiree: "Commande non payée (expirée)", remboursee: "Commande remboursée" };

export default async function Page({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const id = supabaseConfigure() ? lireJetonBillets(jeton) : null;
  const d = id ? await detailCommande(id) : null;
  const valides = d?.statut === "payee" ? d.billets.filter((b) => b.statut === "valide") : [];
  const qr = await Promise.all(valides.map((b) => QRCode.toString(b.code, { type: "svg", errorCorrectionLevel: "M", margin: 2 })));

  return (
    <>
      <section className="heros heros--page heros--compact no-print" aria-labelledby="titre-heros">
        <div className="contenu heros__grille heros__grille--texte">
          <div className="heros__texte">
            <p className="billet"><span>Billets</span><span>{d?.billetterie.nom ?? "Expo"}</span></p>
            <h1 id="titre-heros" className="heros__titre"><span>{d ? "Mes" : "Lien"}</span> <span className="jaune">{d ? "billets" : "inactif"}</span></h1>
          </div>
        </div>
      </section>
      <section className="section-papier">
        <div className="contenu section-espacee">
          {!d ? (
            <p className="text-[18px] max-w-[680px] bg-creme cadre-affiche p-6">Ce lien ne correspond à aucune commande. Vérifiez qu&apos;il est complet, ou appelez le bureau au <a href="tel:+14188825649">418 882-5649</a>.</p>
          ) : d.statut !== "payee" ? (
            <p className="text-[18px] max-w-[680px] bg-creme cadre-affiche p-6">{ETAT[d.statut] ?? d.statut}. Questions : bureau, <a href="tel:+14188825649">418 882-5649</a>.</p>
          ) : (
            <>
              <div className="max-w-[680px] mb-6 no-print">
                <p className="text-[18px]">Bonjour {d.nom}. Présentez <strong>un code par personne</strong> au scan, à l&apos;entrée. {argent(d.montant_cents)} payé.</p>
                <AvisReseau className="my-5" />
                <div className="flex flex-wrap items-start gap-3">
                  <EnregistrerBillets evenement={d.billetterie.nom} nom={d.nom} billets={valides.map((b, i) => ({ svg: qr[i], numero: b.numero, libelle: b.libelle, seance: b.seance }))} />
                  <BoutonImprimer />
                </div>
                <p className="mt-3 text-[16px] text-gris-brun">Ou faites une capture d&apos;écran de chaque code ci-dessous.</p>
              </div>
              <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 billets-qr">
                {valides.map((b, i) => (
                  <li key={b.id} className="bg-white cadre-affiche p-4 text-center text-encre break-inside-avoid">
                    <p className="font-etiquette font-bold uppercase tracking-widest text-[14px]">{d.billetterie.nom}</p>
                    <div className="mx-auto my-2 w-full max-w-[260px] [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label={`Code QR du billet ${b.numero}`} dangerouslySetInnerHTML={{ __html: qr[i] }} />
                    <p className="font-affiche text-[22px]">{b.numero}</p>
                    <p className="text-[16px] font-semibold">{b.libelle}</p>
                    <p className="text-[15px] text-gris-brun">{b.seance}</p>
                  </li>
                ))}
              </ul>
              {d.billets.length > valides.length && <p className="note mt-4">{d.billets.length - valides.length} billet(s) annulé(s) ne sont pas affichés.</p>}
            </>
          )}
        </div>
      </section>
    </>
  );
}
