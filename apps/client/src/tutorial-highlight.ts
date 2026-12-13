import type { TutorialArea } from "@b5/protocol";
import type { PanelRect } from "./tutorial-panel-layout";

export interface TutorialTarget extends PanelRect { label: string }
export const tutorialAreaLabels: Record<TutorialArea, string> = {
  hand: "Your hand", innerCircle: "Ambassador / Inner Circle", support: "Support area",
  agenda: "Agenda", aftermath: "Lasting aftermaths", deck: "Draw deck", discard: "Discard pile",
  conflicts: "Shared conflicts", sharedInfluence: "Shared influence", tensions: "Tension / unrest",
  opponent: "Opponent's side", resources: "Faction resources", controls: "Table controls",
};

/** One outline for an area spread over several cards, instead of a label on every card. */
export function unionTargets(targets: readonly TutorialTarget[]): TutorialTarget[] {
  if (targets.length < 2) return [...targets];
  const x = Math.min(...targets.map(t => t.x)), y = Math.min(...targets.map(t => t.y));
  return [{ label: targets[0].label, x, y, w: Math.max(...targets.map(t => t.x + t.w)) - x, h: Math.max(...targets.map(t => t.y + t.h)) - y }];
}

/** Keep outlines and labels inside the CSS viewport, including partly clipped 3D cards. */
export function visibleTutorialTargets(targets: readonly TutorialTarget[], width: number, height: number): TutorialTarget[] {
  return targets.flatMap(target => {
    if (![target.x, target.y, target.w, target.h].every(Number.isFinite) || target.w <= 0 || target.h <= 0) return [];
    const x = Math.max(4, target.x - 6), y = Math.max(4, target.y - 6);
    const right = Math.min(width - 4, target.x + target.w + 6), bottom = Math.min(height - 4, target.y + target.h + 6);
    return right > x && bottom > y ? [{ ...target, x, y, w: right - x, h: bottom - y }] : [];
  });
}

/** Read-only canvas layer: no pointer handlers, animation or gameplay commands. */
export class TutorialHighlight {
  private readonly canvas = document.createElement("canvas");
  private key = "";
  private targets: TutorialTarget[] = [];
  constructor() {
    Object.assign(this.canvas.style, { position: "fixed", inset: "0", zIndex: "3", pointerEvents: "none", display: "none" });
    this.canvas.setAttribute("aria-hidden", "true");
    document.body.append(this.canvas);
  }
  getRects(): readonly PanelRect[] { return this.targets; }
  show(targets: readonly TutorialTarget[], overHeader = false): void {
    this.canvas.style.zIndex = overHeader ? "8" : "3";
    const width = window.innerWidth, height = window.innerHeight, dpr = window.devicePixelRatio || 1;
    this.targets = visibleTutorialTargets(targets, width, height);
    this.canvas.style.display = this.targets.length ? "block" : "none";
    const key = JSON.stringify([width, height, dpr, this.targets.map(t => [Math.round(t.x), Math.round(t.y), Math.round(t.w), Math.round(t.h), t.label])]);
    if (key === this.key) return;
    this.key = key;
    if (!this.targets.length) return;
    this.canvas.style.width = `${width}px`; this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.ceil(width * dpr); this.canvas.height = Math.ceil(height * dpr);
    const ctx = this.canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.font = "bold 14px sans-serif";
    for (const rect of this.targets) {
      ctx.fillStyle = "rgba(255, 210, 102, 0.09)"; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeStyle = "#102018"; ctx.lineWidth = 7; ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeStyle = "#ffd266"; ctx.lineWidth = 3; ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
      const labelWidth = Math.min(width - rect.x - 4, ctx.measureText(rect.label).width + 16);
      ctx.fillStyle = "#ffd266"; ctx.fillRect(rect.x, rect.y, labelWidth, 24);
      ctx.save(); ctx.beginPath(); ctx.rect(rect.x + 4, rect.y, Math.max(0, labelWidth - 8), 24); ctx.clip();
      ctx.fillStyle = "#102018"; ctx.fillText(rect.label, rect.x + 8, rect.y + 17); ctx.restore();
    }
  }
}
