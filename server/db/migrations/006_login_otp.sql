-- ZALEKO — migration 006 : double authentification par code reçu par e-mail, à CHAQUE connexion.
-- Le mot de passe valide une « épreuve » (login_challenge) ; la session n'existe qu'après validation du code.
-- Le jeton d'épreuve vit dans un cookie httpOnly (jamais lisible par le JavaScript de la page) et n'est stocké que haché ;
-- le code n'est stocké que haché, lié à l'épreuve.
CREATE TABLE login_challenges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   bytea NOT NULL UNIQUE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash    bytea NOT NULL,
  remember     boolean NOT NULL,
  ip           text,
  attempts     int NOT NULL DEFAULT 0,
  sends        int NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz
);
CREATE INDEX login_challenges_user ON login_challenges (user_id, created_at DESC);
