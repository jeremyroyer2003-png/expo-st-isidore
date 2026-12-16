"use client";

// Verrou du plan : on prend la main à la première modification, on la garde tant qu'on travaille,
// et on la perd après 1 minute sans toucher au plan (quelqu'un d'autre peut alors la prendre).
import { useCallback, useEffect, useRef, useState } from "react";
import type { Plan } from "@/lib/plan-remisage";

export type EtatVerrou = {
  mode: "inconnu" | "moi" | "libre" | "autre" | "sansVerrou";
  parNom?: string | null;
  depuis?: string | null;
  perdu?: boolean;   // on l'avait, on l'a laissé aller par inactivité
};
type Reponse = { ok?: boolean; moi?: boolean; sansVerrou?: boolean; par_nom?: string | null; depuis?: string | null; refus?: string; plan?: { donnees: Plan; maj_le: string } | null; erreur?: string };

const URL_VERROU = "/admin/plan-remisage/verrou";
export const INACTIVITE_MS = 60_000;
const RENOUVELER_MS = 15_000;
const SONDER_MS = 10_000;

/** Événement envoyé quand une version plus récente du plan existe (enregistrée par quelqu'un d'autre). */
export const EVENEMENT_PLAN_RECU = "plan-remisage-recu";
export type PlanRecu = { donnees: Plan; majLe: string };
const temps = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0);

export function useVerrouPlan({ droit, majLe }: { droit: boolean; majLe: string | null }) {
  const [etat, setEtat] = useState<EtatVerrou>({ mode: droit ? "inconnu" : "libre" });
  const etatRef = useRef(etat);
  const majLeRef = useRef(majLe);
  const activite = useRef(0);
  const renouvele = useRef(0);
  const enCours = useRef<Promise<boolean> | null>(null);
  useEffect(() => { etatRef.current = etat; }, [etat]);
  useEffect(() => { majLeRef.current = majLe; }, [majLe]);

  const appel = useCallback(async (action: "etat" | "prendre" | "forcer" | "relacher"): Promise<Reponse | null> => {
    try {
      const r = await fetch(URL_VERROU, { method: "POST", body: JSON.stringify({ action, majLe: majLeRef.current }), cache: "no-store" });
      const j = (await r.json()) as Reponse;
      // Seulement si c'est vraiment plus récent (les dates arrivent dans des formats différents)
      if (j.plan && temps(j.plan.maj_le) > temps(majLeRef.current)) {
        majLeRef.current = j.plan.maj_le;
        window.dispatchEvent(new CustomEvent<PlanRecu>(EVENEMENT_PLAN_RECU, { detail: { donnees: j.plan.donnees, majLe: j.plan.maj_le } }));
      }
      return j;
    } catch { return null; }
  }, []);

  const appliquer = useCallback((j: Reponse | null, perdu = false) => {
    if (!j || j.erreur) return;
    if (j.sansVerrou) setEtat({ mode: "sansVerrou" });
    else if (j.moi) { renouvele.current = Date.now(); setEtat({ mode: "moi" }); }
    else if (j.ok) setEtat({ mode: "libre", perdu });
    else setEtat({ mode: "autre", parNom: j.par_nom, depuis: j.depuis, perdu });
  }, []);

  /** Avant une modification : prend la main si on ne l'a pas. Renvoie false si quelqu'un d'autre l'a. */
  const assurer = useCallback(async (forcer = false): Promise<boolean> => {
    if (!droit) return false;
    activite.current = Date.now();
    const m = etatRef.current.mode;
    if (m === "moi" || m === "sansVerrou") return true;
    // Une seule demande à la fois (un glisser modifie le plan des dizaines de fois par seconde)
    if (!forcer && enCours.current) return enCours.current;
    const p = appel(forcer ? "forcer" : "prendre").then((j) => { appliquer(j); return !!(j && (j.moi || j.sansVerrou)); });
    if (!forcer) { enCours.current = p; p.finally(() => { enCours.current = null; }); }
    return p;
  }, [appel, appliquer, droit]);

  useEffect(() => {
    if (!droit) return;
    let vivant = true;
    appel("etat").then((j) => { if (vivant) appliquer(j); });
    const bouger = () => {
      activite.current = Date.now();
      // On travaille : on renouvelle la main au plus toutes les 15 s
      if (etatRef.current.mode === "moi" && Date.now() - renouvele.current > RENOUVELER_MS) {
        renouvele.current = Date.now();
        appel("prendre").then((j) => { if (vivant) appliquer(j); });
      }
    };
    const minuterie = setInterval(() => {
      const m = etatRef.current.mode;
      if (m === "moi" && Date.now() - activite.current > INACTIVITE_MS) {
        // 1 minute sans toucher au plan : on rend la main
        appel("relacher").then(() => { if (vivant) setEtat({ mode: "libre", perdu: true }); });
      } else if (m === "autre" || m === "libre" || m === "inconnu") {
        appel("etat").then((j) => { if (vivant) appliquer(j, etatRef.current.perdu); });
      }
    }, SONDER_MS);
    const quitter = () => { if (etatRef.current.mode === "moi") navigator.sendBeacon(URL_VERROU, JSON.stringify({ action: "relacher" })); };
    window.addEventListener("pointerdown", bouger, true);
    window.addEventListener("keydown", bouger, true);
    window.addEventListener("wheel", bouger, { capture: true, passive: true });
    window.addEventListener("pagehide", quitter);
    return () => {
      vivant = false; clearInterval(minuterie); quitter();
      window.removeEventListener("pointerdown", bouger, true);
      window.removeEventListener("keydown", bouger, true);
      window.removeEventListener("wheel", bouger, true);
      window.removeEventListener("pagehide", quitter);
    };
  }, [appel, appliquer, droit]);

  return { etat, assurer, noterActivite: () => { activite.current = Date.now(); } };
}
