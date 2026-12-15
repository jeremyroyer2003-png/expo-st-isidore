import { redirect } from "next/navigation";

// « Avis et responsables » est maintenant dans la page Équipe (comptes et responsabilités au même endroit)
export default function Page() {
  redirect("/admin/utilisateurs");
}
