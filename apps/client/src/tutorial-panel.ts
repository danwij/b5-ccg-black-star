import type { TutorialView } from "@b5/protocol";

type Control = { id: string; label: string; x: number; y: number; w: number; h: number; disabled?: boolean };

/** A canvas teaching panel layered over either of the normal match renderers. */
export class TutorialPanel {
  private readonly canvas = document.createElement("canvas");
  private view?: TutorialView;
  private controls: Control[] = [];
  private busy = false;
  private collapsed = false;
  private dismissed = false;
  private focus = "";
  private scroll = 0;
  private maxScroll = 0;
  private bodyLines: string[] = [];
  private previousRevision = -1;
  private restoreFocus = "";
  constructor(private readonly handlers: { advance: () => void; inspect: (ref: string) => void; exit: () => void }) {
    Object.assign(this.canvas.style, { position: "absolute", left: "12px", top: "58px", zIndex: "4", display: "none", touchAction: "none" });
    this.canvas.setAttribute("aria-hidden", "true");
    document.body.append(this.canvas);
    this.canvas.addEventListener("pointerdown", event => {
      event.preventDefault(); event.stopPropagation();
      const bounds = this.canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      const hit = this.controls.find(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
      if (hit) this.perform(hit.id);
    });
    this.canvas.addEventListener("wheel", event => { event.preventDefault(); this.scroll = Math.min(this.maxScroll, Math.max(0, this.scroll + event.deltaY)); this.draw(); }, { passive: false });
  }
  show(view: TutorialView | undefined, busy = false, visible = true): void {
    if (!view) { this.dismissed = false; this.previousRevision = -1; }
    else if (view.revision < this.previousRevision) { this.dismissed = false; this.collapsed = false; }
    if (view?.revision !== this.previousRevision) this.scroll = 0;
    this.previousRevision = view?.revision ?? -1;
    this.view = view; this.busy = busy;
    this.canvas.style.display = view && !this.dismissed && visible ? "block" : "none";
    if (view && !this.dismissed) this.draw();
  }
  private wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
    const result: string[] = []; let line = "";
    for (const word of text.split(/\s+/)) {
      if (line && ctx.measureText(`${line} ${word}`).width > width) { result.push(line); line = word; }
      else line += `${line ? " " : ""}${word}`;
    }
    if (line) result.push(line);
    return result;
  }
  private draw(): void {
    if (!this.view) return;
    const waiting = Boolean(this.view.waitingForAction);
    const width = Math.min(490, window.innerWidth - 24), dpr = window.devicePixelRatio || 1;
    const ctx = this.canvas.getContext("2d")!;
    ctx.font = "15px Georgia";
    this.bodyLines = this.wrap(ctx, this.view.body, width - 32);
    const titles = this.wrap(ctx, this.view.title, width - 90);
    const titleHeight = Math.max(24, titles.length * 20);
    const bodyTop = 38 + titleHeight;
    ctx.font = "bold 14px sans-serif";
    const instructionLines = this.wrap(ctx, this.view.instruction ?? "", width - 32);
    const instructionHeight = instructionLines.length ? instructionLines.length * 18 + 16 : 0;
    const naturalHeight = bodyTop + this.bodyLines.length * 21 + 112 + instructionHeight;
    const height = this.collapsed ? 48 : Math.min(naturalHeight, Math.max(260, window.innerHeight * (waiting ? 0.43 : 0.53)));
    // Leave the normal table controls and the player's card rows exposed.
    this.canvas.style.left = waiting && window.innerWidth >= 1000 ? "300px" : "12px";
    this.canvas.style.top = waiting ? (window.innerWidth < 1000 && !this.view.cardRef ? `${Math.max(12, window.innerHeight - height - 12)}px` : "12px") : "58px";
    this.canvas.style.width = `${width}px`; this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.ceil(width * dpr); this.canvas.height = Math.ceil(height * dpr);
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#102b32"; ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#cfb673"; ctx.lineWidth = 2; ctx.strokeRect(1, 1, width - 2, height - 2);
    ctx.fillStyle = "#d4c391"; ctx.font = "bold 12px sans-serif";
    ctx.fillText(this.collapsed ? "TUTORIAL · SHOW GUIDE" : `LEARN TO PLAY · CARD TYPES ${this.view.explainedTypes.length}/10`, 16, 24);
    this.controls = [{ id: "collapse", label: this.collapsed ? "Show tutorial guide" : "Minimize tutorial guide", x: width - 62, y: 6, w: 54, h: 34 }];
    if (!this.collapsed) {
      ctx.font = "bold 17px Georgia"; ctx.fillStyle = "#fff1c9";
      titles.forEach((line, i) => ctx.fillText(line, 16, 48 + i * 20));
      const bodyBottom = height - 104 - instructionHeight;
      this.maxScroll = Math.max(0, this.bodyLines.length * 21 - (bodyBottom - bodyTop));
      this.scroll = Math.min(this.scroll, this.maxScroll);
      ctx.save(); ctx.beginPath(); ctx.rect(16, bodyTop, width - 32, bodyBottom - bodyTop); ctx.clip();
      ctx.font = "15px Georgia"; ctx.fillStyle = "#e4ece9";
      this.bodyLines.forEach((line, i) => ctx.fillText(line, 16, bodyTop + 15 + i * 21 - this.scroll));
      ctx.restore();
      if (instructionLines.length) {
        ctx.font = "bold 14px sans-serif"; ctx.fillStyle = "#ffe3a1";
        instructionLines.forEach((line, i) => ctx.fillText(line, 16, bodyBottom + 20 + i * 18));
      }
      if (this.maxScroll) this.controls.push({ id: "scroll", label: this.scroll >= this.maxScroll ? "Read from top ↑" : "Read more ↓", x: width - 138, y: height - 96, w: 122, h: 28 });
      if (this.view.cardRef) this.controls.push({ id: "inspect", label: waiting ? "Open highlighted card" : "Inspect card", x: 16, y: height - 96, w: waiting ? 180 : 120, h: 32 });
      this.controls.push({ id: "advance", label: this.busy ? "Working…" : this.view.complete ? "Close guide · explore" : this.view.action, x: 16, y: height - 56, w: width - 112, h: 44, disabled: this.busy || waiting });
      this.controls.push({ id: "exit", label: "Exit", x: width - 86, y: height - 56, w: 70, h: 44 });
    } else this.controls[0] = { id: "collapse", label: "Show tutorial guide", x: 0, y: 0, w: width, h: 48 };
    for (const control of this.controls) {
      if (this.collapsed) continue;
      ctx.fillStyle = control.disabled ? "#34494c" : control.id === "advance" ? "#bba063" : "#24454d";
      ctx.fillRect(control.x, control.y, control.w, control.h);
      if (control.id === this.focus) { ctx.strokeStyle = "#ffffff"; ctx.strokeRect(control.x + 2, control.y + 2, control.w - 4, control.h - 4); }
      ctx.font = control.id === "advance" ? "bold 13px sans-serif" : "13px sans-serif";
      ctx.fillStyle = control.id === "advance" ? "#11282d" : "#f4e8c3";
      let label = control.id === "collapse" ? "Hide" : control.label;
      // Keep long, effective action labels inside the button; full label is mirrored to a11y.
      while (ctx.measureText(label).width > control.w - 12 && label.length > 4) label = label.slice(0, -2);
      if (label !== (control.id === "collapse" ? "Hide" : control.label)) label += "…";
      ctx.fillText(label, control.x + 6, control.y + control.h / 2 + 5);
    }
  }
  perform(id: string): void {
    const control = this.controls.find(c => c.id === id);
    if (!control || control.disabled) return;
    if (id === "advance") {
      if (this.view?.complete) { this.dismissed = true; this.canvas.style.display = "none"; }
      else this.handlers.advance();
    } else if (id === "inspect" && this.view?.cardRef) this.handlers.inspect(this.view.cardRef);
    else if (id === "exit") this.handlers.exit();
    else if (id === "collapse") { this.collapsed = !this.collapsed; this.draw(); }
    else if (id === "scroll") { this.scroll = this.scroll >= this.maxScroll ? 0 : Math.min(this.maxScroll, this.scroll + 100); this.draw(); }
  }
  syncAccessibility(root: HTMLElement): void {
    const focused = (document.activeElement as HTMLElement | null)?.dataset.tutorialAction;
    root.querySelectorAll("[data-tutorial]").forEach(el => el.remove());
    if (!this.view || this.dismissed || this.canvas.style.display === "none") return;
    const group = document.createElement("section"); group.dataset.tutorial = "guide"; group.setAttribute("aria-label", "Tutorial guide");
    const text = document.createElement("p"); text.textContent = `${this.view.title}. ${this.view.body} ${this.view.instruction ?? ""}`; group.append(text);
    for (const control of this.controls) {
      const button = document.createElement("button"); button.textContent = control.label; button.disabled = Boolean(control.disabled);
      button.dataset.tutorialAction = control.id;
      button.addEventListener("click", () => { this.perform(control.id); this.syncAccessibility(root); });
      button.addEventListener("focus", () => { this.focus = control.id; this.draw(); });
      group.append(button);
    }
    root.append(group);
    const restore = focused || this.restoreFocus;
    if (restore) {
      const target = group.querySelector<HTMLButtonElement>(`[data-tutorial-action="${restore}"]`);
      if (target && !target.disabled) { this.restoreFocus = ""; target.focus({ preventScroll: true }); }
    }
  }

  rememberFocus(): void {
    const id = (document.activeElement as HTMLElement | null)?.dataset.tutorialAction;
    if (id) this.restoreFocus = id;
  }
}
