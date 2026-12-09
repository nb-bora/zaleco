-- ZALEKO — migration 013 : co-organisateurs. Liste d'identifiants de membres de l'organisation, désignés par l'organisateur
-- (ou un propriétaire / administrateur). Un tableau n'a pas de clé étrangère : les identifiants sont validés à l'écriture.
ALTER TABLE calls ADD COLUMN co_hosts uuid[] NOT NULL DEFAULT '{}';
