import type { CardDefinition, SeatObservation } from "@b5/rules-api";
import {exportMonitoredPublicSnapshot,hydrateMonitoredPublicSnapshot} from "./monitored-public-state";
import { getBehavior } from "@b5/card-behaviors";
import { Engine } from "./engine";
import { type CardInstance, type MatchState } from "./model";
import shapes from "./public-state-shapes.json";
import { privateReferenceMatcher } from "./private-reference-matcher";

import type { PublicRuleValue, PublicStateReconstruction } from "@b5/rules-api";
export type { PublicRuleValue, PublicStateReconstruction } from "@b5/rules-api";
type Redactor=((value:string)=>PublicRuleValue)&{visible?:Set<string>;markUnknown?:()=>void};
type RuleRecord = Record<string,PublicRuleValue>;
/** Native authorization facts only; reconstruction does not consume presentation stats. */
export type ReconstructionVisibility = Pick<SeatObservation,"recipient"|"manifest"|"version"|"pending"|"opponentHandCounts"|"deckCounts"> & {
  cards:Array<Pick<SeatObservation["cards"][number],"viewRef"|"definitionId"|"hidden">>;
  hand:Array<Pick<SeatObservation["hand"][number],"viewRef"|"definitionId"|"hidden">>;
};
type Shape = "scalar" | "boundary" | {ref:string} | {array:Shape} | {map:Shape} | {fields:Record<string,Shape>;omitted?:string[]} | {union:Shape[]};
const schema=shapes as unknown as {roots:Record<string,Shape>;schemas:Record<string,Shape>;classification:Record<string,Record<string,"public"|"boundary">>};


function record(value:unknown):value is Record<string,unknown>{return !!value && typeof value==="object" && !Array.isArray(value);}
/** Shape descriptors are checked in. New nested fields require explicit review, too. */
function project(value:unknown,shape:Shape,path:string,redact:Redactor):PublicRuleValue|undefined {
  if(value===undefined)return undefined;
  if(value===null)return null;
  if(shape==="boundary")return undefined;
  if(shape==="scalar"){
    if(typeof value==="string")return redact(value);
    if(typeof value==="boolean" || typeof value==="number" && Number.isFinite(value))return value;
    throw new Error(`Invalid public scalar at ${path}.`);
  }
  if("ref" in shape){
    if(shape.ref==="CardInstance" && redact.visible && record(value) && value.faceDown===true && !redact.visible.has(String(value.id))){redact.markUnknown?.();return null;}
    if(!schema.schemas[shape.ref])throw new Error("Unknown public record schema.");
    return projectRecord(value,schema.schemas[shape.ref],path,redact,schema.classification[shape.ref]);
  }
  if("union" in shape){
    for(const option of shape.union){try{return project(value,option,path,redact);}catch{/* Try another declared shape. */}}
    throw new Error(`Invalid public record at ${path}.`);
  }
  return projectRecord(value,shape,path,redact);
}
function projectRecord(value:unknown,shape:Shape,path:string,redact:Redactor,classification?:Record<string,"public"|"boundary">):PublicRuleValue {
  if(typeof shape==="string" || "ref" in shape || "union" in shape)return project(value,shape,path,redact)!;
  if("array" in shape){
    if(!Array.isArray(value))throw new Error(`Invalid public array at ${path}.`);
    return value.map((item,index)=>project(item,shape.array,`${path}[${index}]`,redact)??null);
  }
  if(!record(value))throw new Error(`Invalid public object at ${path}.`);
  const result:RuleRecord={};
  for(const [key,item] of Object.entries(value)){
    if(item===undefined)continue;
    if(key==="__proto__" || key==="constructor" || key==="prototype")throw new Error("Invalid public key.");
    const child="map" in shape?shape.map:shape.fields[key];
    if(!child){
      if(classification?.[key]==="boundary" || "fields" in shape && shape.omitted?.includes(key))continue;
      throw new Error(`Unreviewed public field at ${path}.${key}.`);
    }
    const safeKey=redact(key);
    if(safeKey!==key)continue;
    const copied=project(item,child,`${path}.${key}`,redact);
    if(copied!==undefined)result[key]=copied;
  }
  return result;
}

/** An existing view is accepted only from a synchronous native engine reader.
 * Never pass a client-supplied projection to this internal engine API. */
export function capturePublicState(engine:Engine,recipient:string,catalog:ReadonlyMap<string,CardDefinition>,nativeView?:SeatObservation):PublicStateReconstruction {
  return capturePublicStateFromView(engine,recipient,catalog,nativeView??engine.project(recipient,false));
}

