import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {startLeagueAction,LEAGUE,factionOf} from "./helpers";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const councilHostRefs:Record<string,string>={"owner:211":"enhancement.censure","owner:720":"enhancement.isolated","owner:1359":"enhancement.shunned","owner:851":"event.machiavellian-politics","owner:1048":"aftermath.ostracized"};
export const councilHostIds=Object.keys(councilHostRefs);
export function hostSetup(id="owner:720",league=false){
 const s=powerSetup(id,"hand");if(league){const engine=startLeagueAction(),catalog=engine["deps"].catalog,seat=factionOf(engine,HUMAN),other=factionOf(engine,NARN),host=engine.state.instances[seat.ambassadorInstanceId!],subject=injectCard(engine,HUMAN,catalog.get(id)!,"hand");Object.assign(s,{engine,catalog,seat,other,host,subject});for(const card of Object.values(engine.state.instances))if(card.zone==="agenda")engine["removeInstance"](card,"removed");host.rotated=false;}
for(const[key,ref]of Object.entries(councilHostRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=30;s.other.influenceRating=20;s.seat.appliedInfluence=0;s.other.appliedInfluence=0;s.host.marks={};s.engine.state.babylon5Influence=4;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 const target=id==="owner:211"?injectCard(s.engine,NARN,[...s.catalog.values()].find(c=>c.primaryType==="fleet"&&c.id.startsWith("fixture."))!,"support"):s.engine.state.instances[s.other.ambassadorInstanceId!];
 const ability:AbilityName=id==="owner:211"?"military":id==="owner:1359"?"diplomacy":"intrigue";target.printedDelta[ability]=10-(s.catalog.get(target.definitionId)!.printedAbilities[ability]??0);
 const conflict=conflictFor(s.engine,s.host.id,"military");conflict.status="resolved";conflict.won=true;conflict.initiatorSeat=HUMAN;conflict.commitments=[];
 return{...s,ability,get definition(){return s.catalog.get(id)!;},get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get target(){return s.engine.state.instances[target.id];},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;}};
}
export type HostSetup=ReturnType<typeof hostSetup>;
export function value(s:HostSetup){return currentAbility(s.engine.state,s.target,s.catalog.get(s.target.definitionId)!,s.ability,s.catalog);}
export function snapshotHost(s:HostSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function beginHost(s:HostSetup,targetSeat=NARN){
 if(s.definition.primaryType==="enhancement"){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.options.some(o=>o.id===s.host.id)&&s.engine.state.pending.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));if(s.engine.state.pending?.options.some(o=>o.id===s.target.id))must(play(s.engine,HUMAN,s.target.id));return;}
 if(s.definition.primaryType==="event"){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));return;}
 s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;s.engine.state.pending={decisionId:`host-aftermath-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,`seat:${targetSeat}`));
}
export function settleHost(s:HostSetup,ballots:Record<string,string>={[HUMAN]:"yes",[NARN]:"yes"}){const seen:Array<{actor:string;options:string[]}>=[];for(let i=0;i<40;i++){const p=s.engine.state.pending;if(p?.resume.flow==="council-vote-order")must(play(s.engine,p.chooserSeat,p.options[0].id));else if(p?.resume.flow==="vote"){seen.push({actor:p.chooserSeat,options:p.options.map(o=>o.id)});const requested=ballots[p.chooserSeat]??"abstain";must(play(s.engine,p.chooserSeat,p.options.some(o=>o.id===requested)?requested:"abstain"));}else if(p?.resume.flow==="council-discard"){must(s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:`host-discard-${p.decisionId}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:p.options.slice(0,p.min).map(o=>o.id)}}));}else if(p?.resume.flow==="discard-command-order")must(play(s.engine,p.chooserSeat,p.options.at(-1)!.id));else break;}expect(s.engine.state.councilVoteEffect).toBeUndefined();return seen;}
export function nextHostVote(s:HostSetup){if(s.engine.state.phase!=="action"){s.engine.state.turn++;for(const f of s.engine.state.factions)f.appliedInfluence=0;}const event=injectCard(s.engine,HUMAN,s.catalog.get("owner:1385")!,"hand");must(chooseAction(s.engine,HUMAN,`play:${event.id}`));return event;}
export function probeCouncilHost(definition:CardDefinition,peer?:CardDefinition){const s=hostSetup(definition.id);let counterpart:ReturnType<typeof injectCard>|undefined;if(peer){counterpart=injectCard(s.engine,NARN,peer,"support");counterpart.suppressed=true;
 if(definition.primaryType==="enhancement" && peer.primaryType===(definition.id==="owner:211"?"fleet":"character")){const original=s.target.id;Object.defineProperty(s,"target",{get:()=>s.engine.state.instances[counterpart!.id]});counterpart.printedDelta[s.ability]=10-(peer.printedAbilities[s.ability]??0);expect(original).not.toBe(counterpart.id);}
 if(["owner:851","owner:1048"].includes(definition.id) && peer.primaryType==="character"){counterpart.zone="innerCircle";s.other.ambassadorInstanceId=counterpart.id;}
 }
 if(definition.primaryType==="enhancement"){beginHost(s);expect(s.host.rotated).toBe(true);settleHost(s);expect(s.engine.state.babylon5Influence).toBe(5);expect(value(s)).toBe(7);s.engine.state.babylon5Influence=8;expect(value(s)).toBe(6);}
 if(definition.id==="owner:851"){s.seat.voteWeight=1;beginHost(s);settleHost(s,{[HUMAN]:"yes",[NARN]:"no"});expect(s.engine.state.councilAbstentions).toHaveLength(1);s.seat.voteWeight=0;nextHostVote(s);settleHost(s,{[HUMAN]:"yes",[NARN]:"no"});expect(s.host.marks.destiny).toBe(1);expect(s.engine.state.councilAbstentions).toEqual([]);}
 if(definition.id==="owner:1048"){beginHost(s);expect(s.subject.enhancedFactionSeat).toBe(NARN);nextHostVote(s);settleHost(s,{[HUMAN]:"yes",[NARN]:"no"});expect(s.subject.zone).toBe("discard");expect(s.host.marks.destiny).toBe(1);}
 snapshotHost(s);return s;
}
export{HUMAN,NARN,LEAGUE,must,play,chooseAction,injectCard,conflictFor};
