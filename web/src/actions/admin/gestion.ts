"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { exigerRole, exigerSection, SECTION_DU_TYPE, verifierEcriture } from "@/lib/admin";
import { envoyerCourriel } from "@/lib/courriel";
import * as G from "@/lib/courriel/gabarits";
import { env } from "@/lib/env";
import { argent } from "@/lib/format";
import { annuler, TABLES, type ParQui, type TypeObjet } from "@/lib/annulation";
import { creerFacture } from "@/lib/stripe-admin";
import { lienSuivi } from "@/lib/suivi";
import { auteurAdmin, journaliser, type TypeJournal } from "@/lib/journal";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ErreurSaisie, nombre, texte, traiter, type Resultat } from "@/lib/validation";
import { completerEmplacement, completerEmplacements } from "@/lib/kiosques";

const UUID = /^[0-9a-f-]{36}$/;
function id(fd: FormData, nom = "id") {
  const v = texte(fd, nom, { requis: true, max: 40 });
  if (!UUID.test(v)) throw new ErreurSaisie("Identifiant invalide.");
  return v;
}
/** Montant en dollars saisi par l'admin -> cents. */
function dollars(fd: FormData, nom: string, requis = true): number | null {
  const n = nombre(fd, nom, { requis, min: 0, max: 1_000_000 });
  return n == null ? null : Math.round(n * 100);
}
const lienPaiement = (jeton: string) => `${env.urlSite}/payer/${jeton}`;

/** Note l'action dans l'historique, au nom de l'admin connecté. */
async function noter(sb: SupabaseClient, userId: string, type: TypeJournal, objetId: string, action: string, details = "") {
  await journaliser(sb, type, objetId, action, await auteurAdmin(sb, userId), details);
}

// =====================================================================
// Annulation + remboursement (code partagé avec le lien d'annulation du client : lib/annulation.ts)
// Qui annule : le client paie les frais d'annulation; l'Expo rembourse au complet.
// =====================================================================
export async function annulerEtRembourser(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const type = texte(fd, "type", { requis: true, max: 10 }) as TypeObjet;
    if (!TABLES[type]) throw new ErreurSaisie("Type inconnu.");
    const { sb, userId } = await exigerSection(SECTION_DU_TYPE[type]);
    const parQui: ParQui = fd.get("par") === "expo" ? "expo" : "client";
    const objetId = id(fd);
    const r = await annuler(sb, { type, objetId, parQui, fraisCents: dollars(fd, "frais", false) ?? 0, aviser: fd.get("aviser") === "oui" });
    await noter(sb, userId, type, objetId, parQui === "expo" ? "Annulé par l'Expo" : "Annulé à la demande du client",
      r.paye ? `Remboursé ${argent(r.rembourse)}, frais retenus ${argent(r.retenu)}` : "Aucun paiement à rembourser");
    revalidatePath("/admin", "layout");
    const qui = parQui === "expo" ? "par l'Expo, sans frais" : "à la demande du client";
    return { ok: true, message: r.paye ? `Annulé ${qui}. Remboursé : ${argent(r.rembourse)} (frais retenus : ${argent(r.retenu)}).` : `Annulé ${qui} (aucun paiement à rembourser).` };
  });
}

// =====================================================================
// Kiosques
// =====================================================================
export async function approuverKiosque(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerSection("kiosques");
    const demandeId = id(fd);
    const montant = dollars(fd, "montant")!;
    if (montant <= 0) throw new ErreurSaisie("Entrez le montant à payer.");
    const r = await sb.from("demandes_kiosque").update({ statut: "approuvee", montant_cents: montant, notes_admin: texte(fd, "notes", { max: 2000 }) })
      .eq("id", demandeId).eq("type", "interieur").eq("statut", "en_attente").select("*, emplacements_kiosque(code)");
    if (r.error?.code === "23505") throw new ErreurSaisie("Cet emplacement est déjà attribué à une autre demande cette année.");
    verifierEcriture(r);
    const d = await completerEmplacement(sb, r.data![0]);
    await envoyerCourriel({ a: d.courriel, ...G.kiosqueApprouve({ nom: d.nom, emplacement: d.codes, montant, lien: lienPaiement(d.jeton_paiement), suivi: lienSuivi("kiosque", d.id) }) });
    await noter(sb, userId, "kiosque", demandeId, "Approuvée", `Montant ${argent(montant)}, lien de paiement envoyé`);
    revalidatePath("/admin/kiosques");
    // Le plan public (gardé en mémoire 60 s) montre tout de suite les emplacements comme pris
    revalidatePath("/kiosques");
    return { ok: true, message: "Approuvée. Le lien de paiement est envoyé." };
  });
}

