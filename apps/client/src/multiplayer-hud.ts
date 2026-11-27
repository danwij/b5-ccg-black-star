import { CanvasLabelCache } from "./canvas-label-cache";
import { callIconFill, drawCallIcon } from "./call-icons";
import { paintAmbassadorFace } from './ambassador-crop';
import { conflictContributors } from './multiplayer-model';
import type { SeatObservation } from '@b5/rules-api';
import type { OwnerCardFace } from '@b5/card-catalog/face';
import { matchCardFace } from './public-card-face';
import { cardImageUrl } from './card-assets';
import { conflictPlaques } from './conflict-briefing';
import { factionPolitics, tensionTableView } from './politics-model';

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

/** Where the chat and call buttons sit at the right end of the bar, and where the seat slots must stop. */
export function barSocialLayout(width: number, social: boolean): { labelWidth: number; chat: { x: number; w: number } | null; call: { x: number; w: number } | null; slotsEnd: number } {
  const phone = width < 600, toggle = 36;
  if (!social) return { labelWidth: phone ? 42 : 76, chat: null, call: null, slotsEnd: width - toggle };
  // The call control is a round icon, the same one the chat panel uses, so it needs only a touch-sized slot.
  const chatW = phone ? 60 : 88, callW = 44, gap = 4;
  const callX = width - toggle - gap - callW, chatX = callX - gap - chatW;
  // On a phone the seats need the room more than the "Order" caption does.
  return { labelWidth: phone ? 0 : 76, chat: { x: chatX, w: chatW }, call: { x: callX, w: callW }, slotsEnd: chatX - gap };
}

