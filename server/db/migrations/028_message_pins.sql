-- Épingler un message : visible de tous les participants, en tête de la conversation (3 au plus, règle appliquée par l'API).
ALTER TABLE messages ADD COLUMN pinned_at timestamptz;
ALTER TABLE messages ADD COLUMN pinned_by uuid;
ALTER TABLE messages ADD CONSTRAINT messages_pinned_not_deleted CHECK (deleted_at IS NULL OR pinned_at IS NULL);
CREATE INDEX messages_pinned_idx ON messages (conversation_id, pinned_at DESC) WHERE pinned_at IS NOT NULL;
