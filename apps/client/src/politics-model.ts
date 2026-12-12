import type { SeatObservation } from '@b5/rules-api';

export const tensionRaces = ['Human', 'Centauri', 'Narn', 'Minbari', 'Non-Aligned'] as const;
export type PoliticsObservation = Pick<SeatObservation,'factions'|'tensions'|'civilWarRaces'>;
export interface PoliticsEndpoint { seatId:string; name:string; race:string }
export interface PoliticsPair {
  kind:'internal'|'civil-war'; left:PoliticsEndpoint; right:PoliticsEndpoint;
  towardRight:number; towardLeft:number;
}
export interface TensionTableView {
  races:readonly string[]; cells:string[][]; description:string; note?:string;
}
const initial = (a:string,b:string) => {
  const pair=[a,b].sort().join('|');
  return a===b?2:pair==='Centauri|Human'?1:pair==='Human|Minbari'?3:pair==='Centauri|Narn'?4:2;
};
const liveFactions = (o:PoliticsObservation) => o.factions.filter(f=>!f.eliminated && !f.forfeitCause);
const direct = (o:PoliticsObservation,a:string,b:string) => o.tensions?.find(t=>t.from===a&&t.to===b)?.value;
const raceOf = (o:PoliticsObservation,id:string) => o.factions.find(f=>f.factionId===id)?.race??id;
const legacyValues = (o:PoliticsObservation,a:string,b:string) => (o.tensions??[])
  .filter(t=>raceOf(o,t.from)===a&&raceOf(o,t.to)===b).map(t=>t.value);
function split(o:PoliticsObservation,a:string,b:string):boolean {
  if(o.civilWarRaces?.includes(a)||o.civilWarRaces?.includes(b))return true;
  // Old recordings may have faction-specific values but no civil-war field.
  return direct(o,a,b)===undefined&&new Set(legacyValues(o,a,b)).size>1;
}
function toward(o:PoliticsObservation,a:SeatObservation['factions'][number],b:SeatObservation['factions'][number]) {
  const own=direct(o,a.factionId,b.factionId);
  if(own!==undefined)return own;
  if(a.race===b.race)return 2;
  return direct(o,a.factionId,b.race)??direct(o,a.race,b.factionId)??direct(o,a.race,b.race)??initial(a.race,b.race);
}

/** R1 pp29–30: internal faction pairs and civil-war exceptions stay out of the race grid. */
export function factionPolitics(o:PoliticsObservation):PoliticsPair[] {
  const factions=liveFactions(o),pairs:PoliticsPair[]=[];
  const endpoint=(f:typeof factions[number],shared=false):PoliticsEndpoint=>({seatId:shared?'':f.seatId,name:shared?`${f.race} (shared)`:f.displayName,race:f.race});
  for(let i=0;i<factions.length;i++)for(let j=i+1;j<factions.length;j++){
    const a=factions[i],b=factions[j];if(!a.race||!b.race)continue;
    if(a.race===b.race){pairs.push({kind:'internal',left:endpoint(a),right:endpoint(b),towardRight:toward(o,a,b),towardLeft:toward(o,b,a)});continue;}
    if(!split(o,a.race,b.race)&&!split(o,b.race,a.race))continue;
    const legacy=!o.civilWarRaces?.includes(a.race)&&!o.civilWarRaces?.includes(b.race);
    const aShared=!legacy&&!o.civilWarRaces?.includes(a.race),bShared=!legacy&&!o.civilWarRaces?.includes(b.race);
    if(aShared&&factions.find(f=>f.race===a.race)!==a||bShared&&factions.find(f=>f.race===b.race)!==b)continue;
    pairs.push({kind:'civil-war',left:endpoint(a,aShared),right:endpoint(b,bShared),towardRight:toward(o,a,b),towardLeft:toward(o,b,a)});
  }
  return pairs.sort((a,b)=>Number(b.kind==='civil-war')-Number(a.kind==='civil-war'));
}

/** Race-wide external tensions; diagonal deliberately contains no unrest. */
export function civilWarNotice(o: SeatObservation) {
  if (o.status !== "playing") return;
  const pairs = factionPolitics(o);
  const directions = pairs.flatMap((p, index) => {
    if (p.kind !== "internal" || o.civilWarRaces?.includes(p.left.race)) return [];
    return [
      {from:p.left, to:p.right, value:p.towardRight, reverse:p.towardLeft, index},
      {from:p.right, to:p.left, value:p.towardLeft, reverse:p.towardRight, index},
    ].filter(direction => direction.value === 5);
  });
  const warning = directions.find(d => d.from.seatId === o.recipient) ?? directions[0];
  if (!warning) return;
  const own = warning.from.seatId === o.recipient;
  const face = own ? o.hand.find(card => !card.hidden && card.definitionId === "owner:323") : undefined;
  const race = warning.from.race;
  const title = own ? "Civil war is possible" : `${warning.from.name} → ${warning.to.name} · 5`;
  const body = own ? [
    `${warning.from.name} → ${warning.to.name} · 5`,
    `${warning.to.name} → ${warning.from.name} · ${warning.reverse}`,
    "If your tension is still 5 at turn end, you may play Declaration of War and rotate your ambassador.",
    `Declaring war puts all ${race} factions at war with one another.`,
  ] : [`Civil war is possible at turn end. ${race} factions are still united.`];
  return {own, race, title, body, inspectRef:face?.viewRef, page:Math.floor(warning.index / 2),
    key:JSON.stringify([o.recipient, warning.from.seatId, warning.to.seatId, o.turn])};
}

export function tensionTableView(o?:PoliticsObservation,previewRaces:readonly string[]=[]):TensionTableView {
  const present=new Set(o?liveFactions(o).map(f=>f.race):previewRaces);
  const races=[...tensionRaces.filter(r=>present.has(r)),...[...present].filter((r):r is string=>!!r&&!tensionRaces.includes(r as typeof tensionRaces[number])&&r!=='Drakh').sort()];
  const cells=races.map(a=>races.map(b=>{
    if(a===b)return '—';
    if(o&&split(o,a,b))return '*';
    return String(o?(direct(o,a,b)??legacyValues(o,a,b)[0]??initial(a,b)):initial(a,b));
  }));
  const note=cells.some(row=>row.includes('*'))?'* Separate faction values: Faction politics':undefined;
  const details=o?factionPolitics(o).flatMap(p=>[
    `${p.kind==='internal'?'Internal tension':'Civil-war tension'}: ${p.left.name} toward ${p.right.name}: ${p.towardRight}`,
    `${p.right.name} toward ${p.left.name}: ${p.towardLeft}`,
  ]):[];
  return {races,cells,note,description:[
    'Race tensions: rows toward columns. Unrest is shown separately for each faction.',
    ...races.flatMap((a,i)=>races.flatMap((b,j)=>i===j?[]:[`${a} toward ${b}: ${cells[i][j]}`])),
    ...(note?[note]:[]),...(o?liveFactions(o).map(f=>`${f.displayName}: unrest ${f.unrest}`):[]),...details,
  ].join('\n')};
}
