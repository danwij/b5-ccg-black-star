//! Saved matches (`sqlite-match-store.ts`): the same SQLite file and tables, so either server resumes
//! the other's matches.

use rusqlite::{Connection, OptionalExtension, params};
use std::sync::Mutex;

pub struct Saved {
    pub match_id: String,
    pub version: i64,
    pub snapshot: String,
    pub lobby_id: Option<String>,
    pub seats: Option<String>,
    pub private_code: Option<String>,
}

pub struct MatchStore {
    db: Mutex<Connection>,
}

impl MatchStore {
    pub fn open(path: &std::path::Path) -> rusqlite::Result<Self> {
        if let Some(folder) = path.parent().filter(|folder| !folder.as_os_str().is_empty()) {
            std::fs::create_dir_all(folder).map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        }
        let db = Connection::open(path)?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS match_snapshots (
               match_id TEXT PRIMARY KEY, version INTEGER NOT NULL, snapshot TEXT NOT NULL,
               lobby_id TEXT, seats_json TEXT, private_code TEXT);
             CREATE TABLE IF NOT EXISTS match_events (
               match_id TEXT NOT NULL, sequence INTEGER NOT NULL, payload TEXT NOT NULL,
               PRIMARY KEY (match_id, sequence));",
        )?;
        let names: Vec<String> = db
            .prepare("PRAGMA table_info(match_snapshots)")?
            .query_map([], |row| row.get::<_, String>(1))?
            .collect::<rusqlite::Result<_>>()?;
        for column in ["lobby_id", "seats_json", "private_code"] {
            if !names.iter().any(|name| name == column) {
                db.execute_batch(&format!("ALTER TABLE match_snapshots ADD COLUMN {column} TEXT"))?;
            }
        }
        db.execute_batch("CREATE INDEX IF NOT EXISTS idx_match_private_code ON match_snapshots(private_code)")?;
        Ok(Self { db: Mutex::new(db) })
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn save(&self, saved: &Saved) -> rusqlite::Result<()> {
        self.db().execute(
            "INSERT INTO match_snapshots (match_id, version, snapshot, lobby_id, seats_json, private_code) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(match_id) DO UPDATE SET version = excluded.version, snapshot = excluded.snapshot,
               lobby_id = excluded.lobby_id, seats_json = excluded.seats_json, private_code = excluded.private_code",
            params![saved.match_id, saved.version, saved.snapshot, saved.lobby_id, saved.seats, saved.private_code],
        )?;
        Ok(())
    }

    pub fn append(&self, match_id: &str, sequence: i64, payload: &str) -> rusqlite::Result<()> {
        self.db().execute(
            "INSERT INTO match_events (match_id, sequence, payload) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
            params![match_id, sequence, payload],
        )?;
        Ok(())
    }

    fn row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Saved> {
        Ok(Saved {
            match_id: row.get(0)?,
            version: row.get(1)?,
            snapshot: row.get(2)?,
            lobby_id: row.get(3)?,
            seats: row.get(4)?,
            private_code: row.get(5)?,
        })
    }

    pub fn load(&self, match_id: &str) -> rusqlite::Result<Option<Saved>> {
        self.db()
            .query_row(
                "SELECT match_id, version, snapshot, lobby_id, seats_json, private_code FROM match_snapshots WHERE match_id = ?",
                [match_id],
                Self::row,
            )
            .optional()
    }

    pub fn load_by_private_code(&self, code: &str) -> rusqlite::Result<Option<Saved>> {
        self.db()
            .query_row(
                "SELECT match_id, version, snapshot, lobby_id, seats_json, private_code FROM match_snapshots WHERE upper(private_code) = ?",
                [code.trim().to_uppercase()],
                Self::row,
            )
            .optional()
    }
}
