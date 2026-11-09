import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { PublicCard } from "@b5/rules-api";
import { cardImageUrl } from "./card-assets";
import { matchCardFace } from "./public-card-face";
import type { MoveCue } from "./move-playback";
import { containImage } from "./image-fit";

/** A canvas overlay shared by the 2D and 3D tables; DOM is an invisible semantic bridge. */
export class MoveSubtitles {
  private readonly canvas = document.createElement("canvas");
  private readonly bridge = document.createElement("div");
  private readonly announcement = document.createElement("p");
  private readonly pause = document.createElement("button");
  private readonly cardButtons = document.createElement("div");
  private cue: MoveCue | null = null;
  private paused = false;
  private obscured = false;
  private readonly images = new Map<string, HTMLImageElement>();
  constructor(private readonly catalog: readonly OwnerCardFace[], private readonly onPause: () => void,
    private readonly onNext: () => void, private readonly onInspect: (card: PublicCard) => void, private readonly onLive:()=>void = ()=>{}) {
    Object.assign(this.canvas.style, { position: "absolute", top: "calc(var(--b5-table-header, 56px) + 8px)", left: "50%", transform: "translateX(-50%)", zIndex: "5", display: "none", touchAction: "none" });
    Object.assign(this.bridge.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)" });
    this.announcement.setAttribute("role", "status");
    this.pause.onclick = () => this.toggle();
    const next = document.createElement("button"); next.textContent = "Next move (N)"; next.onclick = onNext;
    const live=document.createElement("button");live.textContent="Jump to live (L)";live.onclick=onLive;
    this.bridge.append(this.announcement, this.cardButtons, this.pause, next,live);
    document.body.append(this.canvas, this.bridge);
    this.canvas.addEventListener("pointerdown", event => {
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      if (y > rect.height - 40) { if (x < rect.width / 3) this.toggle(); else if(x<rect.width*2/3)this.onNext(); else this.onLive(); }
      else if (this.cue?.cards.length && y < 125) {
        const index = Math.floor(x / (rect.width / Math.min(3, this.cue.cards.length)));
        const card = this.cue.cards[index]; if (card) { if (!this.paused) this.toggle(); this.onInspect(card); }
      }
    });
    window.addEventListener("resize", () => this.draw());
    window.addEventListener("keydown", event => {
      if (!this.cue || this.obscured || event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
        /INPUT|TEXTAREA|SELECT/.test((event.target as HTMLElement)?.tagName)) return;
      if (event.key.toLowerCase() === "p") { event.preventDefault(); this.toggle(); }
      if (event.key.toLowerCase() === "l") {event.preventDefault();this.onLive();}
      if (event.key.toLowerCase() === "n") { event.preventDefault(); this.onNext(); }
    });
  }
  show(cue: MoveCue | null): void {
    this.cue = cue;
    this.bridge.hidden = !cue || this.obscured;
    this.announcement.textContent = cue ? `${cue.actor}: ${cue.summary}` : "";
    this.cardButtons.replaceChildren();
    for (const card of cue?.cards.slice(0, 3) ?? []) {
      const button = document.createElement("button"); button.textContent = `Inspect ${card.name}`;
      button.onclick = () => { if (!this.paused) this.toggle(); this.onInspect(card); };
      this.cardButtons.append(button);
    }
    this.draw();
  }
  setObscured(obscured: boolean): void {
    this.obscured = obscured;
    this.bridge.hidden = !this.cue || obscured;
    this.draw();
  }
  private toggle(): void { this.paused = !this.paused; this.onPause(); this.draw(); }
  private draw(): void {
    this.canvas.style.display = this.cue && !this.obscured ? "block" : "none";
    if (!this.cue) { this.paused = false; return; }
    const width = Math.max(240, Math.min(860, window.innerWidth - 24));
    const ctx = this.canvas.getContext("2d")!;
    const scale = window.devicePixelRatio || 1;
    // Measure at the same font as the painted subtitles, including long summaries.
    ctx.font = "20px sans-serif";
    const lines: string[] = []; let line = "";
    for (const word of this.cue.summary.split(/\s+/)) {
      if (line && ctx.measureText(`${line} ${word}`).width > width - 40) { lines.push(line); line = word; }
      else line += `${line ? " " : ""}${word}`;
    }
    if (line) lines.push(line);
    const cards = this.cue.cards.slice(0, 3);
    const cardHeight = cards.length ? 126 : 0;
    const height = 86 + lines.length * 26 + cardHeight;
    this.canvas.width = width * scale; this.canvas.height = height * scale;
    this.canvas.style.width = `${width}px`; this.canvas.style.height = `${height}px`;
    ctx.scale(scale, scale);
    ctx.fillStyle = "rgba(7, 18, 29, .96)"; ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#9dcddb"; ctx.strokeRect(1, 1, width - 2, height - 2);
    cards.forEach((card, index) => {
      const slot = width / cards.length, x = index * slot;
      const url = cardImageUrl(matchCardFace(card, this.catalog));
      if (url && !this.images.has(url)) {
        const img = new Image(); this.images.set(url, img); img.onload = () => this.draw(); img.src = url;
      }
      const img = url && this.images.get(url);
      if (img && img.complete && img.naturalWidth) {
        const width = Math.min(132, slot - 24);
        const rect = containImage(img.naturalWidth, img.naturalHeight, {x: x + (slot - width) / 2, y: 8, w: width, h: 88});
        ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h);
      }
      ctx.fillStyle = "#ffffff"; ctx.font = "14px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(card.name ?? "Card", x + slot / 2, 114, slot - 12);
    });
    ctx.textAlign = "left"; ctx.fillStyle = "#a8dcf0"; ctx.font = "bold 15px sans-serif";
    ctx.fillText(`${this.cue.actor} · ${this.paused ? "Paused" : "Move in progress"}`, 20, cardHeight + 24, width - 40);
    ctx.fillStyle = "#ffffff"; ctx.font = "20px sans-serif";
    lines.forEach((text, index) => ctx.fillText(text, 20, cardHeight + 52 + index * 26, width - 40));
    ctx.fillStyle = "#244359"; ctx.fillRect(8, height - 36, width - 16, 28);
    ctx.fillStyle = "#ffffff"; ctx.font = "16px sans-serif";
    this.pause.textContent = this.paused ? "Resume moves (P)" : "Pause moves (P)";
    ctx.fillText(this.paused?"Resume (P)":"Pause (P)", 20, height - 16,width/3-20);
    ctx.fillText("Next (N)", width/3+12, height-16,width/3-20);
    ctx.fillText("Live (L)", width*2/3+12,height-16,width/3-20);
  }
}
