import {MONITORED_POLICY_VERSION,type MonitoredContract,type MonitoredDealState,type MonitoredPublicSnapshot} from "../../rules-api/src/monitored-deal";
import {emptyMonitoredState,monitoredFingerprint} from "./monitored-contracts";

type Check=(value:unknown)=>boolean;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const string:Check=v=>typeof v==="string"&&v.length>0;
const bool:Check=v=>typeof v==="boolean";
const integer:Check=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const positive:Check=v=>integer(v)&&Number(v)>0;
const oneOf=(...values:unknown[]):Check=>value=>values.includes(value);
const array=(check:Check):Check=>value=>Array.isArray(value)&&Object.keys(value).length===value.length&&value.every(check);
const strings:Check=array(string);
function fields(required:Record<string,Check>,optional:Record<string,Check>={}):Check {
  return value=>record(value)&&Object.keys(value).every(key=>key!=="__proto__"&&key!=="constructor"&&key!=="prototype"&&(Object.hasOwn(required,key)||Object.hasOwn(optional,key)))&&
    Object.entries(required).every(([key,check])=>Object.hasOwn(value,key)&&check(value[key]))&&
    Object.entries(optional).every(([key,check])=>!Object.hasOwn(value,key)||value[key]===undefined||check(value[key]));
}
const ref=fields({id:string,generation:integer});
const clock=fields({turn:positive,sequence:integer,phase:oneOf("setup","ready","conflict","action","resolution","draw","finished")});
const conflictType=oneOf("diplomacy","intrigue","military","psi","leadership","untyped");
const next=fields({kind:oneOf("next"),initiatorSeat:string},{types:array(conflictType),targetSeat:string});
const selector:Check=v=>fields({kind:oneOf("exact"),conflictId:string})(v)||next(v);
const end:Check=v=>fields({kind:oneOf("turn"),turn:positive})(v)||fields({kind:oneOf("match")})(v)||fields({kind:oneOf("entry-leaves"),entry:ref})(v);
const parties:Check=v=>Array.isArray(v)&&v.length===2&&Object.keys(v).length===2&&string(v[0])&&string(v[1])&&v[0]!==v[1];
const publicEvent:Check=v=>fields({kind:oneOf("entry-left"),entry:ref})(v)||fields({kind:oneOf("war-started"),parties})(v)||
  fields({kind:oneOf("conflict-initiated"),selector:next})(v)||fields({kind:oneOf("turn-started"),turn:positive})(v);
const condition:Check=v=>fields({kind:oneOf("clause-fulfilled"),clauseId:string})(v)||fields({kind:oneOf("public-event"),event:publicEvent})(v);
const base={id:string,obligatedSeat:string,beneficiarySeat:string,kind:string,until:end};
const optional={condition,recurrence:fields({firstTurn:positive,periods:positive})};
const clause:Check=v=>{
  if(!record(v))return false;
  if(["no-character-attack","no-fleet-attack","no-opposition","no-war"].includes(String(v.kind)))return fields(base,optional)(v);
  if(v.kind==="no-targeted-conflict")return fields(base,{...optional,types:array(conflictType)})(v);
  if(v.kind==="support")return fields({...base,conflict:selector,minimum:integer,existingContributions:bool},optional)(v);
  if(v.kind==="commit")return fields({...base,conflict:selector,entry:ref},optional)(v);
  return v.kind==="vote"&&fields({...base,ballotId:string,entitlementIds:strings,optionId:string,votes:value=>value==="all"||integer(value)},optional)(v);
};
const terms=fields({parties,clauses:array(clause)});
const source=fields({sourceId:string,sourceGeneration:integer,sourcePlayId:string,monitor:ref,rotationSequence:positive},{rotationEffectId:string});
const progress=fields({clauseId:string,period:integer,status:oneOf("waiting","due","fulfilled","impossible","ended")},{
  activatedAt:clock,selectedConflictId:string,selectedAtSequence:integer,fulfilledAt:clock,reason:string,requiredVotes:integer,
  voteUnits:array(fields({eventId:string,entitlementId:string,votes:integer})),
});
const fulfillment=fields({id:string,clauseId:string,period:integer,at:clock,eventId:string});
const penalty=fields({id:string,seat:string,kind:oneOf("breach","inability"),clauseIds:strings,at:clock,reversed:bool});
const contract=fields({id:string,contextId:string,policyVersion:oneOf(MONITORED_POLICY_VERSION),source,revision:positive,fingerprint:string,terms,acceptedAt:clock,
  audience:oneOf("public"),status:oneOf("active","ended"),reversed:bool,progress:array(progress),fulfillments:array(fulfillment),penalties:array(penalty)}, {endedReason:string});
