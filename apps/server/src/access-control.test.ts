import { afterAll, beforeAll, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join, relative } from "node:path";
import WebSocket from "ws";
import { AuthStore, type Account } from "./auth";
import { messageBudget } from "./access-control";
import { clientAddress } from "./auth-api";
const root = process.cwd(), sockets: WebSocket[] = [];
let directory: string, store: AuthStore, child: ChildProcess, base: string;
let admin: Account, player: Account, outsider: Account;
const cookie = (account: Account) => `b5_auth=${store.session(account)}`;
async function request(path: string, options: { cookie?: string; method?: string; body?: unknown; origin?: string } = {}) {
  return fetch(base + path, { method: options.method ?? (options.body === undefined ? "GET" : "POST"), headers: { cookie: options.cookie ?? "", "content-type": "application/json", ...(options.origin ? { origin: options.origin } : {}) }, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
}
async function peer(account: Account, login = cookie(account)) {
  const socket = new WebSocket(base.replace("http:", "ws:") + "/ws", { headers: { Cookie: login, Origin: base } }); sockets.push(socket);
  const received: any[] = []; socket.on("message", raw => received.push(JSON.parse(String(raw))));
  await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  const send = (message: unknown, matches: (message: any) => boolean = message => message.type === "error") => {
    const start = received.length;
    return new Promise<any>((resolve, reject) => {
      const check = () => { const result = received.slice(start).find(matches); if (result) { cleanup(); resolve(result); } };
      const cleanup = () => { clearTimeout(timer); socket.off("message", check); };
      const timer = setTimeout(() => { cleanup(); reject(new Error("No matching WebSocket response")); }, 5000);
      socket.on("message", check); socket.send(JSON.stringify(message));
    });
  };
  await send({ type: "authenticate", token: account.gameToken }, message => message.type === "session");
  return { socket, send, received, login };
}
async function deniedUpgrade(login = "", origin = base) {
  return new Promise<number>((resolve, reject) => {
    const socket = new WebSocket(base.replace("http:", "ws:") + "/ws", { headers: { Cookie: login, Origin: origin } }); sockets.push(socket);
    socket.on("unexpected-response", (_request, response) => { response.resume(); resolve(response.statusCode!); });
    socket.on("open", () => reject(new Error("Unauthorized WebSocket upgrade succeeded"))); socket.on("error", () => {});
  });
}
async function closesAfter(socket: WebSocket, message: unknown) {
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Revoked WebSocket remained open")), 5000);
    socket.once("close", code => { clearTimeout(timer); resolve(code); }); socket.send(JSON.stringify(message));
  });
}
beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "b5-access-"));
  store = new AuthStore(join(directory, "accounts.sqlite"));
  admin = await store.signup("owner", "long-password-123", store.bootstrap()!);
  player = await store.signup("player", "long-password-123", store.invite());
  outsider = await store.signup("outsider", "long-password-123", store.invite());
  const client = join(directory, "client"), sibling = join(directory, "client-private"); mkdirSync(join(client, "assets"), { recursive: true }); mkdirSync(sibling);
  writeFileSync(join(client, "index.html"), "<title>Public login shell</title>"); writeFileSync(join(client, "assets", "app.js"), "/* public application module */"); writeFileSync(join(sibling, "secret.js"), "PRIVATE-SIBLING-FILE");
  mkdirSync(join(client, "audio")); writeFileSync(join(client, "audio", "theme.ogg"), "SIGNED-IN-ONLY");
  child = spawn(process.execPath, ["--import", "tsx", "apps/server/src/index.ts"], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: {
    ...process.env, B5_KERNEL_BACKEND: process.env.B5_RUST_ENGINE_SERVICE ? "rust-process" : "typescript", PORT: "0", AUTH_DB_PATH: join(directory, "accounts.sqlite"), MATCH_DB_PATH: join(directory, "matches.sqlite"), REPLAY_DB_PATH: join(directory, "replays.sqlite"), CLIENT_DIST: client,
  } });
  let output = "";
  base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Authorization test server did not start")), 60000); // tsx start-up is slow while a Rust build loads the CPU
    const read = (data: Buffer) => { output += String(data); const match = output.match(/B5 match server listening on (\d+)/); if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); } };
    child.stdout!.on("data", read); child.stderr!.on("data", read);
    child.once("error", reject); child.once("exit", code => { clearTimeout(timer); reject(new Error(`Authorization test server exited (${code})`)); });
  });
}, 70000);
afterAll(async () => {
  sockets.forEach(socket => socket.terminate());
  if (child && child.exitCode === null) await new Promise<void>(resolve => { child.once("exit", () => resolve()); child.kill(); });
  store?.close();
  if (directory) { const path = resolve(directory); if (relative(tmpdir(), path).startsWith("..")) throw new Error("Unexpected test directory"); rmSync(path, { recursive: true, force: true }); }
});
it("requires authentication on every data endpoint and denies regular users all admin namespaces", async () => {
  for (const [path, method] of [["/replays/maintenance", "GET"], ["/replays/maintenance/compact", "POST"], ["/replays/maintenance/cancel", "POST"]]) {
    expect((await request(path, { method })).status).toBe(401);
    expect((await request(path, { method, cookie: cookie(player) })).status).toBe(403);
  }
  expect((await request("/replays/maintenance/compact", { method: "POST", cookie: cookie(admin), origin: "https://untrusted.invalid" })).status).toBe(403);
  expect((await request("/replays/maintenance", { cookie: cookie(admin) })).status).toBe(200);
  expect((await request("/replays/maintenance/compact", { method: "POST", cookie: cookie(admin) })).status).toBe(202);
  const authenticated = cookie(player);
  for (const [path, method] of [["/session", "POST"], ["/catalog", "GET"], ["/catalog/ranges", "HEAD"], ["/practice/decks", "GET"], ["/practice/players", "GET"], ["/sources/published-card-errata.pdf", "GET"], ["/lab/mechanic?id=x", "GET"], ["/lab/placement", "POST"], ["/replays", "GET"], ["/replays/anything/export", "GET"], ["/auth/users", "GET"], ["/auth/users", "POST"], ["/auth/codes", "GET"], ["/auth/codes", "POST"], ["/auth/codes/revoke", "POST"], ["/auth/logout", "POST"], ["/new-api", "POST"]]) {
    const result = await request(path, { method }); expect(result.status, path).toBe(401); await result.arrayBuffer();
  }
  for (const path of ["/lab/mechanic?id=x", "/lab/placement", "/replays", "/replays/id/frames", "/replays/id/export", "/auth/users", "/auth/codes", "/auth/codes/revoke"]) {
    const result = await request(path, { cookie: authenticated }); expect(result.status, path).toBe(403); await result.arrayBuffer();
  }
  for (const path of ["/replays-other", "/replays%2fprivate"]) {
    const result = await request(path, { cookie: authenticated });
    expect(result.headers.get("content-type"), path).not.toContain("application/json"); await result.arrayBuffer();
  }
  const session = await request("/session", { cookie: authenticated, body: { token: admin.gameToken } });
  expect((await session.json() as any).token).toBe(player.gameToken); expect(session.headers.get("cache-control")).toBe("no-store");
  const codes = await request("/auth/codes", { cookie: cookie(admin) }); expect(codes.status).toBe(200); await codes.arrayBuffer();
});
it("projects accurate rules implementation status only in the admin catalogue", async () => {
  const cards = await (await request("/catalog", { cookie: cookie(admin) })).json() as Array<{ id: string; rulesImplemented: boolean }>;
  expect(cards.length).toBeGreaterThan(0);
  expect(cards.every(card => typeof card.rulesImplemented === "boolean")).toBe(true);
  for (const implemented of new Set(cards.map(card => card.rulesImplemented))) {
    const card = cards.find(card => card.rulesImplemented === implemented);
    expect(card).toBeDefined();
    const mechanic = await (await request(`/lab/mechanic?id=${encodeURIComponent(card!.id)}`, { cookie: cookie(admin) })).json() as { placeable: boolean };
    expect(mechanic.placeable).toBe(implemented);
  }
  const unknown = await (await request("/lab/mechanic?id=fixture.unreviewed-lab-card", { cookie: cookie(admin) })).json() as {placeable:boolean};
  expect(unknown.placeable).toBe(false);
  const playerCards = await (await request("/catalog", { cookie: cookie(player) })).json() as Array<Record<string, unknown>>;
  expect(playerCards).toHaveLength(cards.length);
  expect(playerCards.every(card => !("rulesImplemented" in card))).toBe(true);
});

