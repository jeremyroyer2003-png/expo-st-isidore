import ChoixPhoto, { type PhotoDispo } from "@/components/admin/ChoixPhoto";
import FormAction from "@/components/admin/FormAction";
import { enregistrerEvenement, majBandeau, supprimerEvenement } from "@/actions/admin/gestion";
import { ALBUMS } from "@/lib/albums";
import type { Evenement } from "@/lib/donnees";
import { cleBandeau, PHOTOS_ACTIVITE, PHOTOS_CATEGORIE, photoDuJour, photoEvenement, type SourcePhoto } from "@/lib/photos-programmation";
import { Carte, champCls, etiquetteCls, LectureSeule, Titre } from "@/components/admin/ui";
import { exigerAdmin, peutEditer } from "@/lib/admin";

export const metadata = { title: "Programmation" };

const CATS = [["animaux", "Animaux"], ["tire", "Tire"], ["spectacles", "Spectacles"], ["famille", "Famille"], ["kiosques", "Kiosques"], ["autres", "Autres"]];

type Ev = { id?: string; jour?: string; heure?: string; titre?: string; lieu?: string; prix?: string; description?: string; categories?: string[]; photo?: string; publie?: boolean; ordre?: number };

// D'où vient la photo automatique, en mots
const SOURCES: Record<SourcePhoto, string> = { choisie: "choisie à la main", titre: "d'après le titre", categorie: "photo générique de la catégorie" };
const NOMS_CATS: Record<string, string> = Object.fromEntries(CATS);

type Choix = { photos: PhotoDispo[]; albums: { cle: string; nom: string }[] };

function texteAuto(e: Ev) {
  if (!e.titre) return "selon le titre et la catégorie, une fois l'événement enregistré";
  const auto = photoEvenement({ titre: e.titre, jour: e.jour ?? "2027-07-15", categories: e.categories ?? [], photo: "" });
  return auto.source === "titre" ? "d'après le titre" : `photo générique de la catégorie ${NOMS_CATS[e.categories?.[0] ?? "autres"] ?? "Autres"}`;
}

