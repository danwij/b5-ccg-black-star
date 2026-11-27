import {reverseScoped} from "./scoped-event-fixtures";
import {describe,expect,it} from "vitest";
import {catalogMap,OWNER_POOL} from "@b5/card-catalog";
import {cardTextBlanked} from "../../engine-kernel/src/stats";
import {HUMAN,NARN,factionOf,must,play} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {hostPolicyIds,hostCard,hostSetup,enterHost,hostRating,probeHostPolicy} from "./host-policy-fixtures";
describe("Live attached enhancement policies / R1 sponsorship and R2 host rulings",()=>{
 it.each(hostPolicyIds)("%s complete printed behavior through sponsorship",id=>{probeHostPolicy(hostCard(id));});
 it.each(hostPolicyIds)("%s unaffordable sponsorship rejects before rotation or entry",id=>{const s=hostSetup(id);s.seat.influenceRating=0;expect(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false);});
 it.each(hostPolicyIds)("%s snapshot reproduces the next action",id=>{const s=probeHostPolicy(hostCard(id)),snap=JSON.parse(JSON.stringify(s.engine.snapshot()));const run=()=>{must(chooseAction(s.engine,NARN,"pass"));const{receipts,...rest}=s.engine.snapshot();return rest;};const first=run();s.engine.restore(snap);expect(run()).toEqual(first);});
 it("Egyptian God refuses ambassadors, hidden zones and its own just-entered instance",()=>{const s=hostSetup("owner:431");expect(s.engine["enhancementAttachmentLegal"](s.subject,s.sponsor)).toBe(false);expect(s.engine["enhancementAttachmentLegal"](s.subject,s.subject)).toBe(false);s.host.zone="hand";expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(false);});
 it("Egyptian God blocks only other players' direct card events",()=>{
  const s=hostSetup("owner:431");enterHost(s);expect(s.engine["eventHostProtected"](NARN,s.host.id,"character")).toBe(true);expect(s.engine["eventHostProtected"](NARN,s.host.id,"faction")).toBe(false);
  const foreign=injectCard(s.engine,NARN,catalogMap().get("fixture.event.double")!,"hand");expect(()=>s.engine["finishPlay"](NARN,foreign.id,s.host.id)).toThrow("protected");const own=injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.double")!,"hand");must(chooseAction(s.engine,HUMAN,"play:"+own.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.host.id));expect(s.host.resolutionDouble).toBe(true);
 });
 it("Egyptian God protects a conflict card while its own enhancement remains a legal Glitch target",()=>{
  const s=hostSetup("owner:431"),def=catalogMap().get("fixture.conflict.diplomacy")!,card=injectCard(s.engine,HUMAN,def,"support"),c=conflictFor(s.engine,s.host.id);c.cardInstanceId=card.id;enterHost(s);s.subject.attachedTo=card.id;expect(s.engine["eventHostProtected"](NARN,c.id,"conflict")).toBe(true);expect(s.engine["eventHostProtected"](NARN,s.subject.id,"enhancement")).toBe(false);s.subject.suppressed=true;expect(s.engine["eventHostProtected"](NARN,c.id,"conflict")).toBe(false);
 });
 it.each(["blank","gone","host-controller"])("Egyptian God updates its event permission after %s",condition=>{const s=hostSetup("owner:431");enterHost(s);if(condition==="blank")s.subject.suppressed=true;else if(condition==="gone")s.engine["removeInstance"](s.subject,"discard");else s.host.controllerSeat=NARN;expect(s.engine["eventHostProtected"](NARN,s.host.id,"character")).toBe(false);});
 it("Exploitation requires a controlled location of another actual race, preserving its loyalty",()=>{
  const s=hostSetup("owner:479");expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(true);const human=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support");expect(s.engine["enhancementAttachmentLegal"](s.subject,human)).toBe(false);s.host.controllerSeat=NARN;expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(false);s.host.controllerSeat=HUMAN;enterHost(s);expect(s.engine["deps"].catalog.get(s.host.definitionId)!.printedRace).toBe("Narn");expect(s.host.capturedFromSeat).toBe(NARN);expect(s.host.suppressed).toBe(true);expect(cardTextBlanked(s.engine.state,s.host,s.engine["deps"].catalog)).toBe(false);
 });
 it("Exploitation restores an actual location text benefit and removes it on source departure",()=>{
  const s=hostSetup("owner:479"),def=hostCard("owner:1546");s.host.definitionId=def.id;s.host.capturedFromSeat=NARN;s.host.suppressed=true;const card=hostCard("owner:461"),base=s.engine["sponsorCost"](s.seat,card);enterHost(s);expect(s.engine["sponsorCost"](s.seat,card)).toBe(Math.ceil((base as number)/2));s.engine["removeInstance"](s.subject,"discard");expect(s.engine["sponsorCost"](s.seat,card)).toBe(base);
 });
 it("Exploitation does not override independent blanking and returns captured suppression when blanked",()=>{
  const s=hostSetup("owner:479");enterHost(s);s.host.textSuppressions=[{id:"test",sourceId:s.subject.id,generation:s.host.entryGeneration,turn:s.engine.state.turn}];expect(cardTextBlanked(s.engine.state,s.host,s.engine["deps"].catalog)).toBe(true);s.host.textSuppressions=[];s.subject.suppressed=true;expect(cardTextBlanked(s.engine.state,s.host,s.engine["deps"].catalog)).toBe(true);s.subject.suppressed=false;expect(cardTextBlanked(s.engine.state,s.host,s.engine["deps"].catalog)).toBe(false);
 });
 it("Badge and Gloves requires an own Psi Corps character and counts only current Psi Cop Inner Circle characters",()=>{
  const s=hostSetup("owner:1476");s.host.controllerSeat=NARN;expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(false);s.host.controllerSeat=HUMAN;enterHost(s);expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(1);s.host.zone="innerCircle";s.host.neutralized=true;expect(s.engine["resist"](s.host,5,"intrigue")).toBe(4);s.host.neutralized=false;s.host.zone="support";expect(s.engine["resist"](s.host,5,"intrigue")).toBe(5);s.engine["damage"](s.host,2,false);expect(s.host.normalDamage).toBe(2);
 });
 it("Badge damage resistance disappears with blanking and composes after halving",()=>{const s=hostSetup("owner:1476");enterHost(s);s.host.zone="innerCircle";expect(s.engine["resist"](s.host,7,"psi",true)).toBe(3);s.subject.suppressed=true;expect(s.engine["resist"](s.host,7,"psi")).toBe(7);s.subject.suppressed=false;s.engine["removeInstance"](s.subject,"discard");expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(0);expect(s.engine["resist"](s.host,7,"psi")).toBe(7);});
 it("projects the Badge and Gloves Conspiracy Mark on its host while the grant is active",()=>{
  const s=hostSetup("owner:1476");
  const visibleMark=(seat:string)=>s.engine.project(seat).cards.find(card=>card.viewRef===s.host.id)?.marks.conspiracy??0;
  expect(visibleMark(HUMAN)).toBe(0);
  enterHost(s);
  expect(visibleMark(HUMAN)).toBe(1);
  expect(visibleMark(NARN)).toBe(1);
  s.subject.suppressed=true;
  expect(visibleMark(HUMAN)).toBe(0);
  s.subject.suppressed=false;
  expect(visibleMark(HUMAN)).toBe(1);
  const attached=structuredClone(s.engine.snapshot());
  s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"conspiracy",amount:1}],[s.host.id]);
  expect(visibleMark(HUMAN)).toBe(0);
  s.engine.restore(attached);
  expect(visibleMark(HUMAN)).toBe(1);
  s.engine["removeInstance"](s.engine.state.instances[s.subject.id],"discard");
  expect(visibleMark(HUMAN)).toBe(0);
 });
 it("Triluminary accepts the current Minbari ambassador, not an ordinary Minbari character",()=>{const s=hostSetup("owner:1562");s.seat.ambassadorInstanceId=s.sponsor.id;expect(s.engine["enhancementAttachmentLegal"](s.subject,s.host)).toBe(false);s.seat.ambassadorInstanceId=s.host.id;enterHost(s);expect(s.engine["markTotal"](s.host,"destiny")).toBe(1);expect(s.engine["markTotal"](s.host,"vorlon")).toBe(1);});
 it("Triluminary does not reduce an existing five, caps a later increase and leaves the reverse direction alone",()=>{
  const s=hostSetup("owner:1562");s.engine.state.tensions["Minbari->Human"]=5;enterHost(s);expect(s.engine.state.tensions["Minbari->Human"]).toBe(5);s.engine["setTension"]("Minbari->Human",2);s.engine["setTension"]("Minbari->Human",5);expect(s.engine.state.tensions["Minbari->Human"]).toBe(4);s.engine["setTension"]("Human->Minbari",5);expect(s.engine.state.tensions["Human->Minbari"]).toBe(5);s.subject.suppressed=true;s.engine["setTension"]("Minbari->Human",5);expect(s.engine.state.tensions["Minbari->Human"]).toBe(5);
 });
 it("Triluminary restores its bestowed Destiny after purging followed by blanking and unblanking",()=>{
  const s=hostSetup("owner:1562");enterHost(s);s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"destiny",amount:1}],[s.host.id]);expect(s.engine["markTotal"](s.host,"destiny")).toBe(0);s.subject.suppressed=true;s.engine["reconcileAttachedMarkPurges"]();s.subject.suppressed=false;expect(s.engine["markTotal"](s.host,"destiny")).toBe(1);
 });
 it("Dwindling Resources blocks fleet repair actions and card repairs but permits location repair",()=>{
  const s=hostSetup("owner:424");enterHost(s);const fleet=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.cruiser")!,"support"),location=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support");fleet.normalDamage=1;location.normalDamage=1;expect(chooseAction(s.engine,HUMAN,"repair:"+fleet.id).ok).toBe(false);const live=s.engine.state.instances[fleet.id];s.engine["applyOps"](HUMAN,s.engine.state.instances[s.subject.id],[{op:"removeNormalDamage",amount:1}],[fleet.id]);expect(live.normalDamage).toBe(1);expect(s.engine["canRepair"](factionOf(s.engine,HUMAN),s.engine.state.instances[location.id])).toBe(true);
 });
 it("Dwindling Resources refuses sponsorship on a faction with three locations",()=>{const s=hostSetup("owner:424");for(const seat of [HUMAN,NARN])for(let n=0;n<3;n++)injectCard(s.engine,seat,catalogMap().get("fixture.human.outpost")!,"support");expect(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id).ok).toBe(false);});
 it("Dwindling Resources discards only after three loyal locations, including neutralized ones",()=>{
  const s=hostSetup("owner:424");enterHost(s);for(let n=0;n<3;n++)injectCard(s.engine,HUMAN,[...catalogMap().values()].find(card=>card.primaryType==="location" && card.printedRace==="Narn")!,"support");must(chooseAction(s.engine,NARN,"pass"));expect(s.subject.zone).toBe("support");for(let n=0;n<3;n++){const card=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support");card.neutralized=true;}must(chooseAction(s.engine,NARN,"pass"));expect(s.subject.zone).toBe("discard");
 });
 it("A foreign faction can sponsor Triluminary using its eligible Minbari IC character",()=>{
  const s=hostSetup("owner:1562");s.seat.race="Human";s.seat.ambassadorInstanceId=s.sponsor.id;const other=factionOf(s.engine,NARN);other.race="Minbari";const foreign=injectCard(s.engine,NARN,s.engine["deps"].catalog.get(s.host.definitionId)!,"innerCircle");other.ambassadorInstanceId=foreign.id;
  must(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));if(s.engine.state.pending?.resume.flow==="attach-enhancement")must(play(s.engine,HUMAN,foreign.id));expect(s.subject.attachedTo).toBe(foreign.id);expect(s.host.rotated).toBe(true);
 });
 it("Triluminary can enhance Neroon when he is the Minbari ambassador",()=>{const s=hostSetup("owner:1562");s.host.definitionId=hostCard("owner:983").id;enterHost(s);expect(s.subject.attachedTo).toBe(s.host.id);});
 it("Badge resistance follows a sampled Psi Cop's actual membership and blanked trait",()=>{
  const s=hostSetup("owner:1476");enterHost(s);const cop=injectCard(s.engine,HUMAN,s.engine["deps"].catalog.get(s.host.definitionId)!,"innerCircle");expect(s.engine["resist"](s.host,5,"intrigue")).toBe(4);cop.controllerSeat=NARN;expect(s.engine["resist"](s.host,5,"intrigue")).toBe(5);cop.controllerSeat=HUMAN;cop.suppressed=true;expect(s.engine["resist"](s.host,5,"intrigue")).toBe(5);
 });
 it("Dwindling Resources' repair ban and mandatory discard are suppressed by blanking",()=>{
  const s=hostSetup("owner:424");enterHost(s);s.subject.suppressed=true;const fleet=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.cruiser")!,"support");fleet.normalDamage=1;expect(s.engine["canRepair"](s.seat,fleet)).toBe(true);for(let n=0;n<3;n++)injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support");must(chooseAction(s.engine,NARN,"pass"));expect(s.subject.zone).toBe("support");s.subject.suppressed=false;must(chooseAction(s.engine,NARN,"pass"));expect(s.subject.zone).toBe("discard");
 });

 it("Glitch may blank Egyptian God itself and reversal restores the host's event protection",()=>{
  const s=hostSetup("owner:431");enterHost(s);const glitch=injectCard(s.engine,NARN,hostCard("owner:590"),"hand");factionOf(s.engine,NARN).influenceRating=30;must(chooseAction(s.engine,NARN,"play:"+glitch.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,s.subject.id));expect(s.engine["eventHostProtected"](NARN,s.host.id,"character")).toBe(false);reverseScoped(s,HUMAN,glitch.definitionId);expect(s.engine["eventHostProtected"](NARN,s.host.id,"character")).toBe(true);
 });
 it("Dwindling Resources does not stop Drazi War Fleet's non-repair Ready damage removal",()=>{
  const s=hostSetup("owner:424");enterHost(s);const fleet=injectCard(s.engine,HUMAN,hostCard("owner:412"),"support");fleet.normalDamage=2;s.engine["finishReady"](new Set());expect(fleet.normalDamage).toBe(1);
 });

 it("Triluminary cannot be sponsored onto a faction with an opposing Shadow Mark",()=>{const s=hostSetup("owner:1562");s.host.marks.shadow=1;expect(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);});
});
