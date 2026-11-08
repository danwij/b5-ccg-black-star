import type { PracticeDeckSummary } from "@b5/protocol";
import { CARD_FRAME_WIDTH, CARD_FRAME_HEIGHT, TEXT_AREA, type OwnerCardFace } from "@b5/card-catalog/face";
import { renderFaceCanvases } from "./table-preview/card-textures";

/** Size the cards before choosing a page size; generous screens get larger slots. */
export function lobbyFactionLayout(width: number, height: number) {
  const w = Math.min(1440, width - 24), h = Math.min(1100, height - 24), gap = 16;
  const x = (width - w) / 2, y = (height - h) / 2;
  const innerWidth = w - 32, availableHeight = h - 148, ratio = CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH;
  const columns = Math.max(1, Math.floor((innerWidth + gap) / (260 + gap)));
  const rows = Math.max(1, Math.min(2, Math.floor((availableHeight + gap) / (300 * ratio + 16 + gap))));
  const cardWidth = Math.max(1, Math.min(310, (innerWidth - (columns - 1) * gap) / columns - 12,
    ((availableHeight - (rows - 1) * gap) / rows - 12) / ratio));
  const cardHeight = cardWidth * ratio, slotWidth = cardWidth + 12, slotHeight = cardHeight + 12;
  return {x,y,w,h,columns,rows,pageSize:columns*rows,cardWidth,cardHeight,slotWidth,slotHeight,gap,
    gridX:x+(w-columns*slotWidth-(columns-1)*gap)/2,
    gridY:y+72+(availableHeight-rows*slotHeight-(rows-1)*gap)/2};
}

/** Fit the deck name inside the ambassador's description area using actual glyph widths. */
function paintDeckName(canvas: HTMLCanvasElement, title: string) {
  const c = canvas.getContext("2d")!;
  const scale = canvas.width / CARD_FRAME_WIDTH, x = TEXT_AREA.x * scale, y = TEXT_AREA.y * scale;
  const w = TEXT_AREA.width * scale, h = (TEXT_AREA.bottom - TEXT_AREA.y) * scale;
  let lines: string[] = [], size = 78;
  for (; size >= 18; size--) {
    c.font = `bold ${size}px Georgia`;
    lines = []; let line = "";
    for (const word of title.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && c.measureText(next).width > w - 24) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line);
    if (lines.length * size * 1.2 <= h - 24 && lines.every(line => c.measureText(line).width <= w - 24)) break;
  }
  c.save(); c.beginPath(); c.rect(x,y,w,h); c.clip();
  c.fillStyle = "#181818"; c.textAlign = "center"; c.textBaseline = "middle";
  const top = y + h / 2 - (lines.length - 1) * size * 1.2 / 2;
  lines.forEach((line,i) => c.fillText(line,x+w/2,top+i*size*1.2)); c.restore();
}