function Champs({ e, choix }: { e: Ev; choix: Choix }) {
  const auto = e.titre ? photoEvenement({ titre: e.titre, jour: e.jour ?? "2027-07-15", categories: e.categories ?? [], photo: "" }).url : "";
  return (
    <>
      {e.id && <input type="hidden" name="id" value={e.id} />}
      <div className="grid gap-3 sm:grid-cols-3">
        <label><span className={etiquetteCls}>Date</span><input type="date" name="jour" required defaultValue={e.jour} className={champCls} /></label>
        <label><span className={etiquetteCls}>Heure</span><input name="heure" required defaultValue={e.heure} placeholder="19 h ou 17 h à 21 h" className={champCls} /></label>
        <label><span className={etiquetteCls}>Ordre dans la journée</span><input type="number" name="ordre" min={0} max={99} defaultValue={e.ordre ?? 0} className={champCls} /></label>
        <label className="sm:col-span-2"><span className={etiquetteCls}>Titre</span><input name="titre" required defaultValue={e.titre} className={champCls} /></label>
        <label><span className={etiquetteCls}>Lieu</span><input name="lieu" defaultValue={e.lieu} className={champCls} placeholder="Aréna, grand chapiteau…" /></label>
        <label><span className={etiquetteCls}>Prix (texte)</span><input name="prix" defaultValue={e.prix} className={champCls} placeholder="Gratuit, 15 $…" /></label>
        <div className="sm:col-span-3"><span className={etiquetteCls}>Photo</span>
          <ChoixPhoto name="photo" valeur={e.photo ?? ""} auto={auto} autoTexte={texteAuto(e)} photos={choix.photos} albums={choix.albums} />
        </div>
        <label className="sm:col-span-3"><span className={etiquetteCls}>Description</span><textarea name="description" rows={2} defaultValue={e.description} className={champCls} /></label>
      </div>
      <fieldset className="flex flex-wrap gap-4 items-center">
        <legend className={etiquetteCls}>Catégories</legend>
        {CATS.map(([v, t]) => <label key={v} className="flex items-center gap-1 min-h-[40px]"><input type="checkbox" name="categories" value={v} defaultChecked={e.categories?.includes(v)} /> {t}</label>)}
        <label className="flex items-center gap-1 min-h-[40px] ml-4 font-semibold"><input type="checkbox" name="publie" value="oui" defaultChecked={e.publie ?? true} /> Publié</label>
      </fieldset>
    </>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ annee?: string }> }) {
  const { sb, profil } = await exigerAdmin();
  const edition = peutEditer(profil);
  const { data: annees } = await sb.from("evenements").select("annee").order("annee", { ascending: false });
  const liste = [...new Set((annees ?? []).map((a) => a.annee))];
  const annee = Number((await searchParams).annee) || liste[0] || new Date().getFullYear();
  const [{ data }, { data: medias }, { data: bandeaux }] = await Promise.all([
    sb.from("evenements").select("*").eq("annee", annee).order("jour").order("ordre"),
    sb.from("medias").select("url, alt, categorie").eq("type", "photo").order("categorie").order("ordre"),
    sb.from("contenus").select("cle, valeur").like("cle", "bandeau_programmation_%"),
  ]);
  // Photos offertes dans le sélecteur : celles de la médiathèque, plus celles que le site utilise déjà pour la programmation
  const dejaUtilisees = [...new Set([...PHOTOS_ACTIVITE.flatMap(([, f]) => f.map((x) => `/images/photos/${x}-800.webp`)), ...Object.values(PHOTOS_CATEGORIE)])];
  const choix: Choix = {
    photos: [
      ...dejaUtilisees.map((url) => ({ url, alt: url.split("/").pop()!.replace("-800.webp", "").replace(/-/g, " "), album: "site" })),
      ...(medias ?? []).map((m) => ({ url: m.url, alt: m.alt, album: m.categorie })),
    ],
    albums: [{ cle: "site", nom: "Photos déjà sur le site" }, ...Object.entries(ALBUMS).map(([cle, nom]) => ({ cle, nom }))],
  };
  const bandeauDe = (jour: string) => (bandeaux ?? []).find((b) => b.cle === cleBandeau(jour))?.valeur ?? "";
  const parJour = new Map<string, Ev[]>();
  (data ?? []).forEach((e) => parJour.set(e.jour, [...(parJour.get(e.jour) ?? []), e]));

  return (
    <>
      <Titre sous="La page Programmation affiche la plus récente année qui a des événements publiés. Pour préparer 2027 sans rien montrer, décochez « Publié ». Chaque activité a une photo : choisie à la main, sinon trouvée d'après son titre, sinon la photo générique de sa catégorie (en orange : à remplacer si possible).">Programmation</Titre>
      {!edition && <LectureSeule />}
      <nav className="flex flex-wrap gap-2 mb-4" aria-label="Année">
        {liste.map((a) => <a key={a} href={`?annee=${a}`} aria-current={a === annee ? "page" : undefined}
          className={`px-3 min-h-[40px] inline-flex items-center border-2 border-encre font-etiquette font-bold no-underline ${a === annee ? "bg-encre text-creme" : "bg-[#FBF6EC]"}`}>{a}</a>)}
      </nav>
      {edition && (
        <Carte titre="Ajouter un événement" className="mb-6">
          <FormAction action={enregistrerEvenement} bouton="Ajouter l'événement"><Champs e={{}} choix={choix} /></FormAction>
        </Carte>
      )}
      <div className="grid gap-4">
        {[...parJour.entries()].map(([jour, evs]) => (
          <Carte key={jour} titre={<span className="first-letter:uppercase">{new Date(jour + "T12:00:00").toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>}>
            {edition && (
              <div className="mb-3 border-2 border-dashed border-encre/30 p-3">
                <FormAction action={majBandeau} bouton="Enregistrer le bandeau" style="secondaire" enLigne>
                  <input type="hidden" name="jour" value={jour} />
                  <div><span className={etiquetteCls}>Photo du bandeau de cette journée</span>
                    <ChoixPhoto name="photo" valeur={bandeauDe(jour)} auto={photoDuJour(evs as Evenement[])} autoTexte="la photo de l'activité vedette de la journée" photos={choix.photos} albums={choix.albums} />
                  </div>
                </FormAction>
              </div>
            )}
            <ul className="grid gap-2">
              {evs.map((e) => (
                <li key={e.id} className="border-t border-encre/15 pt-2">
                  <details>
                    <summary className="cursor-pointer text-[16px] flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photoEvenement(e as Evenement).url} alt="" className="h-[40px] w-[60px] shrink-0 object-cover border border-encre" />
                      <span><strong>{e.heure}</strong> · {e.titre} <span className="text-gris-brun">· {e.lieu}</span>{!e.publie && <span className="ml-2 text-rouge font-semibold">(brouillon)</span>}
                        <span className={`ml-2 text-[12px] font-etiquette font-bold uppercase tracking-wide ${photoEvenement(e as Evenement).source === "categorie" ? "text-rouille" : "text-gris-brun"}`}>· photo {SOURCES[photoEvenement(e as Evenement).source]}</span></span>
                    </summary>
                    {edition ? (
                      <div className="mt-3 grid gap-3">
                        <FormAction action={enregistrerEvenement} bouton="Enregistrer" enLigne={false}><Champs e={e} choix={choix} /></FormAction>
                        <FormAction action={supprimerEvenement} bouton="Supprimer" style="danger" confirmer={`Supprimer « ${e.titre} »?`}><input type="hidden" name="id" value={e.id} /></FormAction>
                      </div>
                    ) : <p className="mt-2 text-[15px]">{e.description}</p>}
                  </details>
                </li>
              ))}
            </ul>
          </Carte>
        ))}
      </div>
    </>
  );
}
