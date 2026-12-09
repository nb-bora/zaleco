-- Chiffrement de bout en bout (Olm) pour les discussions directes.
-- Le serveur ne stocke que des clés PUBLIQUES et des messages chiffrés ; il ne peut pas lire le contenu.

CREATE TABLE e2ee_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  identity_key text NOT NULL,            -- Curve25519 (base64)
  signing_key  text NOT NULL,            -- Ed25519 (base64) : empreinte affichée à l'utilisateur
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  UNIQUE (user_id, identity_key)
);
CREATE INDEX e2ee_devices_user ON e2ee_devices (user_id) WHERE revoked_at IS NULL;

-- Clés à usage unique : chacune sert à ouvrir UNE session ; elle est supprimée dès qu'elle est réclamée.
CREATE TABLE e2ee_one_time_keys (
  device_id uuid NOT NULL REFERENCES e2ee_devices(id) ON DELETE CASCADE,
  key_id    text NOT NULL,
  key       text NOT NULL,
  signature text NOT NULL,
  PRIMARY KEY (device_id, key_id)
);

-- Une conversation est chiffrée ou non dès sa création, et ne change plus.
ALTER TABLE conversations ADD COLUMN e2ee boolean NOT NULL DEFAULT false;

-- Message chiffré : une enveloppe JSON (un chiffré par appareil destinataire) ; body reste vide.
ALTER TABLE messages ADD COLUMN ciphertext jsonb;
ALTER TABLE messages DROP CONSTRAINT messages_body_check;
ALTER TABLE messages ADD CONSTRAINT messages_body_check CHECK (
  (ciphertext IS NULL AND length(body) BETWEEN 0 AND 8000)
  OR (ciphertext IS NOT NULL AND body = '' AND octet_length(ciphertext::text) <= 65536)
);
