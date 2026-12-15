"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { basculerResponsabilite } from "@/actions/admin/avis";
import { changerRole, creerCompte } from "@/actions/admin/comptes";

/** Une case du tableau (un membre × une section) : un clic coche ou décoche, enregistré tout de suite. */
export function CaseSection({ membreId, nom, section, nomSection, actif }: { membreId: string; nom: string; section: string; nomSection: string; actif: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(actif);
  const [erreur, setErreur] = useState(false);
  const [enCours, demarrer] = useTransition();

  const basculer = () => {
    const suivant = !on;
    setOn(suivant); setErreur(false);
    demarrer(async () => {
      const r = await basculerResponsabilite(section, membreId, suivant);
      if (!r.ok) { setOn(!suivant); setErreur(true); return; }
      router.refresh();
    });
  };

  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={basculer} disabled={enCours}
      aria-label={`${nom} : responsable de ${nomSection}`} title={erreur ? "Non enregistré, réessayez" : undefined}
      className={`mx-auto grid h-7 w-7 place-items-center border-2 text-[14px] font-bold leading-none transition-colors disabled:opacity-60
        ${erreur ? "border-rouge bg-[#F8E1DC] text-rouge" : on ? "border-encre bg-moutarde text-encre" : "border-encre/30 bg-white text-transparent hover:border-encre"}`}>
      {erreur ? "!" : "✓"}
    </button>
  );
}

/** Le rôle d'un membre : changé dès qu'on choisit dans la liste. */
export function RoleMembre({ membreId, nom, role, options }: { membreId: string; nom: string; role: string; options: { cle: string; nom: string; court?: string }[] }) {
  const router = useRouter();
  const [valeur, setValeur] = useState(role);
  const [erreur, setErreur] = useState("");
  const [enCours, demarrer] = useTransition();

  const changer = (nouveau: string) => {
    const avant = valeur;
    setValeur(nouveau); setErreur("");
    demarrer(async () => {
      const fd = new FormData();
      fd.set("id", membreId); fd.set("role", nouveau);
      const r = await changerRole(fd);
      if (!r.ok) { setValeur(avant); setErreur(r.erreur); return; }
      router.refresh();
    });
  };

  return (
    <div>
      <select value={valeur} onChange={(e) => changer(e.target.value)} disabled={enCours} aria-label={`Rôle de ${nom}`}
        className="h-8 w-full border border-encre/40 bg-white px-1 text-[13px] text-encre hover:border-encre disabled:opacity-60">
        {options.map((o) => <option key={o.cle} value={o.cle} title={o.nom}>{o.court ?? o.nom}</option>)}
      </select>
      {erreur && <p role="alert" className="mt-1 text-[12px] font-semibold text-rouge">{erreur}</p>}
    </div>
  );
}

/** « Ajouter un membre » : un panneau qui s'ouvre au-dessus du tableau, avec Annuler et × pour le fermer. */
export function AjoutMembre({ roles }: { roles: { cle: string; nom: string }[] }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  const envoyer = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    demarrer(async () => {
      const r = await creerCompte(fd);
      setMsg(r.ok ? { ok: true, t: r.message ?? "Compte créé." } : { ok: false, t: r.erreur });
      if (r.ok) { form.reset(); router.refresh(); }
    });
  };
  const champ = "h-10 w-full border border-encre/40 bg-white px-2 text-[15px] text-encre focus:border-encre";
  const etiquette = "block mb-1 font-etiquette font-bold text-[13px] uppercase tracking-wide text-gris-brun";

  return (
    <>
      <button type="button" aria-expanded={ouvert} aria-controls="panneau-ajout" onClick={() => { setOuvert(!ouvert); setMsg(null); }}
        className={`min-h-[40px] px-4 border-2 border-encre font-etiquette font-bold uppercase tracking-wide text-[14px] ${ouvert ? "bg-creme text-encre" : "bg-rouge text-creme hover:bg-rouge-fonce"}`}>
        {ouvert ? "× Fermer" : "+ Ajouter un membre"}
      </button>
      {ouvert && (
        <div id="panneau-ajout" className="basis-full border-2 border-encre bg-creme p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="font-etiquette font-extrabold uppercase tracking-wide text-[16px]">Nouveau membre</h3>
            <button type="button" onClick={() => setOuvert(false)} aria-label="Fermer sans créer de compte"
              className="grid h-9 w-9 place-items-center border-2 border-encre bg-white text-[20px] leading-none hover:bg-kraft">×</button>
          </div>
          <form onSubmit={envoyer} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1.2fr_170px_1fr]">
            <label><span className={etiquette}>Nom</span><input name="nom" required className={champ} /></label>
            <label><span className={etiquette}>Courriel</span><input name="courriel" type="email" required className={champ} /></label>
            <label><span className={etiquette}>Rôle</span>
              <select name="role" defaultValue="editeur" className={champ}>{roles.map((r) => <option key={r.cle} value={r.cle}>{r.nom}</option>)}</select>
            </label>
            <label><span className={etiquette}>Mot de passe temporaire</span><input name="motdepasse" type="text" minLength={10} required autoComplete="off" placeholder="10 caractères ou plus" className={champ} /></label>
            <div className="sm:col-span-2 xl:col-span-4 flex flex-wrap items-center gap-3">
              <button type="submit" disabled={enCours} className="min-h-[40px] px-4 border-2 border-encre bg-rouge text-creme font-etiquette font-bold uppercase tracking-wide text-[14px] disabled:opacity-60">
                {enCours ? "Un instant…" : "Créer le compte"}
              </button>
              <button type="button" onClick={() => setOuvert(false)} className="min-h-[40px] px-4 border-2 border-encre bg-white font-etiquette font-bold uppercase tracking-wide text-[14px] hover:bg-kraft">Annuler</button>
              <p className="text-[13px] text-gris-brun">Transmettez le mot de passe de vive voix. Ses sections se cochent ensuite dans le tableau.</p>
            </div>
            {msg && <p role="status" className={`sm:col-span-2 xl:col-span-4 text-[14px] font-semibold ${msg.ok ? "text-olive-fonce" : "text-rouge"}`}>{msg.t}</p>}
          </form>
        </div>
      )}
    </>
  );
}
