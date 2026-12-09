-- Agenda en lecture seule (abonnement ICS) : un lien secret par utilisateur, révocable.
-- Seul le condensat SHA-256 du jeton est stocké : le lien complet n'est affiché qu'à sa création ou son renouvellement.
-- Table au niveau utilisateur (comme sessions ou user_devices) : pas d'org_id, donc pas de RLS ; les réunions lues restent filtrées par organisation.
CREATE TABLE calendar_feeds (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
