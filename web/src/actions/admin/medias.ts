"use server";

// Médiathèque. Les positions sont gérées automatiquement : dans chaque album, les photos sont numérotées
// 1, 2, 3… sans trou ni doublon. Une nouvelle photo prend le numéro suivant; une photo effacée fait remonter
// les suivantes; mettre une photo à la position 3 décale les autres. La 1re est la couverture de l'album.
// Exception : l'album « Photo du comité », où le numéro est l'année de la photo (la plus récente est affichée).
import { ALBUMS } from "@/lib/albums";
import { revalidatePath } from "next/cache";
import { exigerRole, verifierEcriture } from "@/lib/admin";
import { ErreurSaisie, nombre, texte, traiter, type Resultat } from "@/lib/validation";

const CATEGORIES = Object.keys(ALBUMS);
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_OCTETS = 8 * 1024 * 1024;

type Sb = Awaited<ReturnType<typeof exigerRole>>["sb"];
type Groupe = { type: "photo" | "video"; categorie: string };

// L'album du comité est classé par année, pas par position
const parAnnee = (g: Groupe) => g.type === "photo" && g.categorie === "comites";

function rafraichir() {
  revalidatePath("/admin/medias");
  revalidatePath("/photos");
  revalidatePath("/histoire");
}

/**
 * Renumérote un album (ou les vidéos) en 1, 2, 3… sans trou.
 * Avec `place`, la photo indiquée est mise à cette position et les autres se décalent.
 */
async function renumeroter(sb: Sb, g: Groupe, place?: { id: string; position: number }) {
  if (parAnnee(g)) return;
  const { data } = await sb.from("medias").select("id, ordre").eq("type", g.type).eq("categorie", g.categorie)
    .order("ordre").order("cree_le");
  let liste = (data ?? []) as { id: string; ordre: number }[];
  if (place) {
    const elle = liste.find((x) => x.id === place.id);
    liste = liste.filter((x) => x.id !== place.id);
    const i = Math.max(0, Math.min(liste.length, Math.round(place.position) - 1));
    if (elle) liste.splice(i, 0, elle);
  }
  await Promise.all(liste.map((x, i) => (x.ordre === i + 1 ? null : sb.from("medias").update({ ordre: i + 1 }).eq("id", x.id))));
}

/** Le numéro suivant d'un album (nombre de photos + 1). */
async function suivant(sb: Sb, g: Groupe) {
  const { count } = await sb.from("medias").select("id", { count: "exact", head: true }).eq("type", g.type).eq("categorie", g.categorie);
  return (count ?? 0) + 1;
}

function fichierValide(fichier: FormDataEntryValue | null): File {
  if (!(fichier instanceof File) || !fichier.size) throw new ErreurSaisie("Choisissez une photo.");
  if (!TYPES.includes(fichier.type)) throw new ErreurSaisie("Format accepté : JPEG, PNG ou WebP.");
  if (fichier.size > MAX_OCTETS) throw new ErreurSaisie("La photo dépasse 8 Mo. Réduisez-la avant de la téléverser.");
  return fichier;
}

// ---------- Effacement différé ----------
// Une photo remplacée ou supprimée peut encore être affichée chez un visiteur qui a la page ouverte
// (images chargées en défilant, agrandissement). On garde donc l'ancien fichier 24 h avant de l'effacer :
// un petit fichier-marqueur « a-supprimer/<date>__<chemin> » dit quoi effacer et depuis quand.
// Le stockage traite « / » (même encodé) comme un dossier et refuse « ~ » : dans le nom du marqueur, « / » devient « + ».
const CORBEILLE = "a-supprimer";
const DELAI_MS = 24 * 3600 * 1000;
const versMarqueur = (chemin: string) => chemin.replaceAll("+", "").replaceAll("/", "+");
const depuisMarqueur = (nom: string) => nom.split("__").slice(1).join("__").replaceAll("+", "/");

async function effacerPlusTard(sb: Sb, chemin: string) {
  const { error } = await sb.storage.from("medias").upload(`${CORBEILLE}/${Date.now()}__${versMarqueur(chemin)}`, new Blob(["."], { type: "text/plain" }), { contentType: "text/plain", upsert: true });
  // Marqueur impossible : on efface tout de suite, comme avant (mieux qu'un fichier oublié pour toujours)
  if (error) await sb.storage.from("medias").remove([chemin]);
}

