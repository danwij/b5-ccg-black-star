import {describe,it,expect} from "vitest";
import {abilityRotationIds,abilitySetup,probeAbilityRotation,playAbility,usePermission,rating,HUMAN,NARN,must,play,chooseAction} from "./ability-rotation-fixtures";
import {reverseScoped} from "./scoped-event-fixtures";
describe("ability rotation cards / R1 Teep, Mundane, Used As and costs",()=>{
 it.each(abilityRotationIds)("%s complete printed behavior",id=>{probeAbilityRotation(abilitySetup(id).definition);});
 it.each(abilityRotationIds)("%s settled snapshot replay",id=>{
  const s=abilitySetup(id),snapshot=s.engine.snapshot();playAbility(s);const value=()=>{const {receipts,...state}=s.engine.snapshot();return state;};const first=value();s.engine.restore(snapshot);playAbility({...s,subject:s.engine.state.instances[s.subject.id],payer:s.engine.state.instances[s.payer.id],target:s.engine.state.instances[s.target.id],fleet:s.engine.state.instances[s.fleet.id],host:s.engine.state.instances[s.host.id]});expect(value()).toEqual(first);
 });
 it("Block chooses a teep without requiring or paying a rotation",()=>{const s=abilitySetup("owner:148");s.payer.rotated=true;playAbility(s);expect(s.payer.rotated).toBe(true);expect(rating(s)).toBe(0);});
 it("Block rejects a character not actually using Psi in a current conflict",()=>{const s=abilitySetup("owner:148");s.conflict.commitments[0].sourceAbility="intrigue";expect(s.engine["eventAdditionalTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,s.target)).toBe(false);});
 it("Falsified Orders rejects equality and missing faction marks",()=>{const s=abilitySetup("owner:494");s.fleet.printedDelta.military=9-(s.catalog.get(s.fleet.definitionId)!.printedAbilities.military??0);expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);const p=abilitySetup("owner:494");p.host.marks={};expect(chooseAction(p.engine,HUMAN,`play:${p.subject.id}`).ok).toBe(false);});
 it.each(["owner:1060","owner:1161"])("%s grants repeated actions with fresh controlled teeps",id=>{const s=abilitySetup(id);playAbility(s);usePermission(s);if(id==="owner:1060")s.target.rotated=false;usePermission(s,s.target,s.second);expect(s.second.rotated).toBe(true);if(id==="owner:1161")expect(s.target.normalDamage).toBe(2);});
 it("Pain compares the target's highest ability and uses strict inequality",()=>{const s=abilitySetup("owner:1060");playAbility(s);s.target.printedDelta.diplomacy=3;const p=s.engine["abilityActionPlans"](HUMAN).find(p=>p.payer.id===s.payer.id)!;expect(s.engine["abilityActionTargets"](p).some(t=>t.id===s.target.id)).toBe(false);});
 it("Telepath Block rejects zero Psi and equality",()=>{const s=abilitySetup("owner:1457");playAbility(s);const p=s.engine["abilityActionPlans"](HUMAN).find(p=>p.payer.id===s.payer.id)!;s.target.printedDelta.psi=3;expect(s.engine["abilityActionTargets"](p).some(t=>t.id===s.target.id)).toBe(false);s.target.printedDelta.psi=-3;expect(s.engine["abilityActionTargets"](p).some(t=>t.id===s.target.id)).toBe(false);});
 it("Block uses current Psi at play and its penalty does not follow later source changes",()=>{
  const s=abilitySetup("owner:148");s.payer.normalDamage=4;playAbility(s);expect(rating(s)).toBe(1);s.payer.normalDamage=0;expect(rating(s)).toBe(1);s.engine["expireEndOfTurn"]();expect(rating(s)).toBe(3);
 });
 it("Block reverses the printed penalty and retains its payment",()=>{const s=abilitySetup("owner:148");playAbility(s);reverseScoped(s);expect(rating(s)).toBe(3);expect(s.seat.appliedInfluence).toBe(3);expect(s.payer.rotated).toBe(false);});
 it("Falsified Orders reverses target rotation without refunding its chosen character rotation",()=>{const s=abilitySetup("owner:494");playAbility(s);reverseScoped(s);expect(s.engine.state.instances[s.fleet.id].rotated).toBe(false);expect(s.engine.state.instances[s.payer.id].rotated).toBe(true);});
 it.each(["owner:1060","owner:1161"])("%s expires its permissions at turn end",id=>{const s=abilitySetup(id);playAbility(s);expect(s.engine["abilityActionPlans"](HUMAN).some(p=>p.payer.id===s.payer.id)).toBe(true);s.engine["expireEndOfTurn"]();expect(s.engine["abilityActionPlans"](HUMAN)).toEqual([]);});
 it.each(["owner:1060","owner:1161"])("%s reversal removes permission but preserves subsequent paid actions",id=>{
  const s=abilitySetup(id);playAbility(s);usePermission(s);reverseScoped(s);expect(s.engine["abilityActionPlans"](HUMAN)).toEqual([]);expect(s.engine.state.instances[s.payer.id].rotated).toBe(true);if(id==="owner:1161")expect(s.engine.state.instances[s.target.id].normalDamage).toBe(1);else expect(s.engine.state.instances[s.target.id].rotated).toBe(true);
 });
 it("Psychic Projection accepts a damaged teep even with zero current Psi as the payer",()=>{
  const s=abilitySetup("owner:1161");s.payer.normalDamage=6;expect(rating(s,s.payer)).toBe(0);expect(s.engine["isTeep"](s.payer)).toBe(true);playAbility(s);usePermission(s);expect(s.target.normalDamage).toBe(1);
 });
 it("Psychic Projection uses fully-healed Psi to exclude a damaged teep as its mundane target",()=>{const s=abilitySetup("owner:1161");s.payer.normalDamage=6;expect(s.engine["eventAdditionalTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,s.payer)).toBe(false);});
 it("Psychic Projection does not bind to a returned incarnation of its fixed target",()=>{const s=abilitySetup("owner:1161");playAbility(s);s.engine["removeInstance"](s.target,"discard");s.engine["enterPlay"](s.target,"support",NARN,"returnToPlay");const plan=s.engine["abilityActionPlans"](HUMAN).find(p=>p.payer.id===s.payer.id)!;expect(s.engine["abilityActionTargets"](plan)).toEqual([]);});
 it("Telepath Block follows host control, not enhancement control, and source blanking suspends it",()=>{
  const s=abilitySetup("owner:1457");playAbility(s);s.payer.controllerSeat=NARN;expect(s.engine["abilityActionPlans"](HUMAN).some(p=>p.payer.id===s.payer.id)).toBe(false);expect(s.engine["abilityActionPlans"](NARN).some(p=>p.payer.id===s.payer.id)).toBe(true);s.subject.suppressed=true;expect(s.engine["abilityActionPlans"](NARN).some(p=>p.payer.id===s.payer.id)).toBe(false);s.subject.suppressed=false;s.engine["removeInstance"](s.subject,"discard");expect(s.engine["abilityActionPlans"](NARN).some(p=>p.payer.id===s.payer.id)).toBe(false);
 });
 it("Pain rejects a stale target generation before rotating the selected teep",()=>{
  const s=abilitySetup("owner:1060");playAbility(s);const plan=s.engine["abilityActionPlans"](HUMAN).find(p=>p.payer.id===s.payer.id)!;
  // Keep two legal targets so the genuine target decision is not auto-selected.
  s.host.printedDelta.psi=-10;s.host.printedDelta.diplomacy=-10;s.host.printedDelta.intrigue=-10;s.host.printedDelta.leadership=-10;
  must(chooseAction(s.engine,HUMAN,`ability-permission:${plan.id}:${s.payer.id}`));expect(s.engine.state.pending?.resume.flow).toBe("ability-permission-target");s.target.entryGeneration++;
  expect(play(s.engine,HUMAN,s.target.id).ok).toBe(false);expect(s.engine.state.instances[s.payer.id].rotated).toBe(false);
 });
 it("Falsified Orders rechecks current Intrigue before paying a selected rotation",()=>{
  const s=abilitySetup("owner:494");must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.fleet.id));expect(s.engine.state.pending?.resume.flow).toBe("event-rotation-cost");
  s.payer.normalDamage=8;expect(play(s.engine,HUMAN,s.payer.id).ok).toBe(false);expect(s.engine.state.instances[s.payer.id].rotated).toBe(false);expect(s.engine.state.instances[s.fleet.id].rotated).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
 });
 it("A neutralized-this-turn teep cannot perform a granted action after an unusual ready/heal",()=>{
  const s=abilitySetup("owner:1161");playAbility(s);s.payer.neutralizedAtTurn=s.engine.state.turn;expect(s.engine["abilityActionPlans"](HUMAN).some(p=>p.payer.id===s.payer.id)).toBe(false);
 });
 it("The native ready-action ban prevents repeating that specific granted action",()=>{
  const s=abilitySetup("owner:1060");playAbility(s);usePermission(s);
  s.engine["beginReadyAction"](HUMAN,s.host,s.payer,{preserve:false,banPreviousAction:true});expect(s.payer.rotated).toBe(false);
  expect(s.engine["abilityActionPlans"](HUMAN).some(p=>p.payer.id===s.payer.id)).toBe(false);expect(s.engine["abilityActionPlans"](HUMAN).some(p=>p.payer.id===s.second.id)).toBe(true);
 });
});
