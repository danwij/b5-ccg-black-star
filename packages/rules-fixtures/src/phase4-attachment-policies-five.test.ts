import {describe,it,expect} from "vitest";
import {withProjectionStatCache} from "../../engine-kernel/src/stats";
import {attachmentBatchIds,attachmentSetup,runAttachment,sponsorAttachment,attachmentAction,settleAttachment,HUMAN,NARN,chooseModifier,actionModifier,must,injectCard} from "./attachment-policies-five-fixtures";
describe("Attachment policies / R1 actions, enhancements, victory; R2:p59:e2-e6,p68:e10,p91:e3",()=>{
 for(const id of attachmentBatchIds){it(`${id} native sponsorship and material result`,()=>runAttachment(attachmentSetup(id)));it(`${id} resumes each choice`,()=>runAttachment(attachmentSetup(id),true));}
 it("Preeminence cannot enter before the Shadow War has begun",()=>{const s=attachmentSetup("owner:1126");s.engine.state.shadowWarHasBegun=false;expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);expect(()=>s.engine["enterPlay"](s.subject,"support",HUMAN)).toThrow();});
 it("Preeminence removal restores the ordinary agenda and strict ties fail its victory",()=>{const s=sponsorAttachment(attachmentSetup("owner:1126"));s.other.influenceRating=s.seat.influenceRating;expect(s.engine["preeminenceVictory"](HUMAN)).toBe(false);s.engine["removeInstance"](s.subject,"discard");expect(s.engine["behavior"](s.engine.state.instances[s.agendaId])!.agenda!.major).toBe(false);});
 it("Preeminence follows a live attachment and its effective behavior", () => {
  const s = sponsorAttachment(attachmentSetup("owner:1126"));
  const agenda = s.engine.state.instances[s.agendaId];
  const major = () => s.engine["behavior"](agenda)?.agenda?.major;
  const check = (expected: boolean) => {
   expect(major()).toBe(expected);
   expect(withProjectionStatCache(s.engine.state, s.catalog, major)).toBe(expected);
  };
  check(true);
  s.subject.suppressed = true;
  check(false);
  s.subject.suppressed = false;
  s.subject.neutralized = true;
  check(false);
  s.subject.neutralized = false;
  s.subject.attachedTo = s.ownId;
  check(false);
  s.subject.attachedTo = agenda.id;
  check(true);
  s.subject.attachedTo = null;
  const copy = injectCard(s.engine, HUMAN, s.catalog.get("owner:757")!, "support");
  copy.attachedTo = agenda.id;
  check(false);
  copy.copiedCard = { generation: copy.entryGeneration, scope: "all", definition: s.definition };
  check(true);
 });
 it("Quarantine permits exactly three global copies and rejects a fourth through native entry",()=>{const s=attachmentSetup("owner:1180");for(let n=0;n<3;n++)s.engine["enterPlay"](injectCard(s.engine,n%2?NARN:HUMAN,s.definition,"hand"),"support",n%2?NARN:HUMAN);expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);expect(()=>s.engine["enterPlay"](s.subject,"support",HUMAN)).toThrow();});
 it("Quarantine movement rejects a newly promoted offered destination without spending",()=>{const s=sponsorAttachment(attachmentSetup("owner:1180")),destination=injectCard(s.engine,NARN,s.catalog.get(s.own.definitionId)!,"support");attachmentAction(s);s.engine["moveZone"](destination,"innerCircle");const before=s.seat.appliedInfluence;expect(chooseModifier(s,destination.id).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(before);});
 it("Knowledge, Then Action nests as faction actions and excludes the rotating hosts",()=>{const s=sponsorAttachment(attachmentSetup("owner:757"));const otherHost=injectCard(s.engine,HUMAN,s.catalog.get(s.own.definitionId)!,"support"),second=injectCard(s.engine,HUMAN,s.definition,"support");second.attachedTo=otherHost.id;attachmentAction(s);must(chooseModifier(s,`attachment-action:${second.id}:${second.entryGeneration}`));expect(s.engine.state.immediateActionBurst?.remaining).toBe(3);expect(s.engine["canRotateCard"]({...s.own,rotated:false},HUMAN)).toBe(false);expect(s.engine["canRotateCard"]({...otherHost,rotated:false},HUMAN)).toBe(false);expect(s.engine["actionChanceOrdinal"](HUMAN)).toBeGreaterThan(1);});
 it("Man for All Seasons does not retroactively affect a conflict initiated before entry",()=>{const s=attachmentSetup("owner:860");s.engine["applyInitiationSupport"](s.conflict);sponsorAttachment(s);expect(s.engine["seasonsOpposition"](s.conflict)).toBe(0);});
 it("Independence offers its discard challenge only to the location's controller",()=>{const s=runAttachment(attachmentSetup("owner:689"));s.engine.state.phase="conflict";s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine.state.pending=null;s.seat.conflictDeclared=false;s.engine["promptConflict"]();must(chooseModifier(s,`declare-discard:${s.subject.id}:${s.subject.entryGeneration}`));if(s.engine.snapshot().pending?.resume.flow==="generated-discard-type")must(chooseModifier(s,"military"));const generated=s.engine.state.conflicts.find(c=>c.discardSourceOnWin?.id===s.subject.id)!;expect(generated.hostMilitaryOpposition?.id).toBe(s.locationId);expect(s.engine["conflictStrength"](generated).opposition).toBe(4);s.engine.state.instances[s.locationId].printedDelta.military=2;expect(s.engine["conflictStrength"](generated).opposition).toBe(6);});
});
