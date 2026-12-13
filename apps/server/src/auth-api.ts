import type { IncomingMessage, ServerResponse } from "node:http";
import { AuthStore } from "./auth";
export const cookieToken = (request: IncomingMessage) => request.headers.cookie?.split(";").map(c => c.trim()).find(c => c.startsWith("b5_auth="))?.slice(8) ?? "";
export function sameOrigin(request: IncomingMessage): boolean {
  if (!request.headers.origin) return true;
  try { return new URL(request.headers.origin).host === request.headers.host; } catch { return false; }
}
/** Behind a reverse proxy every socket has the proxy's address. With B5_TRUST_PROXY=1 the address
 * is the last X-Forwarded-For entry, the one that proxy added; without it the header is ignored. */
export function clientAddress(request: IncomingMessage): string {
  const forwarded = process.env.B5_TRUST_PROXY === "1" ? String(request.headers["x-forwarded-for"] ?? "").split(",").pop()!.trim() : "";
  return forwarded || request.socket.remoteAddress || "unknown";
}
export function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify(value));
}
async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of request) { size += chunk.length; if (size > 8192) throw new Error("Request too large."); chunks.push(chunk); }
  const data = JSON.parse(Buffer.concat(chunks).toString() || "{}");
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid request."); return data;
}
export class AuthApi {
  private passwordRequests = 0;
  private attempts = new Map<string, { count: number; until: number }>();
  constructor(readonly store: AuthStore) {}
  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = new URL(request.url!, "http://localhost").pathname;
    const token = cookieToken(request), user = this.store.authenticate(token);
    if (!sameOrigin(request)) { json(response, 403, { error: "Origin is not allowed." }); return; }
    const setCookie = (value: string, age: number) => response.setHeader("Set-Cookie", `b5_auth=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${process.env.NODE_ENV === "production" || process.env.AUTH_COOKIE_SECURE === "true" ? "; Secure" : ""}`);
    try {
      if (path === "/auth/me" && request.method === "GET") { json(response, 200, { user: user ? this.store.signedInUser(user) : null }); return; }
      if ((path === "/auth/login" || path === "/auth/signup") && request.method === "POST") {
        const now = Date.now();
        for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
        const ip = clientAddress(request);
        const attempt = this.attempts.get(ip) ?? { count: 0, until: now + 15 * 60000 };
        if (++attempt.count > 20 || this.attempts.size > 10000) { json(response, 429, { error: "Too many attempts. Try again in 15 minutes." }); return; }
        this.attempts.set(ip, attempt);
        const data = await body(request);
        if (typeof data.username !== "string" || typeof data.password !== "string" || data.password.length > 128) throw new Error("Enter a username and password.");
        if (this.passwordRequests >= 4) { json(response, 429, { error: "Login is busy. Please try again shortly." }); return; }
        const accountAttempt = path.endsWith("login") ? this.store.reserveLoginAttempt(data.username, now, ip) : null;
        if (accountAttempt?.retryAfter) {
          response.setHeader("Retry-After", String(accountAttempt.retryAfter));
          json(response, 429, { error: `Too many login attempts for this username. Try again in ${accountAttempt.retryAfter} seconds.`, retryAfter: accountAttempt.retryAfter }); return;
        }
        this.passwordRequests++;
        let account;
        try { account = path.endsWith("signup") ? await this.store.signup(data.username, data.password, String(data.code ?? "")) : await this.store.login(data.username, data.password); }
        finally { this.passwordRequests--; }
        if (accountAttempt?.id !== undefined) this.store.clearLoginAttempts(data.username, accountAttempt.id, ip);
        this.store.logout(token); setCookie(this.store.session(account), 7 * 86400);
        json(response, 200, { user: this.store.signedInUser(account) }); return;
      }
      if (!user) { json(response, 401, { error: "Please log in." }); return; }
      if (path === "/auth/preferences/music" && request.method === "POST") {
        const { musicEnabled } = await body(request);
        if (typeof musicEnabled !== "boolean") throw new Error("Choose On or Off for match music.");
        if (this.store.authenticate(token)?.id !== user.id) { json(response, 401, { error: "Please log in." }); return; }
        this.store.setMusicEnabled(user.id, musicEnabled);
        json(response, 200, { musicEnabled }); return;
      }
      if (path === "/auth/logout" && request.method === "POST") { this.store.logout(token); setCookie("", 0); json(response, 200, { ok: true }); return; }
      if (user.role !== "admin") { json(response, 403, { error: "Admin access required." }); return; }
      if (path === "/auth/users" && request.method === "GET") { json(response, 200, this.store.users()); return; }
      if (path === "/auth/codes" && request.method === "GET") { json(response, 200, this.store.codes()); return; }
      if (path === "/auth/codes" && request.method === "POST") { json(response, 200, { code: this.store.invite() }); return; }
      if (path === "/auth/codes/revoke" && request.method === "POST") {
        const data = await body(request);
        if (this.store.authenticate(token)?.role !== "admin") { json(response, 403, { error: "Admin access required." }); return; }
        this.store.revokeCode(String(data.id));
        json(response, 200, { ok: true }); return;
      }
      if (path === "/auth/users" && request.method === "POST") {
        const data = await body(request);
        if (this.store.authenticate(token)?.role !== "admin") { json(response, 403, { error: "Admin access required." }); return; }
        this.store.update(String(data.id), String(data.role), data.disabled as boolean);
        json(response, 200, { ok: true }); return;
      }
      json(response, 404, { error: "Unknown account action." });
    } catch (error) { json(response, 400, { error: error instanceof Error ? error.message : "Account request failed." }); }
  }
}
