import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { AuthStore, canSend, publicUser } from "./auth";
import { AuthApi } from "./auth-api";
const stores: AuthStore[] = [], directories: string[] = [], servers: Server[] = [];
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "b5-auth-")); directories.push(dir);
  const store = new AuthStore(join(dir, "auth.sqlite")); stores.push(store); return store;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) await new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); });
  for (const store of stores.splice(0)) store.close();
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});
describe("account lifecycle", () => {
  it("requires one-use codes, assigns the first admin, persists sessions and prevents last-admin lockout", async () => {
    const store = fixture(), code = store.bootstrap()!;
    expect(store.bootstrap()).toBeNull();
    await expect(store.signup("owner", "long-password-123", "bad")).rejects.toThrow("signup code");
    const admin = await store.signup("owner", "long-password-123", code);
    expect(admin.role).toBe("admin");
    await expect(store.signup("other", "long-password-123", code)).rejects.toThrow("signup code");
    const invite = store.invite();
    await expect(store.signup("OWNER", "long-password-123", invite)).rejects.toThrow("taken");
    const regular = await store.signup("player", "long-password-123", invite);
    expect(regular.role).toBe("user");
    expect(publicUser(regular)).not.toHaveProperty("gameToken");
    await expect(store.login("OWNER", "incorrect-password")).rejects.toThrow("Invalid");
    expect((await store.login("OWNER", "long-password-123")).id).toBe(admin.id);
    const session = store.session(regular);
    const reopened = new AuthStore(join(directories[0], "auth.sqlite")); stores.push(reopened);
    expect(reopened.authenticate(session)?.id).toBe(regular.id);
    expect(() => store.update(admin.id, "user", false)).toThrow("active admin");
    store.update(regular.id, "admin", false);
    store.update(admin.id, "user", false);
    expect(() => store.update(regular.id, "admin", true)).toThrow("active admin");
  });
  it("atomically consumes an invitation during competing signups", async () => {
    const store = fixture(), code = store.bootstrap()!;
    const results = await Promise.allSettled([store.signup("first", "long-password-123", code), store.signup("second", "long-password-123", code)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(store.users()).toHaveLength(1);
  });
  it("revokes disabled sessions, expires sessions and logs out", async () => {
    const store = fixture(), admin = await store.signup("owner", "long-password-123", store.bootstrap()!);
    const user = await store.signup("player", "long-password-123", store.invite());
    const token = store.session(user); store.update(user.id, "user", true);
    expect(store.authenticate(token)).toBeNull();
    await expect(store.login("player", "long-password-123")).rejects.toThrow("Invalid");
    store.update(user.id, "user", false); expect(store.authenticate(token)).toBeNull();
    const active = store.session(admin); store.logout(active); expect(store.authenticate(active)).toBeNull();
    const expired = store.session(admin); store.db.exec("UPDATE sessions SET expires=0"); expect(store.authenticate(expired)).toBeNull();
  });
  it("limits regular accounts to private rooms and standard gameplay", async () => {
    const store = fixture(), admin = await store.signup("owner", "long-password-123", store.bootstrap()!);
    const user = { ...admin, role: "user" as const };
    expect(canSend(user, { type: "createLab" } as any)).toBe(false);
    expect(canSend(user, { type: "setLabSeat", seatId: "seat-2" })).toBe(false);
    expect(canSend(user, { type: "spectate", matchId: "secret" })).toBe(false);
    expect(canSend(user, { type: "createLobby", displayName: "x", race: "Human" })).toBe(false);
    expect(canSend(user, { type: "joinLobby", lobbyId: "secret", displayName: "x", race: "Narn" })).toBe(false);
    expect(canSend(user, { type: "createLobby", privateRoom: true, displayName: "x", race: "Human" })).toBe(true);
    expect(canSend(user, { type: "joinLobby", privateCode: "ABC123", displayName: "x", race: "Narn" })).toBe(true);
    expect(canSend(admin, { type: "createLab" } as any)).toBe(true);
  });
});
it("authenticates through HTTP cookies and enforces admin permissions, origins, input limits and throttling", async () => {
  const store = fixture(), api = new AuthApi(store);
  const server = createServer((req, res) => void api.handle(req, res)); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  const request = (path: string, data?: unknown, cookie = "", origin?: string) => fetch(`${base}/auth/${path}`, { method: data === undefined ? "GET" : "POST", headers: { "content-type": "application/json", cookie, ...(origin ? { origin } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  expect((await request("users")).status).toBe(401);
  expect((await request("signup", {}, "", "https://evil.example")).status).toBe(403);
  const signup = await request("signup", { username: "owner", password: "long-password-123", code: store.bootstrap() });
  expect(signup.status).toBe(200);
  const cookie = signup.headers.get("set-cookie")!.split(";")[0];
  expect(signup.headers.get("set-cookie")).toContain("HttpOnly");
  expect(signup.headers.get("set-cookie")).toContain("SameSite=Strict");
  const invite = await (await request("codes", {}, cookie)).json() as { code: string };
  const regular = await request("signup", { username: "player", password: "long-password-123", code: invite.code });
  const userCookie = regular.headers.get("set-cookie")!.split(";")[0];
  expect((await regular.json()).user.musicEnabled).toBe(true);
  expect((await request("preferences/music", { musicEnabled: false })).status).toBe(401);
  expect((await request("preferences/music", { musicEnabled: "off" }, userCookie)).status).toBe(400);
  expect((await request("preferences/music", { musicEnabled: false }, userCookie)).status).toBe(200);
  expect((await (await request("me", undefined, cookie)).json()).user.musicEnabled).toBe(true);
  const secondLogin = await request("login", { username: "player", password: "long-password-123" });
  expect((await secondLogin.json()).user.musicEnabled).toBe(false);
  const secondCookie = secondLogin.headers.get("set-cookie")!.split(";")[0];
  const reopened = new AuthStore(join(directories[0], "auth.sqlite")); stores.push(reopened);
  const player = reopened.authenticate(secondCookie.slice("b5_auth=".length))!;
  expect(reopened.signedInUser(player).musicEnabled).toBe(false);
  expect((await request("preferences/music", { musicEnabled: true }, secondCookie)).status).toBe(200);
  expect((await (await request("me", undefined, userCookie)).json()).user.musicEnabled).toBe(true);
  expect((await request("users", undefined, userCookie)).status).toBe(403);
  expect((await request("codes", {}, userCookie)).status).toBe(403);
  expect((await request("codes", undefined, userCookie)).status).toBe(403);
  expect((await request("codes/revoke", { id: "anything" }, userCookie)).status).toBe(403);
  const unused = await (await request("codes", {}, cookie)).json() as { code: string };
  const codes = await (await request("codes", undefined, cookie)).json() as Array<{ id: string; hint: string }>;
  expect(codes).toHaveLength(1); expect(JSON.stringify(codes)).not.toContain(unused.code);
  expect((await request("codes/revoke", { id: codes[0].id }, cookie)).status).toBe(200);
  expect((await (await request("codes", undefined, cookie)).json())).toEqual([]);
  expect((await request("signup", { username: "revoked", password: "long-password-123", code: unused.code })).status).toBe(400);
  expect((await request("me", undefined, userCookie)).status).toBe(200);
  const all = await (await request("users", undefined, cookie)).json();
  expect(JSON.stringify(all)).not.toContain("password"); expect(JSON.stringify(all)).not.toContain("gameToken");
  expect((await request("signup", { big: "x".repeat(9000) })).status).toBe(400);
  await request("logout", {}, userCookie);
  expect((await (await request("me", undefined, userCookie)).json() as any).user).toBeNull();
  for (let i = 0; i < 20; i++) await request("login", {});
  expect((await request("login", {})).status).toBe(429);
});

it("lists only unclaimed codes, persists metadata and revokes atomically during an in-flight signup", async () => {
  const store = fixture(), bootstrap = store.bootstrap()!;
  await store.signup("owner", "long-password-123", bootstrap);
  const claimed = store.invite(), unused = store.invite();
  await store.signup("player", "long-password-123", claimed);
  const codes = store.codes(); expect(codes).toHaveLength(1);
  expect(codes[0].hint).toBe(`Ending in ${unused.slice(-6)}`); expect(codes[0].createdAt).toBeTypeOf("number");
  expect(JSON.stringify(codes)).not.toContain(unused); expect(codes[0]).not.toHaveProperty("hash");
  const reopened = new AuthStore(join(directories[0], "auth.sqlite")); stores.push(reopened);
  expect(reopened.codes()).toEqual(codes);
  const signup = store.signup("racing", "long-password-123", unused);
  reopened.revokeCode(codes[0].id);
  await expect(signup).rejects.toThrow("signup code"); expect(store.codes()).toEqual([]);
  expect(() => store.revokeCode(codes[0].id)).toThrow("claimed or revoked");
  expect(store.users()).toHaveLength(2);
});
it("migrates original invitation rows without invalidating existing codes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "b5-auth-")); directories.push(dir);
  const path = join(dir, "auth.sqlite"), legacy = new DatabaseSync(path), code = "legacy-signup-code-123456789";
  legacy.exec("CREATE TABLE invites(hash TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0)");
  legacy.prepare("INSERT INTO invites(hash) VALUES (?)").run(createHash("sha256").update(code).digest("hex")); legacy.close();
  const store = new AuthStore(path); stores.push(store);
  expect(store.codes()).toHaveLength(1); expect(store.codes()[0].createdAt).toBeNull();
  expect(store.codes()[0].hint).toMatch(/^Code /);
  expect((await store.signup("owner", "long-password-123", code)).role).toBe("admin");
  expect(store.codes()).toEqual([]);
});

it("persists a per-username five-attempt rolling window across store instances and normalizes case", () => {
  const store = fixture(), start = 1000000;
  for (let i=0; i<5; i++) expect(store.reserveLoginAttempt(i % 2 ? "OWNER" : " owner ", start + i * 1000).retryAfter).toBe(0);
  const restarted = new AuthStore(join(directories[0], "auth.sqlite")); stores.push(restarted);
  expect(restarted.reserveLoginAttempt("Owner", start + 10000)).toEqual({ retryAfter: 290 });
  expect(restarted.reserveLoginAttempt("another", start + 10000).retryAfter).toBe(0);
  expect(restarted.reserveLoginAttempt("owner", start + 300000).retryAfter).toBe(0);
  expect(restarted.reserveLoginAttempt("owner", start + 300001).retryAfter).toBe(1);
});
it("clears only attempts through the successful login, preserving newer concurrent reservations", () => {
  const store = fixture(), start = 1000000;
  const success = store.reserveLoginAttempt("owner", start);
  for (let i=0; i<4; i++) store.reserveLoginAttempt("OWNER", start + 1);
  store.clearLoginAttempts(" Owner ", success.id!);
  expect(store.reserveLoginAttempt("owner", start + 2).retryAfter).toBe(0);
  expect(store.reserveLoginAttempt("owner", start + 3).retryAfter).toBeGreaterThan(0);
});
it("returns HTTP 429 and Retry-After after five guesses for the same username, then permits a successful retry", async () => {
  const store = fixture(); await store.signup("owner", "long-password-123", store.bootstrap()!);
  const api = new AuthApi(store), server = createServer((req,res) => void api.handle(req,res)); servers.push(server);
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  const url = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/auth/login`;
  const send = (username: string, password: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
  const now = Date.now(), clock = vi.spyOn(Date,"now").mockReturnValue(now);
  for (let i=0; i<5; i++) { const result = await send(i % 2 ? "OWNER" : " owner ", "incorrect-password"); expect(result.status).toBe(400); await result.arrayBuffer(); }
  const denied = await send("owner", "long-password-123"); expect(denied.status).toBe(429); expect(denied.headers.get("retry-after")).toBe("300");
  expect((await denied.json() as { retryAfter: number }).retryAfter).toBe(300);
  clock.mockReturnValue(now + 300001);
  const success = await send("owner", "long-password-123"); expect(success.status).toBe(200); await success.arrayBuffer();
  expect(store.reserveLoginAttempt("owner", now + 300001).retryAfter).toBe(0);
});
it("counts wrong passwords per client address, so another address cannot lock the owner out", () => {
  const dir = mkdtempSync(join(tmpdir(), "b5-auth-client-")), store = new AuthStore(join(dir, "accounts.sqlite")), start = Date.now();
  try {
    for (let i = 0; i < 5; i++) expect(store.reserveLoginAttempt("owner", start, "198.51.100.1").retryAfter).toBe(0);
    expect(store.reserveLoginAttempt("owner", start, "198.51.100.1").retryAfter).toBeGreaterThan(0);
    expect(store.reserveLoginAttempt("owner", start, "203.0.113.7").retryAfter).toBe(0);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
