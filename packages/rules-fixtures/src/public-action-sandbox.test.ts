import {restorePublicWorld} from "../../engine-kernel/src/public-world-state";
import {beginCardAction} from "../../engine-kernel/src/action-lifetime";
import { OWNER_POOL } from "@b5/card-catalog";
import { injectCard } from "./card-matrix/inject";
import { expect, it, vi } from "vitest";
import { Engine, exportPublicHealing, simulatePublicHealing, NativePlanningAgent, HeuristicAgent, runSeatAgents, inspectPublicReconstruction } from "@b5/engine-kernel";
import { startAction, HUMAN, NARN, cards, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

it("executes isolated native healing using only exported public data", () => {
  const engine = startAction(), catalog = engine["deps"].catalog, target = cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  target.normalDamage = 1; engine["promptAction"](false);
  const packet = exportPublicHealing(engine,HUMAN,catalog)!; expect(packet).toBeDefined();
  const before = engine.snapshot(), outcome = simulatePublicHealing(packet,`heal:${target.id}`,packet.binding,catalog.values());
  expect(engine.snapshot()).toEqual(before);
  expect(outcome.cards.find(c=>c.viewRef===target.id)!.normalDamage).toBe(0);
  expect(outcome.cards.find(c=>c.viewRef===target.id)!.rotated).toBe(true);
  const hidden = Object.values(engine.state.instances).find(c=>c.ownerSeat===NARN && c.zone==="hand")!;
  hidden.definitionId="fixture.event.power"; engine.state.deckOrder[NARN].reverse();
  expect(exportPublicHealing(engine,HUMAN,catalog)).toEqual(packet);
  must(chooseAction(engine,HUMAN,`heal:${target.id}`));
  const actual=engine.project(HUMAN).cards.find(c=>c.viewRef===target.id)!;
  expect(outcome.cards.find(c=>c.viewRef===target.id)!.normalDamage).toBe(actual.normalDamage);
  expect(()=>simulatePublicHealing(packet,"buy",packet.binding,catalog.values())).toThrow("Unsupported");
  expect(()=>simulatePublicHealing(packet,`heal:${target.id}`,{...packet.binding,version:packet.binding.version+1},catalog.values())).toThrow("Stale");
});

it("refuses unexported active effects and private continuations", () => {
  const engine=startAction(), catalog=engine["deps"].catalog, target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  target.normalDamage=1; engine["promptAction"](false);
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeDefined();
  target.directedEventPlan={generation:target.entryGeneration,targetId:null,choice:{decline:true}};
  const continuationIssues:string[]=[];
  expect(exportPublicHealing(engine,HUMAN,catalog,continuationIssues)).toBeUndefined();
  expect(continuationIssues).toEqual(["Active private directed-event continuation."]);
  delete target.directedEventPlan;
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeDefined();
  target.ignoreNormalDamageUntilEot=true;
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  delete target.ignoreNormalDamageUntilEot;
  engine.state.resumeStack.push({type:"after-action",actor:HUMAN,substantive:true});
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
});

it("runs the native planner through the normal controller and validator", async () => {
  const engine=startAction(), catalog=engine["deps"].catalog, target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  catalog.set(target.definitionId,{...catalog.get(target.definitionId)!,printedAbilities:{diplomacy:5}});
  target.normalDamage=2; engine["promptAction"](false);
  engine.state.pending!.options=engine.state.pending!.options.filter(o=>o.id===`heal:${target.id}` || o.id==="pass");
  const report=await runSeatAgents(engine,{[HUMAN]:new NativePlanningAgent(catalog.values())},{maxSteps:8,deadlineMs:5000},1);
  expect(report.decisions).toBe(1); expect(target.normalDamage).toBe(0); expect(target.rotated).toBe(true);
});

it("simulates two recovery actions with explicit intervening passes and independent branches", () => {
  const engine=startAction(), catalog=engine["deps"].catalog, first=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const second=injectCard(engine,HUMAN,catalog.get(first.definitionId)!,"support");
  first.normalDamage=1; second.normalDamage=1; engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!, before=engine.snapshot();
  const outcome=simulatePublicHealing(packet,`heal:${first.id}`,packet.binding,catalog.values(),`heal:${second.id}`);
  expect(outcome.actions).toEqual([`heal:${first.id}`,`heal:${second.id}`]); expect(outcome.assumptions).toEqual([`${NARN} passes`]);
  for(const target of [first,second])expect(outcome.cards.find(c=>c.viewRef===target.id)!.normalDamage).toBe(0);
  expect(engine.snapshot()).toEqual(before);
  const alternate=simulatePublicHealing(packet,`heal:${second.id}`,packet.binding,catalog.values());
  expect(alternate.cards.find(c=>c.viewRef===first.id)!.normalDamage).toBe(1);
  expect(()=>simulatePublicHealing(packet,`heal:${first.id}`,packet.binding,catalog.values(),`heal:${first.id}`)).toThrow("unavailable");
});
it("rejects two full repairs that compete for the same influence", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const definition=[...catalog.values()].find(d=>d.id==="fixture.human.cruiser")!;
  const first=injectCard(engine,HUMAN,definition,"support"), second=injectCard(engine,HUMAN,definition,"support");
  first.normalDamage=3; second.normalDamage=3;
  const seat=engine.state.factions.find(f=>f.seatId===HUMAN)!; seat.influenceRating=4; seat.appliedInfluence=0;
  engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet.options).toContain(`repair:${first.id}`); expect(packet.options).toContain(`repair:${second.id}`);
  expect(()=>simulatePublicHealing(packet,`repair:${first.id}`,packet.binding,catalog.values(),`repair:${second.id}`)).toThrow("continuation");
  expect(first.normalDamage).toBe(3); expect(seat.appliedInfluence).toBe(0);
});


