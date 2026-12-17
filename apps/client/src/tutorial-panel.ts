import { tutorialTopics } from "./tutorial-topics";
import { bindTouchTaps } from "./touch-tap";
import { TUTORIAL_PARTS, type TutorialView } from "@b5/protocol";
import { placeTutorialPanel, type TutorialObstacles, type TutorialPlacement } from "./tutorial-panel-layout";

type Control = { id: string; label: string; x: number; y: number; w: number; h: number; disabled?: boolean };

/** A canvas teaching panel layered over either of the normal match renderers. */
export class TutorialPanel {
  private readonly canvas = document.createElement("canvas");
  private view?: TutorialView;
  private topic?: { group: number; lesson: number };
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
  constructor(private readonly handlers: { advance: () => void; inspect: (ref: string) => void; exit: () => void; rulebook: () => void; obstacles?: () => TutorialObstacles }) {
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
    if (!view) { this.dismissed = false; this.collapsed = false; this.previousRevision = -1; }
    else if (view.revision < this.previousRevision) { this.dismissed = false; this.collapsed = false; }
    if (view?.revision !== this.previousRevision) {
      // Keep consecutive explanations open on cramped screens. Return space to
      // the table when it is time to act or when leaving the optional reference.
      this.reading = this.reading && !this.topic && Boolean(view && this.view && view.revision > this.previousRevision && !view.waitingForAction && !view.complete);
      this.scroll = 0; this.topic = undefined; this.placementKey = "";
    }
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
  private displayedView(): TutorialView | undefined {
    if (!this.view || !this.topic) return this.view;
    const group = tutorialTopics[this.topic.group], lesson = group.lessons[this.topic.lesson];
    return { ...this.view, title: `${group.title}: ${lesson.title}`, body: lesson.body,
      cardRef: undefined, area: undefined, instruction: undefined, waitingForAction: false, complete: false,
      action: this.topic.lesson < group.lessons.length - 1 ? "Next tip" : "Back to lesson" };
  }

  private draw(): void {
    if (!this.view) return;
    const view = this.displayedView()!;
    const waiting = Boolean(view.waitingForAction);
    const touchLayout = window.innerWidth < 900;
    let width = Math.min(490, window.innerWidth - 24);
    const dpr = window.devicePixelRatio || 1;
    const ctx = this.canvas.getContext("2d")!;
    ctx.font = "15px Georgia";
    this.bodyLines = this.wrap(ctx, view.body, width - 32);
    ctx.font = "bold 17px Georgia"; // the font the title is drawn in
    let titles = this.wrap(ctx, view.title, width - 90);
    let titleHeight = Math.max(24, titles.length * 20);
    let bodyTop = 38 + titleHeight;
    ctx.font = "bold 14px sans-serif";
    let instructionLines = this.wrap(ctx, view.instruction ?? "", width - 32);
    let instructionHeight = instructionLines.length ? instructionLines.length * 18 + 16 : 0;
    const naturalHeight = bodyTop + this.bodyLines.length * 21 + 128 + instructionHeight;
    const preferredHeight = this.collapsed ? 48 : Math.min(naturalHeight, Math.max(260, window.innerHeight * (waiting ? 0.43 : 0.53)));
    this.preferred = { w: width, h: preferredHeight, minimumHeight: this.collapsed ? 48 : bodyTop + instructionHeight + 146 };
    const placement = this.findPlacement();
    if (!placement) {
      this.canvas.style.display = "none";
      this.controls = [{ id: "advance", label: view.action, x: 0, y: 0, w: 0, h: 0, disabled: this.busy || waiting }];
      if (view.cardRef) this.controls.push({ id: "inspect", label: "Open highlighted card", x: 0, y: 0, w: 0, h: 0, disabled: this.busy });
      return;
    }
    width = placement.w;
    // Placement may use a narrower card-free column. Reflow every text block
    // to its actual width so the required action remains visible.
    ctx.font = "15px Georgia";
    this.bodyLines = this.wrap(ctx, view.body, width - 32);
    ctx.font = "bold 17px Georgia"; // the font the title is drawn in
    titles = this.wrap(ctx, view.title, width - 90);
    titleHeight = Math.max(24, titles.length * 20);
    bodyTop = 38 + titleHeight;
    ctx.font = "bold 14px sans-serif";
    const visibleInstruction = width < 350 && view.instruction
      ? view.cardRef ? "Next: open the highlighted card and choose its enabled action." : view.instruction.split(" Minimize")[0] + " Hide this guide to reach the control."
      : view.instruction ?? "";
    instructionLines = this.wrap(ctx, visibleInstruction, width - 32);
    instructionHeight = instructionLines.length ? instructionLines.length * 18 + 16 : 0;
    if (touchLayout) {
      ctx.font = "15px Georgia";
      this.bodyLines = this.wrap(ctx, [view.body, view.instruction ? `Next: ${view.instruction}` : ""].filter(Boolean).join(" "), width - 32);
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
    const round = `${view.part ? `PART ${view.part}/${TUTORIAL_PARTS.length} · ` : ""}${view.turn && view.phase ? `TURN ${view.turn} · ${view.phase.toUpperCase()}` : "LEARN TO PLAY"}`;
    ctx.fillText(compact ? "OPEN GUIDE" : this.topic ? `TOPICS · ${this.topic.group + 1}/${tutorialTopics.length} · TIP ${this.topic.lesson + 1}/${tutorialTopics[this.topic.group].lessons.length}` : round, 16, 24);
    this.controls = [{ id: "collapse", label: this.collapsed ? "Show tutorial guide" : "Minimize tutorial guide", x: width - 62, y: touchLayout ? 4 : 6, w: 54, h: touchLayout ? 44 : 34 }];
    if (!compact) {
      ctx.font = "bold 17px Georgia"; ctx.fillStyle = "#fff1c9";
      titles.forEach((line, i) => ctx.fillText(line, 16, 48 + i * 20));
      const bodyBottom = height - 120 - instructionHeight;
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
      const tools: Array<{ id: string; label: string; disabled?: boolean }> = this.topic
        ? [{ id: "topic-previous", label: "Previous topic", disabled: this.topic.group === 0 },
          { id: "topic-next", label: "Next topic", disabled: this.topic.group === tutorialTopics.length - 1 }]
        : [{ id: "topics", label: "Topics" }, { id: "rulebook", label: "Rulebook" }, ...(view.cardRef ? [{ id: "inspect", label: waiting ? "Open card" : "Inspect card", disabled: this.busy }] : [])];
      if (this.maxScroll) tools.push({ id: "scroll", label: this.scroll >= this.maxScroll ? "Read from top ↑" : "Read more ↓" });
      const toolWidth = (width - 32 - (tools.length - 1) * 8) / tools.length;
      tools.forEach((tool, i) => this.controls.push({ ...tool, x: 16 + i * (toolWidth + 8), y: height - 108, w: toolWidth, h: 44 }));
      this.controls.push({ id: "advance", label: this.topic ? view.action : this.busy ? "Working…" : view.complete ? "Minimize · explore" : view.action, x: 16, y: height - 56, w: width - 112, h: 44, disabled: !this.topic && (this.busy || waiting) });
      this.controls.push({ id: this.topic ? "back-to-lesson" : "exit", label: this.topic ? "Back" : "Exit", x: width - 86, y: height - 56, w: 70, h: 44 });
    } else {
      this.controls[0] = { id: "collapse", label: "Show tutorial guide", x: 0, y: 0, w: width, h: 48 };
      if (placement.compact && !this.collapsed && waiting && view.cardRef) {
        this.controls[0].w = width - 108;
        this.controls.push({ id: "inspect", label: "Open card",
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
      // A narrow guide has three tool buttons side by side; the full label stays in the a11y mirror.
      if (width < 350) label = label.replace(/^(Open|Inspect) card$/, "Card").replace(/^Read more/, "More").replace(/^Read from top/, "Top").replace("Rulebook", "Rules");
      const full = label;
      // Keep long, effective action labels inside the button; full label is mirrored to a11y.
      while (ctx.measureText(label).width > control.w - 12 && label.length > 4) label = label.slice(0, -2);
      if (label !== full) label += "…";
      ctx.fillText(label, control.x + 6, control.y + control.h / 2 + 5);
    }
  }

  private findPlacement(): TutorialPlacement | null {
    if (!this.preferred) return null;
    if (this.reading) {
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
    if (id === "topics" || id === "topic-next" || id === "topic-previous" || id === "back-to-lesson" || (id === "advance" && this.topic)) {
      if (id === "topics") this.topic = { group: 0, lesson: 0 };
      else if (id === "back-to-lesson") this.topic = undefined;
      else if (this.topic) {
        if (id === "topic-next" || id === "topic-previous") this.topic = { group: this.topic.group + (id === "topic-next" ? 1 : -1), lesson: 0 };
        else if (this.topic.lesson + 1 < tutorialTopics[this.topic.group].lessons.length) this.topic.lesson++;
        else this.topic = undefined;
      }
      this.restoreFocus = this.topic ? "advance" : "topics";
      this.reading = Boolean(this.topic); this.collapsed = false; this.scroll = 0;
      this.placementKey = ""; this.touch.cancel(); this.draw();
    } else if (id === "advance") {
      if (this.view?.complete) { this.collapsed = true; this.draw(); }
      else this.handlers.advance();
    } else if (id === "inspect" && this.view?.cardRef) this.handlers.inspect(this.view.cardRef);
    else if (id === "exit") this.handlers.exit();
    else if (id === "rulebook") this.handlers.rulebook();
    else if (id === "collapse") {
      if ((this.collapsed || this.placement?.compact) && !this.reading) { this.reading = true; this.collapsed = false; }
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
    const view = this.displayedView()!;
    const round = !this.topic && view.turn && view.phase ? `Turn ${view.turn}, ${view.phase} round. ` : "";
    const text = document.createElement("p"); text.textContent = `${round}${view.title}. ${view.body} ${view.instruction ?? ""}`; group.append(text);
    for (const control of this.controls) {
      const button = document.createElement("button"); button.textContent = control.label; button.disabled = Boolean(control.disabled);
      button.dataset.tutorialAction = control.id;
      button.addEventListener("click", () => { this.perform(control.id); this.syncAccessibility(root); });
      button.addEventListener("focus", () => { this.focus = control.id; this.draw(); });
      group.append(button);
    }
    root.append(group);
    if (focused || this.restoreFocus) for (const restore of [this.restoreFocus, focused, "advance"]) {
      if (!restore) continue;
      const target = group.querySelector<HTMLButtonElement>(`[data-tutorial-action="${restore}"]`);
      if (target && !target.disabled) { this.restoreFocus = ""; target.focus({ preventScroll: true }); break; }
    }
  }

  rememberFocus(): void {
    const id = (document.activeElement as HTMLElement | null)?.dataset.tutorialAction;
    if (id) this.restoreFocus = id;
  }
}
