"use client";
// Bouton qui ouvre un panneau sur toute la largeur, sous la ligne (le bouton reste à sa place dans la rangée).
import { useState } from "react";

export default function BoutonDeroulant({ libelle, children }: { libelle: string; children: React.ReactNode }) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}
        className={`px-3 min-h-[40px] inline-flex items-center border-2 border-encre font-etiquette font-bold uppercase text-[14px] ${ouvert ? "bg-encre text-creme" : "bg-[#FBF6EC]"}`}>
        {libelle}
      </button>
      {ouvert && <div className="basis-full">{children}</div>}
    </>
  );
}
