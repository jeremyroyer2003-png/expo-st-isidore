import Link from "next/link";
import FormAction from "@/components/admin/FormAction";
import { ajouterVideo, majMedia, remplacerPhoto, supprimerMedia, televerserPhoto } from "@/actions/admin/medias";
import { Carte, champCls, etiquetteCls, LectureSeule, Titre } from "@/components/admin/ui";
import { exigerAdmin, peutEditer } from "@/lib/admin";
import { ALBUMS } from "@/lib/albums";

export const metadata = { title: "Médiathèque" };

type Media = { id: string; type: "photo" | "video"; url: string; vignette: string; alt: string; credit: string; categorie: string; publie: boolean; ordre: number };

// Où chaque album apparaît sur le site
const OU: Record<string, string> = {
  tire: "Page Photos", animaux: "Page Photos", soirees: "Page Photos", kiosques: "Page Photos", galerie: "Page Photos",
  visiteurs: "Envoyées par les visiteurs : à trier, rien n'est public avant d'être déplacé dans un album",
  comites: "Page Notre histoire : la photo de l'année la plus récente est affichée",
  videos: "Page Photos, section Vidéos",
};

function Albums({ defaut }: { defaut?: string }) {
  return (
    <select name="categorie" defaultValue={defaut ?? "galerie"} className={champCls}>
      {Object.entries(ALBUMS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ album?: string; etat?: string }> }) {
  const { sb, profil } = await exigerAdmin();
  const edition = peutEditer(profil);
  const { album = "tout", etat = "toutes" } = await searchParams;
  const { data } = await sb.from("medias").select("*").order("ordre").order("cree_le");
  const tous = (data ?? []) as Media[];

  // Groupes : un par album de photos, plus les vidéos
  const cleDe = (m: Media) => (m.type === "video" ? "videos" : m.categorie);
  const nomDe = (cle: string) => (cle === "videos" ? "Vidéos" : ALBUMS[cle] ?? cle);
  const cles = [...Object.keys(ALBUMS), "videos"];
  const garder = (m: Media) => etat === "toutes" || (etat === "publiees" ? m.publie : !m.publie);
  const groupes = cles
    .filter((c) => album === "tout" || album === c)
    .map((c) => {
      // Position = rang dans l'album (1, 2, 3…), calculée sur tout l'album, avant le filtre publiées / cachées
      const liste = tous.filter((m) => cleDe(m) === c).map((m, i) => ({ ...m, position: i + 1 }));
      return { cle: c, nom: nomDe(c), total: liste.length, liste: liste.filter(garder) };
    })
    .filter((g) => album !== "tout" || g.total > 0);

  const lien = (a: string, e: string) => `?album=${a}&etat=${e}`;
  const pastille = (actif: boolean) => `min-h-[36px] inline-flex items-center px-3 border-2 border-encre font-etiquette font-bold text-[13px] uppercase tracking-wide no-underline ${actif ? "bg-encre text-creme" : "bg-[#FBF6EC] text-encre hover:bg-kraft"}`;
  const nbParCle = (c: string) => tous.filter((m) => cleDe(m) === c).length;

  return (
    <>
      <Titre sous="Les photos sont numérotées 1, 2, 3… dans chaque album : la 1re est la couverture de l'album sur la page Photos. Une nouvelle photo va à la fin; une photo effacée fait remonter les suivantes. Pas de photos d'enfants identifiables, et seulement des photos dont l'Expo a les droits.">Médiathèque</Titre>
      {!edition && <LectureSeule />}

      {/* Filtres : un album à la fois, publiées ou cachées */}
      <nav aria-label="Filtrer la médiathèque" className="mb-5 grid gap-2">
        <div className="flex flex-wrap gap-1.5">
          <Link href={lien("tout", etat)} className={pastille(album === "tout")}>Tous ({tous.length})</Link>
          {cles.filter((c) => nbParCle(c) > 0 || c === album).map((c) => (
            <Link key={c} href={lien(c, etat)} className={pastille(album === c)}>{nomDe(c)} ({nbParCle(c)})</Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([["toutes", "Toutes"], ["publiees", "Publiées"], ["cachees", "Cachées"]] as const).map(([v, t]) => (
            <Link key={v} href={lien(album, v)} className={pastille(etat === v)}>{t}</Link>
          ))}
        </div>
      </nav>

      {edition && (
        <details className="mb-6 border-2 border-encre bg-[#FBF6EC]">
          <summary className="cursor-pointer list-none min-h-[44px] flex items-center px-4 font-etiquette font-bold uppercase tracking-wide text-[14px]">+ Ajouter une photo ou une vidéo</summary>
          <div className="grid gap-6 lg:grid-cols-2 p-4 border-t-2 border-encre">
            <div>
              <h3 className="mb-2 font-etiquette font-extrabold uppercase text-[14px]">Une photo</h3>
              <FormAction action={televerserPhoto} bouton="Téléverser">
                <label><span className={etiquetteCls}>Photo (JPEG, PNG ou WebP, 8 Mo au plus)</span><input type="file" name="fichier" accept="image/jpeg,image/png,image/webp" required className="block text-[15px]" /></label>
                <label><span className={etiquetteCls}>Description (lue par les lecteurs d&apos;écran)</span><input name="alt" required className={champCls} placeholder="Tracteur vert qui tire le traîneau devant la foule" /></label>
                <div className="grid grid-cols-2 gap-3">
                  <label><span className={etiquetteCls}>Album</span><Albums defaut={album !== "tout" && album !== "videos" ? album : undefined} /></label>
                  <label><span className={etiquetteCls}>Crédit</span><input name="credit" className={champCls} placeholder="Photo : …" /></label>
                </div>
                <p className="text-[13px] text-gris-brun">Elle prend le numéro suivant de l&apos;album (à la fin). Pour la photo du comité, le numéro est l&apos;année en cours.</p>
                <label className="flex items-center gap-2 min-h-[40px]"><input type="checkbox" name="publie" value="oui" defaultChecked /> Publier tout de suite</label>
              </FormAction>
            </div>
            <div>
              <h3 className="mb-2 font-etiquette font-extrabold uppercase text-[14px]">Une vidéo</h3>
              <FormAction action={ajouterVideo} bouton="Ajouter la vidéo">
                <label><span className={etiquetteCls}>Lien YouTube, Facebook ou Vimeo</span><input name="url" type="url" required className={champCls} placeholder="https://www.facebook.com/…" /></label>
                <label><span className={etiquetteCls}>Titre</span><input name="alt" required className={champCls} placeholder="Tire de tracteurs 2026, finale" /></label>
                <label><span className={etiquetteCls}>Image d&apos;aperçu (adresse d&apos;une photo, facultatif)</span><input name="vignette" className={champCls} /></label>
                <label><span className={etiquetteCls}>Crédit</span><input name="credit" className={champCls} /></label>
                <label className="flex items-center gap-2 min-h-[40px]"><input type="checkbox" name="publie" value="oui" defaultChecked /> Publier tout de suite</label>
              </FormAction>
            </div>
          </div>
        </details>
      )}

      {!groupes.length && <Carte><p className="text-gris-brun">Aucun média dans cet album.</p></Carte>}

      {groupes.map((g) => (
        <section key={g.cle} aria-labelledby={`album-${g.cle}`} className="mb-8">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-encre pb-1">
            <h2 id={`album-${g.cle}`} className="font-affiche text-[24px]">{g.nom} <span className="font-etiquette text-[15px] text-gris-brun">· {g.total} {g.cle === "videos" ? "vidéo" : "photo"}{g.total > 1 ? "s" : ""}</span></h2>
            <p className="text-[13px] text-gris-brun">{OU[g.cle]}</p>
          </div>
          {!g.liste.length && <p className="text-[14px] text-gris-brun">Rien à afficher avec ce filtre.</p>}
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {g.liste.map((m) => {
              const annee = g.cle === "comites";
              return (
                <li key={m.id} className={`bg-[#FBF6EC] border-2 border-encre ${m.publie ? "" : "opacity-70"}`}>
                  <div className="relative">
                    {m.type === "photo" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.vignette || m.url} alt={m.alt} loading="lazy" className="w-full aspect-[3/2] object-cover border-b-2 border-encre" />
                    ) : (
                      <a href={m.url} target="_blank" rel="noopener" className="grid place-items-center aspect-[3/2] bg-planche text-creme border-b-2 border-encre font-etiquette font-bold">▶ Vidéo</a>
                    )}
                    <span className="absolute left-2 top-2 border-2 border-encre bg-moutarde px-2 py-0.5 font-affiche text-[18px] leading-none">
                      {annee ? m.ordre : `#${m.position}`}
                    </span>
                    {!annee && m.position === 1 && g.cle !== "visiteurs" && <span className="absolute right-2 top-2 border-2 border-encre bg-rouge px-2 py-0.5 font-etiquette font-bold uppercase text-[12px] text-creme">Couverture</span>}
                    {!m.publie && <span className="absolute right-2 bottom-2 border-2 border-encre bg-creme px-2 py-0.5 font-etiquette font-bold uppercase text-[12px]">Cachée</span>}
                  </div>
                  <div className="p-3 grid gap-2">
                    {edition ? (
                      <>
                        <FormAction action={majMedia} bouton="Enregistrer" style="secondaire">
                          <input type="hidden" name="id" value={m.id} />
                          <label><span className={etiquetteCls}>Description</span><input name="alt" defaultValue={m.alt} required className={champCls} /></label>
                          <div className="grid grid-cols-[1fr_96px] gap-2">
                            {m.type === "photo"
                              ? <label><span className={etiquetteCls}>Album</span><Albums defaut={m.categorie} /></label>
                              : <span />}
                            <label>
                              <span className={etiquetteCls}>{annee ? "Année" : `Position (1-${g.total})`}</span>
                              <input name="ordre" type="number" min={annee ? 1900 : 1} max={annee ? 2100 : g.total} defaultValue={annee ? m.ordre : m.position} className={champCls} />
                            </label>
                          </div>
                          <label><span className={etiquetteCls}>Crédit</span><input name="credit" defaultValue={m.credit} className={champCls} /></label>
                          <label className="flex items-center gap-2"><input type="checkbox" name="publie" value="oui" defaultChecked={m.publie} /> Publiée</label>
                        </FormAction>
                        {m.type === "photo" && (
                          <details className="border-t border-encre/20 pt-2">
                            <summary className="cursor-pointer min-h-[36px] inline-flex items-center font-etiquette font-bold uppercase tracking-wide text-[13px] underline">Remplacer la photo</summary>
                            <div className="mt-2">
                              <FormAction action={remplacerPhoto} bouton="Remplacer" style="principal">
                                <input type="hidden" name="id" value={m.id} />
                                <label><span className={etiquetteCls}>Nouvelle photo</span><input type="file" name="fichier" accept="image/jpeg,image/png,image/webp" required className="block text-[14px]" /></label>
                                <label><span className={etiquetteCls}>Nouvelle description (facultatif)</span><input name="alt" className={champCls} placeholder="Vide = garder la description actuelle" /></label>
                                <label><span className={etiquetteCls}>Crédit</span><input name="credit" defaultValue={m.credit} className={champCls} /></label>
                                <p className="text-[13px] text-gris-brun">Même position, même album. L&apos;ancienne photo est effacée.</p>
                              </FormAction>
                            </div>
                          </details>
                        )}
                        <div className="border-t border-encre/20 pt-2">
                          <FormAction action={supprimerMedia} bouton="Supprimer" style="danger" enLigne petit confirmer="Supprimer ce média? Les suivantes de l'album remonteront d'un rang."><input type="hidden" name="id" value={m.id} /></FormAction>
                        </div>
                      </>
                    ) : (
                      <p className="text-[14px]">{m.alt}{m.credit && <><br /><span className="text-gris-brun">{m.credit}</span></>}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
