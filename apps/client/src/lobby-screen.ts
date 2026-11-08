import { Container, Graphics, Text } from "pixi.js";
import { availableFactionDecks, MULTIPLAYER_PLAYER_COUNTS, type LobbyView } from "@b5/protocol";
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
    ...MULTIPLAYER_PLAYER_COUNTS.filter(n=>n>=lobby.seats.length && n!==lobby.capacity).map(n=>({id:`capacity:${n}`,label:`Set ${n} players`})),
    ...(lobby.seats.length<(lobby.capacity??2)&&availableFactionDecks(lobby).length?[{id:"add-computer",label:"Add computer player"}]:[]),
    ...lobby.seats.filter(s=>s.controller==="computer").flatMap(s=>[{id:`profile:${s.seatId}`,label:`${s.race} bot: ${s.computerPlayerTitle??"Default"} · Change`},{id:`deck:${s.seatId}`,label:`${s.race} deck: ${lobby.computerDecks?.find(deck=>deck.id===s.computerDeckId)?.title??s.deckTitle??"Starter"} · Change`}]),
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
  private configurationHits: HitBox[] = [];
  private fixedHits: HitBox[] = [];
  private disabledActions = new Set<string>();
  private selectedActions = new Set<string>();
  private configurationBounds: {x:number;y:number;w:number;h:number} | null = null;
  private scrollBar: Graphics | null = null;

  show(width: number, height: number, lobby: LobbyView | null, observation: SeatObservation | null, status: string): void {
    for (const child of this.root.removeChildren()) child.destroy({ children: true });
    this.body = null; this.bodyBounds = null;
    this.configurationHits=[];this.fixedHits=[];this.configurationBounds=null;this.scrollBar=null;
    this.disabledActions.clear();this.selectedActions.clear();
    this.statusText = [status, lobby?.rulesTitle, lobby?.privateCode ? `Join code: ${lobby.privateCode}` : "",
      ...(lobby?.seats.map(seat => `${seat.displayName} · ${seat.race} · ${seat.controller}${seat.deckReady ? " · deck ready" : ""}${seat.acknowledged ? " · acknowledged" : ""}`) ?? [])].filter(Boolean).join("\n");
    if (lobby?.capacity !== undefined && !lobby.matchId) {this.showConfiguration(width,height,lobby,status);return;}
    if (lobbyMobileLayout(width,height).compact) { this.showMobile(width,height,lobby,observation,status); return; }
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
      if (lobby.capacity === undefined && lobby.practice === false && lobby.seats.filter((seat) => seat.controller === "human").length < 2) {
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
    const actions=allActions;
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

  private showConfiguration(width:number,height:number,lobby:LobbyView,status:string):void {
    const margin=width<600?20:40,w=Math.min(1280,width-margin*2),x=(width-w)/2;
    const short=height<500,phone=width<600,host=lobby.hostSeatId===lobby.you;
    const label=(parent:Container,value:string,lx:number,ly:number,lw:number,size=15,color="#d3ded8")=>{
      const text=new Text({text:value,style:{fill:color,fontFamily:"Georgia, serif",fontSize:size,wordWrap:true,wordWrapWidth:lw}});
      text.position.set(lx,ly);parent.addChild(text);return text;
    };
    const button=(parent:Container,id:string,title:string,bx:number,by:number,bw:number,bh=48,disabled=false,selected=false,content=false,caption=title)=>{
      const hit:HitBox={id:`menu:${id}`,x:bx,y:by,w:bw,h:bh,label:title,kind:"menu"};
      (content?this.configurationHits:this.fixedHits).push(hit);
      if(disabled)this.disabledActions.add(id);if(selected)this.selectedActions.add(id);
      const bg=new Graphics().roundRect(bx,by,bw,bh,8).fill(disabled?0x192d2c:selected?0x385447:0x24424b);
      bg.roundRect(bx,by,bw,bh,8).stroke({color:selected?0xf5cf72:0x53737b,width:selected?2:1});parent.addChild(bg);
      const text=label(parent,selected?caption.replace(" · selected",""):caption,bx+12,by,bw-24,14,disabled?"#849b96":selected?"#ffe7a2":"#f7f3ea");
      text.y=by+(bh-text.height)/2;
    };
    label(this.root,"Private table",x,short?12:20,w-120,short?24:30,"#f4e7c5");
    button(this.root,"home","Leave",x+w-100,short?10:18,100,44);
    const humans=lobby.seats.filter(seat=>seat.controller==="human").length,computers=lobby.seats.length-humans;
    const summary=short?`${lobby.seats.length}/${lobby.capacity} seats · ${humans} human · ${computers} computer`:`${lobby.seats.length} of ${lobby.capacity} seats filled · ${humans} human · ${computers} computer`;
    this.statusText+=`\n${summary}`;
    label(this.root,summary,x,short?48:66,w,14);
    const code=lobby.privateCode?`JOIN CODE  ${lobby.privateCode}`:"Private invitation table";
    label(this.root,code,short?x+w-220:(width<1000?x:x+w-340),short?70:(width<1000?92:72),short?220:(width<1000?w:340),14,"#f5cf72");
    const countY=short?96:148;
    label(this.root,"PLAYERS",x,countY-26,w,13,"#9ebcb8");
    const countColumns=phone?5:MULTIPLAYER_PLAYER_COUNTS.length;
    const countW=Math.min(90,(w-8*(countColumns-1))/countColumns);
    MULTIPLAYER_PLAYER_COUNTS.forEach((count,index)=>button(this.root,`capacity:${count}`,`${count} players${count===lobby.capacity?" · selected":""}`,
      x+index%countColumns*(countW+8),countY+Math.floor(index/countColumns)*56,countW,48,!host||count<lobby.seats.length,count===lobby.capacity,false,String(count)));
    const bodyY=countY+Math.ceil(MULTIPLAYER_PLAYER_COUNTS.length/countColumns)*56+12,footerHeight=phone?94:80,bodyH=Math.max(1,height-bodyY-footerHeight);
    const bounds={x,y:bodyY,w,h:bodyH};this.bodyBounds=bounds;this.configurationBounds=bounds;
    const content=new Container();this.body=content;this.root.addChild(content);
    const mask=new Graphics().rect(x,bodyY,w,bodyH).fill(0xffffff);this.root.addChild(mask);content.mask=mask;
    const actions=new Map(lobbySetupActions(lobby,null).map(action=>[action.id,action.label]));
    let cy=0;
    const rules=label(content,lobby.rulesTitle??"Published original rules",0,cy,w,13,"#91aaa6");cy+=rules.height+18;
    if(status && !status.startsWith("Lobby open")) {const note=label(content,status,0,cy,w,14,"#f5cf72");cy+=note.height+18;}
    const columns=w>=860?2:1,gap=18,cardW=(w-gap*(columns-1))/columns;
    for(let index=0;index<lobby.seats.length;index+=columns){
      const rowHeights=lobby.seats.slice(index,index+columns).map((seat,column)=>{
        const sx=column*(cardW+gap),panel=new Container();content.addChild(panel);
        const background=new Graphics();panel.addChild(background);let sy=cy+18;
        label(panel,`SEAT ${index+column+1}  ·  ${seat.controller==="human"?"HUMAN PLAYER":"COMPUTER PLAYER"}${seat.seatId===lobby.you?"  ·  YOU":""}`,sx+18,sy,cardW-36,12,"#a7c6be");sy+=26;
        const name=label(panel,seat.displayName,sx+18,sy,cardW-36,20,"#f4e7c5");sy+=name.height+8;
        label(panel,seat.factionLabel??seat.race,sx+18,sy,cardW-36,13,"#a7c6be");sy+=30;
        const deckId=seat.controller==="human"?"human-deck":`deck:${seat.seatId}`;
        const canChoose=seat.controller==="human"?seat.seatId===lobby.you:host;
        const title=actions.get(deckId);
        if(canChoose&&title){
          const measure=new Text({text:title,style:{fontSize:14,fontFamily:"Georgia, serif",wordWrap:true,wordWrapWidth:cardW-60}});
          const bh=Math.max(56,measure.height+24);measure.destroy();
          button(panel,deckId,title,sx+18,sy,cardW-36,bh,false,false,true);sy+=bh+12;
        }else {const note=label(panel,seat.controller==="human"?"This player chooses their own deck.":lobby.computerDecks?.find(deck=>deck.id===seat.computerDeckId)?.title??"Starter deck",sx+18,sy,cardW-36,14);sy+=note.height+16;}
        if(seat.controller==="computer"&&host){
          const bw=cardW-36-94-10,title=actions.get(`profile:${seat.seatId}`)??"Change computer version";
          const measure=new Text({text:title,style:{fontSize:14,fontFamily:"Georgia, serif",wordWrap:true,wordWrapWidth:bw-24}});
          const bh=Math.max(48,measure.height+22);measure.destroy();
          button(panel,`profile:${seat.seatId}`,title,sx+18,sy,bw,bh,false,false,true);
          button(panel,`remove:${seat.seatId}`,`Remove ${seat.displayName}`,sx+cardW-18-94,sy,94,bh,false,false,true,"Remove");sy+=bh+12;
        }
        const h=sy-cy+6;background.roundRect(sx,cy,cardW,h,12).fill(0x132c32).stroke({color:seat.seatId===lobby.you?0x9a9064:0x36555e,width:1});return h;
      });
      cy+=Math.max(...rowHeights)+gap;
    }
    const open=(lobby.capacity??2)-lobby.seats.length;
    if(open>0){
      const start=cy,bg=new Graphics();content.addChild(bg);
      label(content,`${open} open ${open===1?"seat":"seats"}`,18,cy+18,w-36,20,"#f4e7c5");cy+=52;
      const invite=label(content,host?`Invite friends with ${lobby.privateCode??"the join code"}, or add a computer below.`:"The host can invite more players or add computers.",18,cy,w-36,14);cy+=invite.height+18;
      if(host){
        const additions=[...actions].filter(([id])=>id==="add-computer");
        const addColumns=phone?1:Math.min(4,Math.max(1,Math.floor((w-36)/190))),bw=(w-36-10*(addColumns-1))/addColumns;
        additions.forEach(([id,title],i)=>button(content,id,title,18+i%addColumns*(bw+10),cy+Math.floor(i/addColumns)*58,bw,48,false,false,true));
        cy+=Math.ceil(additions.length/addColumns)*58;
      }
      bg.roundRect(0,start,w,cy-start+12,12).fill(0x142a28).stroke({color:0x3a554b,width:1});cy+=30;
    }
    const error=lobby.you?lobby.deckErrors[lobby.you]:null;
    if(error){const text=label(content,error,0,cy,w,14,"#f4b0a0");cy+=text.height+18;}
    this.maxScroll=Math.max(0,cy-bodyH);this.scroll=Math.min(this.scroll,this.maxScroll);
    content.position.set(x,bodyY-this.scroll);
    this.scrollBar=new Graphics();this.root.addChild(this.scrollBar);
    const footerY=height-footerHeight+12,bw=phone?w:Math.min(390,w*0.47);
    const hint=host?(open?`Fill ${open} more ${open===1?"seat":"seats"} to start.`:"Everyone is here. Start when ready."):"Waiting for the host to start.";
    label(this.root,hint,x,phone?footerY:footerY+14,phone?w:w-bw-20,13,"#a7c6be");
    button(this.root,"start",host?"Lock roster and start setup":"Waiting for host",x+w-bw,phone?footerY+24:footerY,bw,48,!host||open>0);
    this.updateConfigurationHits();
  }

  private updateConfigurationHits():void {
    const bounds=this.configurationBounds;if(!bounds)return;
    this.hits=[...this.fixedHits,...this.configurationHits.flatMap(hit=>{
      const y=hit.y+bounds.y-this.scroll,top=Math.max(bounds.y,y),bottom=Math.min(bounds.y+bounds.h,y+hit.h);
      return bottom>top?[{...hit,x:hit.x+bounds.x,y:top,h:bottom-top}]:[];
    })];
    const bar=this.scrollBar;if(!bar)return;bar.clear();
    if(this.maxScroll>0){const h=Math.max(28,bounds.h*bounds.h/(bounds.h+this.maxScroll));
      bar.roundRect(bounds.x+bounds.w-4,bounds.y,4,bounds.h,2).fill(0x233d40);
      bar.roundRect(bounds.x+bounds.w-4,bounds.y+(bounds.h-h)*this.scroll/this.maxScroll,4,h,2).fill(0x9bbaa9);}
  }

  revealAction(id:string):boolean {
    const hit=this.configurationHits.find(hit=>hit.id===`menu:${id}`),bounds=this.configurationBounds;
    if(!hit||!bounds||!this.body)return false;
    const before=this.scroll;
    if(hit.y<this.scroll)this.scroll=hit.y;
    else if(hit.y+hit.h>this.scroll+bounds.h)this.scroll=hit.y+hit.h-bounds.h;
    this.scroll=Math.max(0,Math.min(this.maxScroll,this.scroll));this.body.y=bounds.y-this.scroll;this.updateConfigurationHits();
    return before!==this.scroll;
  }

  getStatusText(): string { return this.statusText; }
  getActions() { return (this.configurationBounds?[...this.fixedHits.filter(hit=>hit.id!=="menu:start"),...this.configurationHits,...this.fixedHits.filter(hit=>hit.id==="menu:start")]:this.hits).map(hit=>{
    const id=hit.id.slice(5) as LobbyAction;
    return {id,label:hit.label,disabled:this.disabledActions.has(id),selected:this.selectedActions.has(id)};
  }); }
  scrollAt(x: number, y: number, delta: number): boolean {
    const bounds=this.bodyBounds;
    if (!bounds || !this.body || y<bounds.y || y>bounds.y+bounds.h) return false;
    this.scroll=Math.max(0,Math.min(this.maxScroll,this.scroll+delta)); this.body.y=bounds.y-this.scroll; this.updateConfigurationHits(); return true;
  }

  hit(x: number, y: number): LobbyAction | null {
    const box = hitTest(this.hits, x, y);
    if (box?.id.startsWith("menu:")) return this.disabledActions.has(box.id.slice(5))?null:box.id.slice(5);
    if (box?.id === "menu:ready") return "ready";
    if (box?.id === "menu:opening") return "opening";
    if (box?.id === "menu:home") return "home";
    return null;
  }

  dispose(): void {
    this.root.destroy({ children: true });
  }
}
