import { CanvasLabelCache } from "./canvas-label-cache";
import { callIconFill, drawCallIcon } from "./call-icons";
import { ambassadorIconUrl } from './ambassador-icon';
import { conflictContributors } from './multiplayer-model';
import type { PublicCard, SeatObservation } from '@b5/rules-api';
import type { OwnerCardFace } from '@b5/card-catalog/face';
import { conflictInitiator, conflictPlaques } from './conflict-briefing';
import { wrapChatText } from "./table-chat-layout";
import { playerResources, resourceDescription } from "./player-resources";
import type { TutorialArea } from "@b5/protocol";
import { civilWarNotice, factionPolitics, tensionTableView } from './politics-model';
import { conflictRoundPanel, type ConflictRoundPanel } from './conflict-initiation-view';
import { byRace, partnerOf, raceOf, raceTotal } from './race-teams';

/** Chat and voice-call state shown in the player bar. Present only at a table with two or more human players. */
export type HudSocial = {
  chatOpen: boolean;
  unread: number;
  inCall: boolean;
  micMuted: boolean;
  micBlocked: boolean;
  callSeats: ReadonlySet<string>;
  speakingSeats: ReadonlySet<string>;
  mutedSeats: ReadonlyMap<string, boolean>;
  /** Which bar button currently has keyboard focus through the accessibility bridge. */
  focus: "chat" | "call" | null;
  onChat: () => void;
  /** Join the call, or toggle the microphone once in it. */
  onCall: () => void;
};

const INITIATIVE_BOTTOM = 78;
export const matchHeaderHeight = (width: number) => width < 900 ? INITIATIVE_BOTTOM + 40 : INITIATIVE_BOTTOM;

type Faction = SeatObservation["factions"][number];
const metricLabels = ["Influence left", "Inf. rating", "Power", "Unrest"];
const metricValues = (seat: Faction) => [seat.availableInfluence, seat.influenceRating, seat.power, seat.unrest];
const sharedTotals = (o: SeatObservation) => o.globals
  ? `Babylon 5  ${o.globals.babylon5Influence}     Shadow  ${o.globals.shadowInfluence}     Vorlon  ${o.globals.vorlonInfluence}` : "";

function actingStatus(o: SeatObservation): string {
  const actor = o.factions.find(f => f.seatId === o.activeSeat);
  const ambassador = actor?.ambassadorViewRef && o.cards.find(card => card.viewRef === actor.ambassadorViewRef && !card.hidden);
  const name = ambassador && ambassador.name || actor?.displayName;
  if (o.pending?.youAreChooser) {
    if (o.activeSeat === o.recipient) return ["action", "mercenary-action"].includes(o.pending.decision?.kind ?? "") ? "Your action" : "Your decision";
    return name ? `Your response · ${name} acting` : "Your decision";
  }
  return name ? `${name} acting` : o.pending?.publicPrompt || "Waiting";
}

/** The game menu keeps the same right-hand slot whether chat and voice are available or not. */
export function barSocialLayout(width: number, social: boolean) {
  const phone = width < 600, gap = 4, menuWidth = 44;
  const menu = { x: width - menuWidth, w: menuWidth };
  if (!social) return { labelWidth: phone ? 42 : 76, chat: null, call: null, menu, slotsEnd: menu.x - gap };
  // The call control is a round icon, the same one the chat panel uses, so it needs only a touch-sized slot.
  const chatW = phone ? 60 : 88, callW = 44;
  const callX = menu.x - gap - callW, chatX = callX - gap - chatW;
  // On a phone the seats need the room more than the "Order" caption does.
  return { labelWidth: phone ? 0 : 76, chat: { x: chatX, w: chatW }, call: { x: callX, w: callW }, menu, slotsEnd: chatX - gap };
}