it("recruits a fleet then contributes its native military strength without touching live state", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const recruit=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"hand");
  engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating=12;
  const conflict=conflictFor(engine,cards(engine.state,NARN,"fixture.narn.ambassador")[0].id,"military");
  conflict.commitments=[]; conflict.rewardMargin=3;
  engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet).toBeDefined(); expect(packet.options).toContain(`sponsor:${recruit.id}`);
  const before=engine.snapshot();
  const result=simulatePublicHealing(packet,`sponsor:${recruit.id}`,packet.binding,catalog.values(),`support:${recruit.id}:${conflict.id}`);
  expect(engine.snapshot()).toEqual(before);
  expect(result.cards.find(c=>c.viewRef===recruit.id)?.zone).toBe("support");
  expect(result.conflicts[0].currentStrength!.support).toBeGreaterThan(0);
  must(chooseAction(engine,HUMAN,`sponsor:${recruit.id}`));
  for(let i=0;i<6 && engine.state.pending?.resume.flow!=="action";i++) {
    const p=engine.state.pending!;
    must(play(engine,p.chooserSeat,p.resume.flow==="response"?"decline":p.options[0].id));
  }
  must(chooseAction(engine,NARN,"pass"));
  const resumedIssues:string[]=[];
  const resumed=exportPublicHealing(engine,HUMAN,catalog,resumedIssues);
  expect(resumedIssues,JSON.stringify(resumedIssues)).toEqual([]); expect(resumed).toBeDefined();
  expect(resumed!.cards.find(c=>c.ref===recruit.id)).toMatchObject({lastEntryMethod:"sponsor",sponsoredAtTurn:engine.state.turn,sponsoredBySeat:HUMAN});
  expect(resumed).not.toHaveProperty("paymentReceipts");
  const receipts=structuredClone(engine.state.paymentReceipts!);
  expect(receipts.length).toBeGreaterThan(0);
  for(const corruption of [
    {unknownPrivateChoice:"concealed"},
    {payer:NARN},
    {refunded:true},
    {amount:-1},
    {restricted:[{id:"concealed-grant",amount:1}]},
    {discount:2},
    {eventSourceId:"private-event"}
  ]) {
    engine.state.paymentReceipts=structuredClone(receipts);
    Object.assign(engine.state.paymentReceipts[0],corruption);
    expect(inspectPublicReconstruction(engine,HUMAN,catalog).issues).toContain("Unsupported ordinary payment history.");
  }
  engine.state.paymentReceipts=receipts;
  const resumedResult=simulatePublicHealing(JSON.parse(JSON.stringify(resumed)),`support:${recruit.id}:${conflict.id}`,resumed!.binding,catalog.values());
  expect(resumedResult.conflicts[0].currentStrength).toEqual(result.conflicts[0].currentStrength);
  must(chooseAction(engine,HUMAN,`support:${recruit.id}:${conflict.id}`));
  expect(result.conflicts[0].currentStrength).toEqual(engine.project(HUMAN).conflicts[0].currentStrength);
});

it("combines two participants and rejects stale or modified commitments", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const first=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const second=injectCard(engine,HUMAN,catalog.get(first.definitionId)!,"support");
  const conflict=conflictFor(engine,cards(engine.state,NARN,"fixture.narn.ambassador")[0].id);
  conflict.commitments=[]; conflict.rewardMargin=2; engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  const one=simulatePublicHealing(packet,`support:${first.id}:${conflict.id}`,packet.binding,catalog.values());
  const two=simulatePublicHealing(packet,`support:${first.id}:${conflict.id}`,packet.binding,catalog.values(),`support:${second.id}:${conflict.id}`);
  expect(one.conflicts[0].currentStrength!.support).toBe(1);
  expect(two.conflicts[0].currentStrength!.support).toBe(2);
  conflict.commitments=[{instanceId:first.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy",entryGeneration:first.entryGeneration+1}];
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  conflict.commitments[0].entryGeneration=first.entryGeneration;
  conflict.commitments[0].highestTraitAbility=true;
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
});


it("does not reuse a rotated sponsor for a second recruitment", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const first=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"hand");
  const second=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"hand");
  engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating=12;
  engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet.options).toContain(`sponsor:${second.id}`);
  expect(()=>simulatePublicHealing(packet,`sponsor:${first.id}`,packet.binding,catalog.values(),`sponsor:${second.id}`)).toThrow("unavailable");
});

it("chooses a legal recruitment plan through the controller and remains invariant to hidden cards", async () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const recruit=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"hand");
  engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating=12;
  const conflict=conflictFor(engine,cards(engine.state,NARN,"fixture.narn.ambassador")[0].id,"military");
  conflict.commitments=[]; conflict.rewardMargin=3; engine["promptAction"](false);
  engine.state.pending!.options=engine.state.pending!.options.filter(o=>o.id===`sponsor:${recruit.id}` || o.id==="pass");
  const observation=engine.project(HUMAN), simulation=exportPublicHealing(engine,HUMAN,catalog)!;
  const agent=new NativePlanningAgent(catalog.values());
  const input={observation,simulation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:8,deadlineMs:5000}};
  const selected=await agent.decide(input);
  expect(selected.command.args.optionIds).toEqual([`sponsor:${recruit.id}`]);
  const hidden=Object.values(engine.state.instances).find(c=>c.ownerSeat===NARN && c.zone==="hand")!;
  hidden.definitionId="fixture.event.power"; engine.state.deckOrder[NARN].reverse();
  expect(exportPublicHealing(engine,HUMAN,catalog)).toEqual(simulation);
  expect((await agent.decide({...input,simulation:exportPublicHealing(engine,HUMAN,catalog)})).command.args.optionIds).toEqual(selected.command.args.optionIds);
  must(engine.apply(HUMAN,selected.command));
});


it("uses the native follow-up to prefer a recruit that reaches the conflict threshold", async () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const base=catalog.get("fixture.human.cruiser")!;
  const weak={...base,id:"fixture.weak-fleet",printedAbilities:{military:1}}, strong={...base,id:"fixture.strong-fleet",printedAbilities:{military:5}};
  catalog.set(weak.id,weak); catalog.set(strong.id,strong);
  const first=injectCard(engine,HUMAN,weak,"hand"), second=injectCard(engine,HUMAN,strong,"hand");
  engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating=12;
  const conflict=conflictFor(engine,cards(engine.state,NARN,"fixture.narn.ambassador")[0].id,"military");
  conflict.commitments=[]; conflict.rewardMargin=3; engine["promptAction"](false);
  const observation=engine.project(HUMAN), simulation=exportPublicHealing(engine,HUMAN,catalog)!;
  // Hold immediate preferences fixed to test the contribution of native lookahead.
  const ranking=vi.spyOn(HeuristicAgent.prototype,"rank").mockReturnValue([
    {id:`sponsor:${first.id}`,score:10,reason:"Immediate preference"},
    {id:`sponsor:${second.id}`,score:9,reason:"Immediate preference"}
  ]);
  try {
    const agent=new NativePlanningAgent(catalog.values());
    const input={observation,simulation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:8,deadlineMs:5000}};
    expect((await agent.decide({...input,budget:{maxSteps:1,deadlineMs:5000}})).command.args.optionIds).toEqual([`sponsor:${first.id}`]);
    expect((await agent.decide(input)).command.args.optionIds).toEqual([`sponsor:${second.id}`]);
  } finally { ranking.mockRestore(); }
});