export async function refuserDemande(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const type = texte(fd, "type", { requis: true }) as "kiosque" | "remisage";
    if (type !== "kiosque" && type !== "remisage") throw new ErreurSaisie("Type inconnu.");
    const { sb, userId } = await exigerSection(SECTION_DU_TYPE[type]);
    const table = type === "kiosque" ? "demandes_kiosque" : "demandes_remisage";
    const raison = texte(fd, "raison", { max: 1000 });
    const r = await sb.from(table).update({ statut: "refusee", notes_admin: raison }).eq("id", id(fd)).in("statut", ["en_attente", "entente"]).select("*");
    verifierEcriture(r);
    const d = r.data![0];
    if (fd.get("aviser") === "oui") {
      await envoyerCourriel({ a: d.courriel, ...(type === "kiosque" ? G.kiosqueRefuse({ nom: d.nom, raison }) : G.remisageRefuse({ nom: d.nom, raison })) });
    }
    await noter(sb, userId, type, d.id, "Refusée", [raison, fd.get("aviser") === "oui" ? "client avisé par courriel" : "client non avisé"].filter(Boolean).join(" · "));
    revalidatePath(`/admin/${type === "kiosque" ? "kiosques" : "remisage"}`);
    return { ok: true, message: "Demande refusée." };
  });
}

/** Kiosque extérieur : l'admin note l'entente conclue avec l'entreprise. */
export async function noterEntente(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerSection("kiosques");
    const montant = dollars(fd, "montant")!;
    const demandeId = id(fd);
    verifierEcriture(await sb.from("demandes_kiosque").update({ statut: "entente", montant_cents: montant, notes_admin: texte(fd, "notes", { max: 2000 }) })
      .eq("id", demandeId).eq("type", "exterieur").in("statut", ["en_attente", "entente"]).select("id"));
    await noter(sb, userId, "kiosque", demandeId, "Entente notée", `Montant ${argent(montant)}`);
    revalidatePath("/admin/kiosques");
    return { ok: true, message: "Entente notée." };
  });
}

/** Kiosque extérieur : crée la facture Stripe (test) et l'envoie par courriel. */
export async function envoyerFacture(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerSection("kiosques");
    const demandeId = id(fd);
    const { data: d } = await sb.from("demandes_kiosque").select("*").eq("id", demandeId).eq("type", "exterieur").eq("statut", "entente").single();
    if (!d?.montant_cents) throw new ErreurSaisie("Notez d'abord l'entente avec son montant.");
    const f = await creerFacture({ courriel: d.courriel, nom: d.nom, entreprise: d.entreprise, montantCents: d.montant_cents, description: `Kiosque extérieur, Expo ${d.annee}`, demandeId });
    verifierEcriture(await sb.from("demandes_kiosque").update({ statut: "facturee", stripe_facture_id: f.id, url_facture: f.url }).eq("id", demandeId).select("id"));
    verifierEcriture(await sb.from("paiements").insert({ objet_type: "kiosque", objet_id: demandeId, stripe_facture_id: f.id, montant_cents: d.montant_cents, courriel: d.courriel }).select("id"));
    await envoyerCourriel({ a: d.courriel, ...G.kiosqueFacture({ nom: d.nom, montant: d.montant_cents, lien: f.url, suivi: lienSuivi("kiosque", d.id) }) });
    await noter(sb, userId, "kiosque", demandeId, "Facture envoyée", argent(d.montant_cents));
    revalidatePath("/admin/kiosques");
    return { ok: true, message: "Facture créée et envoyée." };
  });
}

