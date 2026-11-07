import type {DeckKnowledge,DeckList,SeatObservation} from "@b5/rules-api";
/** Only consumes authorized card records and observations; never a real draw pile. */
export function remainingDeckKnowledge(deckSeat:string,submitted:DeckList|undefined,knownCards:ReadonlyArray<{viewRef:string;ownerSeat:string;zone:string;definitionId?:string;hidden?:boolean}>,totalCards:number,knownPositions:DeckKnowledge["knownPositions"]=[]):DeckKnowledge{
 const counts=new Map<string,number>();for(const e of submitted?.cards??[])counts.set(e.definitionId,(counts.get(e.definitionId)??0)+e.count);
 const seen=new Set<string>();let inconsistent=false;
 for(const c of knownCards){if(seen.has(c.viewRef)||c.ownerSeat!==deckSeat||c.zone==="deck"||c.hidden||!c.definitionId)continue;seen.add(c.viewRef);const n=counts.get(c.definitionId)??0;if(n<1)inconsistent=true;counts.set(c.definitionId,Math.max(0,n-1));}
 const available=[...counts.values()].reduce((n,c)=>n+c,0),unaccountedCards=Math.abs(available-totalCards),compositionExact=!!submitted&&!inconsistent&&available===totalCards;
 return {deckSeat,totalCards,compositionExact,unaccountedCards,...(submitted?{remaining:[...counts].filter(([,n])=>n>0).map(([definitionId,count])=>({definitionId,count,minimumCount:inconsistent||available<totalCards?0:Math.max(0,count-unaccountedCards)}))}:{}),knownPositions:knownPositions.filter(p=>Number.isInteger(p.position)&&p.position>=0&&p.position<totalCards).map(p=>({...p}))};
}
export function deckKnowledgeFor(view:SeatObservation,seat=view.recipient):DeckKnowledge|undefined{
 return view.deckKnowledge?.find(k=>k.deckSeat===seat)??(seat===view.recipient&&view.ownDeckList?remainingDeckKnowledge(seat,view.ownDeckList,[...view.cards,...view.hand],view.deckCounts[seat]??0):undefined);
}
/** Probability of the first eligible card, conditioned on legitimately known positions.
 * Until the first eligible hit, unseen draws have removed only ineligible cards.
 */
export function firstEligibleProbabilities(knowledge:DeckKnowledge,eligible:ReadonlySet<string>):Map<string,number>|undefined{
 if(!knowledge.compositionExact||!knowledge.remaining)return;
 const pool=new Map(knowledge.remaining.map(e=>[e.definitionId,e.count])),fixed=new Map<number,string>();
 for(const p of knowledge.knownPositions){if(fixed.has(p.position))return;const n=pool.get(p.definitionId)??0;if(n<1)return;pool.set(p.definitionId,n-1);fixed.set(p.position,p.definitionId);}
 let unknown=[...pool.values()].reduce((n,c)=>n+c,0),survival=1;const out=new Map<string,number>();
 for(let position=0;position<knowledge.totalCards&&survival>1e-12;position++){
  const known=fixed.get(position);if(known!==undefined){if(eligible.has(known)){out.set(known,(out.get(known)??0)+survival);survival=0;}continue;}
  if(unknown<=0)return;let chance=0;for(const [id,count] of pool)if(eligible.has(id)&&count>0){const p=count/unknown;chance+=p;out.set(id,(out.get(id)??0)+survival*p);}survival*=Math.max(0,1-chance);unknown--;
 }
 return out;
}
/** Two draws without replacement, conditioning on all fixed observed positions. */
export function drawPairProbabilities(knowledge:DeckKnowledge):Array<{first:string;second:string;probability:number}>|undefined{
 if(!knowledge.compositionExact||!knowledge.remaining||knowledge.totalCards<2)return;
 const pool=new Map(knowledge.remaining.map(e=>[e.definitionId,e.count])),fixed=new Map<number,string>();
 for(const p of knowledge.knownPositions){if(!Number.isInteger(p.position)||fixed.has(p.position)||p.position<0||p.position>=knowledge.totalCards)return;const n=pool.get(p.definitionId)??0;if(n<1)return;pool.set(p.definitionId,n-1);fixed.set(p.position,p.definitionId);}
 const unknown=[...pool.values()].reduce((n,c)=>n+c,0);if(unknown+fixed.size!==knowledge.totalCards)return;
 const first=fixed.get(0),second=fixed.get(1),out:Array<{first:string;second:string;probability:number}>=[];
 for(const [a,count] of first?[[first,1] as const]:pool){if(count<=0)continue;const p=first?1:count/unknown;
  for(const [b,n] of second?[[second,1] as const]:pool){const left=n-(!first&&a===b?1:0);if(!second&&left<=0)continue;out.push({first:a,second:b,probability:p*(second?1:left/(unknown-(first?0:1)))});}
 }
 return out;
}
