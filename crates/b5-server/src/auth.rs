//! Accounts, invite codes, sessions and login limits: `apps/server/src/auth.ts`, on the same SQLite
//! database, so accounts and sessions Node created keep working.

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    sync::{Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

/// A failure the player reads (Node's plain `Error`), or one that stays in the log.
#[derive(Debug)]
pub enum AuthError {
    Player(String),
    Internal(String),
}

impl AuthError {
    fn player(message: &str) -> Self {
        Self::Player(message.to_owned())
    }
}

impl From<rusqlite::Error> for AuthError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Internal(error.to_string())
    }
}

pub type AuthResult<T> = Result<T, AuthError>;

#[derive(Debug, Clone)]
pub struct Account {
    pub id: String,
    pub username: String,
    pub role: String,
    pub disabled: bool,
    pub game_token: String,
    password: String,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    if !bytes.len().is_multiple_of(2) {
        return None;
    }
    bytes
        .chunks(2)
        .map(|pair| std::str::from_utf8(pair).ok().and_then(|pair| u8::from_str_radix(pair, 16).ok()))
        .collect()
}

/// `createHash("sha256").update(value).digest("hex")`.
pub fn sha256(value: &str) -> String {
    hex(&Sha256::digest(value.as_bytes()))
}

/// `randomBytes(n).toString("base64url")`: unpadded URL-safe base64.
pub fn random_base64url(length: usize) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut bytes = vec![0_u8; length];
    rand::fill(bytes.as_mut_slice());
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let word = chunk.iter().enumerate().fold(0_u32, |word, (index, byte)| word | u32::from(*byte) << (16 - 8 * index));
        for index in 0..=chunk.len() {
            let sextet = usize::try_from((word >> (18 - 6 * index)) & 63).unwrap_or(0);
            out.push(char::from(ALPHABET.get(sextet).copied().unwrap_or(b'A')));
        }
    }
    out
}

fn random_hex(length: usize) -> String {
    let mut bytes = vec![0_u8; length];
    rand::fill(bytes.as_mut_slice());
    hex(&bytes)
}

fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// OWASP scrypt configuration, as Node's: N=2^15, r=8, p=3, a 64-byte key; the salt is the hex
/// text itself. Slow on purpose, so callers run it off the async threads.
pub fn derive(password: &str, salt: &str) -> AuthResult<Vec<u8>> {
    let params = scrypt::Params::new(15, 8, 3).map_err(|error| AuthError::Internal(error.to_string()))?;
    let mut key = vec![0_u8; 64];
    scrypt::scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut key).map_err(|error| AuthError::Internal(error.to_string()))?;
    Ok(key)
}

