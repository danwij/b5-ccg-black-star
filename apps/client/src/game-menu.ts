import { bindTouchTaps } from "./touch-tap";

export type GameMenuChoice = "leave" | "concede" | "music" | null;

/** Canvas menu with an invisible keyboard/screen-reader bridge. */
export function gameMenu(background: HTMLElement, canConcede = true, signal?: AbortSignal, musicEnabled?: boolean): Promise<GameMenuChoice> {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const hidden = background.getAttribute("aria-hidden");
    background.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas"), bridge = document.createElement("section");
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, { position: "fixed", inset: "0", zIndex: "20", touchAction: "none" });
    bridge.setAttribute("role", "dialog"); bridge.setAttribute("aria-modal", "true");
    bridge.setAttribute("aria-label", canConcede ? "Game menu. Leaving saves the game for reconnect. Conceding ends the game and counts as a loss." : "Game menu. Leaving saves the game for reconnect.");
    Object.assign(bridge.style, { position: "fixed", left: "-10000px", width: "1px", height: "1px" });
    const controls = ([ ...(musicEnabled === undefined ? [] : [["music", `Match music: ${musicEnabled ? "On" : "Off"}`] as const]), ["leave", "Leave table · resume later"], ["concede", "Concede game · take a loss"], [null, "Keep playing"] ] as const)
      .filter(([value]) => canConcede || value !== "concede")
      .map(([value, label]) => {
        const button = document.createElement("button"); button.textContent = label;
        if (value === "music") button.setAttribute("aria-pressed", String(musicEnabled));
        button.onclick = () => close(value); button.onfocus = () => draw(); bridge.append(button);
        return { value, label, button, x: 0, y: 0, w: 0, h: 44 };
      });
    document.body.append(canvas, bridge);
    let done = false;
    let touch: ReturnType<typeof bindTouchTaps> | undefined;
    const abort = () => close(null);
    function close(value: GameMenuChoice) {
      if (done) return; done = true;
      signal?.removeEventListener("abort", abort);
      touch?.dispose(); window.removeEventListener("keydown", key, true); window.removeEventListener("resize", draw);
      window.visualViewport?.removeEventListener("resize", draw); canvas.remove(); bridge.remove();
      if (hidden === null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", hidden);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      resolve(value);
    }
    function draw() {
      if (done) return;
      touch?.cancel();
      const width = window.visualViewport?.width || window.innerWidth, height = window.visualViewport?.height || window.innerHeight;
      const dpr = window.devicePixelRatio || 1, w = Math.min(440, width - 16), h = Math.min(controls.length > 3 ? 356 : 306, height - 16);
      const x = (width - w) / 2, y = (height - h) / 2;
      canvas.width = Math.ceil(width * dpr); canvas.height = Math.ceil(height * dpr);
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d")!; ctx.scale(dpr, dpr);
      ctx.fillStyle = "#000b"; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#102b32"; ctx.fillRect(x, y, w, h);
      ctx.font = "bold 22px Georgia"; ctx.fillStyle = "#f4e7c5";
      if (h >= 220) ctx.fillText("Game menu", x + 16, y + 32);
      ctx.font = "15px Arial"; ctx.fillStyle = "#c8d2c4";
      const words = (canConcede ? "Leave to resume later, or concede to end this game now. Conceding counts as a loss." : "Leave the table and reconnect later to resume playing.").split(" ");
      let line = "", lineY = y + 60;
      if (h >= 90 + controls.length * 50) {
        for (const word of words) {
          if (line && ctx.measureText(`${line} ${word}`).width > w - 32) { ctx.fillText(line, x + 16, lineY); lineY += 19; line = word; }
          else line += `${line ? " " : ""}${word}`;
        }
        ctx.fillText(line, x + 16, lineY);
      }
      controls.forEach((control, i) => {
        const step = h < 220 ? 48 : 50, bottom = h < 220 ? 0 : 6;
        Object.assign(control, { x: x + 12, y: y + h - controls.length * step - bottom + i * step, w: w - 24 });
        ctx.fillStyle = control.value === "concede" ? "#713c38" : "#3d5c49";
        ctx.fillRect(control.x, control.y, control.w, control.h);
        if (document.activeElement === control.button) { ctx.strokeStyle = "#f4e7c5"; ctx.strokeRect(control.x + 2, control.y + 2, control.w - 4, control.h - 4); }
        ctx.font = "bold 15px Arial"; ctx.fillStyle = "#f7f3ea"; ctx.fillText(control.label, control.x + 12, control.y + 28);
      });
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(null); }
      else if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        const index = controls.findIndex(c => c.button === document.activeElement);
        controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].button.focus();
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault(); event.stopImmediatePropagation();
        const control = controls.find(c => c.button === document.activeElement); if (control) close(control.value);
      } else event.stopImmediatePropagation();
    }
    function target(event: PointerEvent) {
      const bounds = canvas.getBoundingClientRect(), x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      return controls.findIndex(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
    }
    touch = bindTouchTaps(canvas, { enabled: () => !done, target: event => String(target(event)),
      activate: event => { const control = controls[target(event)]; if (control) close(control.value); } });
    canvas.addEventListener("pointerdown", event => {
      event.preventDefault(); event.stopPropagation();
      if (event.pointerType !== "touch") { const control = controls[target(event)]; if (control) close(control.value); }
    });
    window.addEventListener("keydown", key, true); window.addEventListener("resize", draw);
    window.visualViewport?.addEventListener("resize", draw);
    signal?.addEventListener("abort", abort, { once: true });
    draw(); controls[controls.length - 1].button.focus();
  });
}