it("reconstructs a natively declared and revealed conflict card", () => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const conflict=engine.state.conflicts[0], actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  expect(conflict.cardInstanceId).toBeTruthy(); expect(conflict.status).toBe("initiated");
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet).toBeDefined();
  expect(packet.conflicts![0].source?.ref).toBe(conflict.cardInstanceId);
  expect(conflict.monitoredInitiator).toEqual({actor:HUMAN,origin:"voluntary"});
  expect(JSON.stringify(packet)).not.toContain("monitoredInitiator");
  const provenance=conflict.monitoredInitiator;
  conflict.monitoredInitiator={...provenance!,unknown:true} as typeof provenance;
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  conflict.monitoredInitiator={actor:"not-a-seat",origin:"mandatory"};
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  conflict.monitoredInitiator=provenance;
  const before=engine.snapshot();
  const result=simulatePublicHealing(packet,`support:${actor.id}:${conflict.id}`,packet.binding,catalog.values());
  expect(engine.snapshot()).toEqual(before);
  must(chooseAction(engine,HUMAN,`support:${actor.id}:${conflict.id}`));
  expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
  const commitment=engine.state.conflicts[0].commitments.find(entry=>entry.instanceId===actor.id)!;
  expect(commitment.monitoredCause).toEqual({actor:HUMAN,origin:"voluntary"});
  expect(JSON.stringify(packet)).not.toContain("monitoredCause");
});


it("recruits then supports a revealed military conflict and preserves hidden-information isolation", () => {
  const engine=startAction({humanThird:"fixture.conflict.military",declareHuman:true}), catalog=engine["deps"].catalog;
  const conflict=engine.state.conflicts[0];
  const recruit=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"hand");
  engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating=12; engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet).toBeDefined();
  const hidden=Object.values(engine.state.instances).find(c=>c.ownerSeat===NARN && c.zone==="hand")!;
  hidden.definitionId="fixture.event.power"; engine.state.deckOrder[NARN].reverse();
  expect(exportPublicHealing(engine,HUMAN,catalog)).toEqual(packet);
  const outcome=simulatePublicHealing(JSON.parse(JSON.stringify(packet)),`sponsor:${recruit.id}`,packet.binding,catalog.values(),`support:${recruit.id}:${conflict.id}`);
  must(chooseAction(engine,HUMAN,`sponsor:${recruit.id}`));
  for(let i=0;i<6 && engine.state.pending?.resume.flow!=="action";i++) {
    const p=engine.state.pending!; must(play(engine,p.chooserSeat,p.resume.flow==="response"?"decline":p.options[0].id));
  }
  must(chooseAction(engine,NARN,"pass")); must(chooseAction(engine,HUMAN,`support:${recruit.id}:${conflict.id}`));
  expect(outcome.conflicts).toEqual(engine.project(HUMAN).conflicts);
});

it("rejects concealed, missing, stale, and unsupported conflict sources", () => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const conflict=engine.state.conflicts[0], source=engine.state.instances[conflict.cardInstanceId!];
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet).toBeDefined();
  const tampered=structuredClone(packet); tampered.conflicts![0].source!.generation++;
  expect(()=>simulatePublicHealing(tampered,packet.options[0],packet.binding,catalog.values())).toThrow("Invalid public conflict source");
  source.faceDown=true; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined(); source.faceDown=false;
  conflict.declarationSourceGeneration!++; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined(); conflict.declarationSourceGeneration!--;
  delete engine.state.instances[source.id]; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined(); engine.state.instances[source.id]=source;
  const definition=catalog.get(source.definitionId)!;
  catalog.set(source.definitionId,{...definition,behaviorRefsByRuleset:{...definition.behaviorRefsByRuleset,[engine.state.manifest.rulesetId]:"conflict.resolve-first"}});
  conflict.behaviorId="conflict.resolve-first";
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
});


it.each(["permanent", "endOfTurn", "whileSourceInPlay", "whileSourceRotated"] as const)("reconstructs public %s modifiers through native participation", until => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const source=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const target=injectCard(engine,HUMAN,catalog.get(source.definitionId)!,"support");
  const conflict=engine.state.conflicts[0];
  source.normalDamage=1; target.printedDelta.diplomacy=1;
  target.continuous.push({sourceId:source.id,sourceGeneration:source.entryGeneration,ability:"diplomacy",amount:2,until,createsPsi:false});
  engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!; expect(packet).toBeDefined();
  const before=engine.snapshot();
  const result=simulatePublicHealing(JSON.parse(JSON.stringify(packet)),`heal:${source.id}`,packet.binding,catalog.values(),`support:${target.id}:${conflict.id}`);
  expect(engine.snapshot()).toEqual(before);
  expect(result.conflicts[0].currentStrength!.support).toBe(4);
  must(chooseAction(engine,HUMAN,`heal:${source.id}`)); must(chooseAction(engine,NARN,"pass"));
  must(chooseAction(engine,HUMAN,`support:${target.id}:${conflict.id}`));
  expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
  expect(result.cards.find(c=>c.viewRef===target.id)?.abilities).toEqual(engine.project(HUMAN).cards.find(c=>c.viewRef===target.id)?.abilities);
  packet.cards.find(c=>c.ref===target.id)!.modifiers[0].amount=99;
  expect(target.continuous[0].amount).toBe(2);
});

it("keeps rotation-dependent bonuses inactive until their public source rotates", () => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const source=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const target=injectCard(engine,HUMAN,catalog.get(source.definitionId)!,"support");
  target.continuous.push({sourceId:source.id,sourceGeneration:source.entryGeneration,ability:"diplomacy",amount:3,until:"whileSourceRotated",createsPsi:false});
  engine["promptAction"](false); const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  const conflict=engine.state.conflicts[0];
  const result=simulatePublicHealing(packet,`support:${target.id}:${conflict.id}`,packet.binding,catalog.values());
  expect(result.conflicts[0].currentStrength!.support).toBe(1);
});

it("rejects hidden, stale, and action-linked modifier sources", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0]; target.normalDamage=1;
  const source=injectCard(engine,HUMAN,catalog.get(target.definitionId)!,"support");
  const modifier={sourceId:source.id,sourceGeneration:source.entryGeneration,ability:"diplomacy" as const,amount:2,until:"permanent" as const,createsPsi:false};
  target.continuous.push(modifier); engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!; expect(packet).toBeDefined();
  const forged=structuredClone(packet); forged.cards.find(c=>c.ref===target.id)!.modifiers[0].sourceGeneration!++;
  expect(()=>simulatePublicHealing(forged,`heal:${target.id}`,packet.binding,catalog.values())).toThrow("Unsupported public ability modifier");
  source.faceDown=true; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined(); source.faceDown=false;
  modifier.sourceGeneration++; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined(); modifier.sourceGeneration--;
  target.continuous[0].cardActionId="unexported-action";
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
});