/// `timingSafeEqual`, which also refuses different lengths.
fn same_bytes(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len() && left.iter().zip(right).fold(0_u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

fn valid_username(name: &str) -> bool {
    (3..=32).contains(&name.len()) && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

pub struct AuthStore {
    db: Mutex<Connection>,
}

fn account(row: &rusqlite::Row<'_>) -> rusqlite::Result<Account> {
    Ok(Account {
        id: row.get("id")?,
        username: row.get("username")?,
        role: row.get("role")?,
        disabled: row.get::<_, i64>("disabled")? != 0,
        game_token: row.get("gameToken")?,
        password: row.get("password")?,
    })
}

impl AuthStore {
    pub fn open(path: &Path) -> AuthResult<Self> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder).map_err(|error| AuthError::Internal(error.to_string()))?;
        }
        let db = Connection::open(path)?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, password TEXT NOT NULL, role TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, gameToken TEXT UNIQUE NOT NULL, internalName TEXT);
      CREATE TABLE IF NOT EXISTS user_preferences(userId TEXT PRIMARY KEY REFERENCES users(id), musicEnabled INTEGER NOT NULL CHECK(musicEnabled IN (0,1)));
      CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0, id TEXT, createdAt INTEGER, hint TEXT, name TEXT);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, userId TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS login_attempts(id INTEGER PRIMARY KEY AUTOINCREMENT, accountKey TEXT NOT NULL, attemptedAt INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS login_attempt_account ON login_attempts(accountKey, attemptedAt);
      CREATE INDEX IF NOT EXISTS login_attempt_time ON login_attempts(attemptedAt);",
        )?;
        // Upgrade existing databases without invalidating already-issued codes.
        let columns: Vec<String> = db
            .prepare("PRAGMA table_info(invites)")?
            .query_map([], |row| row.get::<_, String>("name"))?
            .collect::<Result<_, _>>()?;
        for (name, kind) in [("id", "TEXT"), ("createdAt", "INTEGER"), ("hint", "TEXT"), ("name", "TEXT")] {
            if !columns.iter().any(|column| column == name) {
                db.execute_batch(&format!("ALTER TABLE invites ADD COLUMN {name} {kind}"))?;
            }
        }
        let named = db.prepare("PRAGMA table_info(users)")?.query_map([], |row| row.get::<_, String>("name"))?.collect::<Result<Vec<_>, _>>()?;
        if !named.iter().any(|column| column == "internalName") {
            db.execute_batch("ALTER TABLE users ADD COLUMN internalName TEXT")?;
        }
        db.execute_batch("UPDATE invites SET id=lower(hex(randomblob(16))) WHERE id IS NULL; CREATE UNIQUE INDEX IF NOT EXISTS invite_id ON invites(id)")?;
        Ok(Self { db: Mutex::new(db) })
    }

    fn db(&self) -> AuthResult<MutexGuard<'_, Connection>> {
        self.db.lock().map_err(|_| AuthError::Internal("the account database lock is poisoned".to_owned()))
    }

    /// The first signup code, when there is no account and no open code yet.
    pub fn bootstrap(&self, initial: Option<&str>) -> AuthResult<Option<String>> {
        {
            let db = self.db()?;
            let users = db.query_row("SELECT 1 FROM users LIMIT 1", [], |_| Ok(())).optional()?.is_some();
            let open = db.query_row("SELECT 1 FROM invites WHERE used=0 LIMIT 1", [], |_| Ok(())).optional()?.is_some();
            if users || open {
                return Ok(None);
            }
        }
        self.invite(initial, "").map(Some)
    }

    /// Who a code or account belongs to, as admins see it; blank is no name.
    fn internal_name(name: &str) -> AuthResult<Option<&str>> {
        let name = name.trim();
        if name.encode_utf16().count() > 40 {
            return Err(AuthError::player("Use at most 40 characters for an internal name."));
        }
        Ok(Some(name).filter(|name| !name.is_empty()))
    }

    pub fn invite(&self, initial: Option<&str>, name: &str) -> AuthResult<String> {
        let name = Self::internal_name(name)?;
        let code = initial.map_or_else(|| random_base64url(24), str::to_owned);
        let length = code.encode_utf16().count();
        if !(24..=100).contains(&length) {
            return Err(AuthError::player("Initial signup code must contain 24-100 characters."));
        }
        let ending: String = code.chars().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect();
        self.db()?.execute(
            "INSERT INTO invites(hash,id,createdAt,hint,name) VALUES (?,?,?,?,?)",
            params![sha256(&code), uuid(), now_ms(), format!("Ending in {ending}"), name],
        )?;
        Ok(code)
    }

    /// Open codes, newest first, as `[{id, hint, createdAt, name}]`.
    pub fn codes(&self) -> AuthResult<serde_json::Value> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT id, hint, createdAt, name FROM invites WHERE used=0 ORDER BY createdAt DESC, id")?;
        let rows = statement.query_map([], |row| {
            let id: String = row.get("id")?;
            let hint: Option<String> = row.get("hint")?;
            let created: Option<i64> = row.get("createdAt")?;
            let name: Option<String> = row.get("name")?;
            let fallback = format!("Code {}", id.chars().take(8).collect::<String>());
            Ok(serde_json::json!({"id": id, "hint": hint.unwrap_or(fallback), "createdAt": created, "name": name}))
        })?;
        Ok(serde_json::Value::Array(rows.collect::<Result<_, _>>()?))
    }

    pub fn name_code(&self, id: &str, name: &str) -> AuthResult<()> {
        let changed = self.db()?.execute("UPDATE invites SET name=? WHERE id=? AND used=0", params![Self::internal_name(name)?, id])?;
        if changed == 0 {
            return Err(AuthError::player("This code has already been claimed or revoked."));
        }
        Ok(())
    }

    /// Revoked records stay, but neither redeem nor revoke again.
    pub fn revoke_code(&self, id: &str) -> AuthResult<()> {
        let changed = self.db()?.execute("UPDATE invites SET used=2 WHERE id=? AND used=0", [id])?;
        if changed == 0 {
            return Err(AuthError::player("This code has already been claimed or revoked."));
        }
        Ok(())
    }

    fn open_code(db: &Connection, code: &str) -> AuthResult<bool> {
        Ok(db.query_row("SELECT 1 FROM invites WHERE hash=? AND used=0", [sha256(code)], |_| Ok(())).optional()?.is_some())
    }

    /// Checks the request; the caller then derives the key off the async threads and calls `create`.
    pub fn check_signup(&self, username: &str, password: &str, code: &str) -> AuthResult<()> {
        if !valid_username(username.trim()) {
            return Err(AuthError::player("Use 3–32 letters, numbers, underscores or hyphens for your username."));
        }
        let length = password.encode_utf16().count();
        if !(12..=128).contains(&length) {
            return Err(AuthError::player("Use a password of 12–128 characters."));
        }
        if !Self::open_code(&*self.db()?, code)? {
            return Err(AuthError::player("Invalid or already used signup code."));
        }
        Ok(())
    }

    pub fn create(&self, username: &str, salt: &str, key: &[u8], code: &str) -> AuthResult<Account> {
        let username = username.trim();
        let mut db = self.db()?;
        let transaction = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if !Self::open_code(&transaction, code)? {
            return Err(AuthError::player("Invalid or already used signup code."));
        }
        let first = transaction.query_row("SELECT 1 FROM users LIMIT 1", [], |_| Ok(())).optional()?.is_none();
        let user = Account {
            id: uuid(),
            username: username.to_owned(),
            role: if first { "admin" } else { "user" }.to_owned(),
            disabled: false,
            game_token: uuid(),
            password: format!("{salt}:{}", hex(key)),
        };
        let inserted = transaction.execute(
            "INSERT INTO users(id,username,password,role,gameToken,internalName) VALUES (?,?,?,?,?,(SELECT name FROM invites WHERE hash=?))",
            params![user.id, user.username, user.password, user.role, user.game_token, sha256(code)],
        );
        if let Err(error) = inserted {
            return Err(if error.to_string().contains("UNIQUE") {
                AuthError::player("Username is already taken.")
            } else {
                error.into()
            });
        }
        transaction.execute("UPDATE invites SET used=1 WHERE hash=?", [sha256(code)])?;
        transaction.commit()?;
        Ok(user)
    }

    /// A new random salt for a signup.
    pub fn salt() -> String {
        random_hex(16)
    }

    /// Counted per username and client address, so a stranger's wrong guesses do not lock the owner
    /// out: `(attempt id, 0)`, or `(None, seconds to wait)` after 5 in 5 minutes.
    pub fn reserve_login_attempt(&self, username: &str, now: i64, client: &str) -> AuthResult<(Option<i64>, i64)> {
        let key = sha256(&format!("{}{client}", username.trim().to_lowercase()));
        let window = 5 * 60_000;
        let mut db = self.db()?;
        let transaction = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        transaction.execute("DELETE FROM login_attempts WHERE attemptedAt<=?", [now - window])?;
        let (count, oldest): (i64, Option<i64>) = transaction.query_row(
            "SELECT COUNT(*) AS count, MIN(attemptedAt) AS oldest FROM login_attempts WHERE accountKey=?",
            [&key],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if count >= 5 {
            transaction.commit()?;
            let wait = oldest.unwrap_or(now) + window - now;
            // Math.ceil of milliseconds in seconds, at least 1.
            return Ok((None, ((wait + 999).div_euclid(1000)).max(1)));
        }
        transaction.execute("INSERT INTO login_attempts(accountKey,attemptedAt) VALUES (?,?)", params![key, now])?;
        let id = transaction.last_insert_rowid();
        transaction.commit()?;
        Ok((Some(id), 0))
    }

    pub fn clear_login_attempts(&self, username: &str, through: i64, client: &str) -> AuthResult<()> {
        let key = sha256(&format!("{}{client}", username.trim().to_lowercase()));
        self.db()?.execute("DELETE FROM login_attempts WHERE accountKey=? AND id<=?", params![key, through])?;
        Ok(())
    }

    /// The account and its stored `salt:key`; an unknown name gets a dummy so both take as long.
    pub fn password_of(&self, username: &str) -> AuthResult<(Option<Account>, String, String)> {
        let row = self
            .db()?
            .query_row("SELECT * FROM users WHERE username=?", [username.trim()], account)
            .optional()?;
        let (salt, expected) = row
            .as_ref()
            .and_then(|row| row.password.split_once(':'))
            .map_or_else(|| ("0".repeat(32), "00".repeat(64)), |(salt, key)| (salt.to_owned(), key.to_owned()));
        Ok((row, salt, expected))
    }

    pub fn verify(row: Option<Account>, key: &[u8], expected: &str) -> AuthResult<Account> {
        let expected = unhex(expected).unwrap_or_default();
        match row {
            Some(row) if !row.disabled && same_bytes(key, &expected) => Ok(row),
            Some(_) | None => Err(AuthError::player("Invalid username or password.")),
        }
    }

    /// A new 7-day session; its token goes in the cookie, its hash in the database.
    pub fn session(&self, user: &Account) -> AuthResult<String> {
        let token = random_base64url(32);
        let db = self.db()?;
        db.execute("DELETE FROM sessions WHERE expires<=?", [now_ms()])?;
        db.execute("INSERT INTO sessions VALUES (?,?,?)", params![sha256(&token), user.id, now_ms() + 7 * 86_400_000])?;
        Ok(token)
    }

    pub fn authenticate(&self, token: &str) -> AuthResult<Option<Account>> {
        Ok(self
            .db()?
            .query_row(
                "SELECT users.* FROM users JOIN sessions ON users.id=sessions.userId WHERE sessions.hash=? AND expires>? AND disabled=0",
                params![sha256(token), now_ms()],
                account,
            )
            .optional()?)
    }

    pub fn logout(&self, token: &str) -> AuthResult<()> {
        self.db()?.execute("DELETE FROM sessions WHERE hash=?", [sha256(token)])?;
        Ok(())
    }

    fn public_user(user: &Account) -> serde_json::Value {
        serde_json::json!({"id": user.id, "username": user.username, "role": user.role, "disabled": user.disabled})
    }

    pub fn signed_in_user(&self, user: &Account) -> AuthResult<serde_json::Value> {
        let music: Option<i64> = self
            .db()?
            .query_row("SELECT musicEnabled FROM user_preferences WHERE userId=?", [&user.id], |row| row.get(0))
            .optional()?;
        let mut value = Self::public_user(user);
        if let Some(fields) = value.as_object_mut() {
            fields.insert("musicEnabled".into(), serde_json::Value::Bool(music != Some(0)));
        }
        Ok(value)
    }

    pub fn set_music_enabled(&self, user: &str, enabled: bool) -> AuthResult<()> {
        self.db()?.execute(
            "INSERT INTO user_preferences(userId,musicEnabled) VALUES (?,?) ON CONFLICT(userId) DO UPDATE SET musicEnabled=excluded.musicEnabled",
            params![user, i64::from(enabled)],
        )?;
        Ok(())
    }

    /// Every account for the admin list, with its internal name, which starts as the name on its
    /// signup code. Only this list carries `internalName`: `public_user` also answers the player's own requests.
    pub fn users(&self) -> AuthResult<serde_json::Value> {
        let db = self.db()?;
        let mut statement = db.prepare("SELECT * FROM users ORDER BY username")?;
        let rows = statement.query_map([], |row| {
            let mut value = Self::public_user(&account(row)?);
            if let Some(fields) = value.as_object_mut() {
                fields.insert("internalName".into(), row.get::<_, Option<String>>("internalName")?.into());
            }
            Ok(value)
        })?;
        Ok(serde_json::Value::Array(rows.collect::<Result<_, _>>()?))
    }

    pub fn name_user(&self, id: &str, name: &str) -> AuthResult<()> {
        let changed = self.db()?.execute("UPDATE users SET internalName=? WHERE id=?", params![Self::internal_name(name)?, id])?;
        if changed == 0 {
            return Err(AuthError::player("User not found."));
        }
        Ok(())
    }

    pub fn update(&self, id: &str, role: &str, disabled: Option<bool>) -> AuthResult<()> {
        let (Some(disabled), true) = (disabled, matches!(role, "admin" | "user")) else {
            return Err(AuthError::player("Invalid account settings."));
        };
        let db = self.db()?;
        let user = db.query_row("SELECT * FROM users WHERE id=?", [id], account).optional()?;
        let Some(user) = user else {
            return Err(AuthError::player("User not found."));
        };
        if user.role == "admin" && !user.disabled && (role != "admin" || disabled) {
            let admins: i64 = db.query_row("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND disabled=0", [], |row| row.get(0))?;
            if admins <= 1 {
                return Err(AuthError::player("Keep at least one active admin."));
            }
        }
        db.execute("UPDATE users SET role=?,disabled=? WHERE id=?", params![role, i64::from(disabled), id])?;
        if disabled {
            db.execute("DELETE FROM sessions WHERE userId=?", [id])?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodings_match_node() {
        assert_eq!(sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(random_base64url(24).len(), 32);
        assert_eq!(random_base64url(32).len(), 43);
        assert_eq!(random_hex(16).len(), 32);
        assert!(same_bytes(b"ab", b"ab") && !same_bytes(b"ab", b"ac") && !same_bytes(b"ab", b"abc"));
    }

    #[test]
    fn a_code_name_becomes_the_users_editable_internal_name() -> AuthResult<()> {
        let path = std::env::temp_dir().join(format!("b5-auth-names-{}.sqlite", std::process::id()));
        // A database from before codes had names, with one account and one open code.
        let old = Connection::open(&path)?;
        old.execute_batch("CREATE TABLE invites(hash TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0, id TEXT, createdAt INTEGER, hint TEXT);
            CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, password TEXT NOT NULL, role TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, gameToken TEXT UNIQUE NOT NULL);
            INSERT INTO users(id,username,password,role,gameToken) VALUES ('early','early','p','admin','t');")?;
        old.execute("INSERT INTO invites(hash,id,createdAt,hint) VALUES (?,'old',1,'Ending in old')", [sha256("old-code")])?;
        drop(old);
        let store = AuthStore::open(&path)?;
        store.create("unnamed", "salt", b"key", "old-code")?;
        let code = store.invite(None, "  Anna  ")?;
        let listed = store.codes()?;
        assert_eq!(listed.pointer("/0/name"), Some(&"Anna".into()));
        let id = listed.pointer("/0/id").and_then(serde_json::Value::as_str).unwrap_or_default().to_owned();
        assert!(store.name_code(&id, &"x".repeat(41)).is_err());
        assert!(store.invite(None, &"x".repeat(41)).is_err());
        store.name_code(&id, "")?;
        assert_eq!(store.codes()?.pointer("/0/name"), Some(&serde_json::Value::Null));
        store.name_code(&id, "Anna B")?;
        let anna = store.create("zanna", "salt", b"key", &code)?;
        let users = store.users()?;
        assert_eq!(users.pointer("/0/internalName"), Some(&serde_json::Value::Null));
        assert_eq!(users.pointer("/2/username"), Some(&"zanna".into()));
        assert_eq!(users.pointer("/2/internalName"), Some(&"Anna B".into()));
        // A used code is closed; the account's own name can always change, also on an early account.
        assert!(store.name_code(&id, "Other").is_err());
        store.name_user(&anna.id, " Anna C ")?;
        store.name_user("early", "Bo")?;
        assert!(store.name_user("early", &"x".repeat(41)).is_err());
        assert!(store.name_user("nobody", "Bo").is_err());
        let users = store.users()?;
        assert_eq!(users.pointer("/0/internalName"), Some(&"Bo".into()));
        assert_eq!(users.pointer("/2/internalName"), Some(&"Anna C".into()));
        store.name_user("early", "")?;
        assert_eq!(store.users()?.pointer("/0/internalName"), Some(&serde_json::Value::Null));
        // The player never sees it.
        assert!(store.signed_in_user(&anna)?.get("internalName").is_none());
        drop(store);
        for suffix in ["", "-wal", "-shm"] {
            std::fs::remove_file(format!("{}{suffix}", path.display())).ok();
        }
        Ok(())
    }

    #[test]
    fn accounts_round_trip() -> AuthResult<()> {
        let path = std::env::temp_dir().join(format!("b5-auth-{}.sqlite", std::process::id()));
        let store = AuthStore::open(&path)?;
        let code = store.bootstrap(None)?.ok_or_else(|| AuthError::player("no first code"))?;
        assert!(store.bootstrap(None)?.is_none());
        store.check_signup("first_admin", "a long enough password", &code)?;
        let salt = AuthStore::salt();
        let key = derive("a long enough password", &salt)?;
        let admin = store.create("first_admin", &salt, &key, &code)?;
        assert_eq!(admin.role, "admin");
        assert!(store.check_signup("someone", "a long enough password", &code).is_err());
        let (row, salt, expected) = store.password_of("FIRST_ADMIN")?;
        let key = derive("a long enough password", &salt)?;
        let user = AuthStore::verify(row, &key, &expected)?;
        let token = store.session(&user)?;
        assert_eq!(store.authenticate(&token)?.map(|user| user.username), Some("first_admin".to_owned()));
        assert!(store.update(&user.id, "user", Some(false)).is_err());
        store.logout(&token)?;
        assert!(store.authenticate(&token)?.is_none());
        for _ in 0..5 {
            assert!(store.reserve_login_attempt("x", 1_000_000, "c")?.0.is_some());
        }
        assert_eq!(store.reserve_login_attempt("X ", 1_000_000, "c")?, (None, 300));
        drop(store);
        for suffix in ["", "-wal", "-shm"] {
            std::fs::remove_file(format!("{}{suffix}", path.display())).ok();
        }
        Ok(())
    }
}
