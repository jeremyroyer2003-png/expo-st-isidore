import Scanner from "@/components/admin/billets/Scanner";
import { Titre } from "@/components/admin/ui";
import { exigerAdmin } from "@/lib/admin";
import { clePubliqueBillets } from "@/lib/billets";

export const metadata = { title: "Scanner les billets" };

export default async function Page() {
  await exigerAdmin();
  return (
    <>
      <Titre sous="Pour la porte : scannez les codes QR des billets. Marche aussi sans Internet une fois la liste préparée : les entrées partent toutes seules quand le réseau revient.">Scanner les billets</Titre>
      <Scanner cle={clePubliqueBillets()} />
    </>
  );
}