export async function majEmplacement(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("kiosques");
    const champs = {
      code: texte(fd, "code", { requis: true, max: 10 }),
      x: nombre(fd, "x", { requis: true, min: 0, max: 23 }),
      y: nombre(fd, "y", { requis: true, min: 0, max: 13 }),
      largeur: nombre(fd, "largeur", { requis: true, min: 1, max: 8 }),
      hauteur: nombre(fd, "hauteur", { requis: true, min: 1, max: 8 }),
      dimensions: texte(fd, "dimensions", { max: 40 }) || "10 pi × 10 pi",
      prix_cents: dollars(fd, "prix", false),
      actif: fd.get("actif") === "oui",
    };
    const ident = String(fd.get("id") ?? "");
    const r = ident
      ? await sb.from("emplacements_kiosque").update(champs).eq("id", ident).select("id")
      : await sb.from("emplacements_kiosque").insert(champs).select("id");
    if (r.error?.code === "23505") throw new ErreurSaisie("Ce code d'emplacement existe déjà.");
    verifierEcriture(r);
    revalidatePath("/admin/kiosques");
    revalidatePath("/kiosques");
    return { ok: true, message: ident ? "Emplacement modifié." : "Emplacement ajouté." };
  });
}

// =====================================================================
// Renvoyer au client le courriel qui contient son lien de paiement (il l'a perdu, ou il tarde à payer)
// =====================================================================
export async function renvoyerLien(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const type = texte(fd, "type", { requis: true, max: 20 });
    if (!SECTION_DU_TYPE[type]) throw new ErreurSaisie("Type inconnu.");
    const { sb, userId } = await exigerSection(SECTION_DU_TYPE[type]);
    // « Relancer » (tableau de bord) : un courriel de rappel plutôt que le courriel d'origine
    const rappel = fd.get("rappel") === "oui";
    const objetId = id(fd);
    if (type === "remisage") {
      const { data: d } = await sb.from("demandes_remisage").select("*").eq("id", objetId).eq("statut", "approuvee").maybeSingle();
      if (!d) throw new ErreurSaisie("Cette demande n'attend plus de paiement.");
      const lien = lienPaiement(d.jeton_paiement), suivi = lienSuivi("remisage", d.id);
      await envoyerCourriel({ a: d.courriel, ...(rappel
        ? G.rappelPaiement({ nom: d.nom, quoi: `dépôt de remisage (${d.type_vehicule})`, montant: d.depot_cents, lien, telephone: "418 882-9619", suivi })
        : G.remisageApprouve({ nom: d.nom, vehicule: d.type_vehicule, total: d.prix_total_cents, depot: d.depot_cents, lien, suivi })) });
      await noter(sb, userId, "remisage", d.id, rappel ? "Rappel de paiement envoyé" : "Lien de paiement renvoyé", d.courriel);
      revalidatePath("/admin", "layout");
      return { ok: true, message: `${rappel ? "Rappel envoyé" : "Courriel renvoyé"} à ${d.courriel}.` };
    }
    if (type !== "kiosque") throw new ErreurSaisie("Type invalide.");
    const { data: brut } = await sb.from("demandes_kiosque").select("*, emplacements_kiosque(code)").eq("id", objetId).in("statut", ["approuvee", "facturee"]).maybeSingle();
    if (!brut) throw new ErreurSaisie("Cette demande n'attend plus de paiement.");
    const d = await completerEmplacement(sb, brut);
    const suivi = lienSuivi("kiosque", d.id);
    const code: string = d.codes;
    let lien: string;
    if (d.statut === "facturee") {
      if (!d.url_facture) throw new ErreurSaisie("La facture n'a pas de lien. Ouvrez-la dans Stripe.");
      lien = d.url_facture;
    } else lien = lienPaiement(d.jeton_paiement);
    await envoyerCourriel({ a: d.courriel, ...(rappel
      ? G.rappelPaiement({ nom: d.nom, quoi: code ? `${d.nbEmplacements > 1 ? "kiosques" : "kiosque"} ${code}` : "kiosque extérieur", montant: d.montant_cents, lien, telephone: "418 386-0484", suivi })
      : d.statut === "facturee"
        ? G.kiosqueFacture({ nom: d.nom, montant: d.montant_cents, lien, suivi })
        : G.kiosqueApprouve({ nom: d.nom, emplacement: code, montant: d.montant_cents, lien, suivi })) });
    await noter(sb, userId, "kiosque", d.id, rappel ? "Rappel de paiement envoyé" : d.statut === "facturee" ? "Facture renvoyée" : "Lien de paiement renvoyé", d.courriel);
    revalidatePath("/admin", "layout");
    return { ok: true, message: `${rappel ? "Rappel envoyé" : "Courriel renvoyé"} à ${d.courriel}.` };
  });
}

