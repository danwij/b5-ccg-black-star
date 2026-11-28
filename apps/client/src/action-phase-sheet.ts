import type { OwnerCardFace } from "@b5/card-catalog/face";
import { ambassadorCrop } from "./ambassador-crop";
import { cardImageUrl } from "./card-assets";
import { wrapChatText } from "./table-chat-layout";
import { ACTION_MENU, fitActionPhaseBoard, type PromptRect, type TurnActionPrompt } from "./turn-action-prompt";

type Entry = TurnActionPrompt["actions"][number];
export interface SheetControl extends PromptRect {
  id: string; label: string; entry?: Entry;
}
export function actionSheetLayout(prompt: TurnActionPrompt, board: PromptRect, compact: boolean, center: number, requestedPage: number) {
  const width = Math.min(compact ? 398 : 564, board.w - 16);
  const short = board.h < 300;
  const header = short ? 74 : compact ? 108 : 134;
  const entries = prompt.actions.filter(a => a.id !== ACTION_MENU);
  const gallery = !compact && !prompt.actionPhase?.group && width >= 470;
  const columns = gallery ? Math.max(1,Math.min(entries.length,3)) : 1;
  const margin = compact ? 14 : 20, gap = gallery ? 10 : 0;
  const cellWidth = (width - margin*2 - gap*(columns-1))/columns;
  const rows: Entry[][] = [];
  for (let i=0;i<entries.length;i+=columns) rows.push(entries.slice(i,i+columns));
  const rowHeights = rows.map(row => {
    if (gallery) return 164;
    const lineWidth = Math.max(70,cellWidth - (row[0].artRef ? 82 : 20) - 22);
    const lines = (text:string, average:number) => wrapChatText(s=>s.length*average,text,lineWidth).length;
    return Math.max(short ? 44 : 62, 12 + 19*lines(row[0].label,8.4) + (row[0].detail ? 16*lines(row[0].detail,6.8) : 0));
  });
  const contentTop=header+10, footer=54;
  const room = Math.max(0,board.h-contentTop-footer-18);
  const paging = rowHeights.reduce((a,b)=>a+b+gap,0)>room && rows.length>1;
  const pages: number[][] = [[]];
  let taken=0;
  rowHeights.forEach((height,i)=>{
    if (pages.at(-1)!.length && taken+height>room-(paging?40:0)) {pages.push([]);taken=0;}
    pages.at(-1)!.push(i);taken+=height+gap;
  });
  const page = Math.max(0,Math.min(requestedPage,pages.length-1));
  const controls: SheetControl[] = [];
  let y=contentTop;
  for(const i of pages[page]) {
    rows[i].forEach((entry,col)=>controls.push({id:"legal:"+entry.id,label:[entry.label,entry.detail].filter(Boolean).join(". "),
      entry,x:margin+col*(cellWidth+gap),y,w:cellWidth,h:rowHeights[i]}));
    y+=rowHeights[i]+gap;
  }
  if (!entries.length) y+=36;
  if(pages.length>1) {
    if(page>0) controls.push({id:"turn-prompt:previous",label:"Previous actions",x:margin,y,w:72,h:40});
    if(page+1<pages.length) controls.push({id:"turn-prompt:next",label:"More actions",x:width-margin-72,y,w:72,h:40});
    y+=40;
  }
  const height=y+footer+4;
  controls.push({id:"turn-prompt:hide",label:"Hide action menu",x:width-46,y:2,w:44,h:44});
  if(prompt.actionPhase?.group) controls.push({id:"legal:"+ACTION_MENU,label:"All actions",x:margin,y:y+5,w:117,h:44});
  if(prompt.commit) controls.push({id:"legal:"+prompt.commit.id,label:prompt.commit.label,x:width-margin-130,y:y+5,w:130,h:44});
  const area=fitActionPhaseBoard(board,height);
  const x=Math.max(board.x+4,Math.min(center-width/2,board.x+board.w-width-4));
  return {rect:{x,y:area.y+Math.max(0,compact?area.h-height-8:(area.h-height)/2),w:width,h:height},controls,
    page,pages:pages.length,header,gallery,margin,footerY:y};
}
type Layout = ReturnType<typeof actionSheetLayout>;
const assets = new Map<string,Promise<HTMLImageElement>>();
function loadArt(face:OwnerCardFace) {
  const url=cardImageUrl(face);
  if (!url) return;
  let cached=assets.get(url);
  if (!cached) {
    cached=new Promise<HTMLImageElement>((resolve,reject)=>{
      const image=new Image(); image.onload=()=>resolve(image);
      image.onerror=()=>{assets.delete(url);reject(new Error("Card artwork unavailable"));}; image.src=url;
    });
    if(assets.size>=40) assets.delete(assets.keys().next().value!);
    assets.set(url,cached);
  }
  return cached;
}

