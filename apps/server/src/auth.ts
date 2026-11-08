import { createHash, randomBytes, randomUUID, scrypt as derive, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ClientMessage } from "@b5/protocol";
// OWASP scrypt configuration: N=2^15, r=8, p=3.
const scrypt = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) =>
  derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export interface Account { id: string; username: string; role: "admin" | "user"; disabled: boolean; gameToken: string }
const publicUser = (u: Account) => ({ id: u.id, username: u.username, role: u.role, disabled: Boolean(u.disabled) });
export { publicUser };
export class AuthStore {
  readonly db: DatabaseSync;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, password TEXT NOT NULL, role TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, gameToken TEXT UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, userId TEXT NOT NULL, expires INTEGER NOT NULL);`);
  }
  bootstrap(initialCode?: string): string | null {
    if (this.db.prepare("SELECT 1 FROM users LIMIT 1").get() || this.db.prepare("SELECT 1 FROM invites WHERE used=0 LIMIT 1").get()) return null;
    return this.invite(initialCode);
  }
  invite(initialCode?: string): string {
    const code = initialCode ?? randomBytes(24).toString("base64url");
    if (code.length < 24 || code.length > 100) throw new Error("Initial signup code must contain 24�100 characters.");
    this.db.prepare("INSERT INTO invites(hash) VALUES (?)").run(hash(code)); return code;
  }
  async signup(username: string, password: string, code: string): Promise<Account> {
    username = username.trim();
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) throw new Error("Use 3–32 letters, numbers, underscores or hyphens for your username.");
    if (password.length < 12 || password.length > 128) throw new Error("Use a password of 12–128 characters.");
    if (!this.db.prepare("SELECT 1 FROM invites WHERE hash=? AND used=0").get(hash(code))) throw new Error("Invalid or already used signup code.");
    const salt = randomBytes(16).toString("hex");
    const key = await scrypt(password, salt);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (!this.db.prepare("SELECT 1 FROM invites WHERE hash=? AND used=0").get(hash(code))) throw new Error("Invalid or already used signup code.");
      const role = this.db.prepare("SELECT 1 FROM users LIMIT 1").get() ? "user" : "admin";
      const user: Account = { id: randomUUID(), username, role, disabled: false, gameToken: randomUUID() };
      this.db.prepare("INSERT INTO users(id,username,password,role,gameToken) VALUES (?,?,?,?,?)").run(user.id, username, `${salt}:${key.toString("hex")}`, role, user.gameToken);
      this.db.prepare("UPDATE invites SET used=1 WHERE hash=?").run(hash(code));
      this.db.exec("COMMIT"); return user;
    } catch (error) {
      this.db.exec("ROLLBACK");
      if (String(error).includes("UNIQUE")) throw new Error("Username is already taken.");
      throw error;
    }
  }
  async login(username: string, password: string): Promise<Account> {
    const row = this.db.prepare("SELECT * FROM users WHERE username=?").get(username.trim()) as (Account & { password: string }) | undefined;
    const [salt, expected] = row?.password.split(":") ?? ["00000000000000000000000000000000", "00".repeat(64)];
    const key = await scrypt(password, salt);
    if (!row || row.disabled || !timingSafeEqual(key, Buffer.from(expected, "hex"))) throw new Error("Invalid username or password.");
    return row;
  }
  session(user: Account): string {
    const token = randomBytes(32).toString("base64url");
    this.db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
    this.db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(hash(token), user.id, Date.now() + 7 * 86400000); return token;
  }
  authenticate(token: string): Account | null {
    return (this.db.prepare("SELECT users.* FROM users JOIN sessions ON users.id=sessions.userId WHERE sessions.hash=? AND expires>? AND disabled=0").get(hash(token), Date.now()) as Account | undefined) ?? null;
  }
  logout(token: string): void { this.db.prepare("DELETE FROM sessions WHERE hash=?").run(hash(token)); }
  users() { return (this.db.prepare("SELECT * FROM users ORDER BY username").all() as unknown as Account[]).map(publicUser); }
  update(id: string, role: string, disabled: boolean): void {
    if (!["admin", "user"].includes(role) || typeof disabled !== "boolean") throw new Error("Invalid account settings.");
    const user = this.db.prepare("SELECT * FROM users WHERE id=?").get(id) as Account | undefined;
    if (!user) throw new Error("User not found.");
    if (user.role === "admin" && !user.disabled && (role !== "admin" || disabled) &&
      (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND disabled=0").get() as { n: number }).n <= 1) throw new Error("Keep at least one active admin.");
    this.db.prepare("UPDATE users SET role=?,disabled=? WHERE id=?").run(role, Number(disabled), id);
    if (disabled) this.db.prepare("DELETE FROM sessions WHERE userId=?").run(id);
  }
  close() { this.db.close(); }
}
export function canSend(user: Account, message: ClientMessage): boolean {
  if (user.role === "admin") return true;
  if (["createLab", "setLabSeat", "spectate"].includes(message.type)) return false;
  if (message.type === "createLobby") return message.privateRoom === true && !message.practice;
  if (message.type === "joinLobby") return Boolean(message.privateCode) && !message.lobbyId;
  return true;
}
