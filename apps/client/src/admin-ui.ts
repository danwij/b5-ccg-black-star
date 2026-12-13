/// <reference types="vite/client" />
import { manageUsers } from "./account-ui";
import { bindTouchTaps } from "./touch-tap";
import type { ReplayMaintenanceStatus } from "@b5/protocol";

const mb = (bytes: number) => `${(Math.max(0, bytes) / 1048576).toFixed(2)} MiB`;
export function maintenanceNote(status?: ReplayMaintenanceStatus): string {
  if (!status) return "Loading recording maintenance status…";
  return `Cleanup: ${status.status}. ${status.completedGames}/${status.totalGames} recordings; ${status.frames} frames.\n`
    + `Space made reusable: ${mb(status.beforeBytes - status.afterBytes)}.\n`
    + (status.failedGames ? `${status.failedGames} recording(s) need another attempt. ${status.error ?? ""}\n` : "")
    + "Cleanup preserves matches, including partial recordings. New actions can continue.\n"
    + "Freed space is reused by SQLite. The database file may stay the same size.";
}

/** When this client was built; the image script passes VITE_BUILD_CREATED (ISO time) and VITE_BUILD_COMMIT. */
export function buildNote(created = import.meta.env.VITE_BUILD_CREATED, commit = import.meta.env.VITE_BUILD_COMMIT): string {
  if (!created) return "Build created: not recorded (not built by the image script).";
  const date = new Date(created), when = Number.isNaN(date.getTime()) ? created : date.toLocaleString();
  return `Build created: ${when}${commit ? ` (commit ${commit.slice(0, 8)})` : ""}.`;
}

