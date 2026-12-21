import {CanvasTextMetrics,Graphics,type ColorSource,type Text} from "pixi.js";

interface StrikeMetrics {lines:string[];lineWidths:number[];width:number;lineHeight:number;fontProperties:{ascent:number;fontSize:number}}
export function strikeLineSegments(metrics:StrikeMetrics,lines:ReadonlySet<number>,x:number,y:number,anchorX:number,align:string){
  const left=x-metrics.width*anchorX;
  return [...lines].filter(index=>metrics.lines[index]?.trim()).map(index=>{
    const width=metrics.lineWidths[index]??0;
    return {x:left+(align==="center"?(metrics.width-width)/2:align==="right"?metrics.width-width:0),
      y:y+index*metrics.lineHeight+(metrics.lineHeight-metrics.fontProperties.fontSize)/2+metrics.fontProperties.ascent*0.55,width};
  });
}

/** Match blocks in order so a rule that repeats the card name cannot strike the title. */
export function struckTextLines(text:string,fragments:readonly string[],measure:(text:string)=>{lines:string[]},from=0):Set<number>{
  const lines=new Set<number>();let cursor=from;
  for(const fragment of fragments){
    const value=fragment.trim();if(!value)continue;
    const start=text.indexOf(value,cursor);if(start<0)continue;
    // Pixi drops a trailing empty wrapped line. A visible sentinel retains the
    // next block's line, while keeping the same explicit paragraph boundaries.
    const first=start?measure(text.slice(0,start)+"|").lines.length-1:0;
    for(let index=first;index<first+measure(value).lines.length;index++)lines.add(index);
    cursor=start+value.length;
  }
  return lines;
}

/** Fades the blanked rules and strikes each wrapped line. Add the strikes below the text, so its letters stay whole. */
export function cardTextStrikes(node:Text,fragments:readonly string[],from=0):Graphics{
  const measure=(text:string)=>CanvasTextMetrics.measureText(text,node.style);
  const metrics=measure(node.text),lines=struckTextLines(node.text,fragments,measure,from),ink=node.style.fill as ColorSource;
  const overlay=new Graphics();overlay.label="blanked-text-strikethrough";overlay.eventMode="none";
  for(const line of strikeLineSegments(metrics,lines,node.x,node.y,node.anchor.x??0,node.style.align))overlay.moveTo(line.x,line.y).lineTo(line.x+line.width,line.y);
  // Faces are drawn large and shrunk: a thinner line drops out on small cards.
  overlay.stroke({color:0xd23b45,width:Math.max(1,Number(node.style.fontSize)/10),alpha:0.9});
  // Tag only after measuring, so the strikes use the plain text's line breaks.
  node.text=fadeFragments(node.text,fragments,from);
  node.style.tagStyles={blanked:{fill:{color:ink,alpha:0.8}}};
  return overlay;
}

export function fadeFragments(text:string,fragments:readonly string[],from=0):string{
  let out=text.slice(0,from),cursor=from;
  for(const fragment of fragments){
    const value=fragment.trim(),start=value?text.indexOf(value,cursor):-1;if(start<0)continue;
    out+=`${text.slice(cursor,start)}<blanked>${value}</blanked>`;cursor=start+value.length;
  }
  return out+text.slice(cursor);
}