function unique(values:string[]):boolean{return new Set(values).size===values.length;}
function coherent(value:MonitoredContract):boolean {
  const clauses=value.terms.clauses,ids=clauses.map(c=>c.id);
  if(!clauses.length||!unique(ids)||value.fingerprint!==monitoredFingerprint(value.terms)||value.progress.length!==clauses.length||!unique(value.progress.map(p=>p.clauseId)))return false;
  if(!value.penalties.every(p=>value.terms.parties.includes(p.seat)&&p.clauseIds.length>0&&p.clauseIds.every(id=>ids.includes(id)))||!unique(value.penalties.map(p=>p.id))||!unique(value.penalties.map(p=>p.seat)))return false;
  if(!unique(value.fulfillments.map(f=>f.id)))return false;
  for(const c of clauses){
    if(!value.terms.parties.includes(c.obligatedSeat)||!value.terms.parties.includes(c.beneficiarySeat)||c.obligatedSeat===c.beneficiarySeat)return false;
    const p=value.progress.find(p=>p.clauseId===c.id);if(!p)return false;
    if(p.period>=(c.recurrence?.periods??1))return false;
    if(p.status==="fulfilled"&&!value.fulfillments.some(receipt=>receipt.clauseId===c.id&&receipt.period===p.period))return false;
    if(c.recurrence){
      const last=c.recurrence.firstTurn+c.recurrence.periods-1;
      if(!Number.isSafeInteger(last)||c.recurrence.firstTurn<value.acceptedAt.turn)return false;
      if(c.until.kind==="turn"&&last>c.until.turn)return false;
      if(c.recurrence.periods>1&&(c.kind==="vote"||(c.kind==="support"||c.kind==="commit")&&c.conflict.kind!=="next"))return false;
    }
    if(!["support","commit","vote"].includes(c.kind)&&["fulfilled","impossible"].includes(p.status))return false;
    if(c.kind!=="vote"&&(p.requiredVotes!==undefined||p.voteUnits!==undefined))return false;
    if(c.until.kind==="turn"&&c.until.turn<value.acceptedAt.turn)return false;
    if(c.kind==="vote"&&(!c.entitlementIds.length||!unique(c.entitlementIds)))return false;
    if(c.condition?.kind==="clause-fulfilled"){
      const visited=new Set([c.id]);let current=c;
      while(current.condition?.kind==="clause-fulfilled"){
        const id:string=current.condition.clauseId;
        const parent:typeof current|undefined=clauses.find(c=>c.id===id);
        if(!parent||visited.has(id)||!["support","commit","vote"].includes(parent.kind))return false;
        visited.add(id);current=parent;
      }
    }
  }
  return value.fulfillments.every(f=>{
    const c=clauses.find(c=>c.id===f.clauseId);
    return !!c&&["support","commit","vote"].includes(c.kind)&&f.period<(c.recurrence?.periods??1);
  });
}
/** Historical accepted references need not still be in play or have an open ballot.
 * Admission liveness and native authority are not fabricated to validate a save. */
export function validateMonitoredPublicSnapshot(value:unknown):MonitoredPublicSnapshot {
  if(!fields({policyVersion:oneOf(MONITORED_POLICY_VERSION),contracts:array(contract)},{commitmentSequences:array(fields({key:string,actor:string,sequence:integer}))})(value))throw new Error("Invalid public monitored snapshot schema or policy.");
  const snapshot=value as MonitoredPublicSnapshot;
  if(snapshot.commitmentSequences&&!unique(snapshot.commitmentSequences.map(entry=>entry.key)))throw new Error("Duplicate public monitored commitment timing.");
  if(!unique(snapshot.contracts.map(c=>c.id))||!unique(snapshot.contracts.map(c=>c.contextId))||!snapshot.contracts.every(coherent))throw new Error("Invalid public monitored contract dependencies or receipts.");
  return JSON.parse(JSON.stringify(snapshot)) as MonitoredPublicSnapshot;
}
export function exportMonitoredPublicSnapshot(state:MonitoredDealState|undefined,commitmentSequences?:MonitoredPublicSnapshot["commitmentSequences"]):MonitoredPublicSnapshot|undefined {
  if(!state?.contracts.length)return undefined;
  return validateMonitoredPublicSnapshot({policyVersion:MONITORED_POLICY_VERSION,contracts:state.contracts,...(commitmentSequences?.length?{commitmentSequences}:{})});
}
export function hydrateMonitoredPublicSnapshot(value:unknown):MonitoredDealState|undefined {
  if(value===undefined)return undefined;
  const snapshot=validateMonitoredPublicSnapshot(value);
  return {...emptyMonitoredState(),contracts:snapshot.contracts};
}