// =====================================================================
// Remisage
// =====================================================================
export async function approuverRemisage(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerSection("remisage");
    const total = dollars(fd, "total")!;
    const depot = dollars(fd, "depot")!;
    const { data: min } = await sb.from("prix").select("montant_cents").eq("cle", "remisage_depot_min").single();
    const minimum = min?.montant_cents ?? 10000;
    if (depot < minimum) throw new ErreurSaisie(`Le dépôt doit être d'au moins ${argent(minimum)}.`);
    if (depot > total) throw new ErreurSaisie("Le dépôt ne peut pas dépasser le prix de la saison.");
    const r = await sb.from("demandes_remisage").update({ statut: "approuvee", prix_total_cents: total, depot_cents: depot, notes_admin: texte(fd, "notes", { max: 2000 }) })
      .eq("id", id(fd)).eq("statut", "en_attente").select("*");
    verifierEcriture(r);
    const d = r.data![0];
    await envoyerCourriel({ a: d.courriel, ...G.remisageApprouve({ nom: d.nom, vehicule: d.type_vehicule, total, depot, lien: lienPaiement(d.jeton_paiement), suivi: lienSuivi("remisage", d.id) }) });
    await noter(sb, userId, "remisage", d.id, "Approuvée", `Prix ${argent(total)}, dépôt ${argent(depot)}, lien envoyé`);
    revalidatePath("/admin/remisage");
    return { ok: true, message: "Approuvée. Le lien du dépôt est envoyé." };
  });
}

