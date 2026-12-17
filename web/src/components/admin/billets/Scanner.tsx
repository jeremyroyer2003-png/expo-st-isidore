"use client";
// Page Scanner de la porte. Fonctionne SANS Internet une fois préparée :
// - la liste des billets est gardée dans le cellulaire (IndexedDB);
// - le QR est lu par la caméra (lecteur intégré de Chrome, sinon jsQR, sur iPhone);
// - la signature du billet est vérifiée avec la clé publique (WebCrypto Ed25519) : un faux QR est refusé,
//   et un billet acheté après la mise à jour de la liste passe quand même;
// - chaque entrée est barrée dans le cellulaire, puis envoyée au serveur dès que le réseau revient.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

type Seance = { id: string; nom: string; debut: string };
type Liste = {
  genere_le: string;
  billetteries: { id: string; nom: string; seances: Seance[] }[];
  billets: { id: string; n: string; nom: string; cat: string; s: string | null; ok: boolean }[];
  entrees: { b: string; s: string; le: string }[];
};
type Entree = { billet: string; seance: string; le: string; appareil: string };
type Verdict = { couleur: "vert" | "rouge" | "orange"; titre: string; detail: string };

// ---------- Petit coffre IndexedDB (clé -> valeur) ----------
function coffre() {
  return new Promise<IDBDatabase>((ok, ko) => {
    const r = indexedDB.open("expo-scanner", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}
async function lire<T>(cle: string): Promise<T | undefined> {
  const db = await coffre();
  return new Promise((ok, ko) => { const r = db.transaction("kv").objectStore("kv").get(cle); r.onsuccess = () => ok(r.result as T); r.onerror = () => ko(r.error); });
}
async function ecrire(cle: string, valeur: unknown) {
  const db = await coffre();
  return new Promise<void>((ok, ko) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(valeur, cle); t.oncomplete = () => ok(); t.onerror = () => ko(t.error); });
}

// ---------- Lecture et vérification du QR ----------
function deB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const o = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i);
  return o;
}
const versUuid = (o: Uint8Array) => {
  const h = [...o].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
type Code = { billet: string; seance: string | null; signe: Uint8Array<ArrayBuffer>; signature: Uint8Array<ArrayBuffer> };
function lireCode(texte: string): Code | null {
  const m = /^EXPO1\.([A-Za-z0-9_-]{22})\.(T|[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{86})$/.exec(texte.trim());
  if (!m) return null;
  return {
    billet: versUuid(deB64(m[1])), seance: m[2] === "T" ? null : versUuid(deB64(m[2])),
    signe: new TextEncoder().encode(`EXPO1.${m[1]}.${m[2]}`), signature: deB64(m[3]),
  };
}

const heureCourte = (iso: string) => new Date(iso).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", timeZone: "America/Toronto" });
const COULEURS = { vert: "bg-[#2E7D32] text-white", rouge: "bg-[#B71C1C] text-white", orange: "bg-[#E8A33D] text-encre" };

export default function Scanner({ cle }: { cle: string }) {
  const [liste, setListe] = useState<Liste | null>(null);
  const [seanceId, setSeanceId] = useState("");
  const [attente, setAttente] = useState<Entree[]>([]);
  const [locales, setLocales] = useState<Record<string, string>>({});   // « billet|séance » -> heure, barrés dans ce cellulaire
  const [problemes, setProblemes] = useState<{ texte: string; le: string }[]>([]);
  // Réseau : suivi directement par le navigateur
  const enLigne = useSyncExternalStore((f) => { addEventListener("online", f); addEventListener("offline", f); return () => { removeEventListener("online", f); removeEventListener("offline", f); }; },
    () => navigator.onLine, () => true);
  const [message, setMessage] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [camera, setCamera] = useState(false);
  const [recherche, setRecherche] = useState("");
  const [saisie, setSaisie] = useState("");
  const [pretHorsLigne, setPretHorsLigne] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const cleCrypto = useRef<CryptoKey | null | undefined>(undefined);
  const dernier = useRef({ texte: "", le: 0 });
  // Dernier état connu, lu par les fonctions appelées hors du rendu (caméra, envois)
  const etat = useRef({ liste, seanceId, locales, attente });
  useEffect(() => { etat.current = { liste, seanceId, locales, attente }; });
  const appareil = useRef("");

  // ---------- Démarrage : tout ce qui est gardé dans le cellulaire ----------
  useEffect(() => {
    (async () => {
      const [l, s, a, loc, app] = await Promise.all([lire<Liste>("liste"), lire<string>("seance"), lire<Entree[]>("attente"), lire<Record<string, string>>("locales"), lire<string>("appareil")]);
      if (l) setListe(l);
      if (a) setAttente(a);
      if (loc) setLocales(loc);
      appareil.current = app || `${/android/i.test(navigator.userAgent) ? "Android" : /iphone|ipad/i.test(navigator.userAgent) ? "iPhone" : "Ordi"}-${Math.random().toString(36).slice(2, 6)}`;
      if (!app) await ecrire("appareil", appareil.current);
      // Séance : celle choisie avant, sinon celle d'aujourd'hui
      const toutes = l?.billetteries.flatMap((b) => b.seances) ?? [];
      const auj = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Toronto" });
      setSeanceId(s && toutes.some((x) => x.id === s) ? s : toutes.find((x) => new Date(x.debut).toLocaleDateString("sv-SE", { timeZone: "America/Toronto" }) === auj)?.id ?? toutes[0]?.id ?? "");
    })().catch(() => setMessage("La mémoire du cellulaire n'est pas accessible (navigation privée?)."));
    // La page elle-même est gardée par le service worker (sw-admin.js) pour s'ouvrir sans réseau
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw-admin.js", { scope: "/admin" }).catch(() => {});
    caches?.match("/admin/scanner").then((r) => setPretHorsLigne(!!r)).catch(() => {});
  }, []);

  const billetsParId = useMemo(() => new Map((liste?.billets ?? []).map((b) => [b.id, b])), [liste]);
  const seances = useMemo(() => liste?.billetteries.flatMap((b) => b.seances) ?? [], [liste]);
  const entreesServeur = useMemo(() => new Map((liste?.entrees ?? []).map((e) => [`${e.b}|${e.s}`, e.le])), [liste]);
  const seance = seances.find((s) => s.id === seanceId);
  const entresIci = Object.keys(locales).filter((k) => k.endsWith(`|${seanceId}`)).length;
  const entresTotal = new Set([...entreesServeur.keys(), ...Object.keys(locales)].filter((k) => k.endsWith(`|${seanceId}`))).size;

  // ---------- Télécharger la liste et envoyer les entrées ----------
  const envoyer = useCallback(async () => {
    const a = etat.current.attente;
    if (!a.length || !navigator.onLine) return;
    try {
      const r = await fetch("/admin/scanner/envoi", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entrees: a }), redirect: "manual" });
      if (r.status === 401 || r.type === "opaqueredirect") { setMessage("Session expirée : reconnectez-vous (avec réseau) pour envoyer les entrées. Elles restent gardées ici."); return; }
      if (!r.ok) return;
      const j = await r.json() as { problemes: { billet_id: string; deja_le: string | null; statut: string }[] };
      // Retire seulement ce qui a été envoyé (d'autres scans ont pu s'ajouter entre-temps)
      const envoyes = new Set(a.map((e) => `${e.billet}|${e.seance}|${e.le}`));
      setAttente((x) => { const reste = x.filter((e) => !envoyes.has(`${e.billet}|${e.seance}|${e.le}`)); ecrire("attente", reste); return reste; });
      if (j.problemes.length) {
        const parId = new Map((etat.current.liste?.billets ?? []).map((b) => [b.id, b]));
        setProblemes((p) => [...j.problemes.map((x) => {
          const b = parId.get(x.billet_id);
          const qui = b ? `${b.n} (${b.nom})` : "Billet inconnu";
          const texte = x.statut === "doublon" ? `${qui} : déjà entré à ${x.deja_le ? heureCourte(x.deja_le) : "?"} sur un autre appareil` : x.statut === "annule" ? `${qui} : entré alors qu'il était remboursé` : `${qui} : ${x.statut}`;
          return { texte, le: new Date().toISOString() };
        }), ...p].slice(0, 50));
      }
    } catch { /* hors ligne : on réessaiera */ }
  }, []);

  const preparer = useCallback(async (silencieux = false) => {
    if (!navigator.onLine) { if (!silencieux) setMessage("Pas de réseau : la liste gardée dans le cellulaire est utilisée."); return; }
    try {
      await envoyer();
      const r = await fetch("/admin/scanner/liste", { cache: "no-store", redirect: "manual" });
      if (r.status === 401 || r.type === "opaqueredirect") { setMessage("Session expirée : reconnectez-vous pour mettre la liste à jour."); return; }
      if (!r.ok) throw new Error(String(r.status));
      const l = await r.json() as Liste;
      setListe(l); await ecrire("liste", l);
      if (!etat.current.seanceId) setSeanceId(l.billetteries[0]?.seances[0]?.id ?? "");
      // Le lecteur de QR de secours (iPhone) est téléchargé maintenant, pour être là hors ligne
      import("jsqr").catch(() => {});
      setPretHorsLigne(!!(await caches?.match("/admin/scanner").catch(() => null)));
      if (!silencieux) setMessage(`Liste à jour : ${l.billets.length} billets. Prêt, même sans Internet.`);
    } catch { if (!silencieux) setMessage("Impossible de télécharger la liste. Réessayez avec du réseau."); }
  }, [envoyer]);

  // Envoi et mise à jour automatiques : au retour du réseau, et toutes les 20 secondes
  useEffect(() => {
    const t = setInterval(() => { if (navigator.onLine) { envoyer(); } }, 20000);
    const t2 = setInterval(() => { if (navigator.onLine) preparer(true); }, 120000);
    const on = () => { envoyer().then(() => preparer(true)); };
    addEventListener("online", on);
    return () => { clearInterval(t); clearInterval(t2); removeEventListener("online", on); };
  }, [envoyer, preparer]);

  useEffect(() => { if (seanceId) ecrire("seance", seanceId); }, [seanceId]);

  // ---------- Juger un billet ----------
  const faireEntrer = useCallback((billet: string) => {
    const le = new Date().toISOString();
    const e: Entree = { billet, seance: etat.current.seanceId, le, appareil: appareil.current };
    setLocales((x) => { const n = { ...x, [`${billet}|${e.seance}`]: le }; ecrire("locales", n); return n; });
    setAttente((x) => { const n = [...x, e]; ecrire("attente", n); return n; });
    setTimeout(() => envoyer(), 300);
  }, [envoyer]);

  const juger = useCallback(async (texte: string): Promise<Verdict> => {
    const { liste: l, seanceId: sid, locales: loc } = etat.current;
    if (!sid) return { couleur: "orange", titre: "Choisissez la soirée", detail: "Préparez la liste et choisissez la séance en haut." };
    const code = lireCode(texte);
    if (!code) return { couleur: "rouge", titre: "Pas un billet de l'Expo", detail: "Ce code QR n'est pas un billet." };
    // Signature (hors ligne). Si le téléphone ne sait pas vérifier Ed25519, on se fie à la liste seulement.
    if (cleCrypto.current === undefined) {
      cleCrypto.current = await crypto.subtle.importKey("raw", deB64(cle), { name: "Ed25519" }, false, ["verify"]).catch(() => null);
    }
    let signatureOk: boolean | null = null;
    if (cleCrypto.current) signatureOk = await crypto.subtle.verify({ name: "Ed25519" }, cleCrypto.current, code.signature, code.signe).catch(() => null);
    if (signatureOk === false) return { couleur: "rouge", titre: "FAUX BILLET", detail: "La signature ne correspond pas. Ne pas laisser entrer; appelez un responsable." };
    const b = billetsParId.get(code.billet) ?? l?.billets.find((x) => x.id === code.billet);
    if (code.seance && code.seance !== sid) {
      const autre = seances.find((s) => s.id === code.seance);
      return { couleur: "rouge", titre: "Mauvaise soirée", detail: `Ce billet est pour ${autre ? autre.nom : "une autre séance"}.${b ? ` ${b.n} · ${b.nom}` : ""}` };
    }
    if (b && !b.ok) return { couleur: "rouge", titre: "Billet annulé", detail: `${b.n} · ${b.nom} : remboursé ou annulé.` };
    const deja = loc[`${code.billet}|${sid}`] ?? entreesServeur.get(`${code.billet}|${sid}`);
    if (deja) return { couleur: "rouge", titre: "DÉJÀ ENTRÉ", detail: `${b ? `${b.n} · ${b.nom} · ` : ""}entré à ${heureCourte(deja)}.` };
    if (!b && signatureOk !== true) return { couleur: "orange", titre: "Billet inconnu", detail: "Pas dans la liste et ce cellulaire ne peut pas vérifier la signature. Mettez la liste à jour avec du réseau, ou cherchez le nom." };
    faireEntrer(code.billet);
    return b
      ? { couleur: "vert", titre: "BIENVENUE", detail: `${b.cat} · ${b.n} · ${b.nom}` }
      : { couleur: "vert", titre: "BIENVENUE", detail: "Billet authentique, acheté après la mise à jour de la liste." };
  }, [billetsParId, cle, entreesServeur, faireEntrer, seances]);

  const afficher = useCallback((v: Verdict) => {
    setVerdict(v);
    navigator.vibrate?.(v.couleur === "vert" ? 80 : [200, 80, 200]);
    try {
      const a = new AudioContext(), o = a.createOscillator(), g = a.createGain();
      o.frequency.value = v.couleur === "vert" ? 880 : 220; g.gain.value = 0.15; o.connect(g); g.connect(a.destination);
      o.start(); o.stop(a.currentTime + (v.couleur === "vert" ? 0.12 : 0.4)); o.onended = () => a.close();
    } catch { /* pas de son */ }
  }, []);

  // ---------- Caméra ----------
  useEffect(() => {
    if (!camera) return;
    let flux: MediaStream | null = null, fini = false, pause = 0;
    const toile = document.createElement("canvas");
    const ctx = toile.getContext("2d", { willReadFrequently: true });
    type Detecteur = { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> };
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detecteur }).BarcodeDetector;
    const detecteur = BD ? new BD({ formats: ["qr_code"] }) : null;
    let jsqr: ((d: Uint8ClampedArray, w: number, h: number) => { data: string } | null) | null = null;
    if (!detecteur) import("jsqr").then((m) => { jsqr = m.default; }).catch(() => setMessage("Lecteur de QR indisponible hors ligne : préparez la liste avec du réseau."));

    const boucle = async () => {
      if (fini) return;
      const v = video.current;
      if (v && v.readyState >= 2 && Date.now() > pause) {
        let texte: string | null = null;
        try {
          if (detecteur) texte = (await detecteur.detect(v))[0]?.rawValue ?? null;
          else if (jsqr && ctx) {
            const l = Math.min(640, v.videoWidth), h = Math.round(v.videoHeight * l / v.videoWidth);
            toile.width = l; toile.height = h; ctx.drawImage(v, 0, 0, l, h);
            texte = jsqr(ctx.getImageData(0, 0, l, h).data, l, h)?.data ?? null;
          }
        } catch { /* image illisible */ }
        // Le même QR qui reste devant la caméra n'est jugé qu'une fois
        if (texte && !(texte === dernier.current.texte && Date.now() - dernier.current.le < 4000)) {
          dernier.current = { texte, le: Date.now() };
          pause = Date.now() + 1500;
          afficher(await juger(texte));
        }
      }
      setTimeout(() => requestAnimationFrame(boucle), 120);
    };
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment" }, audio: false }).then((f) => {
      flux = f;
      if (video.current) { video.current.srcObject = f; video.current.play().catch(() => {}); }
      boucle();
    }).catch(() => { setMessage("Caméra refusée : autorisez la caméra pour ce site dans les réglages du navigateur."); setCamera(false); });
    return () => { fini = true; flux?.getTracks().forEach((t) => t.stop()); };
  }, [camera, afficher, juger]);

  useEffect(() => { if (!verdict) return; const t = setTimeout(() => setVerdict(null), verdict.couleur === "vert" ? 2000 : 4500); return () => clearTimeout(t); }, [verdict]);

  // ---------- Recherche par nom ou numéro (billet oublié, cellulaire mort) ----------
  const trouves = useMemo(() => {
    const q = recherche.trim().toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
    if (q.length < 2 || !liste) return [];
    return liste.billets.filter((b) => `${b.nom} ${b.n}`.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").includes(q)).slice(0, 30);
  }, [recherche, liste]);

  const bouton = "min-h-[48px] px-4 border-[3px] border-encre font-etiquette font-bold uppercase tracking-wide text-[15px] disabled:opacity-50";
  return (
    <div className="grid gap-4 max-w-[720px]">
      {/* État : réseau, liste, envois en attente */}
      <div className="grid gap-2 border-[3px] border-encre bg-[#FBF6EC] p-3 text-[15px]">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-bold"><span aria-hidden="true" className={`inline-block h-3 w-3 rounded-full mr-1.5 ${enLigne ? "bg-olive" : "bg-rouge"}`} />{enLigne ? "En ligne" : "Hors ligne"}</span>
          <span>{liste ? `Liste du ${new Date(liste.genere_le).toLocaleString("fr-CA", { dateStyle: "short", timeStyle: "short", timeZone: "America/Toronto" })} · ${liste.billets.length} billets` : "Aucune liste dans ce cellulaire"}</span>
          <span className={attente.length ? "font-bold text-rouge" : ""}>{attente.length ? `${attente.length} entrée(s) pas encore envoyée(s)` : "Tout est envoyé"}</span>
          {pretHorsLigne && liste && <span className="font-semibold">✓ Prêt hors ligne</span>}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <button type="button" className={`${bouton} bg-moutarde text-encre`} onClick={() => preparer()}>{liste ? "Mettre la liste à jour" : "Préparer pour l'événement"}</button>
          {seances.length > 0 && (
            <label className="grid gap-1"><span className="font-etiquette font-bold uppercase text-[13px] text-gris-brun">Séance</span>
              <select value={seanceId} onChange={(e) => setSeanceId(e.target.value)} className="min-h-[48px] border-2 border-encre bg-white px-2 text-[16px]">
                {seances.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
              </select></label>
          )}
          {seance && <p className="text-[16px]"><strong>{entresTotal}</strong> entrés à cette séance ({entresIci} par ce cellulaire)</p>}
        </div>
        {message && <p role="status" className="font-semibold">{message}</p>}
      </div>

      {/* Caméra et verdict */}
      <div className="relative border-[3px] border-encre bg-encre aspect-[4/3] overflow-hidden">
        {camera ? <video ref={video} playsInline muted className="h-full w-full object-cover" /> : (
          <div className="grid h-full place-items-center p-4 text-center">
            <button type="button" className={`${bouton} bg-rouge text-creme text-[18px] min-h-[64px] px-8`} disabled={!seanceId} onClick={() => setCamera(true)}>Ouvrir la caméra</button>
          </div>
        )}
        {camera && <span aria-hidden="true" className="pointer-events-none absolute inset-[18%] border-4 border-white/80" />}
        {verdict && (
          <div role="alert" className={`absolute inset-0 grid place-items-center p-6 text-center ${COULEURS[verdict.couleur]}`} onClick={() => setVerdict(null)}>
            <div><p className="font-affiche text-[clamp(34px,9vw,56px)] leading-none">{verdict.titre}</p><p className="mt-3 text-[clamp(17px,4.5vw,22px)] font-semibold">{verdict.detail}</p></div>
          </div>
        )}
      </div>
      {camera && <button type="button" className={`${bouton} bg-creme text-encre justify-self-start`} onClick={() => setCamera(false)}>Fermer la caméra</button>}

      {/* Lecteur externe (pistolet USB ou Bluetooth qui « tape » le code) ou code collé */}
      <form className="border-[3px] border-encre bg-[#FBF6EC] p-3" onSubmit={async (e) => { e.preventDefault(); const t = saisie; setSaisie(""); if (t.trim()) afficher(await juger(t)); }}>
        <label className="grid gap-1"><span className="font-etiquette font-bold uppercase text-[13px] text-gris-brun">Lecteur de codes externe (ou coller un code)</span>
          <input value={saisie} onChange={(e) => setSaisie(e.target.value)} name="code" autoComplete="off" className="min-h-[48px] border-2 border-encre bg-white px-2 text-[15px]" placeholder="Touchez ici, puis scannez avec le lecteur" /></label>
      </form>

      {/* Recherche manuelle */}
      <div className="border-[3px] border-encre bg-[#FBF6EC] p-3">
        <label className="grid gap-1"><span className="font-etiquette font-bold uppercase text-[13px] text-gris-brun">Billet oublié? Chercher un nom ou un numéro</span>
          <input value={recherche} onChange={(e) => setRecherche(e.target.value)} className="min-h-[48px] border-2 border-encre bg-white px-2 text-[17px]" placeholder="ex. Tremblay ou T27-0042" /></label>
        <ul className="mt-2 grid gap-1">
          {trouves.map((b) => {
            const valablesIci = !b.s || b.s === seanceId;
            const deja = locales[`${b.id}|${seanceId}`] ?? entreesServeur.get(`${b.id}|${seanceId}`);
            return (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-encre/20 py-1.5">
                <span><strong>{b.nom}</strong> · {b.n} · {b.cat}{b.s ? ` · ${seances.find((s) => s.id === b.s)?.nom ?? ""}` : " · toutes les séances"}</span>
                {!b.ok ? <span className="font-bold text-rouge">Annulé</span>
                  : deja ? <span className="font-bold text-rouge">Entré à {heureCourte(deja)}</span>
                  : !valablesIci ? <span className="font-bold text-rouille">Autre soirée</span>
                  : <button type="button" className={`${bouton} bg-olive text-encre min-h-[44px]`} onClick={() => { faireEntrer(b.id); afficher({ couleur: "vert", titre: "BIENVENUE", detail: `${b.cat} · ${b.n} · ${b.nom}` }); }}>Faire entrer</button>}
              </li>
            );
          })}
        </ul>
      </div>

      {problemes.length > 0 && (
        <div className="border-[3px] border-rouge bg-white p-3">
          <p className="font-bold text-rouge">À vérifier (signalé par le serveur)</p>
          <ul className="mt-1 grid gap-1 text-[15px]">{problemes.map((p, i) => <li key={i}>{heureCourte(p.le)} · {p.texte}</li>)}</ul>
        </div>
      )}
      <p className="text-[14px] text-gris-brun">Conseil : préparez la liste au bureau avec le Wi-Fi, gardez ensuite cette page ouverte. Si l&apos;application se ferme, rouvrez « Scanner les billets » : la page et la liste sont gardées dans le cellulaire.</p>
    </div>
  );
}
