import type { SeatObservation } from "@b5/rules-api";

export interface PlayerResources {
  seatId: string; name: string; seat: "player" | "opponent";
  rating: number; available: number; applied: number; temporary: number;
  power?: number; powerBreakdown?: Array<{label:string;amount:number}>;
  unrest?: number;
  race?: string;
}

/** Public, authoritative resources for every seat, independent of the focused opponent. */
export function playerResources(observation: SeatObservation): PlayerResources[] {
  return observation.factions.map(seat=>({seatId:seat.seatId,name:seat.displayName,
    seat:seat.seatId===observation.recipient?"player":"opponent",rating:seat.influenceRating,
    available:seat.availableInfluence,applied:seat.appliedInfluence,temporary:seat.temporaryInfluence,
    power:seat.power,powerBreakdown:seat.powerBreakdown,unrest:seat.unrest,race:seat.race}));
}
const number = (value: number | undefined) => Number.isFinite(value) ? String(value) : "—";
export function resourceMetrics(value: PlayerResources): string {
  return `Inf ${number(value.available)}/${number(value.rating)}${value.temporary ? ` +${value.temporary} temp` : ""} · Power ${number(value.power)}`;
}
export function resourceDescription(value: PlayerResources): string {
  return `${value.name}${value.seat==="player"?" (you)":""}: Influence ${number(value.available)}/${number(value.rating)} available/rating; applied ${number(value.applied)}, temporary ${number(value.temporary)}; Power ${number(value.power)}; Unrest ${number(value.unrest)}.`;
}
/** Two lines per player; reserve space for numbers before shortening long names. */
export function playerResourceLayout(width: number, values: readonly PlayerResources[]) {
  const minimum = Math.max(136,...values.map(value=>resourceMetrics(value).length*6.8+12));
  const columns = Math.max(1,Math.min(values.length,width<900?2:4,Math.floor((width-16)/(minimum+8))));
  const cellW = (width-24-(columns-1)*8)/columns;
  return {height:Math.ceil(values.length/columns)*44+8,cells:values.map((value,index)=>{
    const name = `${value.seat==="player"?"You":index+1} · ${value.name}`;
    const limit = Math.max(1,Math.floor((cellW-12)/7));
    const unrest = ` · Unrest ${number(value.unrest)}`;
    const nameLimit = Math.max(1, limit - unrest.length);
    return {seatId:value.seatId,x:12+index%columns*(cellW+8),y:4+Math.floor(index/columns)*44,w:cellW,h:44,
      name:(name.length>nameLimit?name.slice(0,Math.max(1,nameLimit-1))+"…":name)+unrest,metrics:resourceMetrics(value)};
  })};
}

export function resourceHudLayout(width: number,height: number,transport: number,values: readonly PlayerResources[]) {
  const resources=playerResourceLayout(width,values);
  const footer=Math.min(36,Math.max(0,height-transport-53-resources.height));
  return {...resources,footer,height:resources.height+footer};
}
