import {expect} from "vitest";
import {OWNER_POOL,catalogMap} from "@b5/card-catalog";
import type {CardDefinition} from "@b5/rules-api";
import {HUMAN,NARN,must,play,command,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {factionStatSetup} from "./faction-stat-fixtures";
export const deckCycleIds=["owner:228","owner:361","owner:534","owner:1282","owner:1715"];
export const cycleCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function cycleSetup(id:string,peerDefinition?:CardDefinition) {
 const s=factionStatSetup(id);s.seat.influenceRating=30;if(id==="owner:361")s.seat.race="Non-Aligned";
 for(const seat of s.engine.state.factions){for(const card of Object.values(s.engine.state.instances))if(card.ownerSeat===seat.seatId&&(card.zone==="hand"||card.zone==="deck")&&card.id!==s.subject.id)card.zone="removed";s.engine.state.deckOrder[seat.seatId]=[];s.engine.state.preferences[seat.seatId].autoDeclineOptional=false;}
 const peer=injectCard(s.engine,HUMAN,peerDefinition??catalogMap().get("fixture.human.diplomat")!,"hand"),other=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.cruiser")!,"hand");
 const enemy=injectCard(s.engine,NARN,catalogMap().get("fixture.narn.diplomat")!,"hand");
 const makeDeck=(seat:string)=>{const cards=Array.from({length:8},(_,i)=>injectCard(s.engine,seat,i===0&&id==="owner:1282"&&peerDefinition?peerDefinition:i===1?cycleCard("owner:176"):catalogMap().get("fixture.event.gain-one")!,"deck"));s.engine.state.deckOrder[seat]=cards.map(card=>card.id);return cards;};
 const deck=makeDeck(HUMAN);makeDeck(NARN);
 const discards=Array.from({length:4},(_,i)=>injectCard(s.engine,HUMAN,i===0&&id==="owner:1715"&&peerDefinition?peerDefinition:catalogMap().get("fixture.event.gain-one")!,"discard"));
 s.sponsor.marks=id==="owner:228"?{shadow:2}:id==="owner:1715"?{vorlon:1}:{};s.engine.state.instances[factionOf(s.engine,NARN).ambassadorInstanceId!].marks=id==="owner:228"?{shadow:1}:{};
 return {...s,peer,other,enemy,deck,discards};
}
export type CycleSetup=ReturnType<typeof cycleSetup>;
export function beginCycle(s:CycleSetup,amount=2) {must(chooseAction(s.engine,HUMAN,"play:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="event-chosen-influence")must(play(s.engine,HUMAN,String(amount)));}
export function finishCycle(s:CycleSetup,accept=true) {
 for(let i=0;i<8;i++){const pending=s.engine.state.pending;if(!pending)break;
 if(pending.resume.flow==="cycle-hand-return"){const order=[s.peer.id,s.other.id,...pending.options.map(o=>o.id)].filter((id,index,all)=>all.indexOf(id)===index&&pending.options.some(o=>o.id===id)).slice(0,pending.min);must(command(s.engine,pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:order}));}
 else if(pending.resume.flow==="shadow-refresh-offer")must(play(s.engine,pending.chooserSeat,accept?"accept":"decline"));else break;
 }
}
export function probeDeckCycle(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=cycleSetup(definition.id,counterpart),before=s.deck.map(card=>card.id),key=s.peer.secretKey;
 beginCycle(s);finishCycle(s);expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");expect(s.engine.state.deckOrder[HUMAN]).not.toContain(s.subject.id);
 if(definition.id==="owner:228"){expect(s.engine["hand"](HUMAN)).toHaveLength(2);expect(s.engine["hand"](NARN)).toHaveLength(1);expect(s.engine.state.instances[s.peer.id].secretKey).not.toBe(key);}
 if(definition.id==="owner:361"){expect(s.engine["hand"](HUMAN)).toHaveLength(2);expect(s.engine["deck"](HUMAN)).toHaveLength(8);expect(s.peer.zone).toBe("deck");}
 if(definition.id==="owner:534"){expect(s.peer.zone).toBe("deck");expect(s.engine["hand"](HUMAN)).toHaveLength(1);expect(s.engine["deck"](HUMAN)).toHaveLength(9);}
 if(definition.id==="owner:1282"){expect(s.deck[1].zone).toBe("hand");if(counterpart)expect(s.deck[0].zone).toBe(counterpart.primaryType==="agenda"?"hand":"deck");}
 if(definition.id==="owner:1715"){expect(s.engine.state.deckOrder[HUMAN].slice(0,8)).toEqual(before);expect(s.engine["deck"](HUMAN)).toHaveLength(10);expect(s.discards.filter(card=>card.zone==="deck")).toHaveLength(2);}
 expect(s.engine.state.eventPlays.find(play=>play.sourceInstanceId===s.subject.id)?.irreversibleReason).toBeTruthy();return s;
}
