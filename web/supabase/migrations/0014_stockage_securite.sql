-- 0014 : sécurité du stockage des photos (test d'intrusion du 17 décembre 2026).
-- 1. Les visiteurs (anonymes) ne peuvent plus LISTER les dossiers du stockage. Avant, n'importe qui pouvait
--    voir le dossier visiteurs/ et ouvrir les photos envoyées par le public AVANT la modération.
--    Les photos publiées restent visibles : leur adresse publique ne passe pas par cette règle.
-- 2. Le stockage n'accepte plus que des images (et les petits marqueurs texte de la corbeille), 15 Mo au plus :
--    personne ne peut remplir le 1 Go gratuit avec n'importe quel fichier.

drop policy if exists medias_lecture on storage.objects;
create policy medias_lecture on storage.objects for select to authenticated using (bucket_id = 'medias');

update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'text/plain'],
       file_size_limit = 15728640
 where id = 'medias';
