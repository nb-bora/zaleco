-- Ordre du jour (rédigé avant la réunion) et compte rendu (rédigé pendant ou après), par réunion.
ALTER TABLE calls ADD COLUMN agenda text CHECK (agenda IS NULL OR length(agenda) <= 5000);
ALTER TABLE calls ADD COLUMN minutes text CHECK (minutes IS NULL OR length(minutes) <= 20000);
ALTER TABLE calls ADD COLUMN minutes_updated_at timestamptz;
