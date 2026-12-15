"use client";
// Choix des dates d'un ajout de créneaux : un clic sur le premier jour, un clic sur le dernier,
// puis, au besoin, « répéter chaque semaine » pendant N semaines. Envoie une liste de champs « date ».
import { useMemo, useState } from "react";

const JOURS = ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"];
const MAX_SEMAINES = 26;

const versDate = (j: string) => new Date(j + "T12:00:00Z");
const versJour = (d: Date) => d.toISOString().slice(0, 10);
const plusJours = (j: string, n: number) => { const d = versDate(j); d.setUTCDate(d.getUTCDate() + n); return versJour(d); };
const ecart = (a: string, b: string) => Math.round((versDate(b).getTime() - versDate(a).getTime()) / 864e5);
const joli = (j: string, annee = false) =>
  versDate(j).toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long", ...(annee ? { year: "numeric" } : {}), timeZone: "UTC" });

export default function ChoixDates({ min, initial, repetition = true }: { min: string; initial?: string; repetition?: boolean }) {
  const [debut, setDebut] = useState<string | null>(initial ?? null);
  const [fin, setFin] = useState<string | null>(null);
  const [repeter, setRepeter] = useState(false);
  const [semaines, setSemaines] = useState(4);
  const [mois, setMois] = useState((initial ?? min).slice(0, 7));

  const dernier = fin ?? debut;
  const longueur = debut && dernier ? ecart(debut, dernier) + 1 : 0;
  const repetable = longueur > 0 && longueur <= 7;
  const nbSemaines = repeter && repetable ? semaines : 1;

  // Toutes les journées choisies (la période, répétée chaque semaine)
  const dates = useMemo(() => {
    if (!debut || !dernier) return [];
    const liste: string[] = [];
    for (let s = 0; s < nbSemaines; s++) for (let i = 0; i < longueur; i++) liste.push(plusJours(debut, s * 7 + i));
    return liste;
  }, [debut, dernier, longueur, nbSemaines]);
  const choisies = useMemo(() => new Set(dates), [dates]);

  const cliquer = (j: string) => {
    if (!debut || fin || j < debut) { setDebut(j); setFin(null); return; }
    setFin(j === debut ? null : j);
  };

  // Grille du mois affiché, semaines du lundi au dimanche
  const [a, m] = mois.split("-").map(Number);
  const decalage = (new Date(Date.UTC(a, m - 1, 1, 12)).getUTCDay() + 6) % 7;
  const nbJours = new Date(Date.UTC(a, m, 0, 12)).getUTCDate();
  const cases: (string | null)[] = [...Array<null>(decalage).fill(null), ...Array.from({ length: nbJours }, (_, i) => `${mois}-${String(i + 1).padStart(2, "0")}`)];
  while (cases.length % 7) cases.push(null);
  const changerMois = (n: number) => setMois(versJour(new Date(Date.UTC(a, m - 1 + n, 1, 12))).slice(0, 7));
  const titreMois = new Date(Date.UTC(a, m - 1, 1, 12)).toLocaleDateString("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" });
  const bouton = "min-h-[40px] min-w-[40px] border-2 border-encre bg-kraft font-bold";

  return (
    <fieldset>
      <legend className="block font-etiquette font-bold uppercase tracking-wide text-[13px] text-gris-brun mb-1">Dates</legend>
      <p className="text-[14px] text-gris-brun mb-2">Cliquez le <strong>premier jour</strong>, puis le <strong>dernier jour</strong>. Un seul clic = une seule journée.</p>

      <div className="border-2 border-encre bg-white p-2">
        <div className="flex items-center justify-between mb-2">
          <button type="button" onClick={() => changerMois(-1)} className={bouton} aria-label="Mois précédent">←</button>
          <span className="font-etiquette font-extrabold text-[17px] capitalize" aria-live="polite">{titreMois}</span>
          <button type="button" onClick={() => changerMois(1)} className={bouton} aria-label="Mois suivant">→</button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {JOURS.map((t) => <span key={t} className="font-etiquette font-bold uppercase text-[12px] text-gris-brun">{t}</span>)}
          {cases.map((j, i) => {
            if (!j) return <span key={`v${i}`} aria-hidden="true" />;
            const passe = j < min;
            const dansPeriode = !!debut && !!dernier && j >= debut && j <= dernier;
            const repete = !dansPeriode && choisies.has(j);
            const bout = j === debut || j === dernier;
            return (
              <button key={j} type="button" disabled={passe} onClick={() => cliquer(j)}
                aria-pressed={choisies.has(j)} aria-label={joli(j, true)}
                className={`min-h-[40px] border-2 font-etiquette font-bold text-[15px] transition-colors
                  ${passe ? "border-transparent text-gris-brun/40 cursor-not-allowed" : "hover:border-rouge"}
                  ${bout ? "bg-rouge text-creme border-rouge" : dansPeriode ? "bg-moutarde border-encre" : repete ? "bg-[#F3E1B0] border-dashed border-encre" : passe ? "" : "border-[#E8D9BA]"}`}>
                {Number(j.slice(8))}
              </button>
            );
          })}
        </div>
      </div>

      {repetition && <label className={`mt-3 flex items-center gap-2 min-h-[40px] ${repetable ? "" : "opacity-50"}`}>
        <input type="checkbox" checked={repeter && repetable} disabled={!repetable} onChange={(e) => setRepeter(e.target.checked)} />
        Répéter chaque semaine pendant
        <select value={semaines} disabled={!repetable || !repeter} onChange={(e) => setSemaines(Number(e.target.value))}
          className="border-2 border-encre bg-white px-2 min-h-[36px]">
          {Array.from({ length: MAX_SEMAINES - 1 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n} semaines</option>)}
        </select>
      </label>}
      {repetition && longueur > 7 && <p className="text-[13px] text-gris-brun">La répétition marche pour une période de 7 jours ou moins (ex. vendredi au dimanche).</p>}

      {/* Résumé en clair de ce qui sera créé */}
      <p className="mt-2 border-l-4 border-rouge bg-[#FBF6EC] px-3 py-2 text-[15px]" aria-live="polite">
        {!debut ? "Aucune date choisie." : nbSemaines > 1
          ? <>Chaque semaine, <strong>{longueur > 1 ? `du ${joli(debut).split(" ")[0]} au ${joli(dernier!).split(" ")[0]}` : `le ${joli(debut).split(" ")[0]}`}</strong>, du {joli(debut)} au {joli(dates[dates.length - 1], true)} : <strong>{dates.length} journées</strong>.</>
          : longueur > 1
            ? <>Du <strong>{joli(debut)}</strong> au <strong>{joli(dernier!, true)}</strong> : <strong>{longueur} journées</strong>.</>
            : <>Le <strong>{joli(debut, true)}</strong>. Cliquez un autre jour pour faire une période.</>}
      </p>
      {dates.map((d) => <input key={d} type="hidden" name="date" value={d} />)}
    </fieldset>
  );
}
