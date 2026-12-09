import {describe,it,expect,vi} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {capturePublicState,reconstructPublicState,replacementPlanningState} from "../../engine-kernel/src/public-state-reconstruction";
import {HUMAN,NARN,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";

function quiet(engine:Engine){return new Engine(engine.state.matchId,engine.state.manifest,[],1,engine["deps"],{...engine.state,pending:null,observedMarkedPlays:engine.state.observedMarkedPlays??[]});}
function referenceWorld(engine:Engine,recipient:string){const q=quiet(engine),packet=capturePublicState(q,recipient,q["deps"].catalog);return reconstructPublicState(packet,packet.binding,q["deps"].catalog.values()).engine.state;}
function referenceVisibility(engine:Engine,recipient:string){const view=engine.project(recipient,false),pick=({viewRef,definitionId,hidden}:typeof view.cards[number])=>({viewRef,definitionId,hidden});return {recipient:view.recipient,version:view.version,manifest:view.manifest,pending:view.pending,cards:view.cards.map(pick),hand:view.hand.map(pick),opponentHandCounts:view.opponentHandCounts,deckCounts:view.deckCounts};}

describe("quiet reconstruction authorization summaries",()=>{
 it("uses exactly the full native projection's authorization facts across zones and concealment",()=>{
  const e=startAction(),catalog=e["deps"].catalog,q=quiet(e),host=Object.values(q.state.instances).find(c=>c.zone==="innerCircle")!;
  const card=injectCard(q,NARN,catalog.get("fixture.human.diplomat")!,"support");
  for(const zone of ["support","innerCircle","agenda","discard","removed","deck","hand","submitted"] as const)for(const mode of ["plain","hidden","attached","revealed","declared","neutralized","controlled"]){
   card.zone=zone;card.faceDown=mode!=="plain";card.attachedTo=mode==="attached"?host.id:null;card.neutralized=mode==="neutralized";card.controllerSeat=mode==="controlled"?HUMAN:NARN;
   card.revealedHandKey=mode==="revealed"?card.secretKey:undefined;card.publicDeclarationKey=mode==="declared"?card.secretKey:undefined;
   for(const recipient of [HUMAN,NARN])expect(q.projectReconstructionVisibility(recipient)).toEqual(referenceVisibility(q,recipient));
  }
 });

 it("keeps submitted-event ownership and committed visibility identical",()=>{
  const e=startAction(),q=quiet(e),card=injectCard(q,NARN,e["deps"].catalog.get("fixture.event.gain-one")!,"submitted");
  for(const committed of [false,true]){q.state.discardEventPlay={actor:NARN,eventId:card.id,eventGeneration:card.entryGeneration,sourceId:card.id,sourceGeneration:card.entryGeneration,discardOwner:NARN,committed};for(const recipient of [HUMAN,NARN])expect(q.projectReconstructionVisibility(recipient)).toEqual(referenceVisibility(q,recipient));}
 });

 it("reconstructs the exact old public round trip without computing presentation statistics",()=>{
  const e=startAction(),catalog=e["deps"].catalog,expected=referenceWorld(e,HUMAN),before=e.snapshot();
  const spy=vi.spyOn(Engine.prototype,"project");try{const world=replacementPlanningState(e,HUMAN,catalog);expect(world).toEqual(expected);expect(spy).not.toHaveBeenCalled();}finally{spy.mockRestore();}
  expect(e.snapshot()).toEqual(before);
  expect(replacementPlanningState(e,NARN,catalog)).toEqual(referenceWorld(e,NARN));
 });

 it("retains independent mutable worlds and the public packet's deep isolation",()=>{
  const e=startAction(),catalog=e["deps"].catalog,before=e.snapshot(),a=replacementPlanningState(e,HUMAN,catalog),b=replacementPlanningState(e,HUMAN,catalog);
  const id=a.factions[0].ambassadorInstanceId!;a.instances[id].normalDamage++;a.manifest.cardSemanticsHash="branch";a.factions[0].influenceRating++;
  expect(b).toEqual(referenceWorld(e,HUMAN));expect(e.snapshot()).toEqual(before);
  const observation=e.project(HUMAN),packet=capturePublicState(e,HUMAN,catalog,observation);packet.manifest.cardSemanticsHash="packet";expect(e.state.manifest.cardSemanticsHash).toBe(before.manifest.cardSemanticsHash);expect(observation.manifest.cardSemanticsHash).toBe(before.manifest.cardSemanticsHash);
 });

 it("preserves hidden-state noninterference and rejects unreviewed authoritative fields",()=>{
  const e=startAction(),catalog=e["deps"].catalog,before=replacementPlanningState(e,HUMAN,catalog);
  for(const c of Object.values(e.state.instances).filter(c=>c.zone==="deck"||c.zone==="hand"&&c.ownerSeat===NARN)){expect(before.instances[c.id]).toBeUndefined();c.definitionId="fixture.event.power";c.secretKey="different-secret";}
  e.state.deckOrder[NARN].reverse();e.state.randomState++;
  expect(replacementPlanningState(e,HUMAN,catalog)).toEqual(before);
  const own=e["hand"](HUMAN)[0] as typeof e.state.instances[string]&{unreviewed?:string};own.unreviewed="not-approved";
  expect(()=>replacementPlanningState(e,HUMAN,catalog)).toThrow("Unreviewed public field");
 });

 it("never uses a quiet summary for a live decision or spectator reconstruction",()=>{
  const e=startAction();expect(e.state.pending).not.toBeNull();expect(()=>e.projectReconstructionVisibility(HUMAN)).toThrow("quiet state");expect(()=>quiet(e).projectReconstructionVisibility("spectator")).toThrow("Unknown reconstruction recipient");
  const view=e.project(HUMAN);expect(()=>capturePublicState(e,HUMAN,e["deps"].catalog,{...view,version:view.version+1})).toThrow("Stale");
 });
});
