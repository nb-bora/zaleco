-- ZALEKO — migration 030 : accusés de réception, de lecture et présence.
--  * conversation_members.delivered_seq : dernier message remis à l'appareil de la personne (elle a synchronisé la conversation) ;
--    last_read_seq (existant) reste le dernier message lu.
--  * users.last_seen_at : dernière activité (présence « en ligne » = activité récente).
--  * users.share_presence / share_receipts : confidentialité (statut en ligne ; confirmations de lecture), réciproques.
-- Ajout seul : compatible avec la version actuellement en ligne.

ALTER TABLE conversation_members ADD COLUMN delivered_seq bigint NOT NULL DEFAULT 0;
UPDATE conversation_members SET delivered_seq = last_read_seq; -- ce qui est lu a forcément été remis

ALTER TABLE users
  ADD COLUMN last_seen_at    timestamptz,
  ADD COLUMN share_presence  boolean NOT NULL DEFAULT true,
  ADD COLUMN share_receipts  boolean NOT NULL DEFAULT true;
