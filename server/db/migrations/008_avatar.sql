-- Photo de profil : une image par utilisateur (256 px, recadrée côté client), stockée à part
-- pour que les requêtes sur « users » ne chargent jamais les octets de l'image.
CREATE TABLE user_avatars (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime       text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data       bytea NOT NULL CHECK (octet_length(data) <= 524288),
  updated_at timestamptz NOT NULL DEFAULT now()
);
