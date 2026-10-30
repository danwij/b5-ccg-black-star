import {ownerFaceFromPublic} from "./public-card-face";
import {expect,it} from "vitest";
import {MatchSession} from "./match-session";
import {setup,humanRefs,HUMAN,NARN,must,injectCard,snapshot} from "../../../packages/rules-fixtures/src/human-completion-five-fixtures";
for(const id of Object.keys(humanRefs))it(`${id} MatchSession native printed action and choices`,async()=>{
 const s=setup(id,id==="owner:735"?"support":"hand"),client=new MatchSession();client.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;
 client["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));client.observation=s.engine.project(HUMAN);};
 if(id==="owner:1088"){
  s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);client.observation=s.engine.project(HUMAN);await client.chooseLegalAction(`sponsor:${s.subject.id}`);
  for(let n=0;n<6 && !s.subject.protectedCharacter;n++){const p=s.engine.state.pending!;await client.chooseLegalAction(p.options.find(o=>o.id===s.host.id)?.id??p.options.find(o=>o.id===HUMAN)?.id??p.options[0].id);}
  expect(s.engine.state.instances[s.subject.id].protectedCharacter?.id).toBe(s.host.id);expect(s.engine.state.instances[s.subject.id].attachedTo).toBe(s.host.id);const observed=s.engine.project(NARN).cards.find(c=>c.viewRef===s.subject.id)!;expect(observed.protection?.targetRef).toBe(s.host.id);expect(ownerFaceFromPublic(observed).rulesText).toContain(`\nProtects: ${s.catalog.get(s.host.definitionId)!.name}`);s.engine.state.instances[s.subject.id].faceDown=true;expect(s.engine.project(NARN).cards.find(c=>c.viewRef===s.subject.secretKey)?.protection).toBeUndefined();expect(s.engine.project(HUMAN).cards.find(c=>c.viewRef===s.subject.id)?.protection?.targetRef).toBe(s.host.id);s.engine.state.instances[s.subject.id].faceDown=false;
 }else if(id==="owner:735"){
  const card=injectCard(s.engine,HUMAN,s.catalog.get("owner:515")!,"hand");for(const c of Object.values(s.engine.state.instances))if(c.zone==="hand"&&c.ownerSeat===HUMAN&&c.id!==card.id)s.engine["moveZone"](c,"discard");
  s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);client.observation=s.engine.project(HUMAN);await client.chooseLegalAction(`activate:${s.subject.id}`);
  if(s.engine.state.pending?.resume.flow==="immediate-declaration-source")await client.chooseLegalAction(`declare:${card.id}`);
  const p=s.engine.state.pending!,o=p.options.find(o=>o.id===NARN||o.id.endsWith(":"+NARN));if(o)await client.chooseLegalAction(o.id);expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===card.id)?.status).toBe("initiated");
 }else{
  for(const key of Object.keys(s.engine.state.tensions))s.engine.state.tensions[key]=1;s.engine.state.phase="conflict";s.seat.conflictDeclared=false;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();client.observation=s.engine.project(HUMAN);await client.chooseLegalAction(`declare:${s.subject.id}`);const p=s.engine.state.pending!,o=p.options.find(o=>o.id===NARN||o.id.endsWith(":"+NARN));if(o)await client.chooseLegalAction(o.id);expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)?.targetFactionSeat).toBe(NARN);
 }snapshot(s);
});