// =====================================================================
// Calendrier des salles
// =====================================================================
/** Ajoute des créneaux : les journées choisies dans le calendrier (période, au besoin répétée chaque semaine). Remplace les créneaux libres qui chevauchent. */
export async function ajouterCreneaux(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("location");
    const salles = fd.getAll("salle").map(String).filter((s) => UUID.test(s));
    if (!salles.length) throw new ErreurSaisie("Choisissez au moins une salle.");
    const dates = [...new Set(fd.getAll("date").map(String).filter((j) => /^\d{4}-\d{2}-\d{2}$/.test(j)))].sort();
    if (!dates.length) throw new ErreurSaisie("Choisissez au moins une date dans le calendrier.");
    const debut = texte(fd, "debut", { requis: true, max: 5 });
    const fin = texte(fd, "fin", { requis: true, max: 5 });
    const prix = dollars(fd, "prix", false);
    if (!/^\d{2}:\d{2}$/.test(debut) || !/^\d{2}:\d{2}$/.test(fin)) throw new ErreurSaisie("Vérifiez les heures.");

    // Heure locale du Québec -> instant UTC (gère l'heure d'été)
    const instant = (jour: string, h: string) => {
      const naif = new Date(`${jour}T${h}:00Z`);
      const decalage = new Date(naif.toLocaleString("en-US", { timeZone: "America/Toronto" })).getTime() - new Date(naif.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
      return new Date(naif.getTime() - decalage).toISOString();
    };
    const lignes: { salle_id: string; debut: string; fin: string; prix_cents: number | null }[] = [];
    for (const jour of dates) {
      const lendemain = new Date(new Date(jour + "T12:00:00Z").getTime() + 864e5).toISOString().slice(0, 10);
      for (const s of salles) lignes.push({ salle_id: s, debut: instant(jour, debut), fin: instant(fin <= debut ? lendemain : jour, fin), prix_cents: prix });
    }
    if (!lignes.length) throw new ErreurSaisie("Aucune date ne correspond.");
    if (lignes.length > 500) throw new ErreurSaisie("Trop de créneaux d'un coup (500 au plus).");
    // Les nouveaux créneaux remplacent les anciens qui les chevauchent dans la même salle,
    // sauf si l'ancien a une réservation (payée ou en paiement) : celui-là reste et le nouveau est sauté.
    const { data: existants, error: errExistants } = await sb.from("creneaux_salle")
      .select("id, salle_id, debut, fin, statut, reservations_salle(statut)")
      .in("salle_id", salles)
      .lt("debut", lignes[lignes.length - 1].fin)
      .gt("fin", lignes[0].debut);
    if (errExistants) throw errExistants;
    const protege = (c: NonNullable<typeof existants>[number]) =>
      ["retenu", "reserve"].includes(c.statut) || (c.reservations_salle as { statut: string }[]).some((r) => ["en_paiement", "confirmee"].includes(r.statut));
    const aInserer: typeof lignes = [];
    const aSupprimer = new Set<string>();
    const aReutiliser: { id: string; ligne: (typeof lignes)[number] }[] = [];
    let sautes = 0;
    for (const l of lignes) {
      const chevauche = (existants ?? []).filter((c) => c.salle_id === l.salle_id && c.debut < l.fin && c.fin > l.debut);
      if (chevauche.some(protege)) { sautes++; continue; }
      // Un ancien créneau qui a un historique (réservation annulée ou expirée) ne peut pas être effacé : on le réutilise.
      const avecHistorique = chevauche.filter((c) => (c.reservations_salle as unknown[]).length && !aReutiliser.some((r) => r.id === c.id));
      chevauche.filter((c) => !(c.reservations_salle as unknown[]).length).forEach((c) => aSupprimer.add(c.id));
      if (avecHistorique.length) aReutiliser.push({ id: avecHistorique[0].id, ligne: l });
      else aInserer.push(l);
    }
    if (aSupprimer.size) verifierEcriture(await sb.from("creneaux_salle").delete().in("id", [...aSupprimer]).in("statut", ["ouvert", "verrouille"]).select("id"));
    for (const r of aReutiliser) {
      verifierEcriture(await sb.from("creneaux_salle").update({ debut: r.ligne.debut, fin: r.ligne.fin, prix_cents: r.ligne.prix_cents, statut: "ouvert", retenu_jusqua: null }).eq("id", r.id).in("statut", ["ouvert", "verrouille"]).select("id"));
    }
    if (aInserer.length) verifierEcriture(await sb.from("creneaux_salle").insert(aInserer).select("id"));
    revalidatePath("/admin/calendrier");
    revalidateTag("location", { expire: 0 });
    const n = aInserer.length + aReutiliser.length;
    const remplaces = aSupprimer.size + aReutiliser.length;
    const pluriel = (k: number, mot: string) => `${k} ${mot}${k > 1 ? (mot.endsWith("eau") ? "x" : "s") : ""}`;
    let message = `${pluriel(n, "créneau")} ajouté${n > 1 ? "s" : ""}.`;
    if (remplaces) message += ` ${pluriel(remplaces, "ancien")} qui se chevauchai${remplaces > 1 ? "en" : ""}t remplacé${remplaces > 1 ? "s" : ""}.`;
    if (sautes) message += ` ${sautes} sauté${sautes > 1 ? "s" : ""} : une réservation existe déjà à ce moment-là.`;
    return { ok: true, message };
  });
}

