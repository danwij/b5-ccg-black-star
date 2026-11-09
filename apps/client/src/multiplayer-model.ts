import type { SeatObservation } from '@b5/rules-api';

export function conflictContributors(o:SeatObservation,conflict:SeatObservation['conflicts'][number]) {
  const cards=new Map(o.cards.map(card=>[card.viewRef,card]));
  const groups=new Map<string,{seat:string;role:string;side:string|null;kind:string;amount?:number}>();
  const visible=conflict.briefing?.standing && !conflict.briefing.standing.concealed;
  for(const entry of conflict.briefing?.participants??[]){
    const seat=entry.providerSeat??cards.get(entry.viewRef)?.controllerSeat;
    if(!seat)continue;
    const key=JSON.stringify([seat,entry.role,entry.sideSeat,entry.kind]);
    const group=groups.get(key)??{seat,role:entry.role,side:entry.sideSeat,kind:entry.kind,...(visible?{amount:0}:{})};
    if(visible && entry.amount!==undefined)group.amount=(group.amount??0)+entry.amount;
    groups.set(key,group);
  }
  return [...groups.values()];
}