it("reconstructs Veteran Fleet and its host for native conflict participation", () => {
  const engine=startAction({humanThird:"fixture.conflict.military",declareHuman:true}), catalog=engine["deps"].catalog;
  const definition=OWNER_POOL.find(c=>c.name==="Veteran Fleet")!; catalog.set(definition.id,definition);
  const host=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"support");
  const attachment=injectCard(engine,HUMAN,definition,"support"); attachment.attachedTo=host.id;
  engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!; expect(packet).toBeDefined();
  expect(packet.cards.find(c=>c.ref===attachment.id)?.attachment).toEqual({hostRef:host.id,hostGeneration:host.entryGeneration});
  const conflict=engine.state.conflicts[0], before=engine.snapshot();
  const result=simulatePublicHealing(JSON.parse(JSON.stringify(packet)),`support:${host.id}:${conflict.id}`,packet.binding,catalog.values());
  expect(engine.snapshot()).toEqual(before);
  must(chooseAction(engine,HUMAN,`support:${host.id}:${conflict.id}`));
  expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
  expect(result.conflicts[0].currentStrength!.support).toBe((catalog.get(host.definitionId)!.printedAbilities.military ?? 0)+1);
});

it("reconstructs Latent Telepath using native Psi creation", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const definition=OWNER_POOL.find(c=>c.name==="Latent Telepath")!; catalog.set(definition.id,definition);
  const host=injectCard(engine,HUMAN,catalog.get("fixture.human.diplomat")!,"support");
  const attachment=injectCard(engine,HUMAN,definition,"support"); attachment.attachedTo=host.id;
  const conflict=conflictFor(engine,cards(engine.state,NARN,"fixture.narn.ambassador")[0].id,"psi"); conflict.commitments=[];
  engine["promptAction"](false); const packet=exportPublicHealing(engine,HUMAN,catalog)!; expect(packet).toBeDefined();
  const result=simulatePublicHealing(packet,`support:${host.id}:${conflict.id}`,packet.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`support:${host.id}:${conflict.id}`));
  expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
  expect(result.conflicts[0].currentStrength!.support).toBe(3);
});

it("rejects invalid attachment links and enhancements with unsupported effects", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const definition=OWNER_POOL.find(c=>c.name==="Veteran Fleet")!; catalog.set(definition.id,definition);
  const host=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"support"); host.normalDamage=1;
  const attachment=injectCard(engine,HUMAN,definition,"support"); attachment.attachedTo=host.id;
  engine["promptAction"](false); const packet=exportPublicHealing(engine,HUMAN,catalog)!; expect(packet).toBeDefined();
  const forged=structuredClone(packet); forged.cards.find(c=>c.ref===attachment.id)!.attachment!.hostGeneration++;
  expect(()=>simulatePublicHealing(forged,`repair:${host.id}`,packet.binding,catalog.values())).toThrow("Invalid public attachment");
  attachment.attachedTo="missing-host"; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  attachment.attachedTo=attachment.id; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  attachment.attachedTo=host.id; host.faceDown=true; expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined(); host.faceDown=false;
  const unsupported=OWNER_POOL.find(c=>c.name==="First Squadron")!; catalog.set(unsupported.id,unsupported); attachment.definitionId=unsupported.id;
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
});


it("simulates leadership followed by participation and re-exports native action lifetimes", () => {
  const engine=startAction({humanThird:"fixture.conflict.military",declareHuman:true}), catalog=engine["deps"].catalog;
  const leader=cards(engine.state,HUMAN,"fixture.human.ambassador")[0], fleet=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"support");
  const conflict=engine.state.conflicts[0]; engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet.options).toContain(`lead:${leader.id}:${fleet.id}`);
  const result=simulatePublicHealing(packet,`lead:${leader.id}:${fleet.id}`,packet.binding,catalog.values(),`support:${fleet.id}:${conflict.id}`);
  must(chooseAction(engine,HUMAN,`lead:${leader.id}:${fleet.id}`));must(chooseAction(engine,NARN,"pass"));
  const ledPacket=exportPublicHealing(engine,HUMAN,catalog)!; expect(ledPacket).toBeDefined();
  expect(ledPacket.actions.some(a=>a.leadingFleetId===fleet.id)).toBe(true);
  const resumed=simulatePublicHealing(JSON.parse(JSON.stringify(ledPacket)),`support:${fleet.id}:${conflict.id}`,ledPacket.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`support:${fleet.id}:${conflict.id}`));
  expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);expect(resumed.conflicts).toEqual(result.conflicts);
});

it.each([false,true])("preserves cancellation of action-linked ability bonuses: %s", canceled => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const source=cards(engine.state,HUMAN,"fixture.human.ambassador")[0], target=injectCard(engine,HUMAN,catalog.get(source.definitionId)!,"support");
  source.rotated=true;source.rotationSequence=10;
  engine.state.sourceActions=[{id:"card-action-700",sourceId:source.id,generation:source.entryGeneration,turn:engine.state.turn,rotationSequence:10,key:"boost",canceled,preserved:false}];
  target.continuous.push({sourceId:source.id,sourceGeneration:source.entryGeneration,ability:"diplomacy",amount:3,until:"whileSourceRotated",createsPsi:false,cardActionId:"card-action-700"});
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();
  const conflict=engine.state.conflicts[0], result=simulatePublicHealing(packet,`support:${target.id}:${conflict.id}`,packet.binding,catalog.values());
  expect(result.conflicts[0].currentStrength!.support).toBe(canceled?1:4);
  must(chooseAction(engine,HUMAN,`support:${target.id}:${conflict.id}`));expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
});

it.each(["The Hope of Peace","Military Buildup","Build Infrastructure"])("reconstructs public agenda %s with world and faction state", name => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const definition=OWNER_POOL.find(c=>c.name===name)!;catalog.set(definition.id,definition);injectCard(engine,HUMAN,definition,"agenda");
  engine.state.babylon5Influence=12;engine.state.factions.find(f=>f.seatId===HUMAN)!.powerBonus=2;
  engine.state.relations.push({id:"public-relation",kind:"war",parties:[HUMAN,NARN]});
  const actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0], conflict=engine.state.conflicts[0];engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();
  expect(packet.world.scalars.babylon5Influence).toBe(12);expect(packet.world.relations[0].parties).toEqual([HUMAN,NARN]);
  const result=simulatePublicHealing(packet,`support:${actor.id}:${conflict.id}`,packet.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`support:${actor.id}:${conflict.id}`));expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);expect(result.factions).toEqual(engine.project(HUMAN).factions);
});


