import { afterEach, describe, expect, it } from "vitest";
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
  expect((await request("users", undefined, userCookie)).status).toBe(403);
  expect((await request("codes", {}, userCookie)).status).toBe(403);
  expect((await request("me", undefined, userCookie)).status).toBe(200);
  const all = await (await request("users", undefined, cookie)).json();
  expect(JSON.stringify(all)).not.toContain("password"); expect(JSON.stringify(all)).not.toContain("gameToken");
  expect((await request("signup", { big: "x".repeat(9000) })).status).toBe(400);
  await request("logout", {}, userCookie);
  expect((await (await request("me", undefined, userCookie)).json() as any).user).toBeNull();
  for (let i = 0; i < 20; i++) await request("login", {});
  expect((await request("login", {})).status).toBe(429);
});
