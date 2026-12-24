import { Container, Graphics, Text } from "pixi.js";
import { availableFactionDecks, MULTIPLAYER_PLAYER_COUNTS, RACE_TEAM_LIMITS, RACE_TEAM_START, type LobbyView } from "@b5/protocol";
import type { SeatObservation } from "@b5/rules-api";
import { hitTest, type HitBox } from "./layout";
import { menuBackdrop, menuButton, menuButtonBox, menuPanel } from "./menu-style";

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

/** Two factions for the host's race and for each of one to four others. */
const raceTableSize = (players: number) => players >= 4 && players % 2 === 0;

/** The host's mode switch, the two race-against-race values and the one-step fill. */
function raceActions(lobby: LobbyView): Array<{ id: string; label: string }> {
  const rules=lobby.raceTeams;
  if(!rules)return [{id:`race:${RACE_TEAM_START.power}:${RACE_TEAM_START.lead}`,label:"Play race against race"}];
  const host=lobby.seats.find(seat=>seat.seatId===lobby.hostSeatId);
  const step=(value:number,[low,high]:readonly [number,number],id:(next:number)=>string,name:string)=>[
    ...(value>low?[{id:id(value-1),label:`Lower the ${name} to ${value-1}`}]:[]),
    ...(value<high?[{id:id(value+1),label:`Raise the ${name} to ${value+1}`}]:[])];
  return [{id:"mode:free",label:"Play every faction for itself"},
    ...step(rules.power,RACE_TEAM_LIMITS.power,next=>`race:${next}:${rules.lead}`,"power target"),
    ...step(rules.lead,RACE_TEAM_LIMITS.lead,next=>`race:${rules.power}:${next}`,"Major Victory lead"),
    ...(lobby.seats.filter(seat=>seat.race!==host?.race).length<(lobby.capacity??2)-2?[{id:"fill",label:"Fill the other races with computers"}]:[])];
}

/** `raceMode`: may turn race against race on; the server allows only admins. */
export function lobbySetupActions(lobby: LobbyView | null, observation: SeatObservation | null, raceMode = false) {
  const own=lobby?.seats.find(s=>s.seatId===lobby.you);
  const deckChoice=own?.controller==='human'?[{id:'human-deck',label:`Your deck: ${own.deckTitle??lobby?.computerDecks?.find(d=>d.id===own.humanDeckId)?.title??own.race+' starter'} · Change`}]:[];
  if(lobby && lobby.status==='open' && !lobby.matchId && lobby.capacity!==undefined && lobby.hostSeatId!==lobby.you)return deckChoice;
  if(lobby && lobby.status === "open" && !lobby.matchId && lobby.hostSeatId===lobby.you) return [
    ...deckChoice,
    ...(raceMode||lobby.raceTeams?raceActions(lobby):[]),
    ...MULTIPLAYER_PLAYER_COUNTS.filter(n=>n>=lobby.seats.length && n!==lobby.capacity && (!lobby.raceTeams || raceTableSize(n))).map(n=>({id:`capacity:${n}`,label:`Set ${n} players`})),
    ...(lobby.seats.length<(lobby.capacity??2)&&availableFactionDecks(lobby).length?[{id:"add-computer",label:"Add computer player"}]:[]),
    ...lobby.seats.filter(s=>s.controller==="computer").flatMap(s=>[{id:`profile:${s.seatId}`,label:`${s.race} bot: ${s.computerPlayerTitle??"Default"} · Change`},{id:`deck:${s.seatId}`,label:`${s.race} deck: ${lobby.computerDecks?.find(deck=>deck.id===s.computerDeckId)?.title??s.deckTitle??"Starter"} · Change`}]),
    ...lobby.seats.filter(s=>s.controller==="computer").map(s=>({id:`remove:${s.seatId}`,label:`Remove ${s.displayName}`})),
    ...(lobby.seats.length===lobby.capacity&&!lobby.raceTeams?.problem?[{id:"start",label:"Start setup (locks roster)"}]:[])
  ];
  if (!lobby || !lobby.matchId && lobby.capacity !== undefined || lobby.status !== "open" || observation && observation.status !== "setup"
    || lobby.capacity === undefined && lobby.practice === false && lobby.seats.filter(seat => seat.controller === "human").length < 2) return [];
  const you = lobby.seats.find(seat => seat.seatId === lobby.you);
  return [
    ...(!you?.acknowledged || !you.deckReady ? [{ id: "ready" as const, label: "Accept rules and prepare deck" }] : []),
    ...(observation?.hand.length ? [{ id: "opening" as const, label: "Select opening cards" }] : []),
  ];
}