/** Canvas modal with a native keyboard/accessibility bridge. Race follows the selected deck. */
export function requestLobbyFaction(background: HTMLElement, decks: PracticeDeckSummary[], catalog: readonly OwnerCardFace[]): Promise<PracticeDeckSummary | null> {
  const choices = decks.filter(deck => !deck.unavailableReason);
  if (!choices.length) return Promise.reject(new Error("No playable factions are available."));
  return new Promise(resolve => {
    const canvas = document.createElement("canvas"), bridge = document.createElement("div");
    Object.assign(canvas.style, { position: "absolute", inset: "0", zIndex: "20", touchAction: "none" });
    Object.assign(bridge.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)" });
    bridge.setAttribute("role", "dialog"); bridge.setAttribute("aria-modal", "true"); bridge.setAttribute("aria-label", "Choose your faction");
    const previous = background.getAttribute("aria-hidden"), focus = document.activeElement as HTMLElement | null;
    background.setAttribute("aria-hidden", "true"); document.body.append(canvas, bridge);
    let done = false, selected = 0, page = 0, pageSize = 6, down = -1;
    const faces = new Map<string, HTMLCanvasElement>();
    let rects: Array<{ x: number; y: number; w: number; h: number; index: number }> = [];
    const close = (deck: PracticeDeckSummary | null) => {
      if (done) return; done = true; faces.clear(); canvas.remove(); bridge.remove();
      window.removeEventListener("resize", draw); window.removeEventListener("keydown", key, true);
      if (previous === null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", previous);
      if (focus?.isConnected) focus.focus(); resolve(deck);
    };
    const labels = choices.map(deck => `${deck.title} · ${deck.opening[0] ?? "Ambassador"} · ${deck.race}`);
    const buttons = [...labels, "Previous factions", "Next factions", "Cancel"].map((label, index) => {
      const button = document.createElement("button"); button.textContent = label;
      button.onclick = () => {
        if (index < choices.length) close(choices[index]);
        else if (index === choices.length + 2) close(null);
        else { page += index === choices.length ? -1 : 1; selected = Math.max(0, Math.min(choices.length - 1, page * pageSize)); buttons[selected].focus(); }
      };
      button.onfocus = () => { selected = index; if (index < choices.length) page = Math.floor(index / pageSize); draw(); };
      bridge.append(button); return button;
    });
    function draw() {
      if (done) return;
      const width = window.innerWidth, height = window.innerHeight, dpr = devicePixelRatio || 1;
      const layout = lobbyFactionLayout(width,height), {w,h,x,y} = layout;
      pageSize = layout.pageSize;
      if (selected < choices.length) page = Math.floor(selected / pageSize);
      page = Math.max(0, Math.min(Math.ceil(choices.length / pageSize) - 1, page));
      canvas.width = width * dpr; canvas.height = height * dpr; canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      const c = canvas.getContext("2d")!; c.scale(dpr, dpr); c.fillStyle = "#000c"; c.fillRect(0,0,width,height);
      c.fillStyle = "#102b32"; c.fillRect(x,y,w,h); c.fillStyle = "#f4e7c5"; c.font = "bold 20px Georgia";
      c.fillText("Choose your faction",x+16,y+30); c.font = "14px Arial";
      c.fillText("Choose a deck and ambassador. Race follows your faction.",x+16,y+54,w-32);
      rects = [];
      function row(index: number, rx: number, ry: number, rw: number, rh: number, title: string) {
        rects.push({x:rx,y:ry,w:rw,h:rh,index}); c.fillStyle = "#3d5c49"; c.fillRect(rx,ry,rw,rh);
        if (selected === index) {c.strokeStyle="#f4e7c5";c.lineWidth=2;c.strokeRect(rx+1,ry+1,rw-2,rh-2);}
        c.fillStyle="#fff";c.font="16px Arial";c.fillText(title,rx+10,ry+rh/2+5,rw-20);
      }
      choices.slice(page*pageSize,(page+1)*pageSize).forEach((deck,i)=>{
        const index=page*pageSize+i,rx=layout.gridX+(i%layout.columns)*(layout.slotWidth+layout.gap),
          ry=layout.gridY+Math.floor(i/layout.columns)*(layout.slotHeight+layout.gap);
        row(index,rx,ry,layout.slotWidth,layout.slotHeight,"");
        const face=faces.get(deck.id);
        if(face)c.drawImage(face,rx+6,ry+6,layout.cardWidth,layout.cardHeight);
        else {c.font="16px Georgia";c.fillStyle="#f4e7c5";c.fillText(deck.opening[0]??"Ambassador",rx+12,ry+32,layout.slotWidth-24);c.fillText("Loading card…",rx+12,ry+58,layout.slotWidth-24);}
      });
      buttons[choices.length].disabled = page === 0;
      buttons[choices.length + 1].disabled = (page + 1) * pageSize >= choices.length;
      const bw = (w - 32) / 3;
      ["Previous", "Next", "Cancel"].forEach((label, i) => { if (!buttons[choices.length + i].disabled) row(choices.length + i, x + 12 + i * (bw + 4), y + h - 52, bw, 40, label); });
      c.fillStyle = "#d4e0d7"; c.font = "12px Arial"; c.fillText(`Factions ${page * pageSize + 1}–${Math.min(choices.length, (page + 1) * pageSize)} of ${choices.length}`, x + 16, y + h - 63);
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(null); }
      if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        let next = selected;
        do { next = (next + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length; } while (buttons[next].disabled);
        buttons[next].focus();
      }
    }
    const hit = (event: PointerEvent) => { const bounds = canvas.getBoundingClientRect(); return rects.find(r => event.clientX - bounds.left >= r.x && event.clientX - bounds.left < r.x + r.w && event.clientY - bounds.top >= r.y && event.clientY - bounds.top < r.y + r.h)?.index ?? -1; };
    canvas.onpointerdown = event => { down = hit(event); canvas.setPointerCapture(event.pointerId); };
    canvas.onpointerup = event => { const index = hit(event); if (index >= 0 && index === down) buttons[index].click(); down = -1; };
    canvas.onpointercancel = () => { down = -1; };
    window.addEventListener("resize", draw); window.addEventListener("keydown", key, true); draw(); buttons[0].focus();
    // Compose once per modal, away from the table's rendering context; never redraw card faces on resize.
    const cards = choices.flatMap(deck => {
      const face = catalog.find(card => card.printingId === deck.ambassadorPrintingId);
      return face ? [{...face,id:`faction:${deck.id}`,boldText:"",rulesText:"",flavorText:""}] : [];
    });
    void renderFaceCanvases(cards,"off","Original",true).then(painted => {
      if(done)return;
      for(const deck of choices){const face=painted.get(`faction:${deck.id}`);if(face){paintDeckName(face,deck.title);faces.set(deck.id,face);}}
      draw();
    });
  });
}