/** Shared canvas chrome: only recipient-authorized observations reach this layer. */
export class MultiplayerHud {
  private bar=document.createElement('canvas');
  private menuButton=document.createElement('button');
  private hovered=false;private pinned=false;
  private canvas=document.createElement('canvas');
  private bridge=document.createElement('div');
  private images=new Map<string,HTMLImageElement>();
  private labels=new CanvasLabelCache();
  private focusKey="";
  private hits:Array<{x:number;y:number;w:number;h:number;label:string;run:()=>void}>=[];
  private social:HudSocial|null=null;
  private barHits:Array<{x:number;w:number;run:()=>void}>=[];
  height=0;
  private reserve(height:number){if(this.height===height)return;this.height=height;document.documentElement.style.setProperty("--b5-table-header",`${height}px`);for(const id of ["table","table-preview"]){const target=document.getElementById(id);if(target){target.style.top=`${height}px`;target.style.height=`calc(100dvh - ${height}px)`;}}window.dispatchEvent(new Event("resize"));}
  private observation:SeatObservation|null=null;
  private rosterPage=0;
  private orderPage=0;
  private notice?: ReturnType<typeof civilWarNotice>;
  private dismissedNotice = "";
  /** The Conflict Round panel key the player shrank to its header line. */
  private collapsedRound = "";
  private noticeObscured = false;
  setNoticeObscured(value: boolean) { if (value !== this.noticeObscured) { this.noticeObscured = value; this.draw(); } }
  private politicsOpen?: boolean;private politicsPage=0;
  private viewed?:string;private follow=true;private paused=false;private expanded=false;private orderDetails=false;private page=0;
  constructor(private catalog:readonly OwnerCardFace[],private select:(seat:string)=>void,private toggle:()=>void,private inspect:(ref:string)=>void,openMenu:()=>void){
    Object.assign(this.bar.style,{position:'absolute',top:'0',left:'0',zIndex:'7',display:'none',touchAction:'manipulation',cursor:'pointer'});
    Object.assign(this.canvas.style,{position:'absolute',top:'44px',left:'0',zIndex:'6',display:'none',touchAction:'manipulation'});
    Object.assign(this.bridge.style,{position:'absolute',width:'1px',height:'1px',overflow:'hidden',clipPath:'inset(50%)'});
    // Keep the native input over its canvas label so focus survives HUD repaints and closing the dialog.
    this.menuButton.type='button'; this.menuButton.textContent='Game menu'; this.menuButton.hidden=true;
    this.menuButton.setAttribute('aria-haspopup','dialog');
    Object.assign(this.menuButton.style,{position:'absolute',top:'0',right:'0',height:'44px',zIndex:'7',opacity:'0',cursor:'pointer',touchAction:'manipulation'});
    this.menuButton.onclick=()=>{this.collapse();openMenu();};
    this.menuButton.onfocus=this.menuButton.onblur=()=>this.draw(false);
    document.body.append(this.bar,this.canvas,this.bridge,this.menuButton);
    document.fonts?.addEventListener?.('loadingdone',()=>this.labels.clear());
    document.fonts?.addEventListener?.('loadingerror',()=>this.labels.clear());
    const barButton=(e:PointerEvent)=>{const bounds=this.bar.getBoundingClientRect();if(e.clientY-bounds.top>=44)return;const x=e.clientX-bounds.left;return this.barHits.find(h=>x>=h.x&&x<h.x+h.w);};
    this.bar.addEventListener('pointerdown',e=>{const button=barButton(e);if(button){e.preventDefault();button.run();return;}this.pinned=!this.pinned;this.hovered=false;this.draw();});
    // Hovering the seats opens the details; hovering the chat and call buttons does not.
    this.bar.addEventListener('pointermove',e=>{if(e.pointerType!=='mouse')return;const over=e.clientY-this.bar.getBoundingClientRect().top>=44&&!this.social?.chatOpen;if(over!==this.hovered){this.hovered=over;this.draw();}});
    this.bar.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&e.relatedTarget!==this.canvas){this.hovered=false;this.draw();}});
    this.canvas.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&e.relatedTarget!==this.bar){this.hovered=false;this.draw();}});
    window.addEventListener('keydown',e=>{if(e.key==='Escape'&&this.observation&&(this.pinned||this.hovered)){e.preventDefault();e.stopImmediatePropagation();this.pinned=false;this.hovered=false;this.draw();this.bridge.querySelector('button')?.focus();}},true);
    this.canvas.addEventListener('pointerdown',e=>{const r=this.canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;this.hits.find(h=>x>=h.x&&x<h.x+h.w&&y>=h.y&&y<h.y+h.h)?.run();});
    window.addEventListener('resize',()=>this.draw());
  }
  hide(){this.observation=null;this.notice=undefined;this.dismissedNotice='';this.pinned=false;this.hovered=false;this.menuButton.hidden=true;this.reserve(0);if(this.bar)this.bar.style.display='none';this.canvas.style.display='none';this.bridge.hidden=true;}
  show(o:SeatObservation,viewed:string|undefined,follow:boolean,paused:boolean){this.observation=o;this.notice=civilWarNotice(o);if(!this.notice)this.dismissedNotice="";this.viewed=viewed;this.follow=follow;this.paused=paused;this.draw();}
  /** Chat and call state for the bar. Pass `redraw=false` when `show` follows immediately. */
  setSocial(social:HudSocial|null,redraw=true){const changed=this.social?.chatOpen!==social?.chatOpen;this.social=social;if(redraw&&this.observation)this.draw(changed);}
  /** Close the details so they do not sit under the chat panel. */
  collapse(){if(!this.pinned&&!this.hovered)return;this.pinned=false;this.hovered=false;this.draw();}
  private drawPortrait(c: CanvasRenderingContext2D, card: PublicCard | undefined, x: number, y: number, size: number): boolean {
    const url = ambassadorIconUrl(card, this.catalog);
    if (!url) return false;
    let image = this.images.get(url);
    if (!image) {
      image = new Image();
      image.onload = () => this.draw(false);
      this.images.set(url, image);
      image.src = url;
    }
    if (!image.complete || !image.naturalWidth) return false;
    c.drawImage(image, x, y, size, size);
    return true;
  }
  private draw(updateBridge=true){
    const o=this.observation;if(!o)return;
    const previousFocus=(document.activeElement as HTMLElement|null)?.dataset.multiplayerKey;
    const details=Boolean(this.pinned||this.hovered);
    this.canvas.style.borderRadius = details ? "0 0 8px 8px" : "";
    this.canvas.style.boxShadow = details ? "0 8px 24px #060d1480" : "";
    this.drawInitiativeBar(o,details);
    const headerHeight = matchHeaderHeight(window.innerWidth);
    this.canvas.style.top=`${headerHeight}px`;
    this.reserve(headerHeight);
    if(!details){
      this.canvas.style.display='none'; this.hits = [];
      if(updateBridge){this.bridge.hidden=false;this.bridge.replaceChildren();this.addDetailsToggle(false,previousFocus==='hud-details');const summary=document.createElement('p');summary.textContent=this.initiativeDescription(o);this.bridge.append(summary);}
      const round=conflictRoundPanel(o);
      if(round && !this.noticeObscured && !this.social?.chatOpen){this.drawConflictRound(round, updateBridge, previousFocus);return;}
      if(this.notice && !this.noticeObscured && !this.social?.chatOpen && this.dismissedNotice !== this.notice.key &&
          (!o.pending?.youAreChooser || o.pending.decision?.kind === "action" || o.pending.decision?.kind === "mercenary-action"))
        this.drawNotice(this.notice, updateBridge, previousFocus);
      return;
    }
    const width = Math.min(window.innerWidth, 920);
    this.canvas.style.left = `${Math.floor((window.innerWidth-width)/2)}px`;
    const groups = width >= 900 && o.factions.length > 4 ? 2 : 1;
    const maxRows = Math.max(1,Math.floor((window.innerHeight-headerHeight-196)/44));
    const perPage = width < 600 && o.factions.length > 5 ? 4 : o.factions.length;
    const rosterSize = Math.max(1,Math.min(perPage,maxRows*groups));
    const pages = Math.max(1,Math.ceil(o.factions.length/rosterSize));
    this.rosterPage=(this.rosterPage||0)%pages;
    const ranks=new Map((o.initiative??[]).map((id,i)=>[id,i]));
    const partner=partnerOf(o);
    const roster=byRace(o,[...o.factions].sort((a,b)=>(ranks.get(a.seatId)??Infinity)-(ranks.get(b.seatId)??Infinity))).slice(this.rosterPage*rosterSize,(this.rosterPage+1)*rosterSize);
    const rowCount = Math.ceil(rosterSize / groups);
    const rosterBottom = 88 + rowCount * 44;
    const top = rosterBottom + 44;
    const politics=factionPolitics(o);
    const politicsPages=Math.max(1,Math.ceil(politics.length/2));
    this.politicsPage=(this.politicsPage||0)%politicsPages;
    const politicsColumns=width>=900?2:1;
    const fullPoliticsHeight=48+Math.ceil(Math.min(2,politics.length)/politicsColumns)*96;
    const politicsVisible=politics.length>0 && !this.expanded && !this.orderDetails &&
      (this.politicsOpen ?? (window.innerHeight-headerHeight-top-64-fullPoliticsHeight>=240));
    const politicsHeight=politicsVisible?fullPoliticsHeight:0;
    const plaques=conflictPlaques(o);
    const active=(o.conflicts??[]).filter(conflict=>plaques.some(plaque=>plaque.id===conflict.id));
    const pageSize=Math.max(1,Math.min(3,Math.floor((window.innerHeight-top-180)/94)));this.page%=Math.max(1,Math.ceil(active.length/pageSize));
    const shown=this.expanded?active.slice(this.page*pageSize,this.page*pageSize+pageSize):[];
    const orderHeight=this.orderDetails?(width<600?Math.min(3,o.factions.length)*68:o.factions.length*24)+48:0;
    const height=top+64+orderHeight+politicsHeight+shown.length*94,ratio=window.devicePixelRatio||1;
    this.canvas.style.display='block';this.canvas.style.width=`${width}px`;this.canvas.style.height=`${height}px`;
    // Keep the backing surface across opponent changes; assigning width/height
    // clears the context and reallocates its pixels even when dimensions match.
    const pixelWidth=Math.round(width*ratio),pixelHeight=Math.round(height*ratio);
    if(this.canvas.width!==pixelWidth)this.canvas.width=pixelWidth;
    if(this.canvas.height!==pixelHeight)this.canvas.height=pixelHeight;
    const c=this.canvas.getContext('2d')!;c.setTransform(ratio,0,0,ratio,0,0);c.fillStyle='#101d27';c.fillRect(0,0,width,height);c.font='14px sans-serif';this.hits=[];
    const text=(s:string,x:number,y:number,w:number)=>{c.fillStyle='#f4f1e8';c.fillText(this.labels.fit(c,s,w),x,y);};
    const button=(label:string,x:number,y:number,w:number,h:number,run:()=>void)=>{c.fillStyle='#2d4557';c.fillRect(x,y,w,h);text(label,x+6,y+25,w-12);this.hits.push({x,y,w,h,label,run});};
    c.font="bold 18px Georgia"; text("Players",12,24,width-164);
    c.font="13px Arial"; button(`Follow: ${this.follow?'On':'Off'}${this.follow&&this.paused?' · paused':''}`,width-148,0,148,36,this.toggle);
    c.fillStyle="#a9bdca"; c.font="12px Arial"; c.fillText("Shared influence",12,55);
    c.fillStyle="#f1e6ce"; c.fillText(this.labels.fit(c,sharedTotals(o),width-118),112,55);
    const cards=new Map(o.cards.map(card=>[card.viewRef,card]));
    const portrait=(seat:string,x:number,y:number)=>{
      const f=o.factions.find(f=>f.seatId===seat),card=f?.ambassadorViewRef?cards.get(f.ambassadorViewRef):undefined;
      if(this.drawPortrait(c,card,x,y,32))return;
      c.fillStyle='#496071';c.beginPath();c.roundRect(x,y,32,32,6);c.fill();text(f?.displayName.slice(0,2)??'?',x+3,y+21,28);
    };
    const groupWidth = width / groups;
    const numericWidth = Math.min(90, groupWidth * .14);
    const nameWidth = groupWidth - 4 * numericWidth;
    for (let group = 0; group < groups; group++) {
      const x = group * groupWidth;
      c.fillStyle="#203341"; c.fillRect(x,66,groupWidth-1,22);
      c.fillStyle="#c2d2dd"; c.font="12px Arial"; c.fillText("Faction",x+12,81);
      c.textAlign="center";
      metricLabels.forEach((label,j) => c.fillText(j===0 && numericWidth<68 ? "Inf. left" : label,x+nameWidth+(j+.5)*numericWidth,81));
      c.textAlign="left";
    }
    roster.forEach((f,i) => {
      const x = Math.floor(i / rowCount) * groupWidth, y = 88 + (i % rowCount) * 44;
      const own = f.seatId === o.recipient;
      const ambassador = f.ambassadorViewRef ? cards.get(f.ambassadorViewRef)?.name : undefined;
      const voice = !this.social?.callSeats.has(f.seatId) ? "" : this.social.speakingSeats.has(f.seatId) ? "Speaking" : this.social.mutedSeats.get(f.seatId) ? "Muted" : "In call";
      // The race total comes early so a narrow row still shows it.
      const team = raceOf(o,f.seatId), ours = own || f.seatId===partner;
      const status = [own ? "You" : f.seatId===partner ? "Partner" : "",team ? ours ? `race ${raceTotal(team)}` : `${team.race} ${raceTotal(team)}` : f.race,f.seatId===o.activeSeat ? "Acting" : "",f.seatId===this.viewed ? "Viewing" : "",voice,f.temporaryInfluence ? `+${f.temporaryInfluence} temp` : ""].filter(Boolean).join(" · ");
      c.fillStyle=own ? "#21323c" : "#142430"; c.fillRect(x,y,groupWidth-1,43);
      if (own) { c.fillStyle="#c5a267"; c.fillRect(x,y,2,43); }
      portrait(f.seatId,x+10,y+6);
      c.fillStyle=own ? "#f4dfae" : "#edf2f4"; c.font="bold 14px Arial";
      c.fillText(this.labels.fit(c,f.displayName,nameWidth-54),x+50,y+18);
      c.fillStyle="#b6c9d5"; c.font="11px Arial";
      c.fillText(this.labels.fit(c,status,nameWidth-54),x+50,y+34);
      c.textAlign="center"; c.fillStyle="#f4efe2"; c.font="bold 15px Arial";
      metricValues(f).forEach((v,j)=>c.fillText(String(v??"—"),x+nameWidth+(j+.5)*numericWidth,y+27));
      c.textAlign="left"; c.font="14px Arial";
      this.hits.push({x,y,w:groupWidth,h:44,label:`View ${f.displayName}, ${ambassador??f.race}`,run:()=>{if(!own)this.select(f.seatId);}});
    });
    const names=(o.initiative??[]).map((id,i)=>`${i+1} ${o.factions.find(f=>f.seatId===id)?.displayName??id}${o.activeSeat===id?' *':''}`).join(' → ');
    if(pages>1) button(`Players ${this.rosterPage*rosterSize+1}–${Math.min(o.factions.length,(this.rosterPage+1)*rosterSize)} of ${o.factions.length} · Next`,0,rosterBottom,width/2-2,44,()=>{this.rosterPage=(this.rosterPage+1)%pages;this.draw();});
    button("Why this initiative order?",pages>1?width/2:0,rosterBottom,pages>1?width/2:Math.min(220,width),44,()=>{this.orderDetails=!this.orderDetails;if(this.orderDetails){this.expanded=false;this.politicsOpen=false;}this.draw();});
    if(this.orderDetails){
      const captured=o.log.slice().reverse().map(e=>e.data?.initiative as {turn:number;ranked:Array<{seatId:string;rating:number;abilities:number[]}>}|undefined).find(e=>e?.turn===o.turn);
      text(`Captured for turn ${o.turn}. Lower comparison values act earlier.`,8,top+76,width-16);
      if(!captured)text('Detailed comparison unavailable for this saved turn.',8,top+100,width-16);
      const orderPages=Math.max(1,Math.ceil((captured?.ranked.length??0)/3));this.orderPage=(this.orderPage||0)%orderPages;
      if(width<600)button(`Order ${this.orderPage+1}/${orderPages} · Next`,width/2,top+16,width/2-8,44,()=>{this.orderPage=(this.orderPage+1)%orderPages;this.draw();});
      captured?.ranked.forEach((entry,i)=>{const prev=captured.ranked[i-1],labels=['Diplomacy','Intrigue','Psi','Leadership'];let reason='Lowest initiative';if(prev){const diff=entry.abilities.findIndex((n,j)=>n!==prev.abilities[j]);reason=entry.rating!==prev.rating?'Influence comparison':diff>=0?`${labels[diff]} tie-break`:'Recorded random tie-break';}
        const name=o.factions.find(f=>f.seatId===entry.seatId)?.displayName??entry.seatId;
        if(width<600){if(Math.floor(i/3)!==this.orderPage)return;const y=top+100+(i%3)*68;
          text(`${i+1}. ${name}`,8,y,width-16);
          text(`Initiative ${entry.rating} · D/I/P/L ${entry.abilities.join('/')}`,8,y+20,width-16);
          text(reason,8,y+40,width-16);
        }else text(`${i+1}. ${name}: initiative ${entry.rating}, D/I/P/L ${entry.abilities.join('/')} - ${reason}`,8,top+100+i*24,width-16);});
    }
    const splitControls=politics.length>0||this.expanded&&active.length>pageSize||this.orderDetails&&width<600;
    button(`Conflicts: ${active.length} · ${this.expanded?'Collapse':'Expand'}`,8,top+16,Math.min(250,splitControls?width/2-16:width-16),44,()=>{this.expanded=!this.expanded;if(this.expanded)this.orderDetails=false;this.page=0;this.draw();});
    if(politics.length&&!this.orderDetails&&!this.expanded){
      const label=politicsVisible?'Close politics':o.civilWarRaces?.length?'Politics · Civil war':'Faction politics';
      button(label,width<600?width/2:270,top+16,Math.min(240,width<600?width/2-8:width-278),44,()=>{this.politicsOpen=!politicsVisible;this.draw();});
    }
    if(politicsVisible){
      text('Each arrow points toward the other faction.',8,top+114,width-16);
      if(politicsPages>1)button(`Pairs ${this.politicsPage+1}/${politicsPages} · Next`,Math.max(8,width-188),top+64,180,36,()=>{this.politicsPage=(this.politicsPage+1)%politicsPages;this.draw();});
      politics.slice(this.politicsPage*2,this.politicsPage*2+2).forEach((pair,i)=>{
        const y=top+140+Math.floor(i/politicsColumns)*96,x=8+i%politicsColumns*width/politicsColumns,pairWidth=Math.min(540,width/politicsColumns-16);
        text(pair.kind==='internal'?`${pair.left.race} · Internal tension`:'Civil-war external tension',x,y,pairWidth);
        for(const [endpoint,value,row] of [[pair.left,pair.towardRight,0],[pair.right,pair.towardLeft,1]] as const){
          if(endpoint.seatId)portrait(endpoint.seatId,x,y+6+row*34);
          else {c.fillStyle='#496071';c.fillRect(x,y+6+row*34,32,32);text(endpoint.race.slice(0,3),x+3,y+27+row*34,28);}
          text(endpoint.name,x+40,y+27+row*34,pairWidth-104);
          text(`${row===0?'→':'←'} ${value}`,x+pairWidth-56,y+27+row*34,56);
        }
      });
    }
    if(this.expanded&&active.length>pageSize)button(`Page ${this.page+1}/${Math.ceil(active.length/pageSize)} · Next`,Math.min(270,width/2),top+16,Math.min(210,width/2-8),44,()=>{this.page=(this.page+1)%Math.ceil(active.length/pageSize);this.draw();});
    shown.forEach((conflict,i)=>{const y=top+68+orderHeight+i*94,ref=conflict.tokenCard?.viewRef??conflict.cardViewRef,plaque=plaques.find(p=>p.id===conflict.id);
      text(`${plaque?.text.split("\n")[0]??(conflict.faceDown?"Face-down conflict":conflict.name??conflict.type)} · ${conflictInitiator(o,conflict.initiatorSeat)}`,8,y+15,width-20);
      text(plaque?.tally ?? 'Strength concealed',8,y+33,width-20);
      const contributors=conflictContributors(o,conflict),limit=Math.max(1,Math.floor((width-110)/112));
      contributors.slice(0,limit).forEach((g,j)=>{const x=8+j*112;portrait(g.seat,x,y+43);text(`${g.role}${g.kind==='applied'?' effect':''}${g.amount!==undefined?' '+g.amount:''}`,x+36,y+57,72);text(g.side?o.factions.find(f=>f.seatId===g.side)?.displayName??g.side:'',x+36,y+74,72);});
      if(contributors.length>limit)text(`+${contributors.length-limit} more - inspect`,width-108,y+64,100);
      this.hits.push({x:0,y,w:width,h:90,label:plaque?.text??'Inspect conflict',run:()=>{if(ref)this.inspect(ref);}});
    });
    const key=(h:{label:string})=>h.label.startsWith('Follow:')?'follow':h.label.startsWith('Pairs ')?'politics-page':h.label==='Close politics'||h.label==='Faction politics'||h.label==='Politics · Civil war'?'politics-toggle':h.label;
    const focused=this.hits.find(h=>key(h)===this.focusKey);
    if(focused){c.strokeStyle='#f6db82';c.lineWidth=3;c.strokeRect(focused.x+2,focused.y+2,focused.w-4,focused.h-4);}
    if(!updateBridge)return;
    this.bridge.hidden=false;this.bridge.replaceChildren();
    this.addDetailsToggle(true,previousFocus==='hud-details');
    const summary=document.createElement('p');summary.textContent=`${o.factions.length} players. Initiative, first to last: ${names}. ${this.follow?'Following active player':'Manual opponent view'}.`;this.bridge.append(summary);
    const resources=document.createElement('p');
    resources.textContent=[...playerResources(o).map(resourceDescription),`Shared influence. ${sharedTotals(o)}`].join(" ");
    this.bridge.append(resources);
    const politicalSummary=document.createElement('p');politicalSummary.textContent=tensionTableView(o).description;this.bridge.append(politicalSummary);
    for(const h of this.hits){const b=document.createElement('button');b.textContent=h.label;b.dataset.multiplayerKey=key(h);b.onfocus=()=>{this.focusKey=key(h);this.draw(false);};b.onclick=h.run;this.bridge.append(b);if(previousFocus===key(h))b.focus();}
  }
  private drawNotice(notice: NonNullable<ReturnType<typeof civilWarNotice>>, updateBridge: boolean, previousFocus?: string) {
    const mobile = window.innerWidth < 900, margin = mobile ? 8 : 16;
    const width = Math.min(window.innerWidth - margin * 2, mobile ? 420 : notice.own ? 350 : 288);
    const ratio = window.devicePixelRatio || 1, c = this.canvas.getContext("2d")!;
    c.font = "14px Arial";
    const lines = notice.body.flatMap(paragraph => wrapChatText(s => c.measureText(s).width, paragraph, width - 32));
    const height = 112 + lines.length * 19;
    const top = Math.max(this.height, Math.min(this.height + (mobile ? 8 : 84), window.innerHeight-height-(mobile ? 60 : 8)));
    Object.assign(this.canvas.style, {display:"block", left:`${mobile || notice.own ? margin : (window.innerWidth - width) / 2}px`, top:`${top}px`, width:`${width}px`,height:`${height}px`});
    if (this.canvas.width !== Math.round(width * ratio)) this.canvas.width = Math.round(width * ratio);
    if (this.canvas.height !== Math.round(height * ratio)) this.canvas.height = Math.round(height * ratio);
    c.setTransform(ratio,0,0,ratio,0,0); c.clearRect(0,0,width,height);
    c.fillStyle = "#142633"; c.strokeStyle = "#607b8a"; c.lineWidth = 1;
    c.beginPath(); c.roundRect(1,1,width-2,height-2,9); c.fill(); c.stroke();
    c.font = "bold 12px Arial"; c.fillStyle = notice.own ? "#edcf8b" : "#bad6e7";
    c.fillText(`${notice.race} · ${notice.own ? "Internal tension" : "Faction politics"}`,14,20);
    c.font = "bold 18px Georgia"; c.fillStyle = "#f4eddb";
    c.fillText(this.labels.fit(c,notice.title,width-61),14,44);
    c.font = "14px Arial"; c.fillStyle = "#d3e2e9";
    lines.forEach((line,i) => c.fillText(line,14,66+i*19));
    const label = notice.inspectRef ? "Inspect Declaration of War" : "View faction politics";
    const close = () => {this.dismissedNotice=notice.key;this.draw();this.bridge.querySelector("button")?.focus();};
    const open = () => {
      if (notice.inspectRef) { this.inspect(notice.inspectRef); return; }
      this.politicsOpen=true; this.expanded=false; this.orderDetails=false; this.pinned=true; this.politicsPage=notice.page; this.draw();
    };
    this.hits = [{x:width-44,y:0,w:44,h:44,label:"Dismiss tension notice",run:close},
      {x:12,y:height-49,w:width-24,h:44,label,run:open}];
    c.fillStyle = "#284859"; c.fillRect(12,height-49,width-24,42);
    c.fillStyle="#e7f1f6"; c.textAlign="center"; c.font="bold 15px Arial"; c.fillText(label,width/2,height-23);
    c.font="18px Arial"; c.fillText("×",width-22,25); c.textAlign="left";
    for (const hit of this.hits) if (this.focusKey===hit.label) { c.strokeStyle="#f1cf79";c.strokeRect(hit.x+2,hit.y+2,hit.w-4,hit.h-4); }
    if (!updateBridge) return;
    const summary=document.createElement("p"); summary.textContent=[notice.race,notice.title,...notice.body].join(". "); this.bridge.append(summary);
    for (const hit of this.hits) {
      const button=document.createElement("button"); button.textContent=hit.label; button.dataset.multiplayerKey=hit.label;
      button.onclick=hit.run; button.onfocus=()=>{this.focusKey=hit.label;this.draw(false);}; this.bridge.append(button);
      if(previousFocus===hit.label)button.focus();
    }
  }

  /** Bug 12: the whole Conflict Round, in initiation order, shown automatically while it lasts. */
  private drawConflictRound(round: ConflictRoundPanel, updateBridge: boolean, previousFocus?: string) {
    const mobile = window.innerWidth < 900, margin = mobile ? 8 : 16, rowH = 42;
    const width = Math.min(window.innerWidth - margin * 2, 440);
    const collapsed = this.collapsedRound === round.key;
    // A phone keeps the board visible for the target choice: a few rows around the current one.
    const room = Math.max(1, Math.min(mobile ? 4 : Infinity, Math.floor((window.innerHeight - this.height - (mobile ? 200 : 260)) / rowH)));
    const current = Math.max(0, round.rows.findIndex(row => row.highlighted));
    const first = Math.max(0, Math.min(current - Math.floor(room / 2), round.rows.length - room));
    const rows = collapsed ? [] : round.rows.slice(first, first + room);
    const footer = !collapsed && (round.waiting || rows.length < round.rows.length) ? 22 : 0;
    const ratio = window.devicePixelRatio || 1, c = this.canvas.getContext("2d")!;
    c.font = "bold 15px Georgia";
    const split = round.header.indexOf(" — ");
    const header = c.measureText(round.header).width > width - 70 && split > 0
      ? [round.header.slice(0, split), round.header.slice(split + 3)] : [round.header];
    const top = 30 + header.length * 18;
    const height = top + rows.length * rowH + footer;
    Object.assign(this.canvas.style, {display:"block", left:`${margin}px`, top:`${this.height + 8}px`, width:`${width}px`, height:`${height}px`});
    if (this.canvas.width !== Math.round(width * ratio)) this.canvas.width = Math.round(width * ratio);
    if (this.canvas.height !== Math.round(height * ratio)) this.canvas.height = Math.round(height * ratio);
    c.setTransform(ratio,0,0,ratio,0,0); c.clearRect(0,0,width,height);
    c.fillStyle = "#142633"; c.strokeStyle = "#607b8a"; c.lineWidth = 1;
    c.beginPath(); c.roundRect(1,1,width-2,height-2,9); c.fill(); c.stroke();
    c.font = "bold 12px Arial"; c.fillStyle = "#bad6e7"; c.fillText("Conflict Round", 14, 18);
    c.font = "bold 15px Georgia"; c.fillStyle = "#f4eddb";
    header.forEach((line, i) => c.fillText(this.labels.fit(c, line, width - 70), 14, 38 + i * 18));
    rows.forEach((row, i) => {
      const y = top + i * rowH;
      c.fillStyle = row.highlighted ? "#2f4a3d" : i % 2 ? "#18303f" : "#1b3443"; c.fillRect(8, y, width - 16, rowH - 4);
      if (row.highlighted) { c.fillStyle = "#e3c06f"; c.fillRect(8, y, 4, rowH - 4); }
      c.font = "bold 13px Arial"; c.fillStyle = "#f4f1e8";
      c.fillText(this.labels.fit(c, `${row.order}. ${row.initiator} · ${row.source}`, width - 36), 20, y + 16);
      c.font = "13px Arial"; c.fillStyle = row.state === "choosing" ? "#f5cf72" : row.state === "named" ? "#bfe3c4" : "#a9bdca";
      c.fillText(this.labels.fit(c, row.target, width - 36), 20, y + 33);
    });
    if (footer) {
      c.font = "12px Arial"; c.fillStyle = "#d9c496";
      const more = rows.length < round.rows.length ? `Showing ${first + 1}–${first + rows.length} of ${round.rows.length}` : "";
      c.fillText(this.labels.fit(c, [more, round.waiting].filter(Boolean).join(" · "), width - 28), 14, height - 9);
    }
    const label = collapsed ? "Show the Conflict Round" : "Hide the Conflict Round";
    this.hits = [{x:width-56,y:0,w:56,h:44,label,run:()=>{this.collapsedRound=collapsed?"":round.key;this.draw();}}];
    c.font = "bold 12px Arial"; c.fillStyle = "#e7f1f6"; c.textAlign = "center"; c.fillText(collapsed ? "Show" : "Hide", width - 28, 26); c.textAlign = "left";
    for (const hit of this.hits) if (this.focusKey===hit.label) { c.strokeStyle="#f1cf79";c.strokeRect(hit.x+2,hit.y+2,hit.w-4,hit.h-4); }
    if (!updateBridge) return;
    const summary=document.createElement("p"); summary.setAttribute("role","status"); summary.setAttribute("aria-live","polite");
    summary.textContent=round.description; this.bridge.append(summary);
    for (const hit of this.hits) {
      const button=document.createElement("button"); button.textContent=hit.label; button.dataset.multiplayerKey=hit.label;
      button.onclick=hit.run; button.onfocus=()=>{this.focusKey=hit.label;this.draw(false);}; this.bridge.append(button);
      if(previousFocus===hit.label)button.focus();
    }
  }

  tutorialTarget(area: TutorialArea, fullTable: boolean) {
    if (!this.observation) return;
    const width = window.innerWidth, mobile = width < 900;
    if (area === "resources") return mobile
      ? {x:0,y:INITIATIVE_BOTTOM,w:width,h:40,label:"Your faction resources"}
      : {x:Math.floor(width*.24),y:0,w:Math.floor(width*.29),h:44,label:"Your faction resources"};
    if (area === "sharedInfluence" && (mobile || !fullTable)) {
      if (this.pinned || this.hovered) {
        const w=Math.min(width,920);
        return {x:(width-w)/2,y:this.height+36,w,h:30,label:"Shared influence"};
      }
      const area = barSocialLayout(width,Boolean(this.social)), w = width<600?78:112;
      return {x:(area.chat?.x??area.menu.x)-w,y:0,w,h:44,label:"Open Players for shared influence"};
    }
  }
  private initiativeDescription(o:SeatObservation){
    const own=playerResources(o).find(seat=>seat.seat==="player");
    return `Turn ${o.turn}, ${o.phase} phase. ${actingStatus(o)}. Initiative, first to last: ${(o.initiative??[]).map((id,i)=>`${i+1}. ${o.factions.find(f=>f.seatId===id)?.displayName??id}${id===o.activeSeat?' (active)':''}`).join(' → ')}. ${own?resourceDescription(own):""}${o.raceTeams?` Races, power against target: ${o.raceTeams.map(race=>`${race.race} ${race.power} of ${race.target}`).join(", ")}.`:""}${partnerOf(o)?` Your partner: ${o.factions.find(f=>f.seatId===partnerOf(o))?.displayName}.`:""} Expand for player details, conflicts and politics.`;}
  private addDetailsToggle(open:boolean,refocus=false){
    const b=document.createElement('button');b.textContent=open?'Close players and turn order':'Open players and turn order';b.dataset.multiplayerKey='hud-details';b.setAttribute?.('aria-expanded',String(open));
    b.onfocus=()=>{this.focusKey='hud-details';this.draw(false);};
    b.onclick=()=>{this.pinned=!open;this.hovered=false;this.draw();this.bridge.querySelector?.('button')?.focus();};this.bridge.append(b);if(refocus)b.focus();
  }
  private drawInitiativeBar(o:SeatObservation,open:boolean){
    const width=window.innerWidth,ratio=window.devicePixelRatio||1,c=this.bar.getContext('2d')!;
    const headerHeight = matchHeaderHeight(width);
    Object.assign(this.bar.style,{display:'block',width:`${width}px`,height:`${headerHeight}px`});
    if(this.bar.width!==Math.round(width*ratio))this.bar.width=Math.round(width*ratio);
    if(this.bar.height!==Math.round(headerHeight*ratio))this.bar.height=Math.round(headerHeight*ratio);
    c.setTransform(ratio,0,0,ratio,0,0);c.fillStyle='#101d27';c.fillRect(0,0,width,headerHeight);
    const social=this.social,area=barSocialLayout(width,Boolean(social)),labelWidth=width<600?0:76;
    const playersEnd=area.chat?.x??area.menu.x, playersX=playersEnd-(width<600?78:112);
    const phase=String(o.phase??"").replaceAll("-"," ");
    c.font="bold 14px Georgia";c.fillStyle="#f4e7c5";
    c.fillText(this.labels.fit(c,`Turn ${o.turn??"—"} · ${phase.charAt(0).toUpperCase()+phase.slice(1)}${width < 600 ? "" : " phase"}`,playersX-12),8,17);
    c.font="bold 14px sans-serif";c.fillStyle=o.pending?.youAreChooser?"#f5cf72":"#c6d8e3";
    c.fillText(this.labels.fit(c,actingStatus(o),width>=900 ? width*.24-20 : playersX-12),8,36);
    const own = o.factions.find(f => f.seatId === o.recipient);
    if (own) {
      const narrow = width < 900, y = narrow ? INITIATIVE_BOTTOM : 0;
      const x = narrow ? 0 : Math.floor(width*.24), w = narrow ? width : Math.floor(width*.29);
      const inset = narrow ? 42 : 6, cell = (w-inset)/4;
      if (narrow) {
        c.fillStyle="#162633"; c.fillRect(x,y,w,40);
        c.fillStyle="#52616a"; c.fillRect(x,y+39,w,1);
        c.fillStyle="#d9bd86"; c.font="bold 10px Arial"; c.fillText("YOU",10,y+23);
      }
      metricValues(own).forEach((value,i) => {
        const at = x+inset+i*cell;
        c.fillStyle="#384956"; c.fillRect(at,y+8,1,24);
        c.fillStyle="#b8cbd8"; c.font="11px Arial";
        c.fillText(this.labels.fit(c,metricLabels[i],cell-10),at+7,y+15);
        c.fillStyle=i===0 ? "#f2d79c" : "#f1f4f5"; c.font="bold 16px Arial";
        const number = String(value??"—");
        c.fillText(number,at+7,y+32);
        const race = i===2 ? raceOf(o,own.seatId) : undefined;
        const extra = i===0 && own.temporaryInfluence ? `+${own.temporaryInfluence} temp` : race ? `race ${raceTotal(race)}` : "";
        if (extra) {
          const suffix = at+10+c.measureText(number).width;
          c.font="10px Arial"; c.fillStyle="#d9c496";
          c.fillText(this.labels.fit(c,extra,at+cell-suffix-2),suffix,y+32);
        }
      });
    }
    if (width >= 900) {
      const conflicts=conflictPlaques(o);
      const current=conflicts.find(p=>p.highlighted)??conflicts[0];
      if(current) {
        const left=Math.floor(width*.53), room=playersX-left-12;
        c.font="bold 14px Georgia";c.fillStyle="#f4e7c5";c.fillText(this.labels.fit(c,current.text.split("\n")[0],room),left,17);
        c.font="13px sans-serif";c.fillStyle="#bfd1dc";c.fillText(this.labels.fit(c,current.tally,room),left,36);
      }
    }
    if((document.activeElement as HTMLElement|null)?.dataset.multiplayerKey==='hud-details'){c.fillStyle='#6a5427';c.fillRect(playersX,3,playersEnd-playersX-2,38);}
    c.font="bold 13px sans-serif";c.fillStyle="#dcebf4";c.fillText(`Players (${o.factions.length}) ${open?'▴':'▾'}`,playersX+4,27,playersEnd-playersX-7);
    c.setTransform(ratio,0,0,ratio,0,39*ratio);c.font='12px sans-serif';
    if(labelWidth)c.fillText("Initiative",8,25);
    const partner=partnerOf(o),order=(o.initiative?.length?o.initiative:o.factions.map(f=>f.seatId)),slot=(width-labelWidth)/Math.max(1,order.length),cards=new Map(o.cards.map(card=>[card.viewRef,card]));
    order.forEach((id,i)=>{
      const f=o.factions.find(f=>f.seatId===id),card=f?.ambassadorViewRef?cards.get(f.ambassadorViewRef):undefined,x=labelWidth+i*slot;
      const active = id === o.activeSeat;
      c.fillStyle=active?'#343a38':'#20313e';c.fillRect(x+1,5,Math.max(1,slot-2),34);
      if (active) { c.fillStyle="#d7b578"; c.fillRect(x+1,5,Math.max(1,slot-2),2); }
      if(social?.callSeats.has(id)){
        // In the call: a stripe under the seat, broken when muted, and an outline while speaking.
        const speaking=social.speakingSeats.has(id),muted=Boolean(social.mutedSeats.get(id)),w=Math.max(1,slot-2);
        c.fillStyle=speaking?'#9be28a':muted?'#b08a8a':'#7fd1ff';
        if(muted&&!speaking)for(let dash=0;dash<w;dash+=8)c.fillRect(x+1+dash,36,Math.min(4,w-dash),3);else c.fillRect(x+1,36,w,3);
        if(speaking){c.strokeStyle='#9be28a';c.lineWidth=2;c.strokeRect(x+2,6,Math.max(1,slot-4),32);c.lineWidth=1;}
      }
      c.fillStyle='#fff1bc';c.fillText(String(i+1),x+3,26);
      const icon=slot>=30?18:0,iconX=x+(i>=9?18:13);
      if(icon && !this.drawPortrait(c,card,iconX,13,icon)){c.fillStyle='#496071';c.beginPath();c.roundRect(iconX,13,icon,icon,Math.min(6,icon*.2));c.fill();}
      if(slot>=86){
        const offset=i>=9?40:34,limit=slot-offset-4,suffix=id===o.recipient?" (you)":id===partner?" (partner)":"";
        const name=(card?.name??f?.displayName??id)+suffix,short=(f?.displayName??id)+suffix;
        const label=c.measureText(name).width>limit && short.length<name.length ? short : name;
        c.fillStyle=active?'#f4dfae':'#f4f1e8';c.fillText(this.labels.fit(c,label,limit),x+offset,26);
      }
    });
    c.setTransform(ratio,0,0,ratio,0,0);
    this.barHits=[];
    if(social&&area.chat&&area.call){
      const phone=width<600,button=(rect:{x:number;w:number},label:string,fill:string,focused:boolean,run:()=>void)=>{
        c.fillStyle=fill;c.beginPath();c.roundRect(rect.x,5,rect.w,34,6);c.fill();
        if(focused){c.strokeStyle='#f6db82';c.lineWidth=2;c.strokeRect(rect.x+2,7,rect.w-4,30);c.lineWidth=1;}
        c.font='bold 13px sans-serif';c.fillStyle='#f4f1e8';c.textAlign='center';c.fillText(this.labels.fit(c,label,rect.w-6),rect.x+rect.w/2,27);c.textAlign='left';c.font='12px sans-serif';
        this.barHits.push({x:rect.x,w:rect.w,run});
      };
      button(area.chat,social.unread?(phone?`Chat ${social.unread}`:`Chat (${social.unread})`):'Chat',social.unread?'#285479':social.chatOpen?'#3d5c74':'#2d4557',social.focus==='chat',social.onChat);
      // Call: a telephone to join; once in the call, the microphone, slashed while it is off or unavailable.
      const callId=social.inCall?'mic':'join',callState={micMuted:social.micMuted,micBlocked:social.micBlocked,soundMuted:false};
      drawCallIcon(c,callId,area.call.x+area.call.w/2,22,callIconFill(callId,callState),social.inCall&&(social.micMuted||social.micBlocked));
      if(social.focus==='call'){c.strokeStyle='#f6db82';c.lineWidth=2;c.strokeRect(area.call.x+2,3,area.call.w-4,38);c.lineWidth=1;}
      this.barHits.push({x:area.call.x,w:area.call.w,run:social.onCall});
    }
    // A finished match keeps the button: it is the only way home after 'View final table' (leaveMatch goes straight home).
    this.menuButton.hidden=false;this.menuButton.textContent=o.status==='finished'?'Return home':'Game menu';
    this.menuButton.style.width=`${area.menu.w}px`;
    if(!this.menuButton.hidden){
      const {x,w}=area.menu;
      c.fillStyle='#263946';c.beginPath();c.roundRect(x+2,5,w-6,34,6);c.fill();
      if(document.activeElement===this.menuButton){c.strokeStyle='#f6db82';c.lineWidth=2;c.strokeRect(x+3,6,w-8,32);c.lineWidth=1;}
      c.fillStyle='#dcebf4';
      for(const y of [16,21,26]) c.fillRect(x+w/2-10,y,18,2);
    }
  }
}
