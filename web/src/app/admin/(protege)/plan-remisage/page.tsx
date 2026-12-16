import EditeurPlan, { type DemandePlan } from "@/components/admin/plan/EditeurPlan";
import { Titre } from "@/components/admin/ui";
import { clientAdmin, droitsSection, exigerAdmin } from "@/lib/admin";
import LectureSeuleSection from "@/components/admin/LectureSeuleSection";
import { planValide } from "@/lib/plan-remisage";

export const metadata = { title: "Plan du remisage" };

export default async function Page() {
  const sb = await clientAdmin();
  const [{ profil }, plan, demandes] = await Promise.all([
    exigerAdmin(),
    sb.from("plans_remisage").select("donnees, maj_le").eq("nom", "principal").maybeSingle(),
    sb.from("demandes_remisage").select("id, nom, type_vehicule, marque_modele, longueur_pi, largeur_pi, hauteur_pi, statut")
      .in("statut", ["approuvee", "depot_paye"]).order("cree_le"),
  ]);
  const { edition, responsables } = await droitsSection(profil, "remisage");
  const tableManquante = plan.error?.code === "PGRST205" || plan.error?.code === "42P01";
  const initial = plan.data && planValide(plan.data.donnees) ? plan.data.donnees : null;
  const liste: DemandePlan[] = (demandes.data ?? []).map((d) => ({
    id: d.id, nom: d.nom, type: d.type_vehicule, modele: d.marque_modele,
    l: Number(d.longueur_pi), w: d.largeur_pi == null ? null : Number(d.largeur_pi), h: d.hauteur_pi == null ? null : Number(d.hauteur_pi), statut: d.statut,
  }));
  return (
    <>
      <Titre sous="Plan des bâtiments et des véhicules remisés, vu de haut, en pieds. Les bâtiments viennent d'un croquis satellite : corrigez leurs mesures dans le panneau Propriétés.">Plan du remisage</Titre>
      {!edition && <LectureSeuleSection role={profil.role} responsables={responsables} />}
      <EditeurPlan initial={initial} majLe={plan.data?.maj_le ?? null} peutModifier={edition} peutForcer={profil.role === "gestionnaire" || profil.role === "super_admin"} demandes={liste} tableManquante={tableManquante} />
    </>
  );
}
