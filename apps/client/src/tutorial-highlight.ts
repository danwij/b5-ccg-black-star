import type { TutorialArea } from "@b5/protocol";
import type { PanelRect } from "./tutorial-panel-layout";

export interface TutorialTarget extends PanelRect {
  label: string;
  /** The card's projected corners, when the target is a 3D card rather than an upright rectangle. */
  corners?: readonly { x: number; y: number }[];
}
export const tutorialAreaLabels: Record<TutorialArea, string> = {
  hand: "Your hand", innerCircle: "Ambassador / Inner Circle", support: "Support area",
  agenda: "Agenda", aftermath: "Lasting aftermaths", deck: "Draw deck", discard: "Discard pile",
  conflicts: "Shared conflicts", sharedInfluence: "Shared influence", tensions: "Tension / unrest",
  opponent: "Opponent's side", resources: "Faction resources", controls: "Table controls",
};

/** One outline for a whole side of the table, rather than for each of its cards. */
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

const LABEL_HEIGHT = 24;
/** Above the target and any neighbour the label would cross; below it, or on it, only when there is no room. */
export function tutorialLabelRect(target: TutorialTarget, targets: readonly TutorialTarget[], labelWidth: number, width: number, height: number, top = 0): PanelRect {
  const w = Math.min(width - 8, labelWidth), x = Math.max(4, Math.min(target.x, width - 4 - w));
  const under = targets.filter(other => other.label === target.label && other.x < x + w && other.x + other.w > x);
  const above = Math.min(target.y, ...under.map(other => other.y)) - LABEL_HEIGHT;
  const below = Math.max(target.y + target.h, ...under.map(other => other.y + other.h));
  return { x, y: above >= top + 4 ? above : below + LABEL_HEIGHT <= height - 4 ? below : target.y, w, h: LABEL_HEIGHT };
}

/** Read-only canvas layer: no pointer handlers, animation or gameplay commands. */
export class TutorialHighlight {
  private readonly canvas = document.createElement("canvas");
  private key = "";
  private targets: TutorialTarget[] = [];
  private labels: PanelRect[] = [];
  constructor() {
    Object.assign(this.canvas.style, { position: "fixed", inset: "0", zIndex: "3", pointerEvents: "none", display: "none" });
    this.canvas.setAttribute("aria-hidden", "true");
    document.body.append(this.canvas);
  }
  getRects(): readonly PanelRect[] { return [...this.targets, ...this.labels]; }
  show(targets: readonly TutorialTarget[], overHeader = false, top = 0): void {
    this.canvas.style.zIndex = overHeader ? "8" : "3";
    const width = window.innerWidth, height = window.innerHeight, dpr = window.devicePixelRatio || 1;
    this.targets = visibleTutorialTargets(targets, width, height);
    this.canvas.style.display = this.targets.length ? "block" : "none";
    const key = JSON.stringify([width, height, dpr, top, this.targets.map(t => [Math.round(t.x), Math.round(t.y), Math.round(t.w), Math.round(t.h), t.label, t.corners?.map(p => [Math.round(p.x), Math.round(p.y)])])]);
    if (key === this.key) return;
    this.key = key;
    this.labels = [];
    if (!this.targets.length) return;
    this.canvas.style.width = `${width}px`; this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.ceil(width * dpr); this.canvas.height = Math.ceil(height * dpr);
    const ctx = this.canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.font = "bold 14px sans-serif";
    ctx.lineJoin = "round";
    for (const { x, y, w, h, corners } of this.targets) {
      const outline = corners ?? [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
      ctx.beginPath();
      for (const point of outline) ctx.lineTo(point.x, point.y);
      ctx.closePath();
      // Targets run back to front: a card hides the outline of the card beneath it.
      ctx.globalCompositeOperation = "destination-out"; ctx.fillStyle = "#000"; ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "rgba(255, 210, 102, 0.09)"; ctx.fill();
      ctx.strokeStyle = "#102018"; ctx.lineWidth = 7; ctx.stroke();
      ctx.strokeStyle = "#ffd266"; ctx.lineWidth = 3; ctx.stroke();
    }
    // One label per group, on its leftmost card.
    const labelled = new Map<string, TutorialTarget>();
    for (const target of this.targets) if (target.x < (labelled.get(target.label)?.x ?? Infinity)) labelled.set(target.label, target);
    for (const rect of labelled.values()) {
      const label = tutorialLabelRect(rect, this.targets, ctx.measureText(rect.label).width + 16, width, height, top);
      this.labels.push(label);
      ctx.fillStyle = "#ffd266"; ctx.fillRect(label.x, label.y, label.w, label.h);
      ctx.save(); ctx.beginPath(); ctx.rect(label.x + 4, label.y, Math.max(0, label.w - 8), label.h); ctx.clip();
      ctx.fillStyle = "#102018"; ctx.fillText(rect.label, label.x + 8, label.y + 17); ctx.restore();
    }
  }
}
