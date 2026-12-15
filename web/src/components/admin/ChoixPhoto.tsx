"use client";

import { useRef, useState, useTransition } from "react";
import { televerserPhotoProgrammation } from "@/actions/admin/medias";

export type PhotoDispo = { url: string; alt: string; album: string };

/**
 * Sélecteur de photo de l'admin (programmation) : montre la photo qui sera vraiment affichée et d'où elle vient,
 * permet d'en choisir une dans la médiathèque, d'en téléverser une nouvelle, ou de revenir à l'automatique.
 * La valeur choisie part avec le formulaire dans un champ caché `name` (vide = automatique).
 */
export default function ChoixPhoto({ name, valeur, auto, autoTexte, photos, albums }: {
  name: string;
  valeur: string;
  auto: string;
  autoTexte: string;
  photos: PhotoDispo[];
  albums: { cle: string; nom: string }[];
}) {
  const [choisie, setChoisie] = useState(valeur);
  const [ouvert, setOuvert] = useState(false);
  const [album, setAlbum] = useState("tout");
  const [erreur, setErreur] = useState("");
  const [enCours, demarrer] = useTransition();
  const fichier = useRef<HTMLInputElement>(null);

  const affichee = choisie || auto;
  const visibles = photos.filter((p) => album === "tout" || p.album === album);

  const televerser = (f: File) => {
    setErreur("");
    const fd = new FormData();
    fd.set("fichier", f);
    demarrer(async () => {
      const r = await televerserPhotoProgrammation(fd);
      if (!r.ok) { setErreur(r.erreur); return; }
      if (r.url) { setChoisie(r.url); setOuvert(false); }
    });
  };

  const bouton = "min-h-[36px] px-3 border-2 border-encre font-etiquette font-bold uppercase tracking-wide text-[12px] disabled:opacity-60";
  return (
    <div className="grid gap-2">
      <input type="hidden" name={name} value={choisie} />
      <div className="flex flex-wrap items-start gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {affichee ? <img src={affichee} alt="" className="h-[84px] w-[126px] object-cover border-2 border-encre bg-kraft" /> : <span className="grid h-[84px] w-[126px] place-items-center border-2 border-dashed border-encre/40 text-[12px] text-gris-brun">Aucune</span>}
        <div className="grid gap-1.5">
          <p className="text-[13px]">
            {choisie
              ? <><strong className="text-olive-fonce">Choisie à la main</strong></>
              : <><strong>Automatique</strong> <span className="text-gris-brun">· {autoTexte}</span></>}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setOuvert(true)} className={`${bouton} bg-moutarde text-encre`}>Choisir une photo</button>
            <button type="button" onClick={() => fichier.current?.click()} disabled={enCours} className={`${bouton} bg-white text-encre`}>{enCours ? "Téléversement…" : "Téléverser"}</button>
            {choisie && <button type="button" onClick={() => setChoisie("")} className={`${bouton} bg-white text-encre`}>Revenir à l&apos;automatique</button>}
          </div>
          <input ref={fichier} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) televerser(f); e.target.value = ""; }} />
          {erreur && <p role="alert" className="text-[13px] font-semibold text-rouge">{erreur}</p>}
          {choisie && <p className="text-[12px] text-gris-brun">N&apos;oubliez pas d&apos;enregistrer l&apos;événement.</p>}
        </div>
      </div>

      {ouvert && (
        <div role="dialog" aria-modal="true" aria-label="Choisir une photo" className="fixed inset-0 z-50 grid place-items-center bg-encre/60 p-3" onClick={() => setOuvert(false)}>
          <div className="w-full max-w-[980px] max-h-[88vh] overflow-hidden flex flex-col border-[3px] border-encre bg-creme" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-encre p-3">
              <h3 className="font-etiquette font-extrabold uppercase tracking-wide text-[16px]">Choisir une photo</h3>
              <div className="flex items-center gap-2">
                <select value={album} onChange={(e) => setAlbum(e.target.value)} aria-label="Album" className="min-h-[36px] border-2 border-encre bg-white px-2 text-[14px]">
                  <option value="tout">Tous les albums ({photos.length})</option>
                  {albums.map((a) => <option key={a.cle} value={a.cle}>{a.nom} ({photos.filter((p) => p.album === a.cle).length})</option>)}
                </select>
                <button type="button" onClick={() => setOuvert(false)} aria-label="Fermer" className="grid h-9 w-9 place-items-center border-2 border-encre bg-white text-[20px] leading-none">×</button>
              </div>
            </div>
            <ul className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 overflow-y-auto p-3">
              {visibles.map((p) => (
                <li key={p.url}>
                  <button type="button" onClick={() => { setChoisie(p.url); setOuvert(false); }} title={p.alt}
                    className={`block w-full border-2 ${p.url === choisie ? "border-rouge" : "border-transparent hover:border-encre"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={p.alt} loading="lazy" className="w-full aspect-[3/2] object-cover" />
                  </button>
                </li>
              ))}
              {!visibles.length && <li className="col-span-full text-gris-brun">Aucune photo dans cet album.</li>}
            </ul>
            <p className="border-t-2 border-encre p-2 text-[12px] text-gris-brun">Une photo qui n&apos;est pas encore dans la médiathèque : fermez et cliquez « Téléverser ».</p>
          </div>
        </div>
      )}
    </div>
  );
}
