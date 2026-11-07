PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS deck_library_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- Printing IDs refer to the immutable CardInformation.KeyID in data.sqlite.
-- Local references make this library portable without copying card effect text.
CREATE TABLE IF NOT EXISTS card_reference (
  printing_id INTEGER PRIMARY KEY,
  definition_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  primary_type TEXT NOT NULL,
  race TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS deck (
  id TEXT PRIMARY KEY,
  faction TEXT NOT NULL UNIQUE,
  faction_race TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL CHECK(length(trim(description)) > 0),
  ruleset TEXT NOT NULL,
  format TEXT NOT NULL,
  construction_notes TEXT NOT NULL,
  conversion_description TEXT,
  researched_on TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS deck_card (
  deck_id TEXT NOT NULL REFERENCES deck(id) ON DELETE CASCADE,
  printing_id INTEGER NOT NULL REFERENCES card_reference(printing_id),
  count INTEGER NOT NULL CHECK(count BETWEEN 1 AND 3),
  PRIMARY KEY(deck_id, printing_id)
) STRICT;

CREATE TABLE IF NOT EXISTS deck_opening (
  deck_id TEXT NOT NULL,
  printing_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('ambassador', 'secondary-ambassador', 'hand')),
  position INTEGER NOT NULL CHECK(position >= 0),
  PRIMARY KEY(deck_id, printing_id),
  UNIQUE(deck_id, position),
  FOREIGN KEY(deck_id, printing_id) REFERENCES deck_card(deck_id, printing_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS deck_package (
  deck_id TEXT NOT NULL REFERENCES deck(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL,
  PRIMARY KEY(deck_id, package_id)
) STRICT;

CREATE TABLE IF NOT EXISTS deck_designation (
  deck_id TEXT NOT NULL REFERENCES deck(id) ON DELETE CASCADE,
  designation TEXT NOT NULL,
  PRIMARY KEY(deck_id, designation)
) STRICT;

CREATE TABLE IF NOT EXISTS research_source (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  published_date TEXT,
  retrieved_on TEXT NOT NULL,
  note TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS deck_source (
  deck_id TEXT NOT NULL REFERENCES deck(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES research_source(id),
  PRIMARY KEY(deck_id, source_id)
) STRICT;

-- Optional curated deck-selection policy; game card rules remain unchanged.
CREATE TABLE IF NOT EXISTS deck_context (
  deck_id TEXT PRIMARY KEY REFERENCES deck(id) ON DELETE CASCADE,
  rules TEXT NOT NULL
) STRICT;

CREATE VIEW IF NOT EXISTS deck_summary AS
SELECT d.*, (SELECT sum(c.count) FROM deck_card c WHERE c.deck_id = d.id) AS card_count
FROM deck d;
