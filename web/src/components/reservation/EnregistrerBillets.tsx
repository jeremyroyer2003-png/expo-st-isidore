"use client";

// « Enregistrer mes billets sur mon cellulaire » : une image PNG par billet, dessinée dans le navigateur
// (le code QR + numéro, type, soirée, nom). Une photo s'ouvre toujours sans Internet, contrairement à la page
// ou au courriel. iPhone : feuille de partage (« Enregistrer les images » → Photos). Ailleurs : téléchargement.
import { useState } from "react";

export type BilletImage = { svg: string; numero: string; libelle: string; seance: string };

const L = 720, H = 1000;

async function dessiner(b: BilletImage, evenement: string, nom: string): Promise<File> {
  const c = document.createElement("canvas");
  c.width = L; c.height = H;
  const x = c.getContext("2d")!;
  x.fillStyle = "#FFFFFF"; x.fillRect(0, 0, L, H);
  x.fillStyle = "#2A1D14"; x.fillRect(0, 0, L, 120);
  x.lineWidth = 8; x.strokeStyle = "#1E140D"; x.strokeRect(4, 4, L - 8, H - 8);
  const texte = (t: string, y: number, taille: number, couleur: string, gras = true) => {
    let s = taille;
    do { x.font = `${gras ? "bold " : ""}${s}px Arial, Helvetica, sans-serif`; s -= 2; } while (x.measureText(t).width > L - 60 && s > 14);
    x.fillStyle = couleur; x.textAlign = "center"; x.fillText(t, L / 2, y);
  };
  texte("EXPO ST-ISIDORE", 54, 36, "#F3EAD8");
  texte(evenement, 98, 26, "#D9A441");
  // Le SVG du QR n'a qu'un viewBox : on lui donne une taille pour qu'il se dessine partout
  const svg = b.svg.replace("<svg", '<svg width="600" height="600"');
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    x.imageSmoothingEnabled = false;
    x.drawImage(img, 60, 140, 600, 600);
  } finally { URL.revokeObjectURL(url); }
  texte(b.numero, 810, 56, "#1E140D");
  texte(b.libelle, 862, 34, "#1E140D");
  texte(b.seance, 908, 28, "#5C4A39", false);
  texte(nom, 958, 26, "#5C4A39", false);
  const blob = await new Promise<Blob>((ok, non) => c.toBlob((b) => (b ? ok(b) : non(new Error("image"))), "image/png"));
  return new File([blob], `Billet ${b.numero}.png`, { type: "image/png" });
}

export default function EnregistrerBillets({ billets, evenement, nom }: { billets: BilletImage[]; evenement: string; nom: string }) {
  const [etat, setEtat] = useState<{ ok: boolean; texte: string } | null>(null);
  const [occupe, setOccupe] = useState(false);

  async function enregistrer() {
    setOccupe(true); setEtat(null);
    try {
      const fichiers: File[] = [];
      for (const b of billets) fichiers.push(await dessiner(b, evenement, nom));
      const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (iphone && navigator.canShare?.({ files: fichiers })) {
        try {
          await navigator.share({ files: fichiers, title: `Billets ${evenement}` });
          setEtat({ ok: true, texte: "Choisissez « Enregistrer les images » : vos billets seront dans Photos." });
        } catch (e) {
          if ((e as Error).name !== "AbortError") throw e;
        }
        return;
      }
      for (const f of fichiers) {
        const url = URL.createObjectURL(f);
        const a = document.createElement("a");
        a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        await new Promise((r) => setTimeout(r, 400));
      }
      setEtat({ ok: true, texte: `${fichiers.length} image${fichiers.length > 1 ? "s" : ""} dans vos téléchargements (Galerie ou Fichiers). Vérifiez en mode avion qu'elles s'ouvrent.` });
    } catch {
      setEtat({ ok: false, texte: "L'enregistrement n'a pas marché sur cet appareil. Faites une capture d'écran de chaque code QR, ou imprimez cette page." });
    } finally { setOccupe(false); }
  }

  return (
    <div>
      <button type="button" className="bouton bouton--orange" onClick={enregistrer} disabled={occupe}>
        {occupe ? "Préparation…" : `Enregistrer ${billets.length > 1 ? "mes billets" : "mon billet"} sur mon cellulaire`}
      </button>
      {etat && <p role="status" className={`mt-3 text-[17px] font-semibold ${etat.ok ? "text-encre" : "text-rouge"}`}>{etat.texte}</p>}
    </div>
  );
}