it("keeps only the application shell, static assets and minimal health public, and prevents static path traversal", async () => {
  expect(await (await request("/health")).json()).toEqual({ ok: true });
  for (const path of ["/", "/login", "/signup", "/assets/app.js"]) { const result = await request(path); expect(result.status, path).toBe(200); await result.arrayBuffer(); }
  const traversal = await request("/assets/%2e%2e%2f%2e%2e%2fclient-private/secret.js");
  expect(traversal.status).toBe(404); expect(await traversal.text()).not.toContain("PRIVATE-SIBLING-FILE");
  const csrf = await request("/session", { cookie: cookie(player), body: {}, origin: "https://other.example" }); expect(csrf.status).toBe(403); await csrf.arrayBuffer();
  expect(await deniedUpgrade()).toBe(401); expect(await deniedUpgrade(cookie(player), "https://other.example")).toBe(401);
});
it("serves every catalog artwork file, including titles with ellipses", async () => {
  const cards = await (await request("/catalog", { cookie: cookie(player) })).json() as Array<{ name: string; imageFile: string | null }>;
  expect(cards).toHaveLength(1729);
  expect(cards.find(card => card.name === "The Truth Is Out...")?.imageFile).toBe("the_truth_is_out....webp");
  const checked = new Set<string>();
  for (const card of cards) {
    expect(card.imageFile, card.name).toBeTruthy();
    const file = card.imageFile!;
    if (checked.has(file)) continue;
    checked.add(file);
    const response = await request(`/assets/cards/${encodeURIComponent(file)}`);
    expect(response.status, card.name).toBe(200);
    expect(response.headers.get("content-type"), card.name).toMatch(/^image\//);
    expect(Buffer.from(await response.arrayBuffer()).equals(readFileSync(join(root, "card_images", file))), card.name).toBe(true);
  }
});
it("rejects encoded asset traversal, malformed filenames and Windows stream syntax", async () => {
  for (const name of ["../data.sqlite", "..\\data.sqlite", "the_truth_is_out....webp:stream", "C:\\data.sqlite", "the_truth_is_out....webp\0", "%ZZ"]) {
    const response = await request(`/assets/cards/${name === "%ZZ" ? name : encodeURIComponent(name)}`);
    expect(response.status, name).toBe(404);
    await response.arrayBuffer();
  }
});
it("rejects malformed messages, cross-account tokens, outsider snapshots and lobby token leaks", async () => {
  const owner = await peer(player), stranger = await peer(outsider);
  const created = await owner.send({ type: "createTutorial", displayName: "Player" }, message => message.type === "lobby");
  const { matchId, lobbyId } = created.lobby;
  const denied = await stranger.send({ type: "requestSnapshot", matchId }); expect(denied.code).toBe("auth");
  const membership = await stranger.send({ type: "submitDeck", lobbyId, deck: {} });
  expect(membership.message).toBe("You are not seated at this table.");
  expect(JSON.stringify(stranger.received)).not.toContain(player.gameToken);
  expect(stranger.received.some(message => message.type === "lobby" || message.type === "projection")).toBe(false);
  for (const message of [{ type: "createLab", races: ["Human", "Narn"], placements: [], extraInfluence: 0 }, { type: "setLabSeat", seatId: "seat-2" }, { type: "spectate", matchId }]) expect((await stranger.send(message)).code).toBe("forbidden");
  for (const message of [null, [], { type: "newCommand" }, { type: "authenticate", token: {} }, { type: "submitCommand", command: { args: null } }]) expect((await stranger.send(message)).code).toBe("protocol");
  expect(await closesAfter(stranger.socket, { type: "authenticate", token: player.gameToken })).toBe(1008);
});
it("checks logout, disabled accounts and current roles on existing sockets", async () => {
  const loggedOut = await peer(outsider);
  const logout = await request("/auth/logout", { cookie: loggedOut.login, body: {} }); expect(logout.status).toBe(200); await logout.arrayBuffer();
  expect(await closesAfter(loggedOut.socket, { type: "requestSnapshot", matchId: "x" })).toBe(1008);
  expect(await deniedUpgrade(loggedOut.login)).toBe(401);
  const disabled = await peer(outsider);
  store.update(outsider.id, "user", true);
  expect(await closesAfter(disabled.socket, { type: "requestSnapshot", matchId: "x" })).toBe(1008);
  store.update(outsider.id, "user", false);
  store.update(outsider.id, "admin", false);
  const demoted = await peer(outsider);
  store.update(outsider.id, "user", false);
  expect((await demoted.send({ type: "spectate", matchId: "x" })).code).toBe("forbidden");
  const result = await request("/auth/codes", { cookie: demoted.login, body: {} }); expect(result.status).toBe(403); await result.arrayBuffer();
});
it("keeps signed-in client files behind login when the path hides a separator, and marks every response", async () => {
  for (const path of ["/assets/..%2faudio/theme.ogg", "/assets/..%5caudio/theme.ogg", "/audio/theme.ogg"]) {
    const result = await request(path); expect(result.status, path).not.toBe(200); expect(await result.text(), path).not.toContain("SIGNED-IN-ONLY");
  }
  const allowed = await request("/audio/theme.ogg", { cookie: cookie(player) });
  expect(await allowed.text()).toBe("SIGNED-IN-ONLY");
  expect(allowed.headers.get("x-content-type-options")).toBe("nosniff"); expect(allowed.headers.get("x-frame-options")).toBe("DENY");
});
it("serves the errata PDF to signed-in players", async () => {
  const result = await request("/sources/published-card-errata.pdf", { cookie: cookie(player) });
  expect(result.status).toBe(200); expect(result.headers.get("content-type")).toBe("application/pdf");
  expect(Buffer.from(await result.arrayBuffer()).equals(readFileSync(join(root, "rule_books", "2. Enginechanges.pdf")))).toBe(true);
});
it("budgets messages and table actions per account and window", () => {
  let time = 0; const allow = messageBudget(() => time);
  for (let i = 0; i < 30; i++) expect(allow("a", "joinLobby"), String(i)).toBe(true);
  expect(allow("a", "createPractice")).toBe(false);
  expect(allow("a", "submitCommand")).toBe(true); expect(allow("b", "joinLobby")).toBe(true);
  time = 600_000; expect(allow("a", "joinLobby")).toBe(true);
  for (let i = 0; i < 1199; i++) allow("c", "sendChat");
  expect(allow("c", "sendChat")).toBe(true); expect(allow("c", "sendChat")).toBe(false);
  time += 60_000; expect(allow("c", "sendChat")).toBe(true);
});
it("reads the proxy's client address only when the proxy is trusted", () => {
  const forwarded = { headers: { "x-forwarded-for": "9.9.9.9, 203.0.113.7" }, socket: { remoteAddress: "10.0.0.2" } } as any;
  const before = process.env.B5_TRUST_PROXY;
  try {
    delete process.env.B5_TRUST_PROXY; expect(clientAddress(forwarded)).toBe("10.0.0.2");
    process.env.B5_TRUST_PROXY = "1"; expect(clientAddress(forwarded)).toBe("203.0.113.7");
    expect(clientAddress({ headers: {}, socket: { remoteAddress: "10.0.0.2" } } as any)).toBe("10.0.0.2");
  } finally { if (before === undefined) delete process.env.B5_TRUST_PROXY; else process.env.B5_TRUST_PROXY = before; }
});
it("stops an account that keeps guessing private table codes", async () => {
  const guesser = await peer(player), codes: string[] = [];
  for (let i = 0; i < 31; i++) codes.push((await guesser.send({ type: "joinLobby", race: "Human", privateCode: `ZZZZ${String(i).padStart(2, "0")}` })).code);
  expect(codes[0]).toBe("lobby"); expect(codes.at(-1)).toBe("rate");
});
