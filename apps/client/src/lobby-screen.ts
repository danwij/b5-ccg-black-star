import { Container, Graphics, Text } from "pixi.js";
import type { LobbyView } from "@b5/protocol";
import type { SeatObservation } from "@b5/rules-api";
import { hitTest, type HitBox } from "./layout";

export type LobbyAction = string;

export function lobbyMobileLayout(width: number, height: number, actionCount = 0) {
  const compact = width < 900 || width < 1000 && height < 500;
  const x = compact ? 24 : 48, panelW = compact ? width - 48 : 440;
  const columns = actionCount > 3 ? (width >= 600 ? 3 : 2) : compact && width >= 600 && height < 500 ? Math.max(1, actionCount) : 1;
  const rows = Math.ceil(actionCount / columns), footerH = rows ? rows * 64 + (rows - 1) * 12 + 12 : 0;
  return { compact, x, panelW, body: { x, y: 76, w: panelW, h: Math.max(1, height - 88 - footerH) },
    actions: Array.from({ length: actionCount }, (_, index) => ({ x: x + index % columns * ((panelW + 12) / columns),
      y: height - footerH + Math.floor(index / columns) * 76, w: (panelW - (columns - 1) * 12) / columns, h: 64 })) };
}

export function lobbySetupActions(lobby: LobbyView | null, observation: SeatObservation | null) {
  const own=lobby?.seats.find(s=>s.seatId===lobby.you);
  const deckChoice=own?.controller==='human'?[{id:'human-deck',label:`Your faction: ${lobby?.computerDecks?.find(d=>d.id===own.humanDeckId)?.title??own.race+' starter'} · Change`}]:[];
  if(lobby && lobby.status==='open' && !lobby.matchId && lobby.capacity!==undefined && lobby.hostSeatId!==lobby.you)return deckChoice;
  if(lobby && lobby.status === "open" && !lobby.matchId && lobby.hostSeatId===lobby.you) return [
    ...deckChoice,
    ...[2,3,4,5].filter(n=>n>=lobby.seats.length && n!==lobby.capacity).map(n=>({id:`capacity:${n}`,label:`Set ${n} players`})),
    ...["Human","Narn","Centauri","Minbari","Non-Aligned"].filter(r=>!lobby.seats.some(s=>s.race===r) && lobby.seats.length<(lobby.capacity??2)).map(r=>({id:`computer:${r}`,label:`Add ${r} computer`})),
    ...lobby.seats.filter(s=>s.controller==="computer").flatMap(s=>[{id:`profile:${s.seatId}`,label:`${s.race} bot: ${s.computerPlayerTitle??"Default"} · Change`},{id:`deck:${s.seatId}`,label:`${s.race} deck: ${s.deckTitle??"Starter"} · Change`}]),
    ...lobby.seats.filter(s=>s.controller==="computer").map(s=>({id:`remove:${s.seatId}`,label:`Remove ${s.displayName}`})),
    ...(lobby.seats.length===lobby.capacity?[{id:"start",label:"Lock roster and start setup"}]:[])
  ];
  if (!lobby || !lobby.matchId && lobby.capacity !== undefined || lobby.status !== "open" || observation && observation.status !== "setup"
    || lobby.capacity === undefined && lobby.practice === false && lobby.seats.filter(seat => seat.controller === "human").length < 2) return [];
  const you = lobby.seats.find(seat => seat.seatId === lobby.you);
  return [
    ...(!you?.acknowledged || !you.deckReady ? [{ id: "ready" as const, label: "Acknowledge rules and prepare your deck" }] : []),
    ...(observation?.hand.length ? [{ id: "opening" as const, label: "Select opening cards" }] : []),
  ];
}

/**
 * Setup shell before the dual-sided table: acknowledge, Phase-2 deck, opening hand.
 */
export class LobbyScreen {
  readonly root = new Container();
  hits: HitBox[] = [];
  private body: Container | null = null;
  private bodyBounds: { y: number; h: number } | null = null;
  private scroll = 0;
  private maxScroll = 0;
  private statusText = "";
  private configurationPage=0;
  nextConfigurationPage(){this.configurationPage++;}

