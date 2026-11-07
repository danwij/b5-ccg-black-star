import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {Engine} from "@b5/engine-kernel";
import {factionStatSetup} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const futureBehaviors:Record<string,string>={"owner:45":"event.age-of-exploration","owner:259":"event.concentrated-effort","owner:948":"event.mu-tai-exhibition","owner:1207":"event.reap-the-whirlwind","owner:1210":"event.rebuilding-effort"};
export const futureIds=Object.keys(futureBehaviors);
export function futureSetup(id:string){const s=factionStatSetup(id),catalog=s.engine["deps"].catalog,other=factionOf(s.engine,NARN);catalog.set(id,{...s.definition,behaviorRefsByRuleset:{"published-original-v1":futureBehaviors[id]}});s.sponsor.marks={strife:2,destiny:2,doom:3};other.influenceRating=50;other.appliedInfluence=0;return {...s,catalog,other};}
export function playFuture(s:ReturnType<typeof futureSetup>,target=NARN){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.engine.state.pending.options.find(o=>o.id===`seat:${target}`||o.id===s.engine.state.factions.find(f=>f.seatId===target)!.ambassadorInstanceId)!.id));expect(s.subject.zone).toBe("discard");}
export function nextFuture(s:ReturnType<typeof futureSetup>){s.engine.state.pending=null;s.engine.state.turn++;s.engine["beginReady"]();}
export function probeFuture(id:string,peer?:CardDefinition){const s=futureSetup(id);
 let destiny=2,doom=3;
 if(id==="owner:1207"&&peer){const card=injectCard(s.engine,HUMAN,peer,"support");card.marks.destiny=1;card.marks.doom=1;destiny=s.engine["factionMarkTotal"](s.seat,"destiny");doom=s.engine["factionMarkTotal"](s.seat,"doom");}
 playFuture(s);expect(s.seat.appliedInfluence).toBe(s.definition.printedCost ?? 0);nextFuture(s);
 if(id==="owner:45"){const def=peer??s.catalog.get("fixture.human.location")??[...s.catalog.values()].find(c=>c.primaryType==="location"&&c.printedCost!==null)!;const actual=s.engine["sponsorCost"](s.seat,def);s.engine.state.turnRules=[];const base=s.engine["sponsorCost"](s.seat,def);if(typeof base==="number")expect(actual).toBe(Math.max(0,base-2));}
 if(id==="owner:259"){
   expect(s.engine["extraCardConflictAvailable"](HUMAN)).toBe(true);s.engine.state.phase="conflict";s.engine.state.cursor=0;s.seat.conflictDeclared=false;s.other.conflictDeclared=false;
   const first=injectCard(s.engine,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand");injectCard(s.engine,HUMAN,peer??s.catalog.get("fixture.conflict.diplomacy")!,"hand");s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare:${first.id}`));
   if(s.engine.state.pending?.chooserSeat===HUMAN && s.engine.state.pending.resume.flow==="declare"){expect(s.engine.state.pending.options.every(o=>o.id==="decline"||o.id.startsWith("declare:"))).toBe(true);must(play(s.engine,HUMAN,"decline"));}expect(s.seat.extraCardConflictUsed).toBe(true);
 }
 if(id==="owner:948"){expect(s.seat.temporaryInfluence).toBe(0);expect(s.engine["characterSponsorAllowance"](s.seat,peer??s.catalog.get("fixture.human.diplomat")!)).toBe(!peer||peer.primaryType==="character"?4:0);}
 if(id==="owner:1207"){expect(s.seat.temporaryInfluence).toBe(destiny);s.engine["collectReadyPayments"]("endReady");expect(s.seat.appliedInfluence).toBe(doom);}
 if(id==="owner:1210"){for(let i=0;i<10;i++)injectCard(s.engine,NARN,s.catalog.get("fixture.human.diplomat")!,"hand");expect(s.engine["paidDrawCost"](HUMAN)).toBe(2);}
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));return s;}
export {HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};
