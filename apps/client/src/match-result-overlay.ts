import type { MatchResult } from "./match-result";

/** One canvas result dialog above either renderer, with an invisible native keyboard bridge. */
export class MatchResultOverlay {
  private readonly canvas = document.createElement("canvas");
  private readonly bridge = document.createElement("div");
  private readonly heading = document.createElement("h2");
  private readonly detail = document.createElement("p");
  private readonly view = document.createElement("button");
  private readonly home = document.createElement("button");
  private result: MatchResult | null = null;
  private dismissed = false;
  private obscured = false;
  private focused = 0;
  private previousFocus: HTMLElement | null = null;
  private readonly inert = new Map<HTMLElement, boolean>();
  private buttons: Array<{ x: number; y: number; w: number; h: number }> = [];

  constructor(onView: () => void, onHome: () => void) {
    Object.assign(this.canvas.style, { position: "fixed", inset: "0", zIndex: "6", display: "none", touchAction: "none" });
    this.canvas.setAttribute("aria-hidden", "true");
    Object.assign(this.bridge.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)" });
    this.bridge.hidden = true;
    this.bridge.setAttribute("role", "alertdialog"); this.bridge.setAttribute("aria-modal", "true");
    this.heading.id = "match-result-heading"; this.detail.id = "match-result-detail";
    this.bridge.setAttribute("aria-labelledby", this.heading.id); this.bridge.setAttribute("aria-describedby", this.detail.id);
    this.view.textContent = "View final table"; this.home.textContent = "Return home";
    this.view.onclick = () => { this.dismiss(); onView(); };
    this.home.onclick = () => { this.dismiss(); onHome(); };
    [this.view, this.home].forEach((button, index) => button.addEventListener("focus", () => { this.focused = index; this.draw(); }));
    this.bridge.append(this.heading, this.detail, this.view, this.home); document.body.append(this.canvas, this.bridge);
    this.canvas.addEventListener("pointerdown", event => {
      event.preventDefault(); event.stopPropagation();
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      const index = this.buttons.findIndex(button => x >= button.x && y >= button.y && x < button.x + button.w && y < button.y + button.h);
      if (index === 0) this.view.click(); if (index === 1) this.home.click();
    });
    window.addEventListener("resize", () => this.draw());
    window.addEventListener("keydown", event => {
      if (!this.visible || event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); this.view.click(); }
      if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        (this.focused === 0 ? this.home : this.view).focus();
      }
    }, true);
  }

  private get visible(): boolean { return Boolean(this.result && !this.dismissed && !this.obscured); }

  show(result: MatchResult | null): void {
    if (result?.key !== this.result?.key) this.dismissed = false;
    this.result = result;
    this.heading.textContent = result?.title ?? ""; this.detail.textContent = result?.detail ?? "";
    this.sync();
  }

  setObscured(obscured: boolean): void { this.obscured = obscured; this.sync(); }

  private dismiss(): void { this.dismissed = true; this.sync(); }

  private sync(): void {
    const opening = this.visible && this.bridge.hidden;
    this.bridge.hidden = !this.visible;
    if (opening) {
      this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      for (const child of document.body.children) {
        if (!(child instanceof HTMLElement) || child === this.bridge || child === this.canvas) continue;
        this.inert.set(child, child.inert); child.inert = true;
      }
      this.view.focus();
    } else if (!this.visible && this.inert.size) {
      for (const [element, inert] of this.inert) element.inert = inert;
      this.inert.clear();
      if (this.previousFocus?.isConnected) this.previousFocus.focus();
      this.previousFocus = null;
    }
    this.draw();
  }

  private draw(): void {
    this.canvas.style.display = this.visible ? "block" : "none";
    if (!this.visible || !this.result) return;
    const width = window.innerWidth, height = window.innerHeight, scale = window.devicePixelRatio || 1;
    this.canvas.width = width * scale; this.canvas.height = height * scale;
    this.canvas.style.width = `${width}px`; this.canvas.style.height = `${height}px`;
    const ctx = this.canvas.getContext("2d")!; ctx.scale(scale, scale);
    ctx.fillStyle = "rgba(4, 10, 16, .9)"; ctx.fillRect(0, 0, width, height);
    const panelW = Math.min(680, width - 24), panelH = Math.min(400, height - 24);
    const x = (width - panelW) / 2, y = (height - panelH) / 2;
    ctx.fillStyle = "#102433"; ctx.fillRect(x, y, panelW, panelH);
    ctx.strokeStyle = "#e6c879"; ctx.lineWidth = 2; ctx.strokeRect(x, y, panelW, panelH);
    ctx.save(); ctx.beginPath(); ctx.rect(x + 12, y + 8, panelW - 24, panelH - 140); ctx.clip();
    ctx.textAlign = "center"; ctx.fillStyle = "#e6c879"; ctx.font = "bold 15px sans-serif";
    ctx.fillText("MATCH COMPLETE", width / 2, y + 32, panelW - 40);
    const titleSize = width < 600 ? 32 : 48;
    ctx.font = `bold ${titleSize}px Georgia`; ctx.fillStyle = "#fff1bf";
    ctx.fillText(this.result.title, width / 2, y + 86, panelW - 40);
    ctx.font = "20px sans-serif"; ctx.fillStyle = "#ffffff";
    const lines: string[] = []; let line = "";
    for (const word of this.result.detail.split(/\s+/)) {
      if (line && ctx.measureText(`${line} ${word}`).width > panelW - 48) { lines.push(line); line = word; }
      else line += `${line ? " " : ""}${word}`;
    }
    if (line) lines.push(line);
    lines.forEach((text, index) => ctx.fillText(text, width / 2, y + 126 + index * 26, panelW - 48));
    ctx.restore();
    this.buttons = [0, 1].map(index => ({ x: x + 20, y: y + panelH - 124 + index * 56, w: panelW - 40, h: 48 }));
    this.buttons.forEach((button, index) => {
      ctx.fillStyle = index === 0 ? "#e6c879" : "#244359"; ctx.fillRect(button.x, button.y, button.w, button.h);
      if (this.focused === index) { ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3; ctx.strokeRect(button.x - 3, button.y - 3, button.w + 6, button.h + 6); }
      ctx.textAlign = "center"; ctx.font = "bold 17px sans-serif"; ctx.fillStyle = index === 0 ? "#102433" : "#ffffff";
      ctx.fillText(index === 0 ? this.view.textContent! : this.home.textContent!, width / 2, button.y + 30, button.w - 20);
    });
  }
}
