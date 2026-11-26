import {getBehavior} from "@b5/card-behaviors";
import {describe,it,expect} from "vitest";
import {capturePublicState,reconstructPublicState,publicStateFieldClassification} from "../../engine-kernel/src/public-state-reconstruction";
import {startAction,HUMAN,NARN,cards,must} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {Engine,captureReconstructionContract,assessReconstruction} from "@b5/engine-kernel";
import {readFileSync} from "node:fs";
import ts from "typescript";
import type {CardDefinition} from "@b5/rules-api";
// These fixtures explicitly select deterministic native transitions. The production
// public-state adapter intentionally exposes no command-execution capability.
function nativeForTest(view:Pick<Engine,"state"|"project">,catalog:Map<string,CardDefinition>):Engine {
 const state=structuredClone(view.state);
 return new Engine(state.matchId,state.manifest,[],1,{catalog},state);
}


describe("public rule-state reconstruction",()=>{
 it("round-trips ordinary public state and executes native healing without live aliases",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  target.normalDamage=1;engine["promptAction"](false);
  const packet=engine.exportPublicReconstruction(HUMAN),before=engine.snapshot();
  const rebuilt=nativeForTest(reconstructPublicState(JSON.parse(JSON.stringify(packet)),packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.project(HUMAN).factions).toEqual(engine.project(HUMAN).factions);
  expect(rebuilt.project(HUMAN).cards).toEqual(engine.project(HUMAN).cards);
  must(chooseAction(rebuilt,HUMAN,`heal:${target.id}`));
  expect(engine.snapshot()).toEqual(before);
  must(chooseAction(engine,HUMAN,`heal:${target.id}`));
  expect(rebuilt.project(HUMAN).cards).toEqual(engine.project(HUMAN).cards);
 });
 it("does not copy opponent hands, deck order, secret keys, or private checkpoints",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog;
  const before=capturePublicState(engine,HUMAN,engine["deps"].catalog);
  for(const card of Object.values(engine.state.instances).filter(c=>c.zone==="deck" || c.ownerSeat===NARN&&c.zone==="hand")){card.definitionId="fixture.event.power";card.secretKey="changed-private-key";}
  engine.state.deckOrder[NARN].reverse();engine.state.randomState+=12;
  expect(capturePublicState(engine,HUMAN,engine["deps"].catalog)).toEqual(before);
  expect(JSON.stringify(before)).not.toContain('"secretKey"');
  expect(JSON.stringify(before)).not.toContain('"checkpoint"');
  const stale={...before.binding,version:before.binding.version+1};
  expect(()=>reconstructPublicState(before,stale,catalog.values())).toThrow("Stale");
 });
 it("builds a planning packet independently of the live match's private random stream",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog;
  const before=engine.observeWithPlanningState(HUMAN);
  for(const [key,counter] of [["a".repeat(64),18],["b".repeat(64),39]] as const){
   const privateRandom={algorithm:"hmac-sha256-counter-v1" as const,key,counter};
   engine.state.privateRandom=privateRandom;
   const {observation,planningState}=engine.observeWithPlanningState(HUMAN);
   expect({observation,planningState}).toEqual(before);
   expect(planningState.world).not.toHaveProperty("privateRandom");
   expect(reconstructPublicState(planningState,planningState.binding,catalog.values()).engine.state.privateRandom).toBeUndefined();
   expect(engine.state.privateRandom).toEqual({algorithm:"hmac-sha256-counter-v1",key,counter});
  }
 });
 it("retains Drakh permanent grants and income receipts while omitting private attack continuations",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog,host=cards(engine.state,HUMAN,"fixture.human.ambassador")[0],c=conflictFor(engine,host.id);
  engine.state.pawnPermissions=[{id:"pawn-1",actor:HUMAN,targetId:host.id,generation:host.entryGeneration}];
  engine.state.conflictIncomeRedirects=[{id:"income-1",actor:HUMAN,conflictId:c.id,turn:engine.state.turn}];
  c.chosenParticipationAbilities=["intrigue","psi"];c.participationChaosRotations={[host.id]:2};c.pawnSourceId=host.id;c.pawnRewardApplied=true;
  engine.state.pawnAction={actor:HUMAN,targetId:host.id,generation:host.entryGeneration,controller:HUMAN};engine.state.attackInterruptions=[];
  const packet=capturePublicState(engine,HUMAN,catalog),rebuilt=nativeForTest(reconstructPublicState(packet,packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.state.pawnPermissions).toEqual(engine.state.pawnPermissions);expect(rebuilt.state.conflictIncomeRedirects).toEqual(engine.state.conflictIncomeRedirects);expect(rebuilt.state.conflicts[0].chosenParticipationAbilities).toEqual(["intrigue","psi"]);expect(rebuilt.state.conflicts[0].participationChaosRotations).toEqual(c.participationChaosRotations);
  expect(packet.world).not.toHaveProperty("pawnAction");expect(packet.world).not.toHaveProperty("attackInterruptions");
 });
 it("retains specialized public counters, combat rules, grants and operation history",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  target.effectCounters={influence:3};target.readySkips=[{id:"skip-1",turn:2,generation:target.entryGeneration}];
  target.combatRestrictions=[{id:"guard-1",kind:"no-attack",generation:target.entryGeneration,untilTurn:3}];
  target.abilityConversions=[{source:"diplomacy",as:"intrigue",untilTurn:3}];
  engine.state.operations.push({id:"op-12",kind:"powerBonus",seatId:HUMAN,amount:2,reversible:true,reversed:false,sourceInstanceId:target.id});
  engine.state.factions[0].permanentAgendaPower=[{definitionId:"public-agenda",amount:2}];
  engine.state.delayedPowerBonuses=[{actor:HUMAN,turn:4,amount:2,sourceId:target.id}];
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog),rebuilt=nativeForTest(reconstructPublicState(packet,packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.state.instances[target.id].effectCounters).toEqual(target.effectCounters);
  expect(rebuilt.state.instances[target.id].combatRestrictions).toEqual(target.combatRestrictions);
  expect(rebuilt.state.instances[target.id].abilityConversions).toEqual(target.abilityConversions);
  expect(rebuilt.state.operations).toEqual(engine.state.operations);
  expect(rebuilt.state.factions[0].permanentAgendaPower).toEqual(engine.state.factions[0].permanentAgendaPower);
  expect(rebuilt.state.delayedPowerBonuses).toEqual(engine.state.delayedPowerBonuses);
 });
 it("retains public source memories but strips their private entry keys",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog,target=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  engine.state.conflictPolicies=[{id:"policy-1",sourceId:target.id,sourceSnapshot:structuredClone(target),kind:"insufficient-support",startTurn:1,endTurn:3,seatId:HUMAN}];
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog);
  expect(JSON.stringify(packet.world.conflictPolicies)).not.toContain(target.secretKey);
  const rebuilt=nativeForTest(reconstructPublicState(packet,packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.state.conflictPolicies![0].sourceSnapshot!.definitionId).toBe(target.definitionId);
  expect(rebuilt.state.conflictPolicies![0].sourceSnapshot!.secretKey).toMatch(/^simulation-/);
 });
 it("rejects unreviewed nested fields",()=>{
  const engine=startAction();
  engine.state.operations.push({id:"op-1",kind:"powerBonus",seatId:HUMAN,amount:1,reversible:true,reversed:false,privateNewField:"secret"} as any);
  expect(()=>capturePublicState(engine,HUMAN,engine["deps"].catalog)).toThrow("Unreviewed public field");
 });
 it("retains reviewed Psi Corps grants, quota and sustain fields through public reconstruction",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog,host=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const conflict=conflictFor(engine,host.id);
  host.providedHostMarksState={sourceGeneration:host.entryGeneration,hostId:host.id,hostGeneration:host.entryGeneration,active:true,marks:{conspiracy:1}};
  host.sustainedAbility={id:"psi-support",generation:host.entryGeneration,spec:{kind:"readyLock",readyLock:true,whileRotated:true},targets:[{id:host.id,generation:host.entryGeneration}]};
  engine.state.sourceActions=[{id:"psi-support",sourceId:host.id,generation:host.entryGeneration,turn:engine.state.turn,key:"support",canceled:false,preserved:false,boost:structuredClone(host.sustainedAbility)}];
  conflict.incomeVeto=true;conflict.incomeVetoDeclined=["public-veto"];conflict.psiInitialSupport={id:host.id,generation:host.entryGeneration,actionId:"psi-support"};
  engine.state.deckDeclarationUses=[{actor:HUMAN,turn:engine.state.turn,failed:true}];engine.state.gestalts=[{id:"gestalt-public",actor:HUMAN,conflictId:conflict.id,turn:engine.state.turn}];
  engine.state.attackDamageBatch={actor:HUMAN,option:"attack-public",forceHalfOnTarget:false,nextStage:"finish",attackerGeneration:host.entryGeneration,targetGeneration:host.entryGeneration,index:0,rotations:[],proposals:[{id:"psi-packet",sourceId:host.id,sourceGeneration:host.entryGeneration,originalTargetId:host.id,originalTargetGeneration:host.entryGeneration,recipientId:host.id,recipientGeneration:host.entryGeneration,kind:"normal",amount:6,allocatedAmount:2,gestaltHandled:["gestalt-public"],wasAttacked:true,forceHalf:false,redirected:false,reduction:0,declinedSeats:[],usedProtections:[]}]};
  const packet=capturePublicState(engine,HUMAN,catalog),rebuilt=nativeForTest(reconstructPublicState(JSON.parse(JSON.stringify(packet)),packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.state.attackDamageBatch).toEqual(engine.state.attackDamageBatch);
  expect(rebuilt.state.instances[host.id].providedHostMarksState).toEqual(host.providedHostMarksState);expect(rebuilt.state.instances[host.id].sustainedAbility).toEqual(host.sustainedAbility);
  expect(rebuilt.state.sourceActions).toEqual(engine.state.sourceActions);expect(rebuilt.state.deckDeclarationUses).toEqual(engine.state.deckDeclarationUses);expect(rebuilt.state.gestalts).toEqual(engine.state.gestalts);
  expect(rebuilt.state.conflicts[0].incomeVeto).toBe(true);expect(rebuilt.state.conflicts[0].incomeVetoDeclined).toEqual(["public-veto"]);expect(rebuilt.state.conflicts[0].psiInitialSupport).toEqual(conflict.psiInitialSupport);
 });
 it("keeps Alfred's private deck-declaration continuation outside public reconstruction",()=>{
  const engine=startAction(),before=engine.exportPublicReconstruction(HUMAN),hidden=Object.values(engine.state.instances).find(c=>c.zone==="deck")!;
  engine.state.deckDeclaration={actor:NARN,cardId:hidden.id,cursor:3};
  expect(engine.exportPublicReconstruction(HUMAN)).toEqual(before);expect(engine.exportPublicReconstruction(NARN).world).not.toHaveProperty("deckDeclaration");
 });
 it("excludes generated-token provenance from public rule reconstruction",()=>{
  const engine=startAction(),host=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const conflict=conflictFor(engine,host.id);
  // Token presentation can retain a concealed source identity after it leaves play.
  conflict.generatedSource={definitionId:"concealed-token-source",public:false,enhancedLocation:{definitionId:"concealed-token-location",public:false}};
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog);
  expect(packet.conflicts[0]).not.toHaveProperty("generatedSource");
  expect(JSON.stringify(packet)).not.toContain("concealed-token-");
  expect(reconstructPublicState(packet,packet.binding,engine["deps"].catalog.values()).engine.state.conflicts[0]).not.toHaveProperty("generatedSource");
 });
 it("retains targeted conflict completion, Dogfight qualification and retrieval continuation",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog,host=cards(engine.state,HUMAN,"fixture.human.ambassador")[0],conflict=conflictFor(engine,host.id);
  conflict.targetedInitiationDone=true;conflict.targetedRewardDone=true;
  host.contextualMarkGrants=[{id:"dogfight-public",recipientGeneration:host.entryGeneration,mark:"strife",amount:1,purged:0,participatingIn:conflict.id,maxPrintedMilitary:4}];
  engine.state.pendingDiscardRetrieval={cardId:host.id,seatId:HUMAN,generation:host.entryGeneration,ownerSeat:HUMAN,afterTargetedConflict:{conflictId:conflict.id,sourceId:host.id}};
  const packet=capturePublicState(engine,HUMAN,catalog),rebuilt=nativeForTest(reconstructPublicState(JSON.parse(JSON.stringify(packet)),packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.state.conflicts[0].targetedInitiationDone).toBe(true);expect(rebuilt.state.conflicts[0].targetedRewardDone).toBe(true);
  expect(rebuilt.state.instances[host.id].contextualMarkGrants).toEqual(host.contextualMarkGrants);
  expect(rebuilt.state.pendingDiscardRetrieval).toEqual(engine.state.pendingDiscardRetrieval);
 });
 it("classifies every model field explicitly",()=>{
  const filename=new URL("../../engine-kernel/src/model.ts",import.meta.url);
  const source=ts.createSourceFile("model.ts",readFileSync(filename,"utf8"),ts.ScriptTarget.Latest,true);
  for(const node of source.statements){
   if(!ts.isInterfaceDeclaration(node)||!(node.name.text in publicStateFieldClassification))continue;
   const fields=node.members.filter(ts.isPropertySignature).map(p=>p.name.getText(source)).sort();
   expect(Object.keys(publicStateFieldClassification[node.name.text as keyof typeof publicStateFieldClassification]).sort(),node.name.text).toEqual(fields);
  }
 });
 it("preserves public aftermath operations without transporting opaque serialized effect strings",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog;
  engine.state.aftermathPlays=[{id:"aftermath-1",definitionId:"fixture.event.power",playerSeat:HUMAN,conflictId:"conflict-1",sequence:1,operationIds:[],targets:[],opsJson:JSON.stringify([{op:"gainInfluence",amount:1}]),reversed:false}];
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog);
  expect(packet.aftermathEffects["aftermath-1"]).toEqual([{op:"gainInfluence",amount:1}]);
  expect(JSON.stringify(packet.world.aftermathPlays)).not.toContain("opsJson");
  const rebuilt=nativeForTest(reconstructPublicState(packet,packet.binding,catalog.values()).engine,catalog);
  expect(JSON.parse(rebuilt.state.aftermathPlays[0].opsJson)).toEqual([{op:"gainInfluence",amount:1}]);
 });
 it("strips private receipt draws and rejects concealed source memories",()=>{
  const engine=startAction(),hidden=Object.values(engine.state.instances).find(c=>c.zone==="deck")!;
  const publicCard=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  engine.state.operations=[{id:"op-1",kind:"sponsorAction",seatId:HUMAN,amount:1,reversible:true,reversed:false,sponsorActionReceipt:{mode:"arms-race",ordinaryApplied:2,drawn:{id:hidden.id,key:hidden.secretKey,generation:hidden.entryGeneration},rotations:[{id:publicCard.id,generation:publicCard.entryGeneration,sequence:1}]}}];
  engine.state.conflictPolicies=[{id:"policy-1",sourceId:publicCard.id,sourceSnapshot:structuredClone(hidden),kind:"insufficient-support",startTurn:1,endTurn:3,seatId:HUMAN}];
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog),serialized=JSON.stringify(packet);
  expect(serialized).not.toContain(hidden.id);expect(serialized).not.toContain(hidden.secretKey);
  expect((packet.world.conflictPolicies as any[])[0].sourceSnapshot).toBeNull();
  expect((packet.world.operations as any[])[0].sponsorActionReceipt).toEqual({mode:"arms-race",ordinaryApplied:2,rotations:[{id:publicCard.id,generation:publicCard.entryGeneration,sequence:1}]});
  hidden.definitionId="fixture.event.power";hidden.secretKey="different-secret";
  engine.state.conflictPolicies[0].sourceSnapshot=structuredClone(hidden);
  expect(capturePublicState(engine,HUMAN,engine["deps"].catalog)).toEqual(packet);
 });
 it("records concealed storage counts without reconstructing stored identities",()=>{
  const engine=startAction(),host=cards(engine.state,HUMAN,"fixture.human.ambassador")[0];
  const hidden=Object.values(engine.state.instances).find(c=>c.zone==="deck")!;
  host.storedInstanceIds=[hidden.id];
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog);
  expect(packet.unknown.stored[host.id]).toBe(1);
  expect(JSON.stringify(packet.cards)).not.toContain(hidden.id);
 });
 it("links explicit public evidence to the contract without certifying private continuations",()=>{
  const engine=startAction(),packet=capturePublicState(engine,HUMAN,engine["deps"].catalog);
  const contract=captureReconstructionContract(engine.project(HUMAN),packet);
  expect(contract.fidelity["base-stats-and-modifiers"].status).toBe("public");
  expect(contract.fidelity["usage-and-history"].status).toBe("public");
  expect(contract.fidelity["pending-continuation"].status).toBe("public");
  expect(assessReconstruction(contract,contract.binding).reasons).toEqual(["Public state is reconstructed; execution still requires a bounded rollout policy for unknown transitions."]);
  expect(()=>captureReconstructionContract(engine.project(NARN),packet)).toThrow("binding");
 });

 it("reconstructs modified conflict state and native simultaneous combat",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog;
  const attacker=cards(engine.state,HUMAN,"fixture.human.ambassador")[0],target=cards(engine.state,NARN,"fixture.narn.ambassador")[0];
  attacker.printedDelta.leadership=10;target.printedDelta.leadership=10;
  const conflict=conflictFor(engine,target.id);
  conflict.automaticOpposition=2;conflict.alternateParticipationAbilities=["intrigue"];
  conflict.strengthAdjustments=[{id:"strength-1",sourceInstanceId:attacker.id,amount:3,role:"support"}];
  engine["promptAction"](false);
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog),rebuilt=nativeForTest(reconstructPublicState(packet,packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.project(HUMAN).conflicts).toEqual(engine.project(HUMAN).conflicts);
  const attack=`attack:${attacker.id}:${target.id}:${conflict.id}`;
  must(chooseAction(rebuilt,HUMAN,attack));must(chooseAction(engine,HUMAN,attack));
  for(const id of [attacker.id,target.id]){
   expect(rebuilt.state.instances[id].normalDamage).toEqual(engine.state.instances[id].normalDamage);
   expect(rebuilt.state.instances[id].neutralized).toEqual(engine.state.instances[id].neutralized);
  }
  const after=capturePublicState(engine,HUMAN,engine["deps"].catalog),resumed=nativeForTest(reconstructPublicState(after,after.binding,catalog.values()).engine,catalog);
  expect(resumed.state.attackHistory).toEqual(engine.state.attackHistory);
  expect(resumed.project(HUMAN).conflicts).toEqual(engine.project(HUMAN).conflicts);
 });
 it("preserves currently revealed opponent hand cards without preserving private keys",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog;
  const card=Object.values(engine.state.instances).find(c=>c.zone==="hand"&&c.ownerSeat===NARN)!;
  card.revealedHandKey=card.secretKey;
  const packet=capturePublicState(engine,HUMAN,engine["deps"].catalog),rebuilt=nativeForTest(reconstructPublicState(packet,packet.binding,catalog.values()).engine,catalog);
  expect(rebuilt.project(HUMAN).cards.find(c=>c.viewRef===card.id)?.definitionId).toBe(card.definitionId);
  expect(JSON.stringify(packet)).not.toContain(card.secretKey);
 });

 it("does not disclose hidden agenda identities through sponsorship or entry history",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog;
  const definitions=[...catalog.values()].filter(d=>getBehavior(d.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.agenda?.hidden).slice(0,2);
  expect(definitions).toHaveLength(2);definitions.forEach(d=>catalog.set(d.id,d));
  const agenda=injectCard(engine,NARN,definitions[0],"agenda");agenda.faceDown=true;
  engine.state.sponsoredCardHistory=[{definitionId:definitions[0].id,playerSeat:NARN,turn:1}];
  engine.state.everEnteredNames=[definitions[0].name];engine.state.usedUnique=[definitions[0].identityKey];
  const packet=capturePublicState(engine,HUMAN,catalog);
  expect(JSON.stringify(packet)).not.toContain(definitions[0].id);
  agenda.definitionId=definitions[1].id;
  engine.state.sponsoredCardHistory[0].definitionId=definitions[1].id;
  engine.state.everEnteredNames=[definitions[1].name];engine.state.usedUnique=[definitions[1].identityKey];
  expect(capturePublicState(engine,HUMAN,catalog)).toEqual(packet);
 });

 it("keeps hidden-trigger eligibility and private resumption frames outside the packet",()=>{
  const engine=startAction(),packet=engine.exportPublicReconstruction(HUMAN);
  const hidden=Object.values(engine.state.instances).find(c=>c.zone==="deck")!;
  engine.state.influenceLossResponses=[{id:"private-response",seatId:NARN,turn:1,revealed:[],entries:[{id:hidden.id,generation:1,hostId:hidden.id,hostGeneration:1}]}];
  engine.state.responseQueue=[NARN];engine.state.responseIndex=0;
  engine.state.influenceLossResume={pending:structuredClone(engine.state.pending),activeSeat:HUMAN};
  expect(engine.exportPublicReconstruction(HUMAN)).toEqual(packet);
 });
 it("returns analysis capabilities, not an unrestricted simulation engine",()=>{
  const engine=startAction(),packet=engine.exportPublicReconstruction(HUMAN);
  const reconstructed=reconstructPublicState(packet,packet.binding,engine["deps"].catalog.values());
  expect("apply" in reconstructed.engine).toBe(false);
  expect(()=>reconstructed.engine.project(NARN)).toThrow("another recipient");
  const original=reconstructed.engine.project(HUMAN).factions[0].influenceRating;
  reconstructed.engine.state.factions[0].influenceRating=100;
  expect(reconstructed.engine.project(HUMAN).factions[0].influenceRating).toBe(original);
 });

 it("does not accept a schema tag alone as public reconstruction evidence",()=>{
  const engine=startAction(),contract=captureReconstructionContract(engine.project(HUMAN));
  const malformed=JSON.parse(JSON.stringify(contract));
  malformed.publicState={schema:"b5.public-state.v1"};
  for(const key of Object.keys(malformed.fidelity))malformed.fidelity[key]={status:"public"};
  expect(assessReconstruction(malformed,contract.binding).reasons).toContain("Invalid public reconstruction evidence.");
  expect(()=>captureReconstructionContract(engine.project(HUMAN),malformed.publicState)).toThrow("binding");
 });

});