it("reconstructs a temporary sponsorship rule and its resulting ability reductions", () => {
  const engine=startAction(), catalog=engine["deps"].catalog, source=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const recruit=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"hand");
  engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating=12;
  engine.state.turnRules=[{id:"public-rule",sourceId:source.id,kind:"halve-sponsored-abilities",startTurn:engine.state.turn,endTurn:engine.state.turn,passedSeats:[]}];
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();
  const result=simulatePublicHealing(packet,`sponsor:${recruit.id}`,packet.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`sponsor:${recruit.id}`));
  for(let i=0;i<6 && engine.state.pending?.resume.flow!=="action";i++) {const p=engine.state.pending!;must(play(engine,p.chooserSeat,p.resume.flow==="response"?"decline":p.options[0].id));}
  expect(result.cards.find(c=>c.viewRef===recruit.id)?.abilities).toEqual(engine.project(HUMAN).cards.find(c=>c.viewRef===recruit.id)?.abilities);
  expect(result.cards.find(c=>c.viewRef===recruit.id)?.abilities?.military).toBeLessThan(catalog.get(recruit.definitionId)!.printedAbilities.military!);
});

it("preserves marks, fractional commitments and public histories across JSON reconstruction", () => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0], other=injectCard(engine,HUMAN,catalog.get(actor.definitionId)!,"support");
  actor.marks.destiny=2;
  actor.continuous.push({sourceId:actor.id,ability:"diplomacy",amount:1,perMark:"destiny",perMarkAmount:2,until:"permanent",createsPsi:false});
  const conflict=engine.state.conflicts[0]; other.rotated=true;
  conflict.commitments.push({instanceId:other.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy",entryGeneration:other.entryGeneration,halfContribution:true});
  engine.state.participationHistory=[{sourceId:other.id,generation:other.entryGeneration,turn:engine.state.turn,conflictId:conflict.id}];
  engine.state.conflictVictories=[{conflictId:"earlier-public-conflict",seatId:HUMAN,turn:0}];
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();
  expect(packet.world.participationHistory).toEqual(engine.state.participationHistory);
  const result=simulatePublicHealing(JSON.parse(JSON.stringify(packet)),`support:${actor.id}:${conflict.id}`,packet.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`support:${actor.id}:${conflict.id}`));expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);expect(result.factions).toEqual(engine.project(HUMAN).factions);
});

it("reports unsupported reconstruction without exposing private continuations", () => {
  const engine=startAction(), catalog=engine["deps"].catalog, actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];actor.normalDamage=1;engine["promptAction"](false);
  expect(inspectPublicReconstruction(engine,HUMAN,catalog).executable).toBe(true);
  engine.state.resumeStack.push({type:"after-action",actor:HUMAN,substantive:true});
  const report=inspectPublicReconstruction(engine,HUMAN,catalog);
  expect(report.executable).toBe(false);expect(report.issues).toContain("Unreconstructed match field: resumeStack.");
  expect(JSON.stringify(report)).not.toContain("substantive");
  engine.state.resumeStack=[];
  engine.state.turnRules=[{id:"unknown-draw",kind:"catchup-draw",sourceId:actor.id,startTurn:1,endTurn:1,passedSeats:[]}];
  expect(inspectPublicReconstruction(engine,HUMAN,catalog).issues).toContain("Unknown draw transition: catchup-draw.");
});


it("reconstructs action-bound damage protection without leaking action checkpoints", () => {
  const engine=startAction({humanThird:"fixture.conflict.military",declareHuman:true}), catalog=engine["deps"].catalog;
  const source=cards(engine.state,HUMAN,"fixture.human.ambassador")[0], fleet=injectCard(engine,HUMAN,catalog.get("fixture.human.cruiser")!,"support");
  source.rotated=true;source.rotationSequence=5;fleet.normalDamage=2;
  engine.state.sourceActions=[{id:"protection-action",sourceId:source.id,generation:source.entryGeneration,turn:engine.state.turn,rotationSequence:5,key:"protect",canceled:false,preserved:false}];
  engine.state.actionGrants=[{actionId:"protection-action",targetId:fleet.id,generation:fleet.entryGeneration,turn:engine.state.turn,kind:"ignoreDamage"}];
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();
  const conflict=engine.state.conflicts[0], result=simulatePublicHealing(packet,`support:${fleet.id}:${conflict.id}`,packet.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`support:${fleet.id}:${conflict.id}`));expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
  expect(result.conflicts[0].currentStrength!.support).toBe(catalog.get(fleet.definitionId)!.printedAbilities.military);
  expect(JSON.stringify(packet.actions)).not.toContain("snapshot");
});

it("preserves public participation suppression", () => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0], conflict=engine.state.conflicts[0];
  engine.state.participationEffects=[{id:"public-suppression",kind:"suppress-support",turn:engine.state.turn,sourceSeat:NARN,targetId:actor.id,generation:actor.entryGeneration,conflictId:conflict.id,active:true}];
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();
  const result=simulatePublicHealing(packet,`oppose:${actor.id}:${conflict.id}`,packet.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`oppose:${actor.id}:${conflict.id}`));expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
});


it("preserves the current seat cursor when planning from the second seat", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const first=cards(engine.state,NARN,"fixture.narn.ambassador")[0], second=injectCard(engine,NARN,catalog.get(first.definitionId)!,"support");
  first.normalDamage=1;second.normalDamage=1;
  must(chooseAction(engine,HUMAN,"pass"));
  const packet=exportPublicHealing(engine,NARN,catalog)!;expect(packet).toBeDefined();
  const result=simulatePublicHealing(packet,`heal:${first.id}`,packet.binding,catalog.values(),`heal:${second.id}`);
  expect(result.assumptions).toEqual([`${HUMAN} passes`]);
  must(chooseAction(engine,NARN,`heal:${first.id}`));must(chooseAction(engine,HUMAN,"pass"));must(chooseAction(engine,NARN,`heal:${second.id}`));
  expect(result.cards.find(c=>c.viewRef===second.id)?.normalDamage).toBe(engine.project(NARN).cards.find(c=>c.viewRef===second.id)?.normalDamage);
});


it("preserves suppressed agenda text and neutralized character recovery", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const definition=OWNER_POOL.find(c=>c.name==="The Hope of Peace")!;catalog.set(definition.id,definition);
  const agenda=injectCard(engine,HUMAN,definition,"agenda");agenda.suppressed=true;
  const actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];actor.neutralized=true;actor.neutralizedAtTurn=0;actor.normalDamage=1;
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();
  const result=simulatePublicHealing(packet,`heal:${actor.id}`,packet.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`heal:${actor.id}`));
  const simulated=result.cards.find(c=>c.viewRef===actor.id)!, actual=engine.project(HUMAN).cards.find(c=>c.viewRef===actor.id)!;
  expect(simulated.neutralized).toBe(false);expect(simulated.abilities).toEqual(actual.abilities);
  expect(result.factions).toEqual(engine.project(HUMAN).factions);
});

