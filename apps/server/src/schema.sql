CREATE TABLE IF NOT EXISTS match_snapshots (
  match_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_events (
  match_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (match_id, sequence)
);
