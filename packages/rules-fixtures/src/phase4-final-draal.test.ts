import {it,expect} from "vitest";
import {foreignActionSetup} from "./final-foreign-actions-fixtures";
import {put,action,pick,settle,owned,declare,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";

function replaceDraal(restart=false){
 const s=foreignActionSetup("owner:402"),old=put(s,HUMAN,s.catalog.get("owner:403")!,"innerCircle");
 const enhancement=put(s,HUMAN,s.make("draal-transfer-enhancement","enhancement",{})),aftermath=put(s,HUMAN,s.make("draal-transfer-aftermath","aftermath",{}));
 enhancement.attachedTo=old.id;aftermath.attachedTo=old.id;
 const enhancementGeneration=enhancement.entryGeneration,aftermathGeneration=aftermath.entryGeneration,paid=s.seat.appliedInfluence;
 action(s,`replace:${old.id}:${s.subjectId}`);settle(s,restart,"confirm");
 expect(owned(s,old.id).zone).toBe("removed");expect(s.subject.zone).toBe("innerCircle");expect(s.seat.appliedInfluence-paid).toBe(0);
 for(const attachment of [enhancement,aftermath])expect(owned(s,attachment.id).attachedTo).toBe(s.subjectId);
 expect(owned(s,enhancement.id).entryGeneration).toBe(enhancementGeneration);expect(owned(s,aftermath.id).entryGeneration).toBe(aftermathGeneration);
 return s;
}
for(const restart of [false,true]){
 it(`Draal Caretaker replaces actual Draal and transfers attachments without replay restart=${restart}`,()=>{replaceDraal(restart);});
 it(`Draal Caretaker requires replacement rather than ordinary sponsorship restart=${restart}`,()=>{
  const s=foreignActionSetup("owner:402"),paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`sponsor:${s.subjectId}`).ok).toBe(false);
  expect(s.subject.zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(paid);
 });
 it(`Draal applies exactly five to a native Babylon4 conflict and rejects an ordinary conflict restart=${restart}`,()=>{
  const s=replaceDraal(restart),source=put(s,HUMAN,s.catalog.get("owner:113")!,"hand"),conflict=declare(s,source.id,restart);
  const ordinary=serviceConflict(s,"diplomacy"),before=s.engine["conflictStrength"](conflict).support;
  action(s,`activate:${s.subjectId}`);
  expect(s.engine.state.pending?.options.some(o=>o.id===ordinary.id)).toBe(false);
  if(s.engine.state.pending?.options.some(o=>o.id===conflict.id))pick(s,conflict.id,restart);
  expect(s.engine.state.pending?.resume.flow).toBe("activated-conflict-strength");
  pick(s,`support:${HUMAN}:5`,restart);settle(s,restart);
  expect(s.subject.rotated).toBe(true);expect(s.engine["conflictStrength"](s.engine.state.conflicts.find(c=>c.id===conflict.id)!).support-before).toBe(5);
  expect(s.engine["conflictStrength"](s.engine.state.conflicts.find(c=>c.id===ordinary.id)!).support).toBe(0);
 });
 it(`Draal sponsors actual Zathras at three with native sponsor rotation restart=${restart}`,()=>{
  const s=replaceDraal(restart),zathras=put(s,HUMAN,s.catalog.get("owner:1727")!,"hand"),paid=s.seat.appliedInfluence;
  action(s,`sponsor:${zathras.id}`);settle(s,restart,s.subjectId);
  expect(owned(s,zathras.id).zone).toBe("support");expect(s.seat.appliedInfluence-paid).toBe(3);expect(s.subject.rotated).toBe(true);
 });
 it(`Draal becomes attackable only after his actual current-entry attack restart=${restart}`,()=>{
  const s=replaceDraal(restart),c=serviceConflict(s,"intrigue"),weak=put(s,NARN,s.make("draal-weak-opponent","character",{intrigue:1})),strong=put(s,NARN,s.make("draal-strong-opponent","character",{intrigue:6}));
  // Marked Out creates genuine, ready participants. Ordinary participation
  // would rotate them and make a subsequent attack unavailable independently
  // of Draal's protection, which would not distinguish this rule.
  for(const [actor,targetId] of [[HUMAN,s.subjectId],[NARN,strong.id]]){
   const marked=put(s,actor,s.catalog.get("owner:868")!,"hand");action(s,`play:${marked.id}`,actor);
   const pending=s.engine.snapshot().pending!,plans=pending.resume.plans as Array<{targetId:string;conflictId:string}>;
   expect(pending.resume.flow).toBe("participant-tactic-target");
   const selected=plans.findIndex(p=>p.targetId===targetId&&p.conflictId===c.id);expect(selected).toBeGreaterThanOrEqual(0);
   pick(s,String(selected),restart);settle(s,restart);
  }
  action(s,`oppose:${weak.id}:${c.id}`,NARN);settle(s,restart);
  const attack=`attack:${strong.id}:${s.subjectId}:${c.id}`;
  expect(s.engine["actionOptions"](NARN).some(o=>o.id===attack)).toBe(false);
  action(s,`attack:${s.subjectId}:${weak.id}:${c.id}`);settle(s,restart);
  expect(s.engine.state.attackHistory?.some(a=>a.attackerId===s.subjectId&&a.attackerGeneration===s.subject.entryGeneration&&a.turn===s.engine.state.turn)).toBe(true);
  expect(s.engine["actionOptions"](NARN).some(o=>o.id===attack)).toBe(true);
 });
}