/** Canvas administration with an invisible keyboard/screen-reader bridge. */
export function manageAdministration(background: HTMLElement, openDecks?: () => Promise<void>): Promise<void> {
  return new Promise(resolve => {
    const previous = document.activeElement as HTMLElement | null, hidden = background.getAttribute("aria-hidden");
    background.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas"), bridge = document.createElement("section"), description = document.createElement("p");
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, { position: "fixed", inset: "0", zIndex: "30", touchAction: "none" });
    Object.assign(bridge.style, { position: "fixed", left: "-10000px", width: "1px", height: "1px" });
    bridge.setAttribute("role", "dialog"); bridge.setAttribute("aria-modal", "true"); bridge.setAttribute("aria-label", "Administration");
    description.setAttribute("aria-live", "polite"); bridge.append(description);
    let done = false, pending = false, scroll = 0, maxScroll = 0, status: ReplayMaintenanceStatus | undefined, error = "";
    let activeRequest: AbortController | undefined;
    const controls = [
      { id: "cleanup", label: "Clean up existing recordings" }, { id: "cancel", label: "Cancel cleanup" },
      { id: "users", label: "Manage users and signup codes" },
      ...(openDecks ? [{ id: "decks", label: "Deck library" }] : []),
      { id: "back", label: "Back to menu" },
    ].map(action => {
      const button = document.createElement("button"); button.textContent = action.label;
      button.onclick = () => { void perform(action.id); };
      button.onfocus = () => {
        const c = controls.find(c => c.button === button);
        if (c) { const height = window.visualViewport?.height ?? window.innerHeight; scroll = Math.max(0, Math.min(maxScroll,
          c.y < scroll ? c.y : c.y + 44 > scroll + height ? c.y + 44 - height : scroll)); }
        draw();
      };
      bridge.append(button); return { ...action, button, x: 0, y: 0, w: 0 };
    });
    const text = () => `${buildNote()}\n${error || maintenanceNote(status)}`;
    let touch: ReturnType<typeof bindTouchTaps>;
    function close() {
      if (done) return; done = true; clearInterval(timer); activeRequest?.abort(); touch.dispose();
      window.removeEventListener("keydown", key, true); window.removeEventListener("resize", draw);
      window.visualViewport?.removeEventListener("resize", draw); canvas.remove(); bridge.remove();
      if (hidden === null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", hidden);
      if (previous?.isConnected) previous.focus({ preventScroll: true }); resolve();
    }
    async function request(path = "/replays/maintenance", method = "GET") {
      const changing = method === "POST";
      if (done || pending || (!changing && activeRequest)) return;
      activeRequest?.abort();
      const controller = new AbortController();
      activeRequest = controller;
      if (changing) { pending = true; draw(); }
      try {
        const response = await fetch(path, { method, signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Unable to access recording maintenance.");
        if (!controller.signal.aborted) { status = result; error = ""; }
      } catch (e) {
        if (!controller.signal.aborted) error = e instanceof Error ? e.message : "Maintenance request failed.";
      } finally {
        if (!controller.signal.aborted) {
          activeRequest = undefined;
          pending = false;
          if (changing || description.textContent !== text()) draw();
        }
      }
    }
    async function perform(id: string) {
      if (id === "back") { close(); return; }
      const control = controls.find(c => c.id === id); if (done || control?.button.disabled) return;
      if (id === "users") { close(); await manageUsers(); location.reload(); return; }
      if (id === "decks" && openDecks) { close(); await openDecks(); return; }
      await request(`/replays/maintenance/${id === "cleanup" ? "compact" : "cancel"}`, "POST");
    }
    function draw() {
      if (done) return;
      const width = window.visualViewport?.width ?? window.innerWidth, height = window.visualViewport?.height ?? window.innerHeight;
      const dpr = window.devicePixelRatio || 1, w = Math.min(560, width - 24), x = (width - w) / 2;
      const pixelWidth = Math.ceil(width * dpr), pixelHeight = Math.ceil(height * dpr);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d")!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = "#102018"; ctx.fillRect(0, 0, width, height);
      const note = text();
      if (description.textContent !== note) description.textContent = note;
      ctx.fillStyle = "#f4e7c5"; ctx.font = "bold 26px Georgia"; ctx.fillText("Administration", x + 8, 36 - scroll);
      ctx.font = "16px Arial"; ctx.fillStyle = "#c8d2c4";
      let y = 70;
      for (const paragraph of note.split("\n")) {
        let line = "";
        for (const word of paragraph.split(" ")) {
          if (line && ctx.measureText(`${line} ${word}`).width > w - 16) { ctx.fillText(line, x + 8, y - scroll); y += 22; line = word; }
          else line += `${line ? " " : ""}${word}`;
        }
        ctx.fillText(line, x + 8, y - scroll); y += 28;
      }
      y += 8;
      for (const control of controls) {
        control.button.disabled = control.id === "cleanup" ? pending || !status || status.status === "running"
          : control.id === "cancel" ? pending || status?.status !== "running" : false;
        Object.assign(control, { x, y, w });
        ctx.fillStyle = control.button.disabled ? "#283b32" : "#3d5c49"; ctx.fillRect(x, y - scroll, w, 44);
        if (document.activeElement === control.button) { ctx.strokeStyle = "#f4e7c5"; ctx.strokeRect(x + 2, y - scroll + 2, w - 4, 40); }
        ctx.font = "16px Arial"; ctx.fillStyle = control.button.disabled ? "#94a599" : "#ffffff";
        ctx.fillText(control.label, x + 12, y - scroll + 28, w - 24); y += 54;
      }
      maxScroll = Math.max(0, y + 12 - height); scroll = Math.min(scroll, maxScroll);
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(); return; }
      const enabled = controls.filter(c => !c.button.disabled);
      if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        const index = enabled.findIndex(c => c.button === document.activeElement);
        enabled[(index + (event.shiftKey ? -1 : 1) + enabled.length) % enabled.length]?.button.focus();
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault(); event.stopImmediatePropagation();
        const control = enabled.find(c => c.button === document.activeElement); if (control) void perform(control.id);
      } else event.stopImmediatePropagation();
    }
    function target(event: PointerEvent) {
      const bounds = canvas.getBoundingClientRect();
      const x = (event.clientX - bounds.left) * (parseFloat(canvas.style.width) / bounds.width);
      const y = (event.clientY - bounds.top) * (parseFloat(canvas.style.height) / bounds.height) + scroll;
      return controls.find(c => !c.button.disabled && x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + 44);
    }
    const move = (delta: number) => { scroll = Math.max(0, Math.min(maxScroll, scroll + delta)); draw(); };
    touch = bindTouchTaps(canvas, { enabled: () => !done, target: e => target(e)?.id ?? null,
      activate: e => { const control = target(e); if (control) void perform(control.id); }, scroll: delta => move(delta) });
    canvas.addEventListener("pointerdown", event => { event.preventDefault(); event.stopPropagation();
      if (event.pointerType !== "touch") { const control = target(event); if (control) void perform(control.id); } });
    canvas.addEventListener("wheel", event => { event.preventDefault(); move(event.deltaY); }, { passive: false });
    document.body.append(canvas, bridge); window.addEventListener("keydown", key, true); window.addEventListener("resize", draw);
    window.visualViewport?.addEventListener("resize", draw);
    const timer = setInterval(() => { void request(); }, 1000);
    draw(); controls[controls.length - 1].button.focus(); void request();
  });
}
