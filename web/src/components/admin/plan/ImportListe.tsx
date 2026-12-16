"use client";

// Import d'une liste de véhicules (Excel ou CSV) : modèle à télécharger, aperçu ligne par ligne, puis placement.
import { useRef, useState } from "react";
import type { Objet } from "@/lib/plan-remisage";
import { analyser, COLONNES_MODELE, lireCsv, modeleCsv, placerLignes, type Analyse, type Feuille } from "@/lib/import-liste";

type Props = {
  objets: Objet[];
  marge: number;
  bouton: (actif?: boolean) => string;
  appliquer: (objets: Objet[], texte: string, ok: boolean) => void;
};

async function lireFichier(f: File): Promise<Feuille[]> {
  if (/\.csv$|\.txt$/i.test(f.name) || f.type === "text/csv") return [{ nom: f.name.replace(/\.[^.]+$/, ""), lignes: lireCsv(await f.text()) }];
  // Chargé seulement quand on importe un Excel (garde la page légère)
  const { default: lireXlsx } = await import("read-excel-file/browser");
  const feuilles = await lireXlsx(f);
  return feuilles.map((s) => ({ nom: s.sheet, lignes: s.data as Feuille["lignes"] }));
}

export default function ImportListe({ objets, marge, bouton, appliquer }: Props) {
  const fichierRef = useRef<HTMLInputElement>(null);
  const [analyse, setAnalyse] = useState<(Analyse & { fichier: string }) | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [remplacer, setRemplacer] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const dejaLa = objets.filter((o) => o.type === "vehicule").length;

  const telechargerModele = () => {
    const url = URL.createObjectURL(new Blob([modeleCsv()], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "modele-liste-remisage.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const ouvrir = async (f: File) => {
    setErreur(null); setOccupe(true);
    try {
      const feuilles = await lireFichier(f);
      const a = analyser(feuilles, objets);
      if (!a.lignes.length) setErreur(`Aucune ligne reconnue dans « ${f.name} ». Il faut au moins une colonne Longueur et une colonne Nom ou Type (voir le modèle).`);
      else setAnalyse({ ...a, fichier: f.name });
    } catch {
      setErreur(`Impossible de lire « ${f.name} ». Enregistrez-le en .xlsx ou en .csv, puis réessayez.`);
    } finally { setOccupe(false); }
  };

  const placer = () => {
    if (!analyse) return;
    setOccupe(true);
    // Laisser le bouton afficher « Placement… » avant le calcul
    setTimeout(() => {
      const base = remplacer ? objets.filter((o) => o.type !== "vehicule") : objets;
      const r = placerLignes(base, analyse.lignes, marge);
      const n = r.nouveaux.length + r.sansPlace.length;
      const texte = `${n} véhicule(s) importé(s) de « ${analyse.fichier} » : ${r.exacts} à la place indiquée, ${r.nouveaux.length - r.exacts} placés automatiquement`
        + (r.sansPlace.length ? `, ${r.sansPlace.length} sans place (mis à droite du plan : ${r.sansPlace.map((v) => v.nom).join(", ")})` : "")
        + ". Ctrl+Z pour annuler, Enregistrer pour garder.";
      appliquer([...base, ...r.nouveaux, ...r.sansPlace], texte, !r.sansPlace.length);
      setOccupe(false); setAnalyse(null); setRemplacer(false);
    }, 30);
  };

  const valides = analyse?.lignes.filter((l) => !l.erreurs.length) ?? [];
  const enErreur = analyse ? analyse.lignes.length - valides.length : 0;
  const exactes = valides.filter((l) => l.voie && l.rang).length;
  const plusieursFeuilles = new Set(analyse?.lignes.map((l) => l.feuille)).size > 1;

  return (
    <>
      <button type="button" className={bouton()} onClick={telechargerModele} title="Fichier à ouvrir dans Excel : une ligne par véhicule">Modèle de liste (Excel)</button>
      <button type="button" className={bouton()} disabled={occupe} onClick={() => fichierRef.current?.click()}>{occupe && !analyse ? "Lecture…" : "Importer une liste"}</button>
      <input ref={fichierRef} type="file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) ouvrir(f); e.target.value = ""; }} />
      {erreur && <p role="alert" className="w-full border-2 border-rouge bg-white px-2 py-1 text-[14px] text-rouge">{erreur}</p>}

      {analyse && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-encre/60 p-3 sm:p-8" role="dialog" aria-modal="true" aria-labelledby="titre-import"
          onKeyDown={(e) => { if (e.key === "Escape") setAnalyse(null); }}>
          <div className="w-full max-w-[1100px] border-[3px] border-encre bg-creme shadow-[6px_6px_0_#1E140D]">
            <div className="flex items-start justify-between gap-3 border-b-[3px] border-encre bg-[#FBF6EC] p-3">
              <div>
                <h2 id="titre-import" className="font-etiquette font-extrabold text-[20px]">Aperçu de l&apos;import : {analyse.fichier}</h2>
                <p className="text-[14px] text-gris-brun">Rien n&apos;est encore placé. Vérifiez les lignes, puis cliquez « Placer ».</p>
              </div>
              <button type="button" className={bouton()} onClick={() => setAnalyse(null)} autoFocus>✕ Fermer</button>
            </div>

            <div className="grid gap-3 p-3 text-[14px]">
              <div className="flex flex-wrap gap-2">
                <span className="border-2 border-encre bg-white px-2 py-1"><b>{valides.length}</b> prêt(s) à placer</span>
                {exactes > 0 && <span className="border-2 border-encre bg-white px-2 py-1"><b>{exactes}</b> avec grange, voie et rang (place exacte)</span>}
                {enErreur > 0 && <span className="border-2 border-rouge bg-white px-2 py-1 text-rouge"><b>{enErreur}</b> ligne(s) ignorée(s) à cause d&apos;une erreur</span>}
              </div>
              <p>
                <b>Colonnes reconnues :</b> {analyse.colonnes.map((c) => `${c.titre} → ${COLONNES_MODELE.find((m) => m.champ === c.champ)?.titre}`).join(" · ")}
                {analyse.ignorees.length > 0 && <><br /><b>Colonnes ignorées :</b> {analyse.ignorees.join(", ")}</>}
                {analyse.feuillesSansTitres.length > 0 && <><br /><b>Feuilles sans titres reconnus (ignorées) :</b> {analyse.feuillesSansTitres.join(", ")}</>}
              </p>

              <div className="max-h-[50vh] overflow-auto border-2 border-encre bg-white">
                <table className="w-full border-collapse text-[13px]">
                  <thead className="sticky top-0 bg-kraft text-left">
                    <tr>{["Ligne", "Nom", "Long.", "Larg.", "Haut.", "Grange", "Voie", "Rang", "Payé", "Rentré", "Remarques"].map((t) => <th key={t} className="border-b-2 border-encre px-1.5 py-1 font-etiquette">{t}</th>)}</tr>
                  </thead>
                  <tbody>
                    {analyse.lignes.map((l) => (
                      <tr key={`${l.feuille}-${l.numero}`} className={l.erreurs.length ? "bg-[#F6D6CF]" : l.avertissements.length ? "bg-[#FBF0D2]" : ""}>
                        <td className="border-b border-kraft px-1.5 py-0.5 text-gris-brun">{plusieursFeuilles ? `${l.feuille} · ` : ""}{l.numero}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{l.nom}{l.type && l.type !== l.nom ? <span className="text-gris-brun"> · {l.type}</span> : null}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{l.l != null ? `${Math.round(l.l * 10) / 10}` : "—"}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{Math.round(l.w * 10) / 10}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{Math.round(l.h * 10) / 10}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{l.grange?.nom ?? (l.grangeTexte ? <s>{l.grangeTexte}</s> : "auto")}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{l.voie ?? ""}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{l.rang ?? ""}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{l.paye ? "oui" : "non"}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">{l.rentre ? "oui" : ""}</td>
                        <td className="border-b border-kraft px-1.5 py-0.5">
                          {l.erreurs.map((e) => <span key={e} className="block font-bold text-rouge">{e}</span>)}
                          {l.avertissements.map((e) => <span key={e} className="block">{e}</span>)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-5 w-5" checked={remplacer} onChange={(e) => setRemplacer(e.target.checked)} disabled={!dejaLa} />
                  <span>Retirer d&apos;abord les {dejaLa} véhicule(s) déjà dans le plan {dejaLa ? "" : "(aucun)"}</span>
                </label>
                <div className="flex gap-2">
                  <button type="button" className={bouton()} onClick={() => setAnalyse(null)}>Annuler</button>
                  <button type="button" className={bouton(true)} disabled={!valides.length || occupe} onClick={placer}>{occupe ? "Placement…" : `Placer ${valides.length} véhicule(s)`}</button>
                </div>
              </div>
              {!remplacer && dejaLa > 0 && <p className="text-gris-brun">Les véhicules déjà dans le plan ne bougent pas : la liste se place autour d&apos;eux.</p>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