it("rejects newly added public effect fields instead of silently omitting them", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];actor.normalDamage=1;
  engine.state.relations=[{id:"future-relation",kind:"war",parties:[HUMAN,NARN]}];
  Object.assign(engine.state.relations[0],{unreviewedEffect:true});engine["promptAction"](false);
  expect(inspectPublicReconstruction(engine,HUMAN,catalog).issues).toEqual(["Unreconstructed public section: relations."]);
});


it("reconstructs native ambassador assistance and sustained boost records", () => {
  const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}), catalog=engine["deps"].catalog;
  const definition={...catalog.get("fixture.human.diplomat")!,id:"fixture.public-assistant",boldTraits:["Human Ambassador's Assistant"]};catalog.set(definition.id,definition);
  const source=injectCard(engine,HUMAN,definition,"support"), target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0], conflict=engine.state.conflicts[0];
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet.options).toContain(`assist:${source.id}:abilities`);
  const result=simulatePublicHealing(packet,`assist:${source.id}:abilities`,packet.binding,catalog.values(),`support:${target.id}:${conflict.id}`);
  must(chooseAction(engine,HUMAN,`assist:${source.id}:abilities`));must(chooseAction(engine,NARN,"pass"));
  const assisted=exportPublicHealing(engine,HUMAN,catalog)!;expect(assisted).toBeDefined();
  expect(assisted.actions.some(a=>a.assistance?.mode==="abilities" && a.boost)).toBe(true);
  const resumed=simulatePublicHealing(JSON.parse(JSON.stringify(assisted)),`support:${target.id}:${conflict.id}`,assisted.binding,catalog.values());
  must(chooseAction(engine,HUMAN,`support:${target.id}:${conflict.id}`));
  expect(result.conflicts[0].currentStrength!.support).toBe(2);
  expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);expect(resumed.conflicts).toEqual(result.conflicts);
});

it("preserves ambassador assistance discounts during native recruitment", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const definition={...catalog.get("fixture.human.diplomat")!,id:"fixture.discount-assistant",boldTraits:["Human Ambassador's Assistant"]};catalog.set(definition.id,definition);
  const source=injectCard(engine,HUMAN,definition,"support"), recruit=cards(engine.state,HUMAN,"fixture.human.cruiser")[0];
  engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  const result=simulatePublicHealing(packet,`assist:${source.id}:discount`,packet.binding,catalog.values(),`sponsor:${recruit.id}`);
  must(chooseAction(engine,HUMAN,`assist:${source.id}:discount`));must(chooseAction(engine,NARN,"pass"));
  const assisted=exportPublicHealing(engine,HUMAN,catalog)!;expect(assisted).toBeDefined();
  expect(assisted.world.factions.find(f=>f.seatId===HUMAN)!.assistantDiscounts).toHaveLength(1);
  const resumed=simulatePublicHealing(assisted,`sponsor:${recruit.id}`,assisted.binding,catalog.values());
  expect(result.factions).toEqual(resumed.factions);
});


it("preserves relevant Unique recruitment history without exposing unrelated concealed identities", () => {
  const engine=startAction(), catalog=engine["deps"].catalog, target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  target.normalDamage=1;
  const definition=catalog.get("fixture.human.cruiser")!;
  const unique:typeof definition={...definition,id:"fixture.unique-recruit",identityClass:"unique",identityKey:"unique-recruit"};catalog.set(unique.id,unique);
  const recruit=injectCard(engine,HUMAN,unique,"hand");
  engine.state.usedUnique.push("unique-recruit","hidden-conflict-identity");engine["promptAction"](false);
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;
  expect(packet.world.usedRecruitIdentities).toContain("unique-recruit");
  expect(packet.world.usedRecruitIdentities).not.toContain("hidden-conflict-identity");
  expect(packet.options).not.toContain(`sponsor:${recruit.id}`);
  engine.state.usedUnique.push("another-hidden-identity");
  expect(exportPublicHealing(engine,HUMAN,catalog)).toEqual(packet);
  expect(()=>simulatePublicHealing(packet,`heal:${target.id}`,packet.binding,catalog.values(),`sponsor:${recruit.id}`)).toThrow("unavailable");
});


it("generates lead-then-participate plans when leadership alone misses the threshold", async () => {
  const engine=startAction({humanThird:"fixture.conflict.military",declareHuman:true}),catalog=engine["deps"].catalog;
  const leader=cards(engine.state,HUMAN,"fixture.human.ambassador")[0],base=catalog.get("fixture.human.cruiser")!;
  const weak={...base,id:"fixture.weak-led-fleet",printedAbilities:{military:1}},strong={...base,id:"fixture.strong-led-fleet",printedAbilities:{military:8}};
  catalog.set(weak.id,weak);catalog.set(strong.id,strong);
  const first=injectCard(engine,HUMAN,weak,"support"),second=injectCard(engine,HUMAN,strong,"support");
  engine.state.conflicts[0].rewardMargin=6;engine["promptAction"](false);
  const observation=engine.project(HUMAN),simulation=exportPublicHealing(engine,HUMAN,catalog)!;
  const ranking=vi.spyOn(HeuristicAgent.prototype,"rank").mockReturnValue([
    {id:`lead:${leader.id}:${first.id}`,score:10,reason:"Immediate preference"},
    {id:`lead:${leader.id}:${second.id}`,score:9,reason:"Immediate preference"}
  ]);
  try {
    const agent=new NativePlanningAgent(catalog.values());
    const input={observation,simulation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:8,deadlineMs:5000}};
    expect((await agent.decide({...input,budget:{maxSteps:1,deadlineMs:5000}})).command.args.optionIds).toEqual([`lead:${leader.id}:${first.id}`]);
    expect((await agent.decide(input)).command.args.optionIds).toEqual([`lead:${leader.id}:${second.id}`]);
  } finally {ranking.mockRestore();}
});


