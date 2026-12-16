// Affiché tout de suite quand on change de section : le menu reste en place et on voit que ça charge,
// au lieu d'un écran figé le temps que le serveur réponde (surtout sur cellulaire).
export default function Chargement() {
  return (
    <div role="status" aria-live="polite" className="grid gap-4">
      <p className="font-etiquette font-bold uppercase tracking-wide text-[15px] text-gris-brun">Chargement…</p>
      <div className="h-10 w-2/3 max-w-[420px] bg-encre/10 motion-safe:animate-pulse" />
      <div className="grid gap-3 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-28 border-[3px] border-encre/15 bg-[#FBF6EC] motion-safe:animate-pulse" />)}
      </div>
    </div>
  );
}