/** Shared canvas chrome: only recipient-authorized observations reach this layer. */
export class MultiplayerHud {
  private bar=document.createElement('canvas');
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
  private politicsOpen=false;private politicsPage=0;
  private viewed?:string;private follow=true;private paused=false;private expanded=false;private orderDetails=false;private page=0;
  constructor(private catalog:readonly OwnerCardFace[],private select:(seat:string)=>void,private toggle:()=>void,private inspect:(ref:string)=>void){
    Object.assign(this.bar.style,{position:'absolute',top:'0',left:'0',zIndex:'7',display:'none',touchAction:'manipulation',cursor:'pointer'});
    Object.assign(this.canvas.style,{position:'absolute',top:'44px',left:'0',zIndex:'6',display:'none',touchAction:'manipulation'});
    Object.assign(this.bridge.style,{position:'absolute',width:'1px',height:'1px',overflow:'hidden',clipPath:'inset(50%)'});
    document.body.append(this.bar,this.canvas,this.bridge);
    document.fonts?.addEventListener?.('loadingdone',()=>this.labels.clear());
    document.fonts?.addEventListener?.('loadingerror',()=>this.labels.clear());
    const barButton=(e:PointerEvent)=>{const x=e.clientX-this.bar.getBoundingClientRect().left;return this.barHits.find(h=>x>=h.x&&x<h.x+h.w);};
    this.bar.addEventListener('pointerdown',e=>{const button=barButton(e);if(button){e.preventDefault();button.run();return;}this.pinned=!this.pinned;this.hovered=false;this.draw();});
    // Hovering the seats opens the details; hovering the chat and call buttons does not.
    this.bar.addEventListener('pointermove',e=>{if(e.pointerType!=='mouse')return;const over=!barButton(e);if(over!==this.hovered){this.hovered=over;this.draw();}});
    this.bar.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&e.relatedTarget!==this.canvas){this.hovered=false;this.draw();}});
    this.canvas.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&e.relatedTarget!==this.bar){this.hovered=false;this.draw();}});
    window.addEventListener('keydown',e=>{if(e.key==='Escape'&&this.observation&&(this.pinned||this.hovered)){e.preventDefault();e.stopImmediatePropagation();this.pinned=false;this.hovered=false;this.draw();this.bridge.querySelector('button')?.focus();}},true);
    this.canvas.addEventListener('pointerdown',e=>{const r=this.canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;this.hits.find(h=>x>=h.x&&x<h.x+h.w&&y>=h.y&&y<h.y+h.h)?.run();});
    window.addEventListener('resize',()=>this.draw());
  }
  hide(){this.observation=null;this.pinned=false;this.hovered=false;this.reserve(0);if(this.bar)this.bar.style.display='none';this.canvas.style.display='none';this.bridge.hidden=true;}
  show(o:SeatObservation,viewed:string|undefined,follow:boolean,paused:boolean){this.observation=o;this.viewed=viewed;this.follow=follow;this.paused=paused;this.draw();}
  /** Chat and call state for the bar. Pass `redraw=false` when `show` follows immediately. */
  setSocial(social:HudSocial|null,redraw=true){this.social=social;if(redraw&&this.observation)this.draw(false);}
  /** Close the details so they do not sit under the chat panel. */
  collapse(){if(!this.pinned&&!this.hovered)return;this.pinned=false;this.hovered=false;this.draw();}
  private draw(updateBridge=true){
    const o=this.observation;if(!o)return;
    const previousFocus=(document.activeElement as HTMLElement|null)?.dataset.multiplayerKey;
    const details=Boolean(this.pinned||this.hovered);
    this.drawInitiativeBar(o,details);
    this.reserve(44);
    if(!details){
      this.canvas.style.display='none';
      if(updateBridge){this.bridge.hidden=false;this.bridge.replaceChildren();this.addDetailsToggle(false,previousFocus==='hud-details');const summary=document.createElement('p');summary.textContent=this.initiativeDescription(o);this.bridge.append(summary);}
      return;
    }
    const width=window.innerWidth,largePhone=width<600&&o.factions.length>5;
    const rosterSize=largePhone?4:o.factions.length,pages=Math.ceil(o.factions.length/rosterSize);this.rosterPage=(this.rosterPage||0)%pages;
    const roster=o.factions.slice(this.rosterPage*rosterSize,(this.rosterPage+1)*rosterSize);
    const cols=width<600?2:Math.min(5,o.factions.length),rows=Math.ceil(rosterSize/cols),rosterBottom=48+rows*72,top=rosterBottom+(largePhone?44:width<600?18*Math.ceil(o.factions.length/2)+8:0);
    const politics=factionPolitics(o);if(!politics.length)this.politicsOpen=false;
    const politicsPages=Math.max(1,Math.ceil(politics.length/2));
    this.politicsPage=(this.politicsPage||0)%politicsPages;
    const politicsColumns=width>=900?2:1;
    const politicsHeight=this.politicsOpen?48+Math.ceil(Math.min(2,politics.length)/politicsColumns)*96:0;
    const conflicts=o.conflicts??[],active=conflicts.filter(c=>c.status!=='canceled'&&c.status!=='resolved');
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
    text(`${o.factions.length} players · ${o.factions.filter(f=>!f.eliminated).length} active`,8,19,width/2);
    button(`Follow: ${this.follow?'On':'Off'}${this.follow&&this.paused?' · paused':''}`,Math.max(160,width-220),0,Math.min(220,width-160),44,this.toggle);
    const cards=new Map(o.cards.map(card=>[card.viewRef,card]));
    const portrait=(seat:string,x:number,y:number)=>{
      const f=o.factions.find(f=>f.seatId===seat),card=f?.ambassadorViewRef?cards.get(f.ambassadorViewRef):undefined;
      const face=card&&!card.hidden?matchCardFace(card,this.catalog):undefined,url=face?cardImageUrl(face):null;
      if(url){let img=this.images.get(url);if(!img){img=new Image();img.onload=()=>this.draw();img.src=url;this.images.set(url,img);}if(img.complete&&img.naturalWidth){paintAmbassadorFace(c,img,face?.imageFile,x,y,32);return;}}
      c.fillStyle='#496071';c.beginPath();c.roundRect(x,y,32,32,6);c.fill();text(f?.displayName.slice(0,2)??'?',x+3,y+21,28);
    };
    roster.forEach((f,i)=>{const w=width/cols,x=i%cols*w,y=44+Math.floor(i/cols)*72;portrait(f.seatId,x+5,y+5);const amb=f.ambassadorViewRef?cards.get(f.ambassadorViewRef):undefined;
      text(`${(o.initiative??[]).indexOf(f.seatId)+1}. ${f.seatId===o.activeSeat?'▶ ':''}${f.seatId===this.viewed?'Viewing · ':''}${f.displayName}${f.seatId===o.recipient?' (you)':''}`,x+42,y+17,w-46);
      text(`${amb?.name??f.race}`,x+42,y+37,w-46);
      const voice=!this.social?.callSeats.has(f.seatId)?'':this.social.speakingSeats.has(f.seatId)?' · Speaking':this.social.mutedSeats.get(f.seatId)?' · In call, muted':' · In call';
      c.font='12px sans-serif';text(`${f.availableInfluence}/${f.influenceRating} inf · ${f.power} power · Unrest ${f.unrest??'—'}${voice}`,x+5,y+57,w-10);c.font='14px sans-serif';
      this.hits.push({x,y,w,h:72,label:`View ${f.displayName}, ${amb?.name??f.race}`,run:()=>{if(f.seatId!==o.recipient)this.select(f.seatId);}});
    });
    const names=(o.initiative??[]).map((id,i)=>`${i+1} ${o.factions.find(f=>f.seatId===id)?.displayName??id}${o.activeSeat===id?' *':''}`).join(' → ');
    if(largePhone){
      button(`Players ${this.rosterPage*rosterSize+1}–${Math.min(o.factions.length,(this.rosterPage+1)*rosterSize)} of ${o.factions.length} · Next`,8,rosterBottom,width/2-12,40,()=>{this.rosterPage=(this.rosterPage+1)%pages;this.draw();});
      text(`Active: #${Math.max(0,(o.initiative??[]).indexOf(o.activeSeat!))+1} of ${o.factions.length}`,width/2+4,rosterBottom+16,width/2-12);
      text('Order details ↓',width/2+4,rosterBottom+34,width/2-12);
    }else if(width<600){
      text('Order: first → last · Why this order?',8,rosterBottom+10,width-16);
      (o.initiative??[]).forEach((id,i)=>text(`${i+1}. ${o.factions.find(f=>f.seatId===id)?.displayName??id}${id===o.activeSeat?' *':''}`,8+(i%2)*width/2,rosterBottom+28+Math.floor(i/2)*18,width/2-16));
    }else {
      text(`First → Last: ${names||'Determining initiative'}`,8,top+10,width-210);
      button('Order details',width-196,rosterBottom-4,188,24,()=>{this.orderDetails=!this.orderDetails;if(this.orderDetails){this.expanded=false;this.politicsOpen=false;}this.draw();});
    }
    this.hits.push({x:largePhone?width/2:0,y:rosterBottom-4,w:largePhone?width/2:width,h:width<600?top-rosterBottom+20:20,label:'Why this initiative order?',run:()=>{this.orderDetails=!this.orderDetails;if(this.orderDetails){this.expanded=false;this.politicsOpen=false;}this.draw();}});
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
    button(`Conflicts: ${active.length} · ${this.expanded?'Collapse':'Expand'}`,8,top+16,Math.min(250,splitControls?width/2-16:width-16),44,()=>{this.expanded=!this.expanded;if(this.expanded){this.orderDetails=false;this.politicsOpen=false;}this.page=0;this.draw();});
    if(politics.length&&!this.orderDetails&&!this.expanded){
      const label=this.politicsOpen?'Close politics':o.civilWarRaces?.length?'Politics · Civil war':'Faction politics';
      button(label,width<600?width/2:270,top+16,Math.min(240,width<600?width/2-8:width-278),44,()=>{this.politicsOpen=!this.politicsOpen;this.draw();});
    }
    if(this.politicsOpen){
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
    const plaques=conflictPlaques(o);
    shown.forEach((conflict,i)=>{const y=top+68+orderHeight+i*94,ref=conflict.tokenCard?.viewRef??conflict.cardViewRef,plaque=plaques.find(p=>p.id===conflict.id);
      text(`${plaque?.text.split("\n")[0]??(conflict.faceDown?"Face-down conflict":conflict.name??conflict.type)} - by ${o.factions.find(f=>f.seatId===conflict.initiatorSeat)?.displayName??conflict.initiatorSeat}`,8,y+15,width-20);
      const standing=conflict.briefing?.standing;
      text(!standing||standing.concealed?'Strength concealed':standing.sides?Object.entries(standing.sides).map(([id,n])=>`${o.factions.find(f=>f.seatId===id)?.displayName??id}: ${n}`).join(' · '):`Support ${standing.support??0} · Oppose ${standing.opposition??0}`,8,y+33,width-20);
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
    const politicalSummary=document.createElement('p');politicalSummary.textContent=tensionTableView(o).description;this.bridge.append(politicalSummary);
    for(const h of this.hits){const b=document.createElement('button');b.textContent=h.label;b.dataset.multiplayerKey=key(h);b.onfocus=()=>{this.focusKey=key(h);this.draw(false);};b.onclick=h.run;this.bridge.append(b);if(previousFocus===key(h))b.focus();}
  }
  private initiativeDescription(o:SeatObservation){return `Initiative, first to last: ${(o.initiative??[]).map((id,i)=>`${i+1}. ${o.factions.find(f=>f.seatId===id)?.displayName??id}${id===o.activeSeat?' (active)':''}`).join(' → ')}. Expand for player details, conflicts and politics.`;}
  private addDetailsToggle(open:boolean,refocus=false){
    const b=document.createElement('button');b.textContent=open?'Collapse turn order details':'Expand turn order details';b.dataset.multiplayerKey='hud-details';b.setAttribute?.('aria-expanded',String(open));
    b.onfocus=()=>{this.focusKey='hud-details';this.draw(false);};
    b.onclick=()=>{this.pinned=!open;this.hovered=false;this.draw();this.bridge.querySelector?.('button')?.focus();};this.bridge.append(b);if(refocus)b.focus();
  }
  private drawInitiativeBar(o:SeatObservation,open:boolean){
    const width=window.innerWidth,ratio=window.devicePixelRatio||1,c=this.bar.getContext('2d')!;
    Object.assign(this.bar.style,{display:'block',width:`${width}px`,height:'44px'});
    if(this.bar.width!==Math.round(width*ratio))this.bar.width=Math.round(width*ratio);
    if(this.bar.height!==Math.round(44*ratio))this.bar.height=Math.round(44*ratio);
    c.setTransform(ratio,0,0,ratio,0,0);c.fillStyle='#101d27';c.fillRect(0,0,width,44);c.font='12px sans-serif';c.fillStyle='#e8edf1';
    const social=this.social,area=barSocialLayout(width,Boolean(social)),labelWidth=area.labelWidth;if(labelWidth)c.fillText(width<600?'Order':'Turn order',6,26);
    const order=(o.initiative?.length?o.initiative:o.factions.map(f=>f.seatId)),slot=(area.slotsEnd-labelWidth)/Math.max(1,order.length),cards=new Map(o.cards.map(card=>[card.viewRef,card]));
    order.forEach((id,i)=>{
      const f=o.factions.find(f=>f.seatId===id),card=f?.ambassadorViewRef?cards.get(f.ambassadorViewRef):undefined,x=labelWidth+i*slot;
      c.fillStyle=id===o.activeSeat?'#6a5427':'#20313e';c.fillRect(x+1,5,Math.max(1,slot-2),34);
      if(social?.callSeats.has(id)){
        // In the call: a stripe under the seat, broken when muted, and an outline while speaking.
        const speaking=social.speakingSeats.has(id),muted=Boolean(social.mutedSeats.get(id)),w=Math.max(1,slot-2);
        c.fillStyle=speaking?'#9be28a':muted?'#b08a8a':'#7fd1ff';
        if(muted&&!speaking)for(let dash=0;dash<w;dash+=8)c.fillRect(x+1+dash,36,Math.min(4,w-dash),3);else c.fillRect(x+1,36,w,3);
        if(speaking){c.strokeStyle='#9be28a';c.lineWidth=2;c.strokeRect(x+2,6,Math.max(1,slot-4),32);c.lineWidth=1;}
      }
      c.fillStyle='#fff1bc';c.fillText(String(i+1),x+3,26);
      const icon=slot>=30?18:0,iconX=x+(i>=9?18:13),face=card&&!card.hidden?matchCardFace(card,this.catalog):undefined,url=face?cardImageUrl(face):null;
      if(icon){c.fillStyle='#496071';c.beginPath();c.roundRect(iconX,13,icon,icon,Math.min(6,icon*.2));c.fill();if(url){let img=this.images.get(url);if(!img){img=new Image();img.onload=()=>this.draw();img.src=url;this.images.set(url,img);}if(img.complete&&img.naturalWidth)paintAmbassadorFace(c,img,face?.imageFile,iconX,13,icon);}}
      if(slot>=86){const name=card?.name??f?.displayName??id,offset=i>=9?40:34,limit=slot-offset-4;c.fillStyle='#f4f1e8';c.fillText(this.labels.fit(c,name,limit),x+offset,26);}
    });
    this.barHits=[];
    if(social&&area.chat&&area.call){
      const phone=width<600,button=(rect:{x:number;w:number},label:string,fill:string,focused:boolean,run:()=>void)=>{
        c.fillStyle=fill;c.beginPath();c.roundRect(rect.x,5,rect.w,34,6);c.fill();
        if(focused){c.strokeStyle='#f6db82';c.lineWidth=2;c.strokeRect(rect.x+2,7,rect.w-4,30);c.lineWidth=1;}
        c.font='bold 13px sans-serif';c.fillStyle='#f4f1e8';c.textAlign='center';c.fillText(this.labels.fit(c,label,rect.w-6),rect.x+rect.w/2,27);c.textAlign='left';c.font='12px sans-serif';
        this.barHits.push({x:rect.x,w:rect.w,run});
      };
      button(area.chat,social.unread?(phone?`Chat ${social.unread}`:`Chat (${social.unread})`):'Chat',social.unread?'#6a5427':social.chatOpen?'#3d5c74':'#2d4557',social.focus==='chat',social.onChat);
      // Call: a telephone to join; once in the call, the microphone, slashed while it is off or unavailable.
      const callId=social.inCall?'mic':'join',callState={micMuted:social.micMuted,micBlocked:social.micBlocked,soundMuted:false};
      drawCallIcon(c,callId,area.call.x+area.call.w/2,22,callIconFill(callId,callState),social.inCall&&(social.micMuted||social.micBlocked));
      if(social.focus==='call'){c.strokeStyle='#f6db82';c.lineWidth=2;c.strokeRect(area.call.x+2,3,area.call.w-4,38);c.lineWidth=1;}
      this.barHits.push({x:area.call.x,w:area.call.w,run:social.onCall});
    }
    if(this.focusKey==='hud-details'){c.fillStyle='#6a5427';c.fillRect(width-34,3,32,38);}
    c.fillStyle='#e8edf1';c.fillText(open?'▴':'▾',width-23,26);
  }
}
