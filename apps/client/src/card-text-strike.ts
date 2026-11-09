import {CanvasTextMetrics,Graphics,type Text} from "pixi.js";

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

/** Uses the final fitted/wrapped metrics; each rule line gets its own strike. */
export function cardTextStrikes(node:Text,fragments:readonly string[],from=0):Graphics{
  const measure=(text:string)=>CanvasTextMetrics.measureText(text,node.style);
  const metrics=measure(node.text),lines=struckTextLines(node.text,fragments,measure,from);
  const overlay=new Graphics();overlay.label="blanked-text-strikethrough";overlay.eventMode="none";
  for(const line of strikeLineSegments(metrics,lines,node.x,node.y,node.anchor.x??0,node.style.align))overlay.moveTo(line.x,line.y).lineTo(line.x+line.width,line.y);
  overlay.stroke({color:0x59383f,width:Math.max(1,Number(node.style.fontSize)/14),alpha:0.9});
  return overlay;
}
