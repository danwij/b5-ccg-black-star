import { injectCard } from "./card-matrix/inject";
import { expect, it, vi } from "vitest";
import { exportPublicHealing, simulatePublicHealing, NativePlanningAgent, HeuristicAgent, runSeatAgents } from "@b5/engine-kernel";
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
  conflict.commitments[0].halfContribution=true;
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
  const before=engine.snapshot();
  const result=simulatePublicHealing(packet,`support:${actor.id}:${conflict.id}`,packet.binding,catalog.values());
  expect(engine.snapshot()).toEqual(before);
  must(chooseAction(engine,HUMAN,`support:${actor.id}:${conflict.id}`));
  expect(result.conflicts).toEqual(engine.project(HUMAN).conflicts);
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