it("preserves the frozen beginning-turn rating through the legacy planning world",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
 const seat=engine.state.factions.find(f=>f.seatId===HUMAN)!;seat.beginningTurnRating={turn:engine.state.turn,rating:81};seat.influenceRating=99;target.normalDamage=1;engine["promptAction"](false);
 const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();expect(packet.world.factions.find(f=>f.seatId===HUMAN)!.beginningTurnRating).toEqual({turn:engine.state.turn,rating:81});
 const restored=startAction();restorePublicWorld(restored.state,JSON.parse(JSON.stringify(packet.world)));expect(restored.state.factions.find(f=>f.seatId===HUMAN)!.beginningTurnRating).toEqual({turn:engine.state.turn,rating:81});
 const outcome=simulatePublicHealing(JSON.parse(JSON.stringify(packet)),`heal:${target.id}`,packet.binding,catalog.values());expect(outcome.cards.find(c=>c.viewRef===target.id)!.normalDamage).toBe(0);expect(target.normalDamage).toBe(1);
});
it("rejects malformed or unreviewed beginning-turn rating records in planning exports",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];target.normalDamage=1;engine["promptAction"](false);
 const packet=exportPublicHealing(engine,HUMAN,catalog)!;
 for(const value of [{turn:1,rating:81,unknown:true},{turn:1,rating:-1},{turn:1.5,rating:81},{turn:1,rating:"81"}]){const altered=JSON.parse(JSON.stringify(packet));altered.world.factions[0].beginningTurnRating=value;expect(()=>restorePublicWorld(startAction().state,altered.world)).toThrow("Invalid beginning-turn rating");}
 (engine.state.factions[0].beginningTurnRating as any).unknown=true;const issues:string[]=[];expect(exportPublicHealing(engine,HUMAN,catalog,issues)).toBeUndefined();expect(issues).toContain("Unreconstructed public section: beginningTurnRating.");
});
it("plain public simulations ignore private Taunts receipts and never certify its event action",()=>{const engine=startAction(),catalog=engine["deps"].catalog,amb=cards(engine.state,HUMAN,"fixture.human.ambassador")[0],definition=OWNER_POOL.find(d=>d.id==="owner:1451")!,target=cards(engine.state,NARN,"fixture.narn.cruiser")[0];catalog.set(definition.id,definition);const event=injectCard(engine,HUMAN,definition,"hand");engine["moveZone"](target,"support");target.faceDown=false;amb.normalDamage=1;engine.state.ongoingSponsorships=[{actor:NARN,targetId:target.id,generation:target.entryGeneration,definitionId:target.definitionId,sequence:engine.state.sequence+1,paid:1}];engine["promptAction"](false);expect(engine.project(HUMAN).legalActions.some(o=>o.id===`play:${event.id}`)).toBe(true);const first=exportPublicHealing(engine,HUMAN,catalog)!;expect(first).toBeDefined();expect(first.options).not.toContain(`play:${event.id}`);engine.state.ongoingSponsorships[0].paid=9;const second=exportPublicHealing(engine,HUMAN,catalog)!;expect(second).toEqual(first);expect(JSON.stringify(first)).not.toContain("ongoingSponsorships");expect(()=>simulatePublicHealing(first,`play:${event.id}`,first.binding,catalog.values())).toThrow();});
it("roundtrips Conflict Round presidency history including the no-holder snapshot",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];target.normalDamage=1;engine["promptAction"](false);
 expect(engine.state.reactionPresidentConflictSeat).toEqual({turn:engine.state.turn,actor:undefined});
 for(const snapshot of [{turn:engine.state.turn},{turn:engine.state.turn,actor:NARN}]){
  engine.state.reactionPresidentConflictSeat=snapshot;
  const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();expect(packet.world.reactionPresidentConflictSeat).toEqual(snapshot);
  const restored=startAction();restorePublicWorld(restored.state,JSON.parse(JSON.stringify(packet.world)));expect(restored.state.reactionPresidentConflictSeat).toEqual(snapshot);
  const outcome=simulatePublicHealing(JSON.parse(JSON.stringify(packet)),`heal:${target.id}`,packet.binding,catalog.values());expect(outcome.cards.find(c=>c.viewRef===target.id)!.normalDamage).toBe(0);
 }
 const packet=exportPublicHealing(engine,HUMAN,catalog)!;delete packet.world.reactionPresidentConflictSeat;restorePublicWorld(engine.state,packet.world);expect(engine.state.reactionPresidentConflictSeat).toBeUndefined();
});
it("rejects forged Conflict Round presidency records on public export and restore",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];target.normalDamage=1;engine["promptAction"](false);const packet=exportPublicHealing(engine,HUMAN,catalog)!;
 for(const invalid of [null,[],{turn:-1},{turn:engine.state.turn+1},{turn:1.5},{turn:"1"},{turn:1,actor:"unknown-seat"},{turn:1,actor:null},{turn:1,unknown:true}]){
  const altered=JSON.parse(JSON.stringify(packet));altered.world.reactionPresidentConflictSeat=invalid;
  expect(()=>restorePublicWorld(startAction().state,altered.world)).toThrow("Invalid Conflict Round presidency snapshot");
  engine.state.reactionPresidentConflictSeat=invalid as any;const issues:string[]=[];expect(exportPublicHealing(engine,HUMAN,catalog,issues)).toBeUndefined();expect(issues).toContain("Unreconstructed public section: reactionPresidentConflictSeat.");
 }
});

it("preserves public conflict initiation history in the isolated native engine",()=>{
 const engine=startAction({humanThird:"fixture.conflict.diplomacy",declareHuman:true}),catalog=engine["deps"].catalog,conflict=engine.state.conflicts[0],actor=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
 expect(conflict.initiatedPhase).toBe("conflict");expect(conflict.politicsInitiated).toBe(true);conflict.reactionPresidentSeat=NARN;conflict.agendaRoundSeparateReveal=true;conflict.agendaRoundInitiationDone=true;
 const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet.conflicts![0]).toMatchObject({initiatedPhase:"conflict",reactionPresidentSeat:NARN,politicsInitiated:true,agendaRoundSeparateReveal:true,agendaRoundInitiationDone:true});
 const apply=Engine.prototype.apply,observed:Array<{phase:unknown;president:unknown;initiated:unknown;separate:unknown;done:unknown}>=[],spy=vi.spyOn(Engine.prototype,"apply").mockImplementation(function(this:Engine,...args){observed.push({phase:this.state.conflicts[0]?.initiatedPhase,president:this.state.conflicts[0]?.reactionPresidentSeat,initiated:this.state.conflicts[0]?.politicsInitiated,separate:this.state.conflicts[0]?.agendaRoundSeparateReveal,done:this.state.conflicts[0]?.agendaRoundInitiationDone});return apply.apply(this,args);});
 try{simulatePublicHealing(JSON.parse(JSON.stringify(packet)),`support:${actor.id}:${conflict.id}`,packet.binding,catalog.values());expect(observed[0]).toEqual({phase:"conflict",president:NARN,initiated:true,separate:true,done:true});}finally{spy.mockRestore();}
 for(const invalid of [{initiatedPhase:"unknown"},{initiatedPhase:null},{reactionPresidentSeat:"unknown-seat"},{reactionPresidentSeat:null},{politicsInitiated:"true"},{politicsInitiated:null},{agendaRoundSeparateReveal:"true"},{agendaRoundSeparateReveal:null},{agendaRoundInitiationDone:1},{agendaRoundInitiationDone:null}]){
  const altered=JSON.parse(JSON.stringify(packet));Object.assign(altered.conflicts[0],invalid);expect(()=>simulatePublicHealing(altered,`support:${actor.id}:${conflict.id}`,packet.binding,catalog.values())).toThrow("Invalid public conflict history");
 }
 conflict.initiatedPhase="unknown" as any;const issues:string[]=[];expect(exportPublicHealing(engine,HUMAN,catalog,issues)).toBeUndefined();expect(issues).toContain("Invalid public conflict history.");
});

