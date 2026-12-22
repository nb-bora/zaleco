-- Réponse à un message (citation) : le message cité est repéré par son numéro d'ordre dans la même conversation.
ALTER TABLE messages ADD COLUMN reply_to_seq bigint;
ALTER TABLE messages ADD CONSTRAINT messages_reply_to_fk
  FOREIGN KEY (conversation_id, reply_to_seq) REFERENCES messages (conversation_id, seq);
ALTER TABLE messages ADD CONSTRAINT messages_reply_to_before CHECK (reply_to_seq IS NULL OR reply_to_seq < seq);