/** Efface les fichiers mis de côté depuis plus de 24 h (appelé à chaque changement dans la médiathèque). */
async function viderCorbeille(sb: Sb) {
  const { data } = await sb.storage.from("medias").list(CORBEILLE, { limit: 200 });
  const vieux = (data ?? []).filter((f) => Number(f.name.split("__")[0]) < Date.now() - DELAI_MS);
  if (!vieux.length) return;
  await sb.storage.from("medias").remove(vieux.flatMap((f) => [depuisMarqueur(f.name), `${CORBEILLE}/${f.name}`]));
}

async function televerserFichier(sb: Sb, categorie: string, fichier: File) {
  const ext = fichier.type === "image/png" ? "png" : fichier.type === "image/webp" ? "webp" : "jpg";
  const chemin = `${categorie}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  // Téléversement avec la session : la politique de stockage n'accepte que les éditeurs
  const { error } = await sb.storage.from("medias").upload(chemin, fichier, { contentType: fichier.type, upsert: false });
  if (error) throw new Error(error.message);
  return { chemin, url: sb.storage.from("medias").getPublicUrl(chemin).data.publicUrl };
}

// Les photos de départ (statique/…) vivent dans public/, et les vidéos sont des liens : rien à effacer du stockage
const dansLeStockage = (chemin: string) => !chemin.startsWith("statique/") && !chemin.startsWith("video/");

/** Téléverse une photo : elle prend le numéro suivant de son album (ou l'année, pour la photo du comité). */
export async function televerserPhoto(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const fichier = fichierValide(fd.get("fichier"));
    const alt = texte(fd, "alt", { requis: true, max: 600 });
    const categorie = texte(fd, "categorie", { requis: true, max: 20 });
    if (!CATEGORIES.includes(categorie)) throw new ErreurSaisie("Album inconnu.");
    const g: Groupe = { type: "photo", categorie };

    const { chemin, url } = await televerserFichier(sb, categorie, fichier);
    const ordre = parAnnee(g) ? (nombre(fd, "ordre", { min: 1900, max: 2100 }) ?? new Date().getFullYear()) : await suivant(sb, g);
    const r = await sb.from("medias").insert({
      chemin, type: "photo", url, vignette: url, alt, categorie,
      credit: texte(fd, "credit", { max: 200 }), publie: fd.get("publie") === "oui", ordre,
    }).select("id");
    if (r.error) await sb.storage.from("medias").remove([chemin]);
    verifierEcriture(r);
    rafraichir();
    return { ok: true, message: parAnnee(g) ? "Photo ajoutée." : `Photo ajoutée en position ${ordre}.` };
  });
}

/** Ajoute une vidéo (lien YouTube, Facebook ou Vimeo), à la fin de la liste des vidéos. */
export async function ajouterVideo(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const url = texte(fd, "url", { requis: true, max: 500 });
    if (!/^https:\/\/(www\.)?(youtube\.com|youtu\.be|facebook\.com|fb\.watch|vimeo\.com)\//.test(url)) {
      throw new ErreurSaisie("Collez un lien YouTube, Facebook ou Vimeo (https://…).");
    }
    const ordre = await suivant(sb, { type: "video", categorie: "galerie" });
    verifierEcriture(await sb.from("medias").insert({
      chemin: `video/${Date.now()}`, type: "video", url, vignette: texte(fd, "vignette", { max: 500 }),
      alt: texte(fd, "alt", { requis: true, max: 600 }), credit: texte(fd, "credit", { max: 200 }),
      categorie: "galerie", publie: fd.get("publie") === "oui", ordre,
    }).select("id"));
    rafraichir();
    return { ok: true, message: `Vidéo ajoutée en position ${ordre}.` };
  });
}

/**
 * Modifie une photo ou une vidéo. « Position » la place à ce rang dans son album (les autres se décalent).
 * Changer d'album l'envoie à la fin du nouvel album, et l'ancien album se renumérote.
 */
export async function majMedia(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const id = texte(fd, "id", { requis: true, max: 40 });
    const { data: avant } = await sb.from("medias").select("type, categorie, ordre").eq("id", id).maybeSingle();
    if (!avant) throw new ErreurSaisie("Ce média n'existe plus.");
    const type = avant.type as "photo" | "video";
    const categorie = type === "video" ? "galerie" : texte(fd, "categorie", { requis: true, max: 20 });
    if (!CATEGORIES.includes(categorie)) throw new ErreurSaisie("Album inconnu.");
    const ancien: Groupe = { type, categorie: avant.categorie };
    const nouveau: Groupe = { type, categorie };
    const changeAlbum = ancien.categorie !== nouveau.categorie;

    const champs: Record<string, unknown> = {
      alt: texte(fd, "alt", { requis: true, max: 600 }), credit: texte(fd, "credit", { max: 200 }), categorie,
      publie: fd.get("publie") === "oui",
    };
    if (parAnnee(nouveau)) champs.ordre = nombre(fd, "ordre", { min: 1900, max: 2100 }) ?? avant.ordre;
    else if (changeAlbum) champs.ordre = 99999; // à la fin du nouvel album, renuméroté juste après
    verifierEcriture(await sb.from("medias").update(champs).eq("id", id).select("id"));

    if (changeAlbum) {
      await renumeroter(sb, ancien);
      await renumeroter(sb, nouveau);
    } else {
      const position = nombre(fd, "ordre", { min: 1, max: 9999 });
      await renumeroter(sb, nouveau, position ? { id, position } : undefined);
    }
    rafraichir();
    return { ok: true, message: changeAlbum ? `Déplacée dans « ${ALBUMS[categorie]} », à la fin.` : "Enregistré." };
  });
}

/** Remplace le fichier d'une photo en gardant sa place, son album, sa description et son crédit (modifiables au passage). */
export async function remplacerPhoto(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const id = texte(fd, "id", { requis: true, max: 40 });
    const fichier = fichierValide(fd.get("fichier"));
    const { data: avant } = await sb.from("medias").select("type, categorie, chemin").eq("id", id).maybeSingle();
    if (!avant) throw new ErreurSaisie("Cette photo n'existe plus.");
    if (avant.type !== "photo") throw new ErreurSaisie("Seule une photo peut être remplacée par un fichier.");

    const { chemin, url } = await televerserFichier(sb, avant.categorie, fichier);
    const champs: Record<string, unknown> = { chemin, url, vignette: url };
    const alt = texte(fd, "alt", { max: 600 });
    const credit = texte(fd, "credit", { max: 200 });
    if (alt) champs.alt = alt;
    if (fd.has("credit")) champs.credit = credit;
    const r = await sb.from("medias").update(champs).eq("id", id).select("id");
    if (r.error) await sb.storage.from("medias").remove([chemin]);
    verifierEcriture(r);
    // L'ancien fichier ne sert plus : effacé dans 24 h (des visiteurs ont peut-être encore la page ouverte)
    if (dansLeStockage(avant.chemin)) await effacerPlusTard(sb, avant.chemin);
    await viderCorbeille(sb);
    rafraichir();
    return { ok: true, message: "Photo remplacée : même place, même album." };
  });
}

/** Supprime une photo ou une vidéo; les suivantes de l'album remontent d'un rang. */
export async function supprimerMedia(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const r = await sb.from("medias").delete().eq("id", texte(fd, "id", { requis: true, max: 40 })).select("chemin, type, categorie");
    verifierEcriture(r);
    const m = r.data![0] as { chemin: string; type: "photo" | "video"; categorie: string };
    if (dansLeStockage(m.chemin)) await effacerPlusTard(sb, m.chemin);
    await Promise.all([renumeroter(sb, { type: m.type, categorie: m.categorie }), viderCorbeille(sb)]);
    rafraichir();
    return { ok: true, message: "Supprimé. Les suivantes ont remonté d'un rang." };
  });
}

/**
 * Téléverse une photo depuis la programmation (sélecteur de photo de l'admin) et renvoie son adresse.
 * Elle va dans l'album « Photos de la programmation », qui n'est pas montré sur la page Photos.
 */
export async function televerserPhotoProgrammation(fd: FormData): Promise<Resultat & { url?: string }> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const fichier = fichierValide(fd.get("fichier"));
    const alt = texte(fd, "alt", { max: 600 }) || "Photo d'une activité de la programmation";
    const g: Groupe = { type: "photo", categorie: "programmation" };
    const { chemin, url } = await televerserFichier(sb, "programmation", fichier);
    const r = await sb.from("medias").insert({ chemin, type: "photo", url, vignette: url, alt, categorie: "programmation", credit: "", publie: true, ordre: await suivant(sb, g) }).select("id");
    if (r.error) await sb.storage.from("medias").remove([chemin]);
    verifierEcriture(r);
    revalidatePath("/admin/medias");
    return { ok: true, message: "Photo téléversée.", url };
  });
}