it("roundtrips the typed Pacification sustain grant and rejects malformed nested provenance",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0],definition={...catalog.get("fixture.human.officer")!,id:"fixture.planning-pacifier",identityKey:"fixture.planning-pacifier",printedAbilities:{psi:3},behaviorRefsByRuleset:{}};
 catalog.set(definition.id,definition);const source=injectCard(engine,HUMAN,definition,"support");source.rotated=true;source.rotationSequence=engine.state.sequence;const action=beginCardAction(engine.state,source,"support"),boost={id:"planning-pacification",generation:source.entryGeneration,spec:{kind:"pacification" as const,whileRotated:true,pacification:{race:"Human",conflictId:"resolved-public-conflict",limit:2}},targets:[{id:source.id,generation:source.entryGeneration}]};source.sustainedAbility=boost;action.boost=boost;action.boostUntilTurn=engine.state.turn;target.normalDamage=1;engine["promptAction"](false);
 const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();const json=JSON.parse(JSON.stringify(packet));expect(json.actions.find((a:{id:string})=>a.id===action.id)).toMatchObject({boostUntilTurn:engine.state.turn,boost:{spec:{pacification:{race:"Human",conflictId:"resolved-public-conflict",limit:2}}}});
 expect(simulatePublicHealing(json,`heal:${target.id}`,json.binding,catalog.values()).cards.find(c=>c.viewRef===target.id)!.normalDamage).toBe(0);
 for(const invalid of [{race:"Human",conflictId:"x",limit:0},{race:"Human",conflictId:"x",limit:1,unknown:true},{race:"Human",conflictId:"",limit:1}]){const altered=JSON.parse(JSON.stringify(packet));altered.actions.find((a:{id:string})=>a.id===action.id).boost.spec.pacification=invalid;expect(()=>simulatePublicHealing(altered,`heal:${target.id}`,altered.binding,catalog.values())).toThrow();}
});

it("roundtrips public unrest attempt history counters without dropping Seeds eligibility",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];target.normalDamage=1;engine.state.changeLog=[{id:"public-unrest-history",kind:"unrest",unrestSeatId:NARN,before:2,turn:engine.state.turn,amount:1,sequence:engine.state.sequence,reversed:false,actionOrdinals:{[HUMAN]:2,[NARN]:3}}];engine["promptAction"](false);
 const packet=exportPublicHealing(engine,HUMAN,catalog)!;expect(packet).toBeDefined();const json=JSON.parse(JSON.stringify(packet)),restored=startAction();restored.state.turn=engine.state.turn;restorePublicWorld(restored.state,json.world);expect(restored.state.changeLog).toEqual(engine.state.changeLog);
 const apply=Engine.prototype.apply,observed:unknown[]=[],spy=vi.spyOn(Engine.prototype,"apply").mockImplementation(function(this:Engine,...args){observed.push(structuredClone(this.state.changeLog));return apply.apply(this,args);});
 try{simulatePublicHealing(json,`heal:${target.id}`,json.binding,catalog.values());expect(observed[0]).toEqual(engine.state.changeLog);}finally{spy.mockRestore();}
 for(const invalid of [{actionOrdinals:{"unknown-seat":1}},{actionOrdinals:{[HUMAN]:-1}},{actionOrdinals:{[HUMAN]:1.5}},{amount:"1"},{unrestSeatId:"unknown-seat"},{turn:engine.state.turn+1},{privateCardId:"hidden-card"}]){const altered=JSON.parse(JSON.stringify(packet));Object.assign(altered.world.changeLog[0],invalid);expect(()=>simulatePublicHealing(altered,`heal:${target.id}`,altered.binding,catalog.values())).toThrow("Invalid public directed-change history");}
});


it("certifies only ordinary public native histories and refuses unknown or foreign provenance", () => {
  const engine=startAction(), catalog=engine["deps"].catalog;
  const definition={...catalog.get("fixture.human.diplomat")!,id:"fixture.history-assistant",boldTraits:["Human Ambassador's Assistant"]};
  catalog.set(definition.id,definition);
  const source=injectCard(engine,HUMAN,definition,"support");
  engine["promptAction"](false);
  must(chooseAction(engine,HUMAN,`assist:${source.id}:discount`));
  must(chooseAction(engine,NARN,"pass"));
  expect(engine.state.nativeCharacterActions?.length).toBeGreaterThan(0);
  expect(engine.state.nativeCharacterRotations?.length).toBeGreaterThan(0);
  const packet=exportPublicHealing(engine,HUMAN,catalog);
  expect(packet).toBeDefined();
  expect(packet).not.toHaveProperty("nativeCharacterActions");
  expect(packet).not.toHaveProperty("nativeCharacterRotations");
  const history=engine.state.nativeCharacterActions![0];
  Object.assign(history,{unreviewedPrivateChoice:"hidden-source"});
  expect(inspectPublicReconstruction(engine,HUMAN,catalog).issues).toContain("Unsupported native character action history.");
  delete (history as unknown as Record<string,unknown>).unreviewedPrivateChoice;
  const actor=history.actor;
  history.actor=NARN;
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  history.actor=actor;
  const rotation=engine.state.nativeCharacterRotations![0];
  const sequence=rotation.sequence;
  rotation.sequence=-1;
  expect(inspectPublicReconstruction(engine,HUMAN,catalog).issues).toContain("Unsupported native character rotation history.");
  rotation.sequence=sequence;
  Object.assign(rotation,{unreviewedPrivateChoice:"hidden-source"});
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
  delete (rotation as unknown as Record<string,unknown>).unreviewedPrivateChoice;
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeDefined();
  for(const field of ["nativeCharacterActions","nativeCharacterRotations","paymentReceipts"] as const) {
    const previous=engine.state[field];
    (engine.state as unknown as Record<string,unknown>)[field]=null;
    expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
    (engine.state as unknown as Record<string,unknown>)[field]=previous;
  }
  const messiah=OWNER_POOL.find(card=>card.id==="owner:1497")!;
  catalog.set(messiah.id,messiah);
  const enhancement=injectCard(engine,HUMAN,messiah,"support");
  enhancement.attachedTo=cards(engine.state,HUMAN,"fixture.human.ambassador")[0].id;
  engine["promptAction"](false);
  // A real history-dependent consumer cannot be certified by omitting history.
  expect(exportPublicHealing(engine,HUMAN,catalog)).toBeUndefined();
});
