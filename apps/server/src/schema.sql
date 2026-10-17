CREATE TABLE IF NOT EXISTS match_snapshots (
  match_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  lobby_id TEXT,
  seats_json TEXT,
  private_code TEXT
);

CREATE TABLE IF NOT EXISTS match_events (
  match_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (match_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_match_private_code ON match_snapshots(private_code);
