"use client";

import { useRouter } from "next/navigation";

/** Les deux listes déroulantes de la médiathèque (album, état) : la page change dès qu'on choisit. */
export default function FiltresMedias({ album, etat, albums }: { album: string; etat: string; albums: { cle: string; nom: string; nb: number }[] }) {
  const router = useRouter();
  const aller = (a: string, e: string) => router.push(`?album=${a}&etat=${e}`);
  const total = albums.reduce((s, a) => s + a.nb, 0);
  const select = "min-h-[40px] border-2 border-encre bg-white px-2 text-[15px] text-encre";
  const etiquette = "block mb-1 font-etiquette font-bold text-[13px] uppercase tracking-wide text-gris-brun";
  return (
    <form method="get" className="mb-5 flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()}>
      <label>
        <span className={etiquette}>Album</span>
        <select name="album" value={album} onChange={(e) => aller(e.target.value, etat)} className={`${select} min-w-[260px]`}>
          <option value="tout">Tous les albums ({total})</option>
          {albums.map((a) => <option key={a.cle} value={a.cle}>{a.nom} ({a.nb})</option>)}
        </select>
      </label>
      <label>
        <span className={etiquette}>Afficher</span>
        <select name="etat" value={etat} onChange={(e) => aller(album, e.target.value)} className={`${select} min-w-[170px]`}>
          <option value="toutes">Publiées et cachées</option>
          <option value="publiees">Publiées seulement</option>
          <option value="cachees">Cachées seulement</option>
        </select>
      </label>
    </form>
  );
}