function capturePublicStateFromView(engine:Engine,recipient:string,catalog:ReadonlyMap<string,CardDefinition>,view:ReconstructionVisibility):PublicStateReconstruction {
  const state=engine.state;
  // Private RNG checkpoints cannot be reconstructed from a public packet.
  if(state.privateRandom!==undefined)throw new Error("Unreviewed public field at MatchState.privateRandom.");
  if(view.recipient!==recipient||view.version!==state.version||view.manifest.manifestHash!==state.manifest.manifestHash||
    (view.pending?.decisionId??null)!==(state.pending?.decisionId??null))throw new Error("Stale or incompatible native reconstruction view.");
  if(!state.factions.some(f=>f.seatId===recipient))throw new Error("Unknown reconstruction recipient.");
  const visible=new Set([...view.cards,...view.hand].filter(c=>!c.hidden && c.definitionId).map(c=>c.viewRef));
  const hidden=Object.values(state.instances).filter(c=>!visible.has(c.id));
  const secrets=[...hidden.map(c=>c.id),...Object.values(state.instances).map(c=>c.secretKey)].filter(Boolean);
  const privateReference=privateReferenceMatcher(secrets);
  let unknownReferences=false;
  const redact=(value:string):PublicRuleValue=>{
    if(privateReference(value)){unknownReferences=true;return null;}
    return value;
  };
  const policy=Object.assign(redact,{visible,markUnknown:()=>{unknownReferences=true;}});
  const copy=(value:unknown,type:string)=>project(value,schema.roots[type],type,policy) as RuleRecord;
  const cards=Object.values(state.instances).filter(c=>visible.has(c.id)).map(c=>copy(c,"CardInstance"));
  const conflicts=state.conflicts.filter(c=>!c.faceDown || c.initiatorSeat===recipient).map(c=>copy(c,"ConflictState"));
  const publiclyShown=new Set(Object.values(state.instances).filter(c=>visible.has(c.id)&&!c.faceDown&&!["hand","deck"].includes(c.zone)).map(c=>c.definitionId));
  const concealedAgenda=(id:string)=>!!getBehavior(catalog.get(id)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.hidden && !publiclyShown.has(id);
  // Sponsoring a hidden agenda records its true definition in authority history.
  // Retain only its public occurrence, never the unrevealed identity.
  const publicConflictBehaviors=new Set([...publiclyShown].map(id=>catalog.get(id)?.behaviorRefsByRuleset[state.manifest.rulesetId]));
  const world=copy({...state,conflictGameUses:(state.conflictGameUses??[]).filter(use=>publicConflictBehaviors.has(use.behaviorId)),sponsoredCardHistory:state.sponsoredCardHistory?.map(h=>concealedAgenda(h.definitionId)?{...h,definitionId:null}:h)},"MatchState");
  const publicDefinitions=[...catalog.values()].filter(d=>!concealedAgenda(d.id)&&(d.primaryType!=="conflict"||publiclyShown.has(d.id)));
  const publicIdentities=new Set(publicDefinitions.map(d=>d.identityKey));
  const publicNames=new Set(publicDefinitions.map(d=>d.name));
  const history={usedUnique:state.usedUnique.filter(id=>publicIdentities.has(id)),everEnteredNames:state.everEnteredNames.filter(name=>publicNames.has(name))};
  const monitored=exportMonitoredPublicSnapshot(state.monitoredDeals,state.monitoredDeals?.contracts.length?engine.monitoredPublicCommitmentSequences():undefined);
  const continuation=state.pending?.resume.flow==="action" && state.pending.chooserSeat===recipient?"ordinary-action":state.pending?"boundary":"none";
  return structuredClone({schema:"b5.public-state.v1",binding:{recipient,version:view.version,manifestHash:view.manifest.manifestHash,decisionId:view.pending?.decisionId??null},
    manifest:view.manifest,world,history,...(monitored?{monitored}:{}),aftermathEffects:Object.fromEntries(state.aftermathPlays.map(play=>[play.id,(JSON.parse(play.opsJson) as unknown[]).map(op=>project(op,schema.roots.EffectOp,"aftermath-effect",policy)??null)])),factions:state.factions.map(f=>copy(f,"FactionState")),cards,conflicts,decision:view.pending,continuation,
    unknown:{hands:view.opponentHandCounts,decks:view.deckCounts,stored:Object.fromEntries(Object.values(state.instances).filter(c=>visible.has(c.id)&&c.storedInstanceIds.length).map(c=>[c.id,c.storedInstanceIds.length])),concealedCards:view.cards.filter(c=>c.hidden).length,references:unknownReferences}});
}

/** Rebuild rule data for analysis. Unknown transitions require a separate rollout policy. */
function nativePublicState(packet:PublicStateReconstruction,expected:PublicStateReconstruction["binding"],catalog:Map<string,CardDefinition>):Engine {
  if(packet.schema!=="b5.public-state.v1" || packet.manifest.manifestHash!==packet.binding.manifestHash ||
    (["recipient","version","manifestHash","decisionId"] as const).some(key=>packet.binding[key]!==expected[key]))throw new Error("Stale or incompatible public reconstruction.");
  const validate=(value:unknown,type:string)=>project(value,schema.roots[type],type,value=>value) as RuleRecord;
  const factions=packet.factions.map(f=>validate(f,"FactionState")) as unknown as MatchState["factions"];
  const engine=new Engine("public-state-analysis",structuredClone(packet.manifest),factions.map(f=>({seatId:f.seatId,factionId:f.factionId,race:f.race,displayName:f.displayName,designations:[...f.designations]})),1,{catalog});
  const base=engine.state;
  Object.assign(base,validate(packet.world,"MatchState"));
  for(const play of base.aftermathPlays){
    const ops=packet.aftermathEffects[play.id];if(!ops)throw new Error("Missing public aftermath effects.");
    play.opsJson=JSON.stringify(ops.map(op=>project(op,schema.roots.EffectOp,"aftermath-effect",value=>value)));
  }
  base.usedUnique=[...packet.history.usedUnique];base.everEnteredNames=[...packet.history.everEnteredNames];
  base.matchId="public-state-analysis";
  base.factions=factions;
  for(const entry of packet.cards){
    const card=validate(entry,"CardInstance") as unknown as CardInstance;
    if(!catalog.has(card.definitionId))throw new Error("Unknown reconstructed card definition.");
    if(base.instances[card.id])throw new Error("Duplicate reconstructed card reference.");
    base.instances[card.id]={...card,secretKey:`simulation-${card.id}`,storedInstanceIds:[],...(card.zone==="hand" && card.ownerSeat!==packet.binding.recipient?{revealedHandKey:`simulation-${card.id}`}:{})};
  }
  base.conflicts=packet.conflicts.map(c=>validate(c,"ConflictState")) as unknown as MatchState["conflicts"];
  // Public source memories are projected card records, never full source snapshots.
  const hydrate=(value:unknown):void=>{
    if(Array.isArray(value)){value.forEach(hydrate);return;}
    if(!record(value))return;
    if(typeof value.definitionId==="string" && typeof value.entryGeneration==="number" && typeof value.zone==="string"){
      value.secretKey=`simulation-${value.id}`;value.storedInstanceIds??=[];
    }
    Object.values(value).forEach(hydrate);
  };
  hydrate(base);
  const monitored=hydrateMonitoredPublicSnapshot(packet.monitored);
  if(monitored)base.monitoredDeals=monitored;
  engine.primeMonitoredPublicState(packet.monitored?.commitmentSequences);
  const refs=[...Object.keys(base.instances),...base.conflicts.map(c=>c.id),...(base.sourceActions??[]).map(a=>a.id),...base.operations.map(o=>o.id)];
  base.nextSerial=1+Math.max(0,...refs.map(id=>Number(id.match(/(\d+)$/)?.[1]??0)));
  base.pending=null;
  if(packet.continuation==="ordinary-action" && packet.decision?.decision && packet.decision.decision.chooserSeat===packet.binding.recipient){
    const decision=packet.decision.decision;
    base.pending={decisionId:decision.decisionId,chooserSeat:packet.binding.recipient,kind:decision.kind,optional:decision.optional,visibility:"public",prompt:decision.prompt,publicPrompt:decision.prompt,options:decision.options.map(o=>({id:o.id,label:o.label})),min:decision.min,max:decision.max,resume:{flow:"action"}};
  }
  return engine;
}

/** A private, bounded replacement quote starts with the same public redaction as analysis. */
export function replacementPlanningState(engine:Engine,recipient:string,catalog:Map<string,CardDefinition>):MatchState {
  const quiet=new Engine(engine.state.matchId,engine.state.manifest,[],1,{catalog},{...engine.state,pending:null,observedMarkedPlays:engine.state.observedMarkedPlays??[]});
  const packet=capturePublicStateFromView(quiet,recipient,catalog,quiet.projectReconstructionVisibility(recipient));
  // Rules only read definitions; the mutable world returned here has already been copied/redacted.
  return nativePublicState(packet,packet.binding,catalog).state;
}

export function reconstructPublicState(packet:PublicStateReconstruction,expected:PublicStateReconstruction["binding"],definitions:Iterable<CardDefinition>):{
  engine:Pick<Engine,"state"|"project">; boundary:"public-state-only"; unknown:PublicStateReconstruction["unknown"];
} {
  const engine=nativePublicState(packet,expected,new Map([...definitions].map(d=>[d.id,structuredClone(d)]))),base=engine.state;
  // Do not expose authoritative commands through the public analysis interface.
  return {engine:{state:structuredClone(base),project:(recipient:string)=>{
    if(recipient!==packet.binding.recipient)throw new Error("Reconstructed projection belongs to another recipient.");
    return structuredClone(engine.project(recipient));
  }},boundary:"public-state-only",unknown:structuredClone(packet.unknown)};
}

/** Internal simulation boundary: data is rebuilt/detached by the same reviewed
 * redaction schema. The caller owns the read-only catalog; no second definition
 * or complete-state copy is needed just to transfer the reconstructed world. */
export function reconstructPlanningState(packet:PublicStateReconstruction,expected:PublicStateReconstruction["binding"],catalog:Map<string,CardDefinition>):MatchState {
  return nativePublicState(packet,expected,catalog).state;
}

export const publicStateFieldClassification=shapes.classification;
