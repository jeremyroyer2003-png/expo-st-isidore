import type { Role } from "@/lib/admin";

/** Bandeau de lecture seule : rôle de lecteur, ou section confiée à un autre éditeur (migration 0012). */
export default function LectureSeuleSection({ role, responsables }: { role: Role; responsables: string[] }) {
  const confiee = role !== "lecteur" && responsables.length > 0;
  return (
    <p className="mb-4 border-2 border-dashed border-encre/50 px-3 py-2 text-[15px] text-gris-brun">
      {confiee
        ? <>Vous êtes en <strong>lecture seule</strong> ici : cette section est confiée à <strong>{responsables.join(", ")}</strong>. Vous pouvez tout consulter; un gestionnaire peut changer les responsables.</>
        : <>Vous êtes en <strong>lecture seule</strong> : les boutons de modification sont cachés, et la base refuse toute écriture.</>}
    </p>
  );
}
