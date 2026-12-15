import { afterEach, describe, expect, it, vi } from "vitest";
import { moduleEntry, reloadIfClientChanged, takeResumeAfterUpdate } from "./client-version";

describe("client build check after a reconnect", () => {
  afterEach(() => vi.unstubAllGlobals());

  function page(running: string | null, servedHtml: string | Error) {
    const stored = new Map<string, string>(), reload = vi.fn();
    vi.stubGlobal("document", { querySelector: () => running === null ? null : { getAttribute: () => running } });
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (servedHtml instanceof Error) throw servedHtml;
      return { ok: true, text: async () => servedHtml };
    }));
    vi.stubGlobal("location", { reload });
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
    return { reload };
  }
  const html = (src: string) => `<head><script type="module" crossorigin src="${src}"></script></head>`;

  it("reads the module entry of a built index.html", () => {
    expect(moduleEntry(html("/assets/index-New.js"))).toBe("/assets/index-New.js");
    expect(moduleEntry("<p>no script</p>")).toBeUndefined();
  });

  it("reloads onto a new build and resumes the match once after the reload", async () => {
    const { reload } = page("/assets/index-Old.js", html("/assets/index-New.js"));
    expect(await reloadIfClientChanged()).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
    expect(takeResumeAfterUpdate()).toBe(true);
    expect(takeResumeAfterUpdate()).toBe(false);
  });

  it.each([
    ["the same build", "/assets/index-Old.js", html("/assets/index-Old.js")],
    ["an unreadable index", "/assets/index-Old.js", new Error("offline")],
    ["a dev server page with no built entry", null, html("/assets/index-New.js")],
  ])("stays on %s", async (_name, running, served) => {
    const { reload } = page(running, served);
    expect(await reloadIfClientChanged()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(takeResumeAfterUpdate()).toBe(false);
  });
});
