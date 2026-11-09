import { Container, Graphics, Text } from "pixi.js";
import { ART_WINDOW } from "@b5/card-catalog/face";
import type { DamageProtectionReadout } from "@b5/rules-api";

/** Dedicated portrait lane, above Pawn's reserved second slot. Never shares the marks row. */
export const PROTECTION_BADGE_AREA = {x:ART_WINDOW.x+ART_WINDOW.width-50,y:ART_WINDOW.y+8,width:42,height:42} as const;
export const PAWN_SEAL_OFFSET_WITH_PROTECTION = 48;

export function protectionBadgeText(readout:DamageProtectionReadout):string {
  if(readout.resistance>0)return `${readout.resistance}${readout.conditional?"+":""}`;
  if(readout.conditional)return "?";
  if(readout.sources.some(source=>source.active && source.kind==="immunity"))return "0";
  if(readout.sources.some(source=>source.active && source.kind==="half"))return "½";
  const cap=readout.sources.find(source=>source.active && source.kind==="cap");
  return cap?`≤${cap.amount}`:"?";
}

export function protectionSummary(readout:DamageProtectionReadout):string {
  return readout.resistance>0?`Damage resistance: ${readout.resistance}${readout.conditional?" · conditional protection also available":""}`
    :readout.conditional?"Conditional damage protection · inspect sources":"Damage protection · inspect sources";
}

export function protectionDetails(readout:DamageProtectionReadout):string {
  return [protectionSummary(readout),...readout.sources.map(source=>{
    const effect=source.kind==="resistance"?`${source.amount??"variable"} resistance`:source.kind==="half"?"Half damage (rounded up)":source.kind==="immunity"?"No attack damage":`Damage capped at ${source.amount}`;
    return `${source.sourceName}: ${effect}${source.active?"":" (condition not currently met)"}${source.condition?` — ${source.condition}`:""}`;
  }),"Applies to attack damage. Attacker-specific exceptions and reactions can change the result."].join("\n");
}

export function protectionBadge(readout:DamageProtectionReadout,scale:number):Container {
  const root=new Container();root.label="damage-protection-shield";root.eventMode="none";
  root.position.set(PROTECTION_BADGE_AREA.x*scale,PROTECTION_BADGE_AREA.y*scale);root.scale.set(scale);
  const shape=new Graphics().poly([21,1,40,8,38,25,31,34,21,41,11,34,4,25,2,8])
    .fill({color:0x102c42,alpha:readout.conditional?0.5:0.96}).stroke({color:0x9acde9,width:2});
  root.addChild(shape);
  const value=protectionBadgeText(readout),label=new Text({text:value,style:{fill:0xe2f4ff,fontFamily:"Arial, sans-serif",fontWeight:"700",fontSize:value.length>2?13:18}});
  label.anchor.set(0.5);label.position.set(21,19);root.addChild(label);
  return root;
}
