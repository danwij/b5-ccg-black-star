import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {setup as base,snapshot,HUMAN,NARN,LEAGUE,must,play,chooseAction,injectCard,conflictFor} from "./elder-sponsorship-five-fixtures";
export {snapshot,HUMAN,NARN,LEAGUE,must,play,chooseAction,injectCard,conflictFor};
export const humanRefs:Record<string,string>={"owner:64":"conflict.alliance","owner:735":"character.john-sheridan","owner:1088":"enhancement.personal-protection","owner:1473":"conflict.test-their-mettle","owner:1553":"conflict.trade-pact"};
export function setup(id="owner:735",zone:"hand"|"support"|"innerCircle"="support"){
 const s=base(id,zone);for(const [id,ref]of Object.entries(humanRefs))s.catalog.set(id,{...s.catalog.get(id)!,coverageByRuleset:{"published-original-v1":"enabled"},behaviorRefsByRuleset:{"published-original-v1":ref}});
 return s;
}
export function declare(s:ReturnType<typeof setup>,target=NARN){
 s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.conflictDeclared=false;for(const key of Object.keys(s.engine.state.tensions))s.engine.state.tensions[key]=1;
 s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare:${s.subject.id}`));
 const p=s.engine.state.pending!,o=p?.options.find(o=>o.id===target || o.id.endsWith(":"+target));if(o)must(play(s.engine,HUMAN,o.id));
 const c=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;if(!c)throw new Error("Declaration unfinished: "+JSON.stringify(s.engine.state.pending?.resume));return c;
}
export function win(s:ReturnType<typeof setup>,margin=10){const c=declare(s);s.engine["revealConflicts"]();if(s.engine.state.pending?.resume.flow==="conflict-declaration-tension")must(play(s.engine,NARN,"decline"));s.engine.state.phase="resolution";c.commitments=[];c.strengthAdjustments=[{id:"human-margin",sourceInstanceId:s.host.id,role:margin>0?"support":"oppose",sideSeat:margin>0?HUMAN:NARN,amount:Math.abs(margin)}];s.engine["scoreConflict"](c);c.status="resolved";s.engine["cleanupConflict"](c);return c;}
export function protect(s:ReturnType<typeof setup>,target=s.host,host=s.host){s.engine["applyAttachEnhancement"](HUMAN,s.subject.id,host.id,false);snapshot(s);must(play(s.engine,HUMAN,target.id));return s.subject;}
export function probeHuman(d:CardDefinition,peer?:CardDefinition){const s=setup(d.id,d.primaryType==="conflict"?"hand":"support");if(d.id==="owner:735"){const grantSource=peer?injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support"):s.subject;s.engine["recordingEventEffects"]=true;s.engine["applyOps"](HUMAN,grantSource,[{op:"addMark",mark:"doom",amount:2}],[s.subject.id]);expect(s.subject.marks.doom).toBe(3);}else if(d.id==="owner:1088"){const target=peer?.primaryType==="character"?injectCard(s.engine,NARN,peer,"support"):s.host;protect(s,target);expect(s.subject.protectedCharacter?.id).toBe(target.id);}else{const c=win(s);expect(c.won).toBe(true);expect(s.subject.zone).toBe("discard");if(d.id==="owner:1473")expect(s.seat.influenceRating).toBe(61);else expect(s.engine.state.relations.some(r=>r.kind===(d.id==="owner:64"?"alliance":"free-trade"))).toBe(true);
 if(peer?.primaryType==="character" && ["owner:1473","owner:1553"].includes(d.id)){
  const body=injectCard(s.engine,HUMAN,peer,"support"),entry={instanceId:body.id,entryGeneration:body.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support" as const,sourceAbility:"diplomacy" as const,asAbility:"diplomacy" as const};
  c.declarationBlankedAtReveal=true;const ordinary=s.engine["contribution"](entry,c);c.declarationBlankedAtReveal=false;
  expect(s.engine["contribution"](entry,c)).toBe(ordinary*([s.seat.race,s.other.race].includes(s.engine["race"](body)??"")?2:1));
 }
 }snapshot(s);return s;}
