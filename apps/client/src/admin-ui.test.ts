import { afterEach, expect, it, vi } from "vitest";
import { buildNote, manageAdministration, maintenanceNote } from "./admin-ui";
import type { ReplayMaintenanceStatus } from "@b5/protocol";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const idle: ReplayMaintenanceStatus = { status: "idle", totalGames: 0, completedGames: 0, failedGames: 0, frames: 0, beforeBytes: 0, afterBytes: 0 };
const response = (value: unknown, ok = true) => ({ ok, json: async () => value });
function fixture() {
  let active: Element | null = null;
  const paint = vi.fn();
  const context = new Proxy({ fillRect: paint, createRadialGradient: () => ({ addColorStop() {} }), measureText: (text: string) => ({ width: text.length * 8 }) }, { get: (target, key) => key in target ? Reflect.get(target, key) : () => {} });
  class Element extends EventTarget {
    style: Record<string, string> = {}; attributes = new Map<string, string>(); children: Element[] = [];
    parent: Element | null = null; isConnected = false; textContent = ""; disabled = false;
    private backingWidth = 300;
    get width() { return this.backingWidth; }
    set width(value: number) { this.backingWidth = value; }
    onclick?: () => void; onfocus?: () => void;
    constructor(readonly tag: string) { super(); }
    setAttribute(key: string, value: string) { this.attributes.set(key, value); }
    getAttribute(key: string) { return this.attributes.get(key) ?? null; }
    removeAttribute(key: string) { this.attributes.delete(key); }
    append(...nodes: Element[]) { for (const node of nodes) { node.parent = this; node.isConnected = true; this.children.push(node); } }
    remove() { this.isConnected = false; this.children.forEach(child => { child.isConnected = false; }); }
    focus() { active = this; this.onfocus?.(); }
    getContext() { return context; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 390, height: 568 }; }
  }
  const body = new Element("body"), background = new Element("background"); body.append(background); background.focus();
  const doc = { body, get activeElement() { return active; }, createElement: (tag: string) => new Element(tag) };
  const win = Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 568, devicePixelRatio: 1 });
  vi.stubGlobal("document", doc); vi.stubGlobal("window", win);
  const result = manageAdministration(background as unknown as HTMLElement);
  const canvas = body.children.find(el => el.tag === "canvas")!;
  const bridge = body.children.find(el => el.tag === "section")!;
  const button = (label: string) => bridge.children.find(el => el.tag === "button" && el.textContent === label)!;
  const note = () => bridge.children.find(el => el.tag === "p")!.textContent;
  const key = (value: string) => win.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: value }));
  return { result, background, bridge, button, note, key, doc, canvas, paint };
}

it("starts cleanup once, reports server progress, and leaves the job running when the panel closes", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response(idle)).mockResolvedValueOnce(response({ ...idle, status: "running", totalGames: 10 }));
  vi.stubGlobal("fetch", fetch); const ui = fixture();
  await vi.waitFor(() => expect(ui.button("Clean up existing recordings").disabled).toBe(false));
  ui.button("Clean up existing recordings").onclick!(); ui.button("Clean up existing recordings").onclick!();
  await vi.waitFor(() => expect(ui.note()).toContain("Cleanup: running"));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1][0]).toBe("/replays/maintenance/compact");
  expect(fetch.mock.calls[1][1].method).toBe("POST");
  expect(ui.button("Clean up existing recordings").disabled).toBe(true);
  expect(ui.button("Cancel cleanup").disabled).toBe(false);
  ui.button("Back to menu").onclick!(); await ui.result;
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(ui.background.getAttribute("aria-hidden")).toBeNull(); expect(ui.doc.activeElement).toBe(ui.background);
});

