import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,declare,action,settle,pick,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceRestart} from "./finite-services-five-fixtures";

export function collarSetup(){
  const s=serviceSetup("owner:242");s.seat.influenceRating=12;s.other.influenceRating=10;return s;
}
export function runCollar(s:ReturnType<typeof collarSetup>,restart=false,peer?:CardDefinition,mode:"participate"|"attack"|"blank"|"depart"|"transfer"="participate"){
  s.catalog.set("owner:242",{...s.catalog.get("owner:242")!,behaviorRefsByRuleset:{"published-original-v1":"aftermath.collar-gun"}});
  const card=put(s,HUMAN,s.make("collar-conflict","conflict",{},[],"conflict.diplomacy"),"hand");
  const attacker=put(s,HUMAN,s.make("collar-corporate","character",{diplomacy:100},["Corporate"]));
  let target=put(s,NARN,peer??s.make("collar-victim","character",{diplomacy:4}),"innerCircle");
  const c=declare(s,card.id,restart);
  // The retained sample includes ordinary positive Diplomacy characters and
  // Ranger Initiate, whose printed Intrigue/Leadership do not allow Diplomacy participation.
  if(peer&&(peer.printedAbilities.diplomacy??0)===0){
    const paid=s.other.appliedInfluence;
    expect(chooseAction(s.engine,NARN,`oppose:${target.id}:${c.id}`).ok).toBe(false);
    expect(s.other.appliedInfluence).toBe(paid);expect(s.engine.state.instances[target.id].rotated).toBe(false);
    target=put(s,NARN,s.make("collar-positive-victim","character",{diplomacy:4}),"innerCircle");
  }
  action(s,`oppose:${target.id}:${c.id}`,NARN);settle(s,restart);
  action(s,`attack:${attacker.id}:${target.id}:${c.id}`);settle(s,restart);
  expect(s.engine.state.instances[target.id].neutralized).toBe(true);
  expect(s.engine["aftermathTargets"](HUMAN,s.engine.state.conflicts.find(x=>x.id===c.id)!,"character",undefined,s.engine["behavior"](s.subject)!.aftermath)).toContain(target.id);
  s.engine.state.passMarks=[];s.engine.state.cursor=0;s.engine["promptAction"](false);
  for(let n=0;n<30&&s.engine.state.conflicts.find(x=>x.id===c.id)!.status!=="resolved";n++){
    const p=s.engine.snapshot().pending!;
    if(p.resume.flow==="action")action(s,"pass",p.chooserSeat);
    else pick(s,p.options.find(o=>o.id==="decline"||o.id==="pass")?.id??p.options[0].id,restart);
  }
  for(let n=0;n<8&&!s.engine.state.pending?.options.some(o=>o.id===`aftermath:${s.subjectId}`);n++)pick(s,"pass",restart);
  pick(s,`aftermath:${s.subjectId}`,restart);settle(s,restart,target.id);
  expect(s.subject.attachedTo).toBe(target.id);
  expect(s.subject.zone).toBe("support");
  expect(s.engine.state.instances[target.id].zone).toBe("innerCircle");
  // Seed the later healed entry, then use the real Ready boundary to end its old action.
  const victimId=target.id,victim=s.engine.state.instances[victimId];
  victim.normalDamage=0;victim.severeDamage=0;victim.neutralized=false;victim.neutralizedAtTurn=null;
  const next=put(s,HUMAN,s.make("collar-next","conflict",{},[],"conflict.diplomacy"),"hand");
  s.engine.state.turn++;s.engine.state.passMarks=[];s.engine.state.pending=null;s.engine["beginReady"]();
  settle(s,restart);
  const d=declare(s,next.id,restart);
  if(mode==="blank")s.subject.suppressed=true;
  if(mode==="depart")s.engine["moveZone"](s.subject,"discard");
  if(mode==="transfer")s.subject.controllerSeat=NARN;
  let option=`support:${victimId}:${d.id}`;
  if(mode==="attack"){
    const attacked=put(s,HUMAN,s.make("collar-protected-victim","character",{diplomacy:10}));
    action(s,`support:${attacked.id}:${d.id}`);settle(s,restart);
    option=`attack:${victimId}:${attacked.id}:${d.id}`;
  }
  const paid=s.other.appliedInfluence;

  action(s,option,NARN);
  if(mode==="blank"||mode==="depart"){
    expect(s.engine.state.continuityRuleChoice).toBeUndefined();settle(s,restart);
    expect(s.engine.state.conflicts.find(x=>x.id===d.id)!.commitments.some(e=>e.instanceId===victimId)).toBe(true);
    return s;
  }
  expect(s.engine.snapshot().pending?.chooserSeat).toBe(HUMAN);
  expect(s.engine.snapshot().pending?.options.map(o=>o.id)).toEqual(["deny","allow"]);
  pick(s,"deny",restart);
  expect(s.other.appliedInfluence).toBe(paid);
  expect(s.engine.state.instances[victimId].rotated).toBe(false);
  expect(s.engine.state.conflicts.find(x=>x.id===d.id)!.commitments.some(e=>e.instanceId===victimId)).toBe(false);

  action(s,option,NARN);
  if(restart)serviceRestart(s);pick(s,"allow",restart);settle(s,restart);
  expect(s.engine.state.conflicts.find(x=>x.id===d.id)!.commitments.some(e=>e.instanceId===victimId)).toBe(true);
  if(mode==="attack")expect(s.engine.state.attackHistory!.at(-1)!.completed).toBe(true);
  return s;
}
export function probeCollar(d:CardDefinition,peer?:CardDefinition){return runCollar(collarSetup(),false,peer);}
export function propertyCollar(d:CardDefinition){
  const s=collarSetup(),before=s.engine.snapshot();runCollar(s);
  const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};
  s.engine.restore(before);runCollar(s);
  expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(NARN)).toEqual(after.narn);
}
