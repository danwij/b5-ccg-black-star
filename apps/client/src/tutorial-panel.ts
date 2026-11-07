import { bindTouchTaps } from "./touch-tap";
import type { TutorialView } from "@b5/protocol";
import { placeTutorialPanel, type TutorialObstacles, type TutorialPlacement } from "./tutorial-panel-layout";

type Control = { id: string; label: string; x: number; y: number; w: number; h: number; disabled?: boolean };

/** A canvas teaching panel layered over either of the normal match renderers. */
export class TutorialPanel {
  private readonly canvas = document.createElement("canvas");
  private view?: TutorialView;
  private controls: Control[] = [];
  private busy = false;
  private collapsed = false;
  private reading = false;
  private dismissed = false;
  private focus = "";
  private scroll = 0;
  private maxScroll = 0;
  private bodyLines: string[] = [];
  private previousRevision = -1;
  private restoreFocus = "";
  private visible = true;
  private preferred?: { w: number; h: number; minimumHeight: number };
  private placement: TutorialPlacement | null = null;
  private placementKey = "";
  private accessibilityRoot?: HTMLElement;
  private readonly touch: ReturnType<typeof bindTouchTaps>;
  constructor(private readonly handlers: { advance: () => void; inspect: (ref: string) => void; exit: () => void; obstacles?: () => TutorialObstacles }) {
    Object.assign(this.canvas.style, { position: "absolute", left: "12px", top: "58px", zIndex: "4", display: "none", touchAction: "none" });
    this.canvas.setAttribute("aria-hidden", "true");
    document.body.append(this.canvas);
    const controlAt = (event: PointerEvent) => {
      const bounds = this.canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      return this.controls.find(c => !c.disabled && x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
    };
    this.touch = bindTouchTaps(this.canvas, {
      enabled: () => Boolean(this.view && this.visible && !this.dismissed),
      target: event => { const hit = controlAt(event); return hit ? `${this.view?.revision}:${hit.id}` : null; },
      activate: event => { const hit = controlAt(event); if (hit) { this.perform(hit.id); if (this.accessibilityRoot) this.syncAccessibility(this.accessibilityRoot); } },
      scroll: delta => { this.scroll = Math.min(this.maxScroll, Math.max(0, this.scroll + delta)); this.draw(); },
    });
    this.canvas.addEventListener("pointerdown", event => {
      event.preventDefault(); event.stopPropagation();
      const bounds = this.canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      const hit = this.controls.find(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
      if (hit) { this.perform(hit.id); if (this.accessibilityRoot) this.syncAccessibility(this.accessibilityRoot); }
    });
    this.canvas.addEventListener("wheel", event => { event.preventDefault(); this.scroll = Math.min(this.maxScroll, Math.max(0, this.scroll + event.deltaY)); this.draw(); }, { passive: false });
  }
  show(view: TutorialView | undefined, busy = false, visible = true): void {
    if (!view) { this.dismissed = false; this.previousRevision = -1; }
    else if (view.revision < this.previousRevision) { this.dismissed = false; this.collapsed = false; }
    if (view?.revision !== this.previousRevision) { this.scroll = 0; this.reading = false; this.placementKey = ""; }
    if (view?.revision !== this.previousRevision || !visible) this.touch.cancel();
    this.previousRevision = view?.revision ?? -1;
    this.view = view; this.busy = busy;
    this.visible = visible;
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
    const touchLayout = window.innerWidth < 900;
    let width = Math.min(490, window.innerWidth - 24);
    const dpr = window.devicePixelRatio || 1;
    const ctx = this.canvas.getContext("2d")!;
    ctx.font = "15px Georgia";
    this.bodyLines = this.wrap(ctx, this.view.body, width - 32);
    if (touchLayout) ctx.font = "bold 17px Georgia";
    let titles = this.wrap(ctx, this.view.title, width - 90);
    let titleHeight = Math.max(24, titles.length * 20);
    let bodyTop = 38 + titleHeight;
    ctx.font = "bold 14px sans-serif";
    let instructionLines = this.wrap(ctx, this.view.instruction ?? "", width - 32);
    let instructionHeight = instructionLines.length ? instructionLines.length * 18 + 16 : 0;
    const naturalHeight = bodyTop + this.bodyLines.length * 21 + 112 + instructionHeight;
    const preferredHeight = this.collapsed ? 48 : Math.min(naturalHeight, Math.max(260, window.innerHeight * (waiting ? 0.43 : 0.53)));
    this.preferred = { w: width, h: preferredHeight, minimumHeight: this.collapsed ? 48 : bodyTop + instructionHeight + 146 };
    const placement = this.findPlacement();
    if (!placement) {
      this.canvas.style.display = "none";
      this.controls = [{ id: "advance", label: this.view.action, x: 0, y: 0, w: 0, h: 0, disabled: this.busy || waiting }];
      if (this.view.cardRef) this.controls.push({ id: "inspect", label: "Open highlighted card", x: 0, y: 0, w: 0, h: 0 });
      return;
    }
    width = placement.w;
    // Placement may use a narrower card-free column. Reflow every text block
    // to its actual width so the required action remains visible.
    ctx.font = "15px Georgia";
    this.bodyLines = this.wrap(ctx, this.view.body, width - 32);
    if (touchLayout) ctx.font = "bold 17px Georgia";
    titles = this.wrap(ctx, this.view.title, width - 90);
    titleHeight = Math.max(24, titles.length * 20);
    bodyTop = 38 + titleHeight;
    ctx.font = "bold 14px sans-serif";
    const visibleInstruction = width < 350 && this.view.instruction
      ? this.view.cardRef ? "Next: open the highlighted card and choose its enabled action." : this.view.instruction.split(" Minimize")[0] + " Hide this guide to reach the control."
      : this.view.instruction ?? "";
    instructionLines = this.wrap(ctx, visibleInstruction, width - 32);
    instructionHeight = instructionLines.length ? instructionLines.length * 18 + 16 : 0;
    if (touchLayout) {
      ctx.font = "15px Georgia";
      this.bodyLines = this.wrap(ctx, [this.view.body, this.view.instruction ? `Next: ${this.view.instruction}` : ""].filter(Boolean).join(" "), width - 32);
      instructionLines = []; instructionHeight = 0;
    }
    const height = placement.h, compact = this.collapsed || placement.compact;
    this.canvas.style.display = this.visible && !this.dismissed ? "block" : "none";
    this.canvas.style.left = `${placement.x}px`;
    this.canvas.style.top = `${placement.y}px`;
    this.canvas.style.width = `${width}px`; this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.ceil(width * dpr); this.canvas.height = Math.ceil(height * dpr);
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#102b32"; ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#cfb673"; ctx.lineWidth = 2; ctx.strokeRect(1, 1, width - 2, height - 2);
    ctx.fillStyle = "#d4c391"; ctx.font = "bold 12px sans-serif";
    ctx.fillText(compact ? (placement.compact && !this.collapsed ? (touchLayout ? "READ GUIDE" : "TUTORIAL") : "TUTORIAL · SHOW GUIDE") : touchLayout ? `LEARN · TYPES ${this.view.explainedTypes.length}/10` : `LEARN TO PLAY · CARD TYPES ${this.view.explainedTypes.length}/10`, 16, 24);
    this.controls = [{ id: "collapse", label: this.collapsed ? "Show tutorial guide" : "Minimize tutorial guide", x: width - 62, y: touchLayout ? 4 : 6, w: 54, h: touchLayout ? 44 : 34 }];
    if (!compact) {
      ctx.font = "bold 17px Georgia"; ctx.fillStyle = "#fff1c9";
      titles.forEach((line, i) => ctx.fillText(line, 16, 48 + i * 20));
      const bodyBottom = height - (touchLayout ? 120 : 104) - instructionHeight;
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
      if (this.maxScroll) this.controls.push({ id: "scroll", label: this.scroll >= this.maxScroll ? "Read from top ↑" : "Read more ↓", x: touchLayout ? width / 2 + 4 : width - 138, y: height - (touchLayout ? 108 : 96), w: touchLayout ? width / 2 - 20 : 122, h: touchLayout ? 44 : 28 });
      if (this.view.cardRef) this.controls.push({ id: "inspect", label: waiting ? "Open highlighted card" : "Inspect card", x: 16, y: height - (touchLayout ? 108 : 96), w: touchLayout ? width / 2 - 20 : waiting ? 180 : 120, h: touchLayout ? 44 : 32 });
      this.controls.push({ id: "advance", label: this.busy ? "Working…" : this.view.complete ? "Close guide · explore" : this.view.action, x: 16, y: height - 56, w: width - 112, h: 44, disabled: this.busy || waiting });
      this.controls.push({ id: "exit", label: "Exit", x: width - 86, y: height - 56, w: 70, h: 44 });
    } else {
      this.controls[0] = { id: "collapse", label: "Show tutorial guide", x: 0, y: 0, w: width, h: 48 };
      if (placement.compact && !this.collapsed) {
        this.controls[0].w = width - 108;
        this.controls.push({ id: waiting ? (this.view.cardRef ? "inspect" : "collapse") : "advance",
          label: waiting ? (this.view.cardRef ? "Open card" : "Show guide") : "Continue",
          x: width - 104, y: touchLayout ? 2 : 4, w: 96, h: touchLayout ? 44 : 40, disabled: this.busy });
      }
    }
    for (const control of this.controls) {
      if (compact && control.x === 0) continue;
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

  private findPlacement(): TutorialPlacement | null {
    if (!this.preferred) return null;
    if (this.reading && window.innerWidth < 900) {
      const w = Math.min(this.preferred.w, window.innerWidth - 24), h = Math.min(Math.max(260, this.preferred.h), window.innerHeight - 24);
      return this.placement = { x: (window.innerWidth - w) / 2, y: (window.innerHeight - h) / 2, w, h, compact: false };
    }
    const obstacles = this.handlers.obstacles?.() ?? { cards: [] };
    const key = JSON.stringify([window.innerWidth, window.innerHeight, this.preferred,
      obstacles.cards.map(r => [r.x, r.y, r.w, r.h].map(Math.round)), obstacles.controls, obstacles.reserved]);
    if (key !== this.placementKey) {
      this.placementKey = key;
      this.placement = placeTutorialPanel({ w: window.innerWidth, h: window.innerHeight }, this.preferred, obstacles);
    }
    return this.placement;
  }

  /** Tracks camera, card animation, hover and resize without repainting unchanged text. */
  reposition(): void {
    if (!this.view || this.dismissed || !this.visible) return;
    const before = this.placement, next = this.findPlacement();
    if (!next) { this.canvas.style.display = "none"; return; }
    if (!before || next.w !== before.w || next.h !== before.h || next.compact !== before.compact || this.canvas.style.display === "none") {
      this.touch.cancel();
      this.draw(); if (this.accessibilityRoot) this.syncAccessibility(this.accessibilityRoot); return;
    }
    this.canvas.style.left = `${next.x}px`; this.canvas.style.top = `${next.y}px`;
  }
  perform(id: string): void {
    const control = this.controls.find(c => c.id === id);
    if (!control || control.disabled) return;
    if (id === "advance") {
      if (this.view?.complete) { this.dismissed = true; this.canvas.style.display = "none"; }
      else this.handlers.advance();
    } else if (id === "inspect" && this.view?.cardRef) this.handlers.inspect(this.view.cardRef);
    else if (id === "exit") this.handlers.exit();
    else if (id === "collapse") {
      if (window.innerWidth < 900 && (this.collapsed || this.placement?.compact) && !this.reading) { this.reading = true; this.collapsed = false; }
      else { this.reading = false; this.collapsed = !this.collapsed; }
      this.placementKey = ""; this.draw();
    }
    else if (id === "scroll") { this.scroll = this.scroll >= this.maxScroll ? 0 : Math.min(this.maxScroll, this.scroll + 100); this.draw(); }
  }
  syncAccessibility(root: HTMLElement): void {
    this.accessibilityRoot = root;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.tutorialAction;
    root.querySelectorAll("[data-tutorial]").forEach(el => el.remove());
    if (!this.view || this.dismissed || !this.visible) return;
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
