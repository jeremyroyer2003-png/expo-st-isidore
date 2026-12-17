import { AVIS_RESEAU } from "@/lib/avis-reseau";

/** Encadré bien visible : pas d'Internet sur le terrain, téléchargez vos billets avant de partir. */
export default function AvisReseau({ className = "" }: { className?: string }) {
  return (
    <div role="note" className={`border-[3px] border-encre bg-moutarde text-encre p-4 sm:p-5 shadow-[6px_6px_0_#1E140D] ${className}`}>
      <p className="font-affiche text-[20px] sm:text-[22px] leading-tight uppercase">{AVIS_RESEAU.titre}</p>
      <p className="mt-2 text-[17px] leading-snug font-semibold">{AVIS_RESEAU.texte}</p>
    </div>
  );
}