export async function basculerCreneau(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerSection("location");
    const action = texte(fd, "action", { requis: true });
    const creneau = id(fd);
    if (action === "supprimer") {
      verifierEcriture(await sb.from("creneaux_salle").delete().eq("id", creneau).in("statut", ["ouvert", "verrouille"]).select("id"));
    } else if (action === "verrouiller") {
      // Garde qui a verrouillé, le responsable choisi et la description
      const resp = String(fd.get("responsable") || "");
      const r = await sb.from("creneaux_salle")
        .update({ statut: "verrouille", responsable_id: UUID.test(resp) ? resp : userId, verrouille_par: userId, note: texte(fd, "note", { max: 200 }) })
        .eq("id", creneau).eq("statut", "ouvert").select("id");
      if (r.error?.code === "PGRST204" || r.error?.code === "42703") throw new ErreurSaisie("Il manque la migration 0010 (responsable des créneaux verrouillés) dans Supabase.");
      verifierEcriture(r);
    } else {
      verifierEcriture(await sb.from("creneaux_salle").update({ statut: "ouvert", responsable_id: null, verrouille_par: null, note: "" }).eq("id", creneau).eq("statut", "verrouille").select("id"));
    }
    revalidateTag("location", { expire: 0 });
    revalidatePath("/admin/calendrier");
    return { ok: true, message: action === "supprimer" ? "Créneau supprimé." : action === "verrouiller" ? "Créneau verrouillé." : "Créneau rouvert." };
  });
}

/** Verrouille une ou plusieurs dates (ex. tout l'hiver pendant le remisage), pour une salle ou toutes. */
export async function verrouillerDate(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb, userId } = await exigerSection("location");
    const dates = [...new Set(fd.getAll("date").map(String).filter((j) => /^\d{4}-\d{2}-\d{2}$/.test(j)))].sort();
    if (!dates.length) throw new ErreurSaisie("Choisissez au moins une date dans le calendrier.");
    const resp = String(fd.get("responsable") || "");
    const responsableId = UUID.test(resp) ? resp : userId;
    if (dates.length > 400) throw new ErreurSaisie("Trop de dates d'un coup (400 au plus).");
    const salle = String(fd.get("salle") || "");
    const salleId = UUID.test(salle) ? salle : null;
    // Saute les dates déjà verrouillées pour cette salle (ou pour toutes)
    let deja = sb.from("dates_verrouillees").select("jour").in("jour", dates);
    deja = salleId ? deja.eq("salle_id", salleId) : deja.is("salle_id", null);
    const { data: existantes, error } = await deja;
    if (error) throw error;
    const prises = new Set((existantes ?? []).map((e) => e.jour));
    const raison = texte(fd, "raison", { max: 200 });
    const lignes = dates.filter((j) => !prises.has(j)).map((jour) => ({ jour, salle_id: salleId, raison, responsable_id: responsableId, cree_par: userId }));
    if (!lignes.length) throw new ErreurSaisie(dates.length > 1 ? "Ces dates sont déjà verrouillées." : "Cette date est déjà verrouillée.");
    const ins = await sb.from("dates_verrouillees").insert(lignes).select("id");
    if (ins.error?.code === "PGRST204" || ins.error?.code === "42703") throw new ErreurSaisie("Il manque la migration 0009 (responsable des verrouillages) dans Supabase.");
    verifierEcriture(ins);
    revalidatePath("/admin/calendrier");
    revalidateTag("location", { expire: 0 });
    const n = lignes.length;
    return { ok: true, message: `${n} date${n > 1 ? "s" : ""} verrouillée${n > 1 ? "s" : ""}.${prises.size ? ` ${prises.size} l'étai${prises.size > 1 ? "en" : ""}t déjà.` : ""}` };
  });
}

/** Déverrouille une date ou une période entière (plusieurs champs « id »). */
export async function deverrouillerDate(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("location");
    const ids = fd.getAll("id").map(String).filter((v) => UUID.test(v));
    if (!ids.length) throw new ErreurSaisie("Rien à déverrouiller.");
    verifierEcriture(await sb.from("dates_verrouillees").delete().in("id", ids).select("id"));
    revalidatePath("/admin/calendrier");
    revalidateTag("location", { expire: 0 });
    return { ok: true, message: ids.length > 1 ? `${ids.length} dates déverrouillées.` : "Date déverrouillée." };
  });
}