  show(width: number, height: number, lobby: LobbyView | null, observation: SeatObservation | null, status: string): void {
    for (const child of this.root.removeChildren()) child.destroy({ children: true });
    this.body = null; this.bodyBounds = null;
    this.statusText = [status, lobby?.rulesTitle, lobby?.privateCode ? `Join code: ${lobby.privateCode}` : "",
      ...(lobby?.seats.map(seat => `${seat.displayName} · ${seat.race} · ${seat.controller}${seat.deckReady ? " · deck ready" : ""}${seat.acknowledged ? " · acknowledged" : ""}`) ?? [])].filter(Boolean).join("\n");
    if (lobby?.capacity !== undefined && !lobby.matchId || lobbyMobileLayout(width,height).compact) { this.showMobile(width,height,lobby,observation,status); return; }
    const phone = width < 900;
    const x = phone ? 24 : 48;
    const panelW = phone ? width - 48 : 440;
    let y = 48;

    const title = new Text({
      text: !lobby || lobby.practice === false ? "Private table" : "Practice lobby",
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 28 },
    });
    title.x = x;
    title.y = y;
    this.root.addChild(title);
    y += 44;

    const codeLine = lobby?.privateCode ? `\nJoin code: ${lobby.privateCode}` : "";
    const rules = lobby?.rulesTitle ?? "Published original rules";
    const detail = new Text({
      text: `${status || "Preparing seat…"}\n${rules}${codeLine}${lobby?.matchId ? `\nMatch ${lobby.matchId.slice(0, 8)}…` : ""}`,
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 15, wordWrap: true, wordWrapWidth: panelW },
    });
    detail.x = x;
    detail.y = y;
    this.root.addChild(detail);
    y += lobby?.privateCode ? 110 : 88;

    if (lobby) {
      for (const seat of lobby.seats) {
        const line = new Text({
          text: `${seat.displayName} · ${seat.race}${seat.designations?.length ? ` [${seat.designations.join(", ")}]` : ""} · ${seat.controller}${seat.deckReady ? " · deck ready" : ""}${seat.acknowledged ? " · acknowledged" : ""}`,
          style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
        });
        line.x = x;
        line.y = y;
        this.root.addChild(line);
        y += 28;
      }
      y += 16;
      if (lobby.practice === false && lobby.seats.filter((seat) => seat.controller === "human").length < 2) {
        const wait = new Text({
          text: "Waiting for the second player to join with the code…",
          style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
        });
        wait.x = x;
        wait.y = y;
        this.root.addChild(wait);
        y += 36;
      }
    }

    this.hits = [{ id: "menu:home", x: width - 150, y: 16, w: 130, h: 36, label: "Leave", kind: "menu" }];
    for (const action of lobbySetupActions(lobby, observation)) {
      this.hits.push({ id: `menu:${action.id}`, x, y, w: panelW, h: 48, label: action.label, kind: "menu" });
      y += 60;
    }

    for (const hit of this.hits) {
      const row = new Graphics();
      row.roundRect(hit.x, hit.y, hit.w, hit.h, 6).fill(hit.id === "menu:home" ? 0x2a3d32 : 0x3d5c49);
      this.root.addChild(row);
      const label = new Text({
        text: hit.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14 },
      });
      label.x = hit.x + 14;
      label.y = hit.y + (hit.h - 18) / 2;
      this.root.addChild(label);
    }
  }

  private showMobile(width: number, height: number, lobby: LobbyView | null, observation: SeatObservation | null, status: string): void {
    const allActions = lobbySetupActions(lobby,observation);
    const pages=Math.ceil(allActions.length/6);this.configurationPage%=Math.max(1,pages);
    const actions=pages>1?[...allActions.slice(this.configurationPage*6,this.configurationPage*6+6),{id:"lobby-next",label:`More controls · ${this.configurationPage+1}/${pages}`}]:allActions;
    const layout = lobbyMobileLayout(width,height,actions.length);
    const label = (parent: Container, value: string, x: number, y: number, w: number, size: number, color: string) => {
      const text = new Text({ text: value, style: { fill: color, fontFamily: "Georgia, serif", fontSize: size, wordWrap: true, wordWrapWidth: w } });
      text.position.set(x,y); parent.addChild(text); return text;
    };
    label(this.root, !lobby || lobby.practice === false ? "Private table" : "Practice lobby", layout.x,20,width-164,24,"#f4e7c5");
    const content = new Container(); this.body = content; this.root.addChild(content);
    const mask = new Graphics().rect(layout.body.x,layout.body.y,layout.body.w,layout.body.h).fill(0xffffff);
    this.root.addChild(mask); content.mask = mask; this.bodyBounds = layout.body;
    let y = 0;
    const paragraph = (value: string, size = 15, color = "#c8d2c4") => {
      const text = label(content,value,layout.x,y,layout.panelW,size,color); y += text.height + 16;
    };
    paragraph(`${status || "Preparing seat…"}\n${lobby?.rulesTitle ?? "Published original rules"}`);
    if (lobby?.privateCode) paragraph(`Join code: ${lobby.privateCode}`,20,"#f4e7c5");
    for (const seat of lobby?.seats ?? []) paragraph(`${seat.displayName} · ${seat.race}${seat.designations?.length ? ` [${seat.designations.join(", ")}]` : ""} · ${seat.controller}${seat.deckReady ? " · deck ready" : ""}${seat.acknowledged ? " · acknowledged" : ""}`,14,"#f7f3ea");
    if (lobby?.capacity !== undefined) paragraph(`${lobby.seats.length}/${lobby.capacity} seats: ${lobby.seats.filter(s=>s.controller==="human").length} human, ${lobby.seats.filter(s=>s.controller==="computer").length} computer`,14);
    if (lobby?.capacity === undefined && lobby?.practice === false && lobby.seats.filter(seat=>seat.controller==="human").length<2)
      paragraph("Waiting for the second player to join with the code…",14);
    const error = lobby?.you ? lobby.deckErrors[lobby.you] : null;
    if (error) paragraph(error,14,"#f4b0a0");
    this.maxScroll = Math.max(0,y-layout.body.h); this.scroll = Math.min(this.scroll,this.maxScroll);
    content.y = layout.body.y-this.scroll;
    this.hits = [{id:"menu:home",x:width-116,y:12,w:100,h:44,label:"Leave",kind:"menu"},
      ...actions.map((action,index)=>({...layout.actions[index],id:`menu:${action.id}`,label:action.label,kind:"menu" as const}))];
    for (const hit of this.hits) {
      this.root.addChild(new Graphics().roundRect(hit.x,hit.y,hit.w,hit.h,6).fill(hit.id==="menu:home"?0x2a3d32:0x3d5c49));
      const text=label(this.root,hit.label,hit.x+12,hit.y+10,hit.w-24,14,"#f7f3ea");
      text.y=hit.y+(hit.h-text.height)/2;
    }
  }

  getStatusText(): string { return this.statusText; }
  getActions() { return this.hits.map(hit=>({id:hit.id.slice(5) as LobbyAction,label:hit.label})); }
  scrollAt(x: number, y: number, delta: number): boolean {
    const bounds=this.bodyBounds;
    if (!bounds || !this.body || y<bounds.y || y>bounds.y+bounds.h) return false;
    this.scroll=Math.max(0,Math.min(this.maxScroll,this.scroll+delta)); this.body.y=bounds.y-this.scroll; return true;
  }

  hit(x: number, y: number): LobbyAction | null {
    const box = hitTest(this.hits, x, y);
    if (box?.id.startsWith("menu:")) return box.id.slice(5);
    if (box?.id === "menu:ready") return "ready";
    if (box?.id === "menu:opening") return "opening";
    if (box?.id === "menu:home") return "home";
    return null;
  }

  dispose(): void {
    this.root.destroy({ children: true });
  }
}
