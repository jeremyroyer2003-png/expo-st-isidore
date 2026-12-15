"use client";

import { useEffect, useState } from "react";
import { enregistrerAppareil, envoyerAvisEssai, retirerAppareil } from "@/actions/admin/avis";

// Clé publique VAPID (base64url) -> octets, comme le demande pushManager.subscribe
function octets(cle: string) {
  const b = (cle + "=".repeat((4 - (cle.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const brut = atob(b);
  return Uint8Array.from([...brut].map((c) => c.charCodeAt(0)));
}

type Etat = "chargement" | "impossible" | "ios-installer" | "refuse" | "eteint" | "actif";

/**
 * Bouton « Recevoir les avis sur cet appareil ».
 * Inscrit le service worker de l'admin, demande la permission et garde l'appareil dans la base.
 * Sur iPhone, Apple n'envoie les avis qu'à l'admin ajoutée à l'écran d'accueil (iOS 16.4+) : on l'explique.
 */
export default function AvisAppareil({ compact = false }: { compact?: boolean }) {
  const [etat, setEtat] = useState<Etat>("chargement");
  const [message, setMessage] = useState("");
  const [occupe, setOccupe] = useState(false);
  const cle = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const installe = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !cle) {
        setEtat(ios && !installe ? "ios-installer" : "impossible");
        return;
      }
      if (Notification.permission === "denied") return setEtat("refuse");
      const reg = await navigator.serviceWorker.register("/sw-admin.js", { scope: "/admin" });
      const abo = await reg.pushManager.getSubscription();
      setEtat(abo ? "actif" : "eteint");
    })().catch(() => setEtat("impossible"));
  }, [cle]);

  const nomAppareil = () => {
    const ua = navigator.userAgent;
    const os = /iphone/i.test(ua) ? "iPhone" : /ipad/i.test(ua) ? "iPad" : /android/i.test(ua) ? "Android" : /mac/i.test(ua) ? "Mac" : /windows/i.test(ua) ? "Windows" : "Appareil";
    const nav = /edg\//i.test(ua) ? "Edge" : /chrome|crios/i.test(ua) ? "Chrome" : /firefox|fxios/i.test(ua) ? "Firefox" : /safari/i.test(ua) ? "Safari" : "";
    return `${os}${nav ? ` · ${nav}` : ""}`;
  };

  async function activer() {
    setOccupe(true); setMessage("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setEtat("refuse"); return; }
      const reg = await navigator.serviceWorker.register("/sw-admin.js", { scope: "/admin" });
      await navigator.serviceWorker.ready;
      const abo = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: octets(cle!) });
      const r = await enregistrerAppareil(JSON.parse(JSON.stringify(abo)), nomAppareil());
      if (!r.ok) throw new Error(r.erreur);
      setEtat("actif"); setMessage(r.message ?? "");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Impossible d'activer les avis sur cet appareil.");
    } finally { setOccupe(false); }
  }

  async function desactiver() {
    setOccupe(true); setMessage("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/admin");
      const abo = await reg?.pushManager.getSubscription();
      if (abo) { await retirerAppareil(abo.endpoint); await abo.unsubscribe(); }
      setEtat("eteint"); setMessage("Cet appareil ne recevra plus d'avis.");
    } finally { setOccupe(false); }
  }

  async function essai() {
    setOccupe(true); setMessage("");
    const r = await envoyerAvisEssai();
    setMessage(r.ok ? r.message ?? "" : r.erreur);
    setOccupe(false);
  }

  const bouton = "min-h-[44px] px-4 border-2 border-encre font-etiquette font-bold uppercase tracking-wide text-[14px] disabled:opacity-60";
  return (
    <div className={compact ? "grid gap-2" : "grid gap-3"}>
      {etat === "chargement" && <p className="text-gris-brun text-[15px]">Vérification de cet appareil…</p>}
      {etat === "impossible" && <p className="text-[15px]">Ce navigateur ne peut pas recevoir d&apos;avis. Essayez avec Chrome, Edge, Firefox ou Safari à jour.</p>}
      {etat === "ios-installer" && (
        <div className="text-[15px] grid gap-1">
          <p className="font-semibold">Sur iPhone, installez d&apos;abord l&apos;admin comme application :</p>
          <ol className="list-decimal pl-5 grid gap-1">
            <li>Dans Safari, touchez le bouton <strong>Partager</strong> (le carré avec une flèche vers le haut).</li>
            <li>Choisissez <strong>« Sur l&apos;écran d&apos;accueil »</strong>, puis <strong>Ajouter</strong>.</li>
            <li>Ouvrez <strong>Expo admin</strong> depuis l&apos;écran d&apos;accueil et revenez ici.</li>
          </ol>
          <p className="text-gris-brun">iOS 16.4 ou plus récent est nécessaire (Réglages &gt; Général &gt; Informations).</p>
        </div>
      )}
      {etat === "refuse" && <p className="text-[15px]">Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur (ou de l&apos;application), puis rechargez la page.</p>}
      {etat === "eteint" && (
        <button type="button" onClick={activer} disabled={occupe} className={`${bouton} bg-rouge text-creme`}>
          {occupe ? "Un instant…" : "Recevoir les avis sur cet appareil"}
        </button>
      )}
      {etat === "actif" && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 font-semibold text-[15px]"><span aria-hidden="true" className="h-3 w-3 rounded-full bg-olive" />Avis activés sur cet appareil</span>
          <button type="button" onClick={essai} disabled={occupe} className={`${bouton} bg-moutarde text-encre`}>Envoyer un avis d&apos;essai</button>
          <button type="button" onClick={desactiver} disabled={occupe} className={`${bouton} bg-creme text-encre`}>Ne plus recevoir ici</button>
        </div>
      )}
      {message && <p role="status" className="text-[15px]">{message}</p>}
    </div>
  );
}
