import {bindTouchTaps} from "./touch-tap";

export type CanvasFormField = {id:string;label:string;value?:string;kind:"number"|"text"|"choice"|"action"|"note";choices?:Array<{id:string;label:string}>;disabled?:boolean};
export type CanvasFormSpec = {title:string;subtitle?:string;fields:CanvasFormField[];actions:Array<{id:string;label:string;disabled?:boolean}>;onChange:(id:string,value:string)=>void;onAction:(id:string)=>void;onClose:()=>void};
type Rect={x:number;y:number;w:number;h:number};
export function canvasFormLayout(width:number,height:number,actionCount=2){
 const margin=width<500?8:20,w=Math.max(1,Math.min(720,width-margin*2)),h=Math.max(1,height-margin*2);
 const rows=width<520&&height>=320&&actionCount>2?2:1;
 const panel={x:(width-w)/2,y:margin,w,h},header=Math.min(110,Math.max(72,h*.2)),footer=rows===2?116:64;
 return {panel,body:{x:panel.x+16,y:panel.y+header,w:Math.max(1,w-32),h:Math.max(1,h-header-footer)},footer:{x:panel.x+16,y:panel.y+h-footer,w:Math.max(1,w-32),h:footer},actionRows:rows};
}
/** All visible dialog content is canvas; native controls are invisible editing and accessibility bridges. */
export class CanvasForm {
 private readonly canvas=document.createElement("canvas");
 private readonly bridge=document.createElement("section");
 private readonly previousFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
 private readonly hidden:string|null;
 private spec:CanvasFormSpec;
 private controls=new Map<string,HTMLInputElement|HTMLButtonElement>();
 private hits:Array<{id:string;rect:Rect}>=[];
 private scroll=0;
 private feedback="";
 private maxScroll=0;
 private closed=false;
 private touch:ReturnType<typeof bindTouchTaps>;
 constructor(private readonly background:HTMLElement,spec:CanvasFormSpec){
  this.spec=spec;this.hidden=background.getAttribute("aria-hidden");background.setAttribute("aria-hidden","true");
  Object.assign(this.canvas.style,{position:"fixed",inset:"0",zIndex:"40",touchAction:"none"});
  this.canvas.setAttribute("aria-hidden","true");
  Object.assign(this.bridge.style,{position:"fixed",inset:"0",zIndex:"41",pointerEvents:"none"});
  this.bridge.setAttribute("role","dialog");this.bridge.setAttribute("aria-modal","true");
  document.body.append(this.canvas,this.bridge);
  this.canvas.addEventListener("pointerdown",this.pointer);
  this.canvas.addEventListener("wheel",this.wheel,{passive:false});
  this.touch=bindTouchTaps(this.canvas,{enabled:()=>!this.closed,target:event=>this.hit(event),activate:event=>this.activate(this.hit(event)),pan:(_dx,dy)=>{this.scroll=Math.max(0,Math.min(this.maxScroll,this.scroll+dy));this.draw();}});
  window.addEventListener("resize",this.resize);window.visualViewport?.addEventListener("resize",this.resize);window.addEventListener("keydown",this.key,true);
  this.set(spec);
 }
 set(spec:CanvasFormSpec){
  if(this.closed)return;
  const focused=(document.activeElement as HTMLElement|null)?.dataset.formField;
  this.spec=spec;this.bridge.setAttribute("aria-label",spec.title);this.bridge.replaceChildren();this.controls.clear();
  for(const field of spec.fields){
   if(field.kind==="note"){
    const note=document.createElement("p");note.textContent=field.label;Object.assign(note.style,{position:"absolute",left:"-10000px"});this.bridge.append(note);continue;
   }
   const control=field.kind==="number"||field.kind==="text"?document.createElement("input"):document.createElement("button");
   control.dataset.formField=field.id;control.setAttribute("aria-label",field.label);control.disabled=Boolean(field.disabled);
   Object.assign(control.style,{position:"fixed",opacity:"0.01",color:"transparent",caretColor:"transparent",background:"transparent",border:"0",padding:"0 10px",boxSizing:"border-box",font:"16px Arial",pointerEvents:"none"});
   if(control instanceof HTMLInputElement){
    control.type="text";control.inputMode=field.kind==="number"?"numeric":"text";control.autocomplete="off";control.value=field.value??"";
    control.addEventListener("input",()=>{field.value=control.value;this.spec.onChange(field.id,control.value);this.draw();});
    control.addEventListener("select",this.draw);control.addEventListener("compositionupdate",this.draw);
   }else{
    control.textContent=this.fieldValue(field);control.addEventListener("click",()=>this.activate(field.id));
   }
   control.addEventListener("focus",()=>{this.reveal(field.id);this.draw();});control.addEventListener("blur",this.draw);
   this.controls.set(field.id,control);this.bridge.append(control);
  }
  for(const action of spec.actions){
   const button=document.createElement("button");button.dataset.formField=action.id;button.textContent=action.label;button.disabled=Boolean(action.disabled);
   Object.assign(button.style,{position:"fixed",left:"-10000px",width:"1px",height:"1px"});
   button.addEventListener("click",()=>this.activate(action.id));button.addEventListener("focus",this.draw);button.addEventListener("blur",this.draw);
   this.controls.set(action.id,button);this.bridge.append(button);
  }
  this.draw();const target=focused?this.controls.get(focused):undefined;(target??[...this.controls.values()].find(c=>!c.disabled))?.focus({preventScroll:true});
 }
 setActionDisabled(id:string,disabled:boolean){const action=this.spec.actions.find(a=>a.id===id);if(action)action.disabled=disabled;const control=this.controls.get(id);if(control)control.disabled=disabled;this.draw();}
 setFeedback(message:string){this.feedback=message;this.draw();}
 close(){
  if(this.closed)return;this.closed=true;this.touch.dispose();this.canvas.remove();this.bridge.remove();
  window.removeEventListener("resize",this.resize);window.visualViewport?.removeEventListener("resize",this.resize);window.removeEventListener("keydown",this.key,true);
  if(this.hidden===null)this.background.removeAttribute("aria-hidden");else this.background.setAttribute("aria-hidden",this.hidden);
  if(this.previousFocus?.isConnected)this.previousFocus.focus({preventScroll:true});
 }
 private fieldValue(field:CanvasFormField){return field.kind==="choice"?field.choices?.find(c=>c.id===field.value)?.label??field.value??"Choose":field.value??field.label;}
 private rows(width:number){let y=0;return this.spec.fields.map(field=>{const height=field.kind==="note"?Math.max(44,Math.ceil(field.label.length/Math.max(12,Math.floor(width/8)))*19+16):76;const row={field,y,height};y+=height;return row;});}
 private reveal(id:string){const layout=canvasFormLayout(window.visualViewport?.width??window.innerWidth,window.visualViewport?.height??window.innerHeight,this.spec.actions.length),row=this.rows(layout.body.w).find(r=>r.field.id===id);if(!row)return;if(row.height>layout.body.h){this.scroll=row.y+25;return;}if(row.y<this.scroll)this.scroll=row.y;else if(row.y+row.height>this.scroll+layout.body.h)this.scroll=row.y+row.height-layout.body.h;}
 private activate(id:string|null){
  if(!id||this.closed)return;const control=this.controls.get(id);if(control?.disabled)return;
  const field=this.spec.fields.find(f=>f.id===id);
  if(field?.kind==="number"||field?.kind==="text"){control?.focus();return;}
  if(field?.kind==="choice"){
   const choices=field.choices??[],index=choices.findIndex(c=>c.id===field.value);if(!choices.length)return;
   field.value=choices[(index+1)%choices.length].id;this.spec.onChange(id,field.value);this.draw();return;
  }
  this.spec.onAction(id);
 }
 private hit=(event:PointerEvent)=>{const bounds=this.canvas.getBoundingClientRect(),x=event.clientX-bounds.left,y=event.clientY-bounds.top;return this.hits.find(h=>x>=h.rect.x&&x<h.rect.x+h.rect.w&&y>=h.rect.y&&y<h.rect.y+h.rect.h)?.id??null;};
 private pointer=(event:PointerEvent)=>{if(event.pointerType==="touch")return;event.preventDefault();event.stopPropagation();this.activate(this.hit(event));};
 private wheel=(event:WheelEvent)=>{event.preventDefault();event.stopPropagation();this.scroll=Math.max(0,Math.min(this.maxScroll,this.scroll+event.deltaY));this.draw();};
 private key=(event:KeyboardEvent)=>{
  if(this.closed)return;event.stopImmediatePropagation();window.setTimeout(this.draw,0);if(event.isComposing)return;
  if(event.key==="Escape"){event.preventDefault();event.stopImmediatePropagation();this.spec.onClose();return;}
  if(event.key==="Tab"){
   event.preventDefault();event.stopImmediatePropagation();const controls=[...this.controls.values()].filter(c=>!c.disabled),index=controls.indexOf(document.activeElement as HTMLInputElement);
   controls[(index+(event.shiftKey?-1:1)+controls.length)%controls.length]?.focus({preventScroll:true});return;
  }
  if(event.key==="PageDown"||event.key==="PageUp"){event.preventDefault();event.stopImmediatePropagation();this.scroll=Math.max(0,Math.min(this.maxScroll,this.scroll+(event.key==="PageDown"?220:-220)));this.draw();}
 };
 private resize=()=>{const id=(document.activeElement as HTMLElement|null)?.dataset.formField;if(id)this.reveal(id);this.draw();};
 private draw=()=>{
  if(this.closed)return;const width=Math.round(window.visualViewport?.width??window.innerWidth),height=Math.round(window.visualViewport?.height??window.innerHeight),dpr=window.devicePixelRatio||1;
  this.canvas.width=Math.ceil(width*dpr);this.canvas.height=Math.ceil(height*dpr);this.canvas.style.width=`${width}px`;this.canvas.style.height=`${height}px`;
  const ctx=this.canvas.getContext("2d")!;ctx.scale(dpr,dpr);const {panel,body,footer,actionRows}=canvasFormLayout(width,height,this.spec.actions.length);this.hits=[];
  ctx.fillStyle="#000c";ctx.fillRect(0,0,width,height);ctx.fillStyle="#102b32";ctx.fillRect(panel.x,panel.y,panel.w,panel.h);ctx.strokeStyle="#cfb673";ctx.strokeRect(panel.x,panel.y,panel.w,panel.h);
  const text=(value:string,x:number,y:number,w:number,lineHeight=19)=>{let line="";for(const word of value.split(/\s+/)){if(line&&ctx.measureText(line+" "+word).width>w){ctx.fillText(line,x,y);y+=lineHeight;line=word;}else line+=(line?" ":"")+word;}ctx.fillText(line,x,y);return y;};
  ctx.font="bold 22px Georgia";ctx.fillStyle="#f4e7c5";text(this.spec.title,panel.x+16,panel.y+29,panel.w-32,25);
  ctx.font="14px Arial";ctx.fillStyle="#c8d2c4";text(this.feedback||this.spec.subtitle||"",panel.x+16,panel.y+58,panel.w-32,18);
  const rows=this.rows(body.w);this.maxScroll=Math.max(0,(rows.at(-1)?.y??0)+(rows.at(-1)?.height??0)-body.h);this.scroll=Math.min(this.scroll,this.maxScroll);
  for(const control of this.controls.values())if(control instanceof HTMLInputElement){control.style.left="-10000px";control.style.pointerEvents="none";}
  ctx.save();ctx.beginPath();ctx.rect(body.x,body.y,body.w,body.h);ctx.clip();
  for(const {field,y,height:rowH} of rows){
   const top=body.y+y-this.scroll;if(top+rowH<body.y||top>body.y+body.h)continue;
   ctx.font="14px Arial";ctx.fillStyle="#d5ded5";
   if(field.kind==="note"){text(field.label,body.x,top+18,body.w);continue;}
   text(field.label,body.x,top+16,body.w);const rect={x:body.x,y:top+25,w:body.w,h:40};ctx.fillStyle=field.disabled?"#344044":"#1b3836";ctx.fillRect(rect.x,rect.y,rect.w,rect.h);ctx.strokeStyle=document.activeElement===this.controls.get(field.id)?"#ffe3a3":"#74918a";ctx.strokeRect(rect.x,rect.y,rect.w,rect.h);
   ctx.font="16px Arial";ctx.fillStyle="#f7f3ea";ctx.save();ctx.beginPath();ctx.rect(rect.x+8,rect.y+1,rect.w-16,rect.h-2);ctx.clip();const value=this.fieldValue(field),control=this.controls.get(field.id),focused=control instanceof HTMLInputElement&&document.activeElement===control;
   const start=focused?control.selectionStart??value.length:0,end=focused?control.selectionEnd??start:0,prefix=ctx.measureText(value.slice(0,start)).width,offset=focused?Math.max(0,prefix-(rect.w-30)):0;
   if(focused&&end>start){ctx.fillStyle="#6b7258";ctx.fillRect(rect.x+10+prefix-offset,rect.y+8,ctx.measureText(value.slice(start,end)).width,25);ctx.fillStyle="#f7f3ea";}
   ctx.fillText(value,rect.x+10-offset,rect.y+26);
   if(focused){ctx.fillStyle="#ffe3a3";ctx.fillRect(rect.x+10+prefix-offset,rect.y+8,1.5,25);}
   ctx.restore();
   if(rect.y>=body.y&&rect.y+rect.h<=body.y+body.h){this.hits.push({id:field.id,rect});const control=this.controls.get(field.id);if(control instanceof HTMLInputElement){Object.assign(control.style,{left:`${rect.x}px`,top:`${rect.y}px`,width:`${rect.w}px`,height:`${rect.h}px`,pointerEvents:"auto"});}}
  }
  ctx.restore();
  const actions=this.spec.actions,columns=Math.max(1,Math.ceil(actions.length/actionRows)),w=(footer.w-(columns-1)*8)/columns;
  for(let i=0;i<actions.length;i++){const action=actions[i],rect={x:footer.x+(i%columns)*(w+8),y:footer.y+10+Math.floor(i/columns)*52,w,h:44};ctx.fillStyle=action.disabled?"#34494c":"#3d5c49";ctx.fillRect(rect.x,rect.y,rect.w,rect.h);ctx.font="bold 14px Arial";ctx.fillStyle="#f7f3ea";text(action.label,rect.x+8,rect.y+19,rect.w-16,16);if(document.activeElement===this.controls.get(action.id)){ctx.strokeStyle="#f4e7c5";ctx.strokeRect(rect.x+2,rect.y+2,rect.w-4,rect.h-4);}this.hits.push({id:action.id,rect});}
  if(this.maxScroll){ctx.fillStyle="#e3c78d";ctx.font="12px Arial";ctx.fillText("Scroll / Page Up / Page Down",body.x,footer.y+4);}
 };
}