/** Draw from the same authorized artwork as the table. Both canvas engines use these pixels and hit rectangles. */
export function actionSheetImage(layout:Layout,prompt:TurnActionPrompt,faceFor:(id:string)=>OwnerCardFace|undefined,
  display:(canvas:HTMLCanvasElement)=>void) {
  let active=true;
  if(typeof document==="undefined") return ()=>{};
  const canvas=document.createElement("canvas"), ratio=Math.min(2,window.devicePixelRatio||1);
  const {w,h}=layout.rect;
  canvas.width=Math.ceil(w*ratio);canvas.height=Math.ceil(h*ratio);
  const c=canvas.getContext("2d");
  if(!c) return ()=>{};
  const info=prompt.actionPhase!;
  const images=new Map<string,{image:HTMLImageElement;face:OwnerCardFace}>();
  function paint() {
    if(!active||!c)return;
    c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);c.save();
    c.beginPath();c.roundRect(1,1,w-2,h-2,10);c.clip();
    const navy="#101e2b",gold="#dcc18b",ivory="#f7f2e5",muted="#b3c3cf";
    c.fillStyle=navy;c.fillRect(0,0,w,h);
    function art(ref:string|undefined,x:number,y:number,width:number,height:number,portrait=false) {
      const asset=ref && images.get(ref);
      if(!asset||!c)return;
      const {image,face}=asset;
      const crop=ambassadorCrop(image.naturalWidth,image.naturalHeight,face.imageFile);
      const scale=Math.max(width/image.naturalWidth,height/image.naturalHeight);
      const sw=width/scale,sh=height/scale;
      const sy=Math.max(0,Math.min(image.naturalHeight-sh,(portrait?crop.y+crop.size*.48:image.naturalHeight*.46)-sh/2));
      c.drawImage(image,(image.naturalWidth-sw)/2,sy,sw,sh,x,y,width,height);
    }
    function text(value:string,x:number,y:number,font:string,color:string,max:number) {
      c!.font=font;c!.fillStyle=color;c!.fillText(value,x,y,max);
    }
    function rule(x:number,y:number,width:number,color:string) {c!.fillStyle=color;c!.fillRect(x,y,width,1);}
    const pad=layout.margin+4, head=layout.header;
    const banner=c.createLinearGradient(0,0,w,head);banner.addColorStop(0,"#193144");banner.addColorStop(1,"#243849");
    c.fillStyle=banner;c.fillRect(0,0,w,head);
    art(info.portrait,w*.44,0,w*.56,head,true);
    const veil=c.createLinearGradient(w*.34,0,w,0);
    veil.addColorStop(0,"#172b3b");veil.addColorStop(.30,"rgba(23,43,59,.96)");veil.addColorStop(.64,"rgba(16,31,44,.18)");veil.addColorStop(1,"rgba(12,24,36,.30)");
    c.fillStyle=veil;c.fillRect(0,0,w,head);
    text(info.player.toUpperCase()+"   /   TURN "+info.turn,pad,head<80?19:29,"bold 11px Arial",gold,w*.62);
    text(prompt.label??"Action phase",pad,head<80?44:head*.59,(head<80?"26":"34")+"px Georgia",ivory,w*.67);
    if(info.influence!==undefined) {
      const cy=head-18;c.fillStyle="#8cd6d9";c.beginPath();c.moveTo(pad,cy-4);c.lineTo(pad+4,cy-10);c.lineTo(pad+8,cy-4);c.lineTo(pad+4,cy+2);c.closePath();c.fill();
      text(info.influence+" influence available",pad+15,cy,"13px Arial","#d5e2e6",w*.60);
    }
    rule(0,head-1,w,"#a68a56");
    for(const b of layout.controls) {
      const a=b.entry;
      if(!a)continue;
      const ref=a.artRef??(a.id===ACTION_MENU+"influence"?info.portrait:undefined);
      if(layout.gallery) {
        c.save();c.beginPath();c.roundRect(b.x,b.y+3,b.w,b.h-6,5);c.clip();
        c.fillStyle="#21394a";c.fillRect(b.x,b.y,b.w,b.h);
        art(ref,b.x,b.y,b.w,b.h*.74,true);
        const shade=c.createLinearGradient(0,b.y+b.h*.25,0,b.y+b.h);
        shade.addColorStop(0,"rgba(16,30,43,0)");shade.addColorStop(.6,"#132735");shade.addColorStop(1,"#132735");
        c.fillStyle=shade;c.fillRect(b.x,b.y,b.w,b.h);
        text(a.label,b.x+11,b.y+b.h-48,"18px Georgia",ivory,b.w-20);
        c.font="12px Arial";c.fillStyle=muted;
        const lines=wrapChatText(s=>c.measureText(s).width,a.detail??"",b.w-21);
        lines.slice(0,2).forEach((s,i)=>c.fillText(i===1&&lines.length>2?s.replace(/.{1,2}$/,"…"):s,b.x+11,b.y+b.h-29+i*15));
        c.restore();c.strokeStyle="#40505a";c.lineWidth=1;c.beginPath();c.roundRect(b.x+.5,b.y+3.5,b.w-1,b.h-7,5);c.stroke();
      } else {
        let inset=4;
        if(ref) {
          const aw=62,ah=Math.min(44,b.h-8);
          c.fillStyle="#233747";c.fillRect(b.x,b.y+(b.h-ah)/2,aw,ah);
          art(ref,b.x,b.y+(b.h-ah)/2,aw,ah,true);inset=74;
        }
        const x=b.x+inset, max=b.w-inset-22;
        c.font="17px Georgia";const lines=wrapChatText(s=>c.measureText(s).width,a.label,max);
        c.font="12px Arial";const details=wrapChatText(s=>c.measureText(s).width,a.detail??"",max);
        const first=b.y+(b.h-lines.length*19-details.length*15)/2+15;
        lines.forEach((s,i)=>text(s,x,first+i*19,"17px Georgia",ivory,max));
        details.forEach((s,i)=>text(s,x,first+lines.length*19+i*15-2,"12px Arial",muted,max));
        if(a.id.startsWith(ACTION_MENU))text("›",b.x+b.w-12,b.y+b.h/2+6,"23px Georgia",gold,12);
        rule(b.x,b.y+b.h-1,b.w,"#30414c");
      }
    }
    if(!layout.controls.some(b=>b.entry))text("Passing is your only available action.",pad,head+31,"14px Arial",muted,w-2*pad);
    if(layout.pages>1) {
      text((layout.page+1)+" / "+layout.pages,w/2-12,layout.footerY-15,"12px Arial",muted,50);
    }
    rule(layout.margin,layout.footerY,w-2*layout.margin,"#57606a");
    for(const b of layout.controls.filter(b=>!b.entry)) {
      if(b.id==="turn-prompt:hide"){
        c.fillStyle="rgba(10,22,31,.72)";c.beginPath();c.arc(b.x+23,b.y+21,13,0,Math.PI*2);c.fill();
        rule(b.x+17,b.y+21,12,ivory);continue;
      }
      const pass=b.id==="legal:pass",label=b.id==="legal:"+ACTION_MENU?"‹  All actions":b.id==="turn-prompt:previous"?"‹  Previous":b.id==="turn-prompt:next"?"More  ›":b.label;
      c.font=pass?"bold 13px Arial":"13px Arial";
      if(pass){c.strokeStyle="#ad956a";c.beginPath();c.roundRect(b.x+1,b.y+4,b.w-2,b.h-8,4);c.stroke();}
      text(label,pass?b.x+(b.w-c.measureText(label).width)/2:b.x+3,b.y+b.h/2+5,c.font,pass?ivory:gold,b.w-6);
    }
    c.restore();c.beginPath();c.roundRect(1,1,w-2,h-2,10);c.strokeStyle="#aa9269";c.lineWidth=1.3;c.stroke();
    display(canvas);
  }
  paint();
  const refs=new Set([info.portrait,...layout.controls.map(b=>b.entry?.artRef)].filter((ref):ref is string=>!!ref));
  const tasks=[...refs].map(async ref=>{
    const face=faceFor(ref);if(!face)return;
    const image=await loadArt(face);if(image&&active)images.set(ref,{image,face});
  });
  void Promise.allSettled(tasks).then(()=>{if(images.size)paint();});
  return ()=>{active=false;};
}
