"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { basculerResponsabilite } from "@/actions/admin/avis";
import { changerRole } from "@/actions/admin/comptes";

type Section = { cle: string; nom: string };

/** Les sections d'un membre, en étiquettes : un clic allume ou éteint la responsabilité, enregistrée tout de suite. */
export function PucesSections({ membreId, nom, sections, actives }: { membreId: string; nom: string; sections: Section[]; actives: string[] }) {
  const router = useRouter();
  const [etat, setEtat] = useState(() => new Set(actives));
  const [erreur, setErreur] = useState("");
  const [, demarrer] = useTransition();

  const basculer = (cle: string) => {
    const actif = !etat.has(cle);
    const suivant = new Set(etat);
    if (actif) suivant.add(cle); else suivant.delete(cle);
    setEtat(suivant); setErreur("");
    demarrer(async () => {
      const r = await basculerResponsabilite(cle, membreId, actif);
      if (!r.ok) { setEtat(etat); setErreur(r.erreur); return; }
      router.refresh();
    });
  };

  return (
    <div>
      <ul className="flex flex-wrap gap-1.5" aria-label={`Sections de ${nom}`}>
        {sections.map((s) => {
          const on = etat.has(s.cle);
          return (
            <li key={s.cle}>
              <button type="button" aria-pressed={on} onClick={() => basculer(s.cle)}
                className={`min-h-[36px] px-2.5 border-2 font-etiquette font-bold text-[13px] uppercase tracking-wide transition-colors
                  ${on ? "border-encre bg-moutarde text-encre" : "border-encre/25 bg-transparent text-encre/50 hover:border-encre/60 hover:text-encre"}`}>
                {on ? "✓ " : ""}{s.nom}
              </button>
            </li>
          );
        })}
      </ul>
      {erreur && <p role="alert" className="mt-1 text-[13px] font-semibold text-rouge">{erreur}</p>}
    </div>
  );
}

/** Le rôle d'un membre : changé dès qu'on choisit dans la liste. */
export function RoleMembre({ membreId, nom, role, options }: { membreId: string; nom: string; role: string; options: { cle: string; nom: string }[] }) {
  const router = useRouter();
  const [valeur, setValeur] = useState(role);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  const changer = (nouveau: string) => {
    const avant = valeur;
    setValeur(nouveau); setMsg(null);
    demarrer(async () => {
      const fd = new FormData();
      fd.set("id", membreId); fd.set("role", nouveau);
      const r = await changerRole(fd);
      if (!r.ok) { setValeur(avant); setMsg({ ok: false, t: r.erreur }); return; }
      setMsg({ ok: true, t: "Enregistré" });
      router.refresh();
    });
  };

  return (
    <div>
      <select value={valeur} onChange={(e) => changer(e.target.value)} disabled={enCours} aria-label={`Rôle de ${nom}`}
        className="min-h-[40px] border-2 border-encre bg-white px-2 text-[15px] text-encre disabled:opacity-60">
        {options.map((o) => <option key={o.cle} value={o.cle}>{o.nom}</option>)}
      </select>
      {msg && <p role="status" className={`mt-1 text-[13px] font-semibold ${msg.ok ? "text-olive-fonce" : "text-rouge"}`}>{msg.t}</p>}
    </div>
  );
}
