import { bindTouchTaps } from "./touch-tap";

interface Rect { x: number; y: number; w: number; h: number }
export function roomCodeLayout(width: number, height: number) {
  const margin = height < 220 ? 4 : 12;
  const panel: Rect = { x: (width - Math.min(440, width - margin * 2)) / 2, y: 0,
    w: Math.min(440, width - margin * 2), h: Math.min(244, height - margin * 2) };
  panel.y = (height - panel.h) / 2;
  const compact = height < 260;
  const input = { x: panel.x + 16, y: panel.y + (compact ? 44 : 100), w: panel.w - 32, h: 44 };
  const buttonY = panel.y + panel.h - (compact ? 52 : 60), buttonW = (panel.w - 40) / 2;
  return { panel, input, compact, join: { x: panel.x + 16, y: buttonY, w: buttonW, h: 44 },
    cancel: { x: panel.x + 24 + buttonW, y: buttonY, w: buttonW, h: 44 } };
}

/** Canvas dialog with a native editing bridge for paste, IME and mobile keyboards. */
export function requestRoomCode(background: HTMLElement): Promise<string | null> {
  return new Promise(resolve => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousHidden = background.getAttribute("aria-hidden");
    background.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas"), bridge = document.createElement("section");
    const input = document.createElement("input"), join = document.createElement("button"), cancel = document.createElement("button");
    Object.assign(canvas.style, { position: "fixed", left: "0", top: "0", zIndex: "20", touchAction: "none" });
    canvas.setAttribute("aria-hidden", "true");
    bridge.setAttribute("role", "dialog"); bridge.setAttribute("aria-modal", "true"); bridge.setAttribute("aria-label", "Join private table");
    Object.assign(bridge.style, { position: "fixed", inset: "0", zIndex: "21", pointerEvents: "none" });
    input.setAttribute("aria-label", "Room code"); input.placeholder = "Room code";
    input.autocomplete = "off"; input.autocapitalize = "characters"; input.spellcheck = false; input.enterKeyHint = "go";
    Object.assign(input.style, { position: "fixed", background: "transparent", color: "#f7f3ea", border: "0", outline: "none",
      boxSizing: "border-box", padding: "0 12px", font: "16px Arial", pointerEvents: "auto" });
    join.textContent = "Join table"; cancel.textContent = "Cancel";
    for (const button of [join, cancel]) Object.assign(button.style, { position: "absolute", left: "-10000px", width: "1px", height: "1px" });
    bridge.append(input, join, cancel); document.body.append(canvas, bridge);
    let finished = false, layout = roomCodeLayout(window.innerWidth, window.innerHeight);
    let touch: ReturnType<typeof bindTouchTaps> | undefined;
    const close = (value: string | null) => {
      if (finished) return; finished = true;
      touch?.dispose(); window.removeEventListener("resize", draw); window.visualViewport?.removeEventListener("resize", draw);
      window.removeEventListener("keydown", key, true); canvas.remove(); bridge.remove();
      if (previousHidden === null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", previousHidden);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      resolve(value);
    };
    const submit = () => { if (input.value.trim() && !finished) close(input.value.trim()); };
    join.onclick = submit; cancel.onclick = () => close(null);
    function draw() {
      if (finished) return;
      touch?.cancel();
      const width = Math.round(window.visualViewport?.width || window.innerWidth), height = Math.round(window.visualViewport?.height || window.innerHeight);
      layout = roomCodeLayout(width, height);
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.ceil(width * dpr); canvas.height = Math.ceil(height * dpr);
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d")!; ctx.scale(dpr, dpr);
      ctx.fillStyle = "#000b"; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#102b32"; ctx.fillRect(layout.panel.x, layout.panel.y, layout.panel.w, layout.panel.h);
      ctx.strokeStyle = "#cfb673"; ctx.strokeRect(layout.panel.x, layout.panel.y, layout.panel.w, layout.panel.h);
      ctx.font = "bold 22px Georgia"; ctx.fillStyle = "#f4e7c5"; ctx.fillText("Join private table", layout.panel.x + 16, layout.panel.y + 30);
      if (!layout.compact) {
        ctx.font = "15px Arial"; ctx.fillStyle = "#c8d2c4";
        const words = "Enter the code shown in the host's lobby.".split(" "); let line = "", y = layout.panel.y + 60;
        for (const word of words) {
          if (line && ctx.measureText(`${line} ${word}`).width > layout.panel.w - 32) { ctx.fillText(line, layout.panel.x + 16, y); y += 19; line = word; }
          else line += `${line ? " " : ""}${word}`;
        }
        ctx.fillText(line, layout.panel.x + 16, y);
      }
      ctx.fillStyle = "#1b2a22"; ctx.fillRect(layout.input.x, layout.input.y, layout.input.w, layout.input.h);
      ctx.strokeStyle = document.activeElement === input ? "#f4e7c5" : "#8a9688";
      ctx.strokeRect(layout.input.x, layout.input.y, layout.input.w, layout.input.h);
      Object.assign(input.style, { left: `${layout.input.x}px`, top: `${layout.input.y}px`, width: `${layout.input.w}px`, height: `${layout.input.h}px` });
      join.disabled = !input.value.trim();
      for (const [rect, button] of [[layout.join, join], [layout.cancel, cancel]] as const) {
        ctx.fillStyle = button.disabled ? "#34494c" : "#3d5c49"; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        if (document.activeElement === button) { ctx.strokeStyle = "#f4e7c5"; ctx.strokeRect(rect.x + 2, rect.y + 2, rect.w - 4, rect.h - 4); }
        ctx.font = "bold 15px Arial"; ctx.fillStyle = "#f7f3ea"; ctx.fillText(button.textContent!, rect.x + 12, rect.y + 28);
      }
    }
    function key(event: KeyboardEvent) {
      if (finished || event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(null); }
      else if (event.key === "Enter" && !event.isComposing && document.activeElement === input) { event.preventDefault(); event.stopImmediatePropagation(); submit(); }
      else if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        const controls = [input, ...(!join.disabled ? [join] : []), cancel];
        const index = controls.indexOf(document.activeElement as HTMLInputElement);
        controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].focus();
      }
    }
    const target = (event: PointerEvent) => {
      const bounds = canvas.getBoundingClientRect(), x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      for (const [id, rect] of [["join", layout.join], ["cancel", layout.cancel]] as const)
        if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) return id;
      return null;
    };
    // Keep the editor focused until release so dismissing a mobile keyboard
    // cannot move the tapped button and cancel the intended submission.
    canvas.addEventListener("pointerdown", event => { if (event.pointerType === "touch") event.preventDefault(); }, true);
    touch = bindTouchTaps(canvas, { enabled: () => !finished, target,
      activate: event => { if (target(event) === "join") submit(); else if (target(event) === "cancel") close(null); } });
    canvas.addEventListener("pointerdown", event => {
      event.preventDefault(); event.stopPropagation();
      if (target(event) === "join") submit(); else if (target(event) === "cancel") close(null);
    });
    input.addEventListener("input", draw); [input, join, cancel].forEach(control => control.addEventListener("focus", draw));
    window.addEventListener("resize", draw); window.visualViewport?.addEventListener("resize", draw); window.addEventListener("keydown", key, true);
    draw(); input.focus();
  });
}