// =====================================================================
// Programmation
// =====================================================================
export async function enregistrerEvenement(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const jour = texte(fd, "jour", { requis: true, max: 10 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) throw new ErreurSaisie("Vérifiez la date.");
    const champs = {
      annee: Number(jour.slice(0, 4)), jour,
      heure: texte(fd, "heure", { requis: true, max: 40 }),
      titre: texte(fd, "titre", { requis: true, max: 160 }),
      lieu: texte(fd, "lieu", { max: 120 }),
      prix: texte(fd, "prix", { max: 80 }),
      description: texte(fd, "description", { max: 1000 }),
      categories: fd.getAll("categories").map(String).filter((c) => ["animaux", "tire", "spectacles", "famille", "kiosques", "autres"].includes(c)),
      photo: texte(fd, "photo", { max: 400 }),
      publie: fd.get("publie") === "oui",
      ordre: nombre(fd, "ordre", { min: 0, max: 99 }) ?? 0,
    };
    if (!champs.categories.length) champs.categories = ["autres"];
    const ident = String(fd.get("id") ?? "");
    verifierEcriture(ident
      ? await sb.from("evenements").update(champs).eq("id", ident).select("id")
      : await sb.from("evenements").insert(champs).select("id"));
    revalidatePath("/admin/programmation");
    revalidatePath("/programmation");
    return { ok: true, message: ident ? "Événement modifié." : "Événement ajouté." };
  });
}

/** Photo du bandeau d'une journée de la programmation (vide = automatique : l'activité vedette du jour). */
export async function majBandeau(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const jour = texte(fd, "jour", { requis: true, max: 10 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) throw new ErreurSaisie("Vérifiez la date.");
    const photo = texte(fd, "photo", { max: 400 });
    const cle = `bandeau_programmation_${jour}`;
    if (photo) {
      verifierEcriture(await sb.from("contenus").upsert({ cle, libelle: `Photo du bandeau du ${jour} (programmation)`, valeur: photo }, { onConflict: "cle" }).select("cle"));
    } else {
      await sb.from("contenus").update({ valeur: "" }).eq("cle", cle);
    }
    revalidatePath("/admin/programmation");
    revalidatePath("/programmation");
    return { ok: true, message: photo ? "Photo du bandeau enregistrée." : "Bandeau remis en automatique." };
  });
}

export async function supprimerEvenement(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    verifierEcriture(await sb.from("evenements").delete().eq("id", id(fd)).select("id"));
    revalidatePath("/admin/programmation");
    revalidatePath("/programmation");
    return { ok: true, message: "Événement supprimé." };
  });
}

// =====================================================================
// Prix et textes
// =====================================================================
export async function majPrix(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    const cle = texte(fd, "cle", { requis: true, max: 40 });
    verifierEcriture(await sb.from("prix").update({
      montant_cents: dollars(fd, "montant")!,
      libelle: texte(fd, "libelle", { requis: true, max: 120 }),
      description: texte(fd, "description", { max: 300 }),
      a_confirmer: fd.get("a_confirmer") === "oui",
      actif: fd.get("actif") === "oui",
    }).eq("cle", cle).select("cle"));
    revalidatePath("/", "layout");
    return { ok: true, message: "Prix enregistré." };
  });
}

export async function majContenu(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerRole("editeur");
    verifierEcriture(await sb.from("contenus").update({ valeur: texte(fd, "valeur", { max: 4000 }) }).eq("cle", texte(fd, "cle", { requis: true, max: 60 })).select("cle"));
    revalidatePath("/", "layout");
    return { ok: true, message: "Texte enregistré." };
  });
}

export async function marquerMessage(fd: FormData): Promise<Resultat> {
  return traiter(async () => {
    const { sb } = await exigerSection("messages");
    verifierEcriture(await sb.from("messages").update({ traite: fd.get("traite") === "oui" }).eq("id", id(fd)).select("id"));
    revalidatePath("/admin/messages");
    return { ok: true };
  });
}