it("keeps cleanup usable during a status refresh and ignores the superseded response", async () => {
  vi.useFakeTimers();
  let finishRefresh!: (value: ReturnType<typeof response>) => void;
  const refresh = new Promise<ReturnType<typeof response>>(resolve => { finishRefresh = resolve; });
  const fetch = vi.fn().mockResolvedValueOnce(response(idle)).mockReturnValueOnce(refresh)
    .mockResolvedValueOnce(response({ ...idle, status: "running", totalGames: 10 }))
    .mockReturnValueOnce(new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  const ui = fixture();
  await vi.advanceTimersByTimeAsync(1000);

  const cleanup = ui.button("Clean up existing recordings");
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(cleanup.disabled).toBe(false);
  cleanup.onclick!();
  expect(cleanup.disabled).toBe(true);
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  finishRefresh(response(idle));
  await vi.advanceTimersByTimeAsync(0);
  expect(ui.note()).toContain("Cleanup: running");
  expect(cleanup.disabled).toBe(true);

  await vi.advanceTimersByTimeAsync(1000);
  expect(ui.button("Cancel cleanup").disabled).toBe(false);
  ui.key("Escape"); await ui.result;
  expect(fetch.mock.calls[3][1].signal.aborted).toBe(true);
});

it("offers cancellation on reopening a running job and reports failures without claiming disk-file shrinkage", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response({ ...idle, status: "running", totalGames: 4 }))
    .mockResolvedValueOnce(response({ ...idle, status: "cancelled", totalGames: 4, completedGames: 1 }));
  vi.stubGlobal("fetch", fetch); const ui = fixture();
  await vi.waitFor(() => expect(ui.button("Cancel cleanup").disabled).toBe(false));
  ui.button("Cancel cleanup").onclick!();
  await vi.waitFor(() => expect(ui.note()).toContain("Cleanup: cancelled"));
  expect(fetch.mock.calls[1][0]).toBe("/replays/maintenance/cancel");
  ui.key("Escape"); await ui.result;
  const note = maintenanceNote({ ...idle, status: "failed", beforeBytes: 2097152, afterBytes: 1048576, failedGames: 1, error: "Missing checkpoint" });
  expect(note).toContain("1.00 MiB"); expect(note).toContain("Missing checkpoint"); expect(note).toContain("file may stay the same size");
});

it("skips unchanged status paints and keeps the canvas backing size during progress updates", async () => {
  vi.useFakeTimers();
  const running = { ...idle, status: "running", totalGames: 4 };
  const fetch = vi.fn().mockResolvedValueOnce(response(idle)).mockResolvedValueOnce(response({ ...idle }))
    .mockResolvedValueOnce(response(running))
    .mockResolvedValueOnce(response({ ...running, completedGames: 1 }));
  vi.stubGlobal("fetch", fetch);
  const ui = fixture();
  await vi.advanceTimersByTimeAsync(0);
  const resize = vi.spyOn(ui.canvas, "width", "set");
  ui.paint.mockClear();

  await vi.advanceTimersByTimeAsync(1000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(ui.paint).not.toHaveBeenCalled();
  expect(ui.button("Clean up existing recordings").disabled).toBe(false);

  await vi.advanceTimersByTimeAsync(1000);
  expect(ui.note()).toContain("Cleanup: running");
  ui.paint.mockClear();
  await vi.advanceTimersByTimeAsync(1000);
  expect(ui.note()).toContain("1/4 recordings");
  expect(ui.paint).toHaveBeenCalled();
  expect(resize).not.toHaveBeenCalled();
  ui.key("Escape"); await ui.result;
});

it("keeps cleanup disabled on an authorization failure and allows keyboard exit", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ error: "Admin access required." }, false)));
  const ui = fixture();
  await vi.waitFor(() => expect(ui.note()).toBe(`${buildNote()}\nAdmin access required.`));
  expect(ui.button("Clean up existing recordings").disabled).toBe(true);
  ui.key("Escape"); await ui.result;
});

it("shows when the build was created, or that it was not recorded", () => {
  expect(buildNote("2026-12-13T12:30:00Z", "5b2c9360802896a8")).toBe(`Build created: ${new Date("2026-12-13T12:30:00Z").toLocaleString()} (commit 5b2c9360).`);
  expect(buildNote(undefined, undefined)).toBe("Build created: not recorded (not built by the image script).");
  expect(buildNote("", "abc")).toBe("Build created: not recorded (not built by the image script).");
});