/**
 * Setup shell before the dual-sided table: acknowledge, Phase-2 deck, opening hand.
 */
export class LobbyScreen {
  readonly root = new Container();
  /** Offers race against race; `raceMode` is true for admins only while the mode is not released. */
  constructor(private readonly raceMode = false) {}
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

  show(width: number, height: number, lobby: LobbyView | null, observation: SeatObservation | null, status: string, invitable: readonly string[] = []): void {
    for (const child of this.root.removeChildren()) child.destroy({ children: true });
    this.root.addChild(menuBackdrop(width, height));
    this.body = null; this.bodyBounds = null;
    this.configurationHits=[];this.fixedHits=[];this.configurationBounds=null;this.scrollBar=null;
    this.disabledActions.clear();this.selectedActions.clear();
    this.statusText = [status, lobby?.rulesTitle, lobby?.privateCode ? `Join code: ${lobby.privateCode}` : "",
      ...(lobby?.seats.map(seat => `${seat.displayName} · ${seat.race} · ${seat.controller}${seat.deckReady ? " · deck ready" : ""}${seat.acknowledged ? " · acknowledged" : ""}`) ?? [])].filter(Boolean).join("\n");
    if (lobby?.capacity !== undefined && !lobby.matchId) {this.showConfiguration(width,height,lobby,status,invitable);return;}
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
          text: "Waiting for another player…",
          style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
        });
        wait.x = x;
        wait.y = y;
        this.root.addChild(wait);
        y += 36;
      }
    }

    this.hits = [{ id: "menu:home", x: width - 150, y: 16, w: 130, h: 36, label: "Leave", kind: "menu" }];
    for (const action of lobbySetupActions(lobby, observation, this.raceMode)) {
      this.hits.push({ id: `menu:${action.id}`, x, y, w: panelW, h: 48, label: action.label, kind: "menu" });
      y += 60;
    }

    for (const hit of this.hits) this.root.addChild(menuButton(hit, hit.id === "menu:home" ? "quiet" : "primary", 14));
  }

  private showMobile(width: number, height: number, lobby: LobbyView | null, observation: SeatObservation | null, status: string): void {
    const allActions = lobbySetupActions(lobby,observation,this.raceMode);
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
    for (const hit of this.hits) this.root.addChild(menuButton(hit, hit.id === "menu:home" ? "quiet" : "primary", 14));
  }

  private showConfiguration(width:number,height:number,lobby:LobbyView,status:string,invitable:readonly string[]):void {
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
      parent.addChild(menuButtonBox(new Graphics(),hit,disabled?"disabled":selected?"selected":id==="home"?"quiet":id==="start"?"primary":"normal"));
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
    const race=lobby.raceTeams;
    label(this.root,race?"OPPOSING RACES":"PLAYERS",x,countY-26,w,13,"#9ebcb8");
    const counts=race?MULTIPLAYER_PLAYER_COUNTS.filter(raceTableSize):MULTIPLAYER_PLAYER_COUNTS;
    const countColumns=phone&&!race?5:counts.length;
    const countW=Math.min(90,(w-8*(countColumns-1))/countColumns);
    const countName=(count:number)=>race?`${count/2-1} opposing ${count===4?"race":"races"}`:`${count} players`;
    counts.forEach((count,index)=>button(this.root,`capacity:${count}`,`${countName(count)}${count===lobby.capacity?" · selected":""}`,
      x+index%countColumns*(countW+8),countY+Math.floor(index/countColumns)*56,countW,48,!host||count<lobby.seats.length,count===lobby.capacity,false,String(race?count/2-1:count)));
    const bodyY=countY+Math.ceil(counts.length/countColumns)*56+12,footerHeight=phone?94:80,bodyH=Math.max(1,height-bodyY-footerHeight);
    const bounds={x,y:bodyY,w,h:bodyH};this.bodyBounds=bounds;this.configurationBounds=bounds;
    const content=new Container();this.body=content;this.root.addChild(content);
    const mask=new Graphics().rect(x,bodyY,w,bodyH).fill(0xffffff);this.root.addChild(mask);content.mask=mask;
    const actions=new Map(lobbySetupActions(lobby,null,this.raceMode).map(action=>[action.id,action.label]));
    let cy=0;
    const rules=label(content,lobby.rulesTitle??"Published original rules",0,cy,w,13,"#91aaa6");cy+=rules.height+18;
    if(status && !status.startsWith("Lobby open")) {const note=label(content,status,0,cy,w,14,"#f5cf72");cy+=note.height+18;}
    if(race||this.raceMode){
      const modeStart=cy,modeBack=content.children.length;
      label(content,"GAME",18,cy+14,w-36,13,"#9ebcb8");cy+=40;
      if(host){
        const half=(w-36-10)/2,wide=phone?w-36:half;
        button(content,"mode:free",`Every faction for itself${race?"":" · selected"}`,18,cy,wide,48,false,!race,true);
        if(phone)cy+=58;
        button(content,race?`race:${race.power}:${race.lead}`:`race:${RACE_TEAM_START.power}:${RACE_TEAM_START.lead}`,
          `Race against race${race?" · selected":""}`,phone?18:18+half+10,cy,wide,48,false,Boolean(race),true);
        cy+=60;
      }
      const note=label(content,race?"Two factions share each race and win together on their combined power. Either partner completing a Major Agenda wins for both.":
        host?"":"Every faction for itself.",18,cy,w-36,14);if(race||!host)cy+=note.height+12;
      if(race)for(const [name,value,limits,id] of [
        ["Power to win",race.power,RACE_TEAM_LIMITS.power,(next:number)=>`race:${next}:${race.lead}`],
        ["Major Victory lead",race.lead,RACE_TEAM_LIMITS.lead,(next:number)=>`race:${race.power}:${next}`]] as const){
        label(content,`${name}: ${value}`,18,cy+13,w-36-120,17,"#f4e7c5");
        if(host){
          button(content,id(value-1),`${name} ${value-1}`,w-18-108,cy,50,48,value<=limits[0],false,true,"−");
          button(content,id(value+1),`${name} ${value+1}`,w-18-50,cy,50,48,value>=limits[1],false,true,"+");
        }
        cy+=host?58:44;
      }
      content.addChildAt(menuPanel(0,modeStart,w,cy-modeStart+6),modeBack);cy+=24;
    }
    // In race against race partners sit side by side.
    const order=[...new Set(lobby.seats.map(seat=>seat.race))];
    const seats=race?[...lobby.seats].sort((a,b)=>order.indexOf(a.race)-order.indexOf(b.race)):lobby.seats;
    const yourRace=lobby.seats.find(seat=>seat.seatId===lobby.you)?.race;
    const columns=w>=860?2:1,gap=18,cardW=(w-gap*(columns-1))/columns;
    for(let index=0;index<seats.length;index+=columns){
      const rowHeights=seats.slice(index,index+columns).map((seat,column)=>{
        const sx=column*(cardW+gap),panel=new Container();content.addChild(panel);
        const backgroundIndex=panel.children.length;let sy=cy+18;
        label(panel,`SEAT ${index+column+1}  ·  ${seat.controller==="human"?"HUMAN PLAYER":"COMPUTER PLAYER"}${seat.seatId===lobby.you?"  ·  YOU":race&&seat.race===yourRace?"  ·  YOUR PARTNER":""}`,sx+18,sy,cardW-36,12,"#a7c6be");sy+=26;
        const name=label(panel,seat.displayName,sx+18,sy,cardW-36,20,"#f4e7c5");sy+=name.height+8;
        label(panel,seat.factionLabel??seat.race,sx+18,sy,cardW-36,13,"#a7c6be");sy+=30;
        const deckId=seat.controller==="human"?"human-deck":`deck:${seat.seatId}`;
        const canChoose=seat.controller==="human"?seat.seatId===lobby.you:host;
        const title=actions.get(deckId);
        if(canChoose&&title){
          const measure=new Text({text:title,style:{fontSize:14,fontFamily:"Georgia, serif",wordWrap:true,wordWrapWidth:cardW-60}});
          const bh=Math.max(56,measure.height+24);measure.destroy();
          button(panel,deckId,title,sx+18,sy,cardW-36,bh,false,false,true);sy+=bh+12;
        }else {const note=label(panel,seat.controller==="human"?"This player chooses their own deck.":seat.deckTitle??lobby.computerDecks?.find(deck=>deck.id===seat.computerDeckId)?.title??"Starter deck",sx+18,sy,cardW-36,14);sy+=note.height+16;}
        if(seat.controller==="computer"&&host){
          const bw=cardW-36-94-10,title=actions.get(`profile:${seat.seatId}`)??"Change computer version";
          const measure=new Text({text:title,style:{fontSize:14,fontFamily:"Georgia, serif",wordWrap:true,wordWrapWidth:bw-24}});
          const bh=Math.max(48,measure.height+22);measure.destroy();
          button(panel,`profile:${seat.seatId}`,title,sx+18,sy,bw,bh,false,false,true);
          button(panel,`remove:${seat.seatId}`,`Remove ${seat.displayName}`,sx+cardW-18-94,sy,94,bh,false,false,true,"Remove");sy+=bh+12;
        }
        const h=sy-cy+6;panel.addChildAt(menuPanel(sx,cy,cardW,h,seat.seatId===lobby.you?0x8f7d4c:undefined),backgroundIndex);return h;
      });
      cy+=Math.max(...rowHeights)+gap;
    }
    const open=(lobby.capacity??2)-lobby.seats.length;
    if(open>0){
      const start=cy,bgIndex=content.children.length;
      label(content,`${open} open ${open===1?"seat":"seats"}`,18,cy+18,w-36,20,"#f4e7c5");cy+=52;
      const invite=label(content,host?`Invite friends with ${lobby.privateCode??"the join code"}${invitable.length?", invite a player who is online":""}, or add a computer below.`:"The host can invite more players or add computers.",18,cy,w-36,14);cy+=invite.height+18;
      if(host){
        const additions=[...[...actions].filter(([id])=>id==="fill"||id==="add-computer"),...invitable.map(name=>[`invite:${name}`,`Invite ${name}`] as [string,string])];
        const addColumns=phone?1:Math.min(4,Math.max(1,Math.floor((w-36)/(race?300:190)))),bw=(w-36-10*(addColumns-1))/addColumns;
        additions.forEach(([id,title],i)=>button(content,id,title,18+i%addColumns*(bw+10),cy+Math.floor(i/addColumns)*58,bw,48,false,false,true));
        cy+=Math.ceil(additions.length/addColumns)*58;
      }
      content.addChildAt(menuPanel(0,start,w,cy-start+12),bgIndex);cy+=30;
    }
    const error=lobby.you?lobby.deckErrors[lobby.you]:null;
    if(error){const text=label(content,error,0,cy,w,14,"#f4b0a0");cy+=text.height+18;}
    this.maxScroll=Math.max(0,cy-bodyH);this.scroll=Math.min(this.scroll,this.maxScroll);
    content.position.set(x,bodyY-this.scroll);
    this.scrollBar=new Graphics();this.root.addChild(this.scrollBar);
    const footerY=height-footerHeight+12,bw=phone?w:Math.min(390,w*0.47);
    const problem=race?.problem;
    const hint=problem&&!open?problem:host?(open?`Fill ${open} more ${open===1?"seat":"seats"} to start.`:"Everyone is here. Start when ready."):"Waiting for the host to start.";
    label(this.root,hint,x,phone?footerY:footerY+14,phone?w:w-bw-20,13,"#a7c6be");
    button(this.root,"start",host?"Lock roster and start setup":"Waiting for host",x+w-bw,phone?footerY+24:footerY,bw,48,!host||open>0||Boolean(problem));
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
