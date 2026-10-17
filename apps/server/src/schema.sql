CREATE TABLE IF NOT EXISTS match_snapshots (
  match_id text PRIMARY KEY,
  version integer NOT NULL,
  snapshot text NOT NULL
);

CREATE TABLE IF NOT EXISTS match_events (
  match_id text NOT NULL,
  sequence integer NOT NULL,
  payload text NOT NULL,
  PRIMARY KEY (match_id, sequence)
);
