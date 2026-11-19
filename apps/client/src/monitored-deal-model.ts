import type {MonitoredClause,MonitoredTerms,MonitoredFacts,MonitoredEnd,MonitoredCondition,MonitoredConflictType,MonitoredConflictSelector} from "@b5/rules-api";
import type {CanvasFormField} from "./canvas-form";
export const MONITORED_CONSEQUENCE="Voluntary breach requires warning and confirmation. A confirmed breach or literal inability loses 2 influence at most once per deal/player. Confirmed breach ends future duties for both parties; inability leaves remaining duties in place.";
export const CLAUSE_KINDS:MonitoredClause["kind"][]=["no-character-attack","no-fleet-attack","no-opposition","no-war","no-targeted-conflict","support","commit","vote"];
const TYPES:MonitoredConflictType[]=["diplomacy","intrigue","military","psi","leadership"];
export const clauseLabel=(kind:MonitoredClause["kind"])=>({"no-character-attack":"Do not attack characters","no-fleet-attack":"Do not attack fleets","no-opposition":"Do not oppose","no-war":"Do not initiate war","no-targeted-conflict":"Do not initiate targeted conflicts",support:"Minimum own support at resolution",commit:"Commit an exact public card",vote:"Minimum votes from whole ballot entitlements"}[kind]);
export function parseMonitoredInteger(value:string,minimum=1):number|undefined {if(!/^\d+$/.test(value.trim()))return;const n=Number(value);return Number.isSafeInteger(n)&&n>=minimum?n:undefined;}
const entryKey=(entry:{id:string;generation:number})=>`${entry.id}@${entry.generation}`;
const entryFrom=(value:string,facts:MonitoredFacts)=>facts.entries.find(entry=>entryKey(entry)===value);
export function initialMonitoredTerms(actor:string,other:string,turn:number):MonitoredTerms{return {parties:[actor,other],clauses:[actor,other].flatMap((seat,index)=>["no-character-attack","no-fleet-attack","no-opposition"].map((kind,n):MonitoredClause=>({id:`clause-${index*3+n+1}`,kind:kind as "no-opposition",obligatedSeat:seat,beneficiarySeat:seat===actor?other:actor,until:{kind:"turn",turn:turn+2}})))};}
export function monitoredTermsText(terms:MonitoredTerms,names:Record<string,string>={}):string[]{
 const name=(id:string)=>names[id]??id;
 const entry=(ref:{id:string;generation:number})=>`${ref.id} (entry ${ref.generation})`;
 const selector=(value:MonitoredConflictSelector)=>value.kind==="exact"?`conflict ${value.conflictId}`:`the next ${(value.types?.length?value.types.join("/")+" ":"")}conflict initiated by ${name(value.initiatorSeat)}${value.targetSeat?` targeting ${name(value.targetSeat)}`:""}`;
 return terms.clauses.map(clause=>{
  let text=`${name(clause.obligatedSeat)} promises ${name(clause.beneficiarySeat)}: ${clauseLabel(clause.kind).toLowerCase()}`;
  if(clause.kind==="support")text+=` of at least ${clause.minimum} for ${selector(clause.conflict)}, measured from that player's live attributable contributions at resolution; ${clause.existingContributions?"existing contributions count":"only contributions after mutual acceptance count"}`;
  if(clause.kind==="commit")text+=` ${entry(clause.entry)} supporting ${selector(clause.conflict)}`;
  if(clause.kind==="vote")text+=` ${clause.votes==="all"?"all":`at least ${clause.votes}`} votes for ${clause.optionId} in ballot ${clause.ballotId}, using ${clause.entitlementIds.join(", ")}`;
  if(clause.kind==="no-targeted-conflict"&&clause.types?.length)text+=` (${clause.types.join(", ")})`;
  text+=clause.until.kind==="match"?"; through the remainder of this match":clause.until.kind==="turn"?`; ends after turn ${clause.until.turn} (inclusive)`:`; ends when ${entry(clause.until.entry)} leaves play`;
  if(clause.recurrence)text+=`; each of ${clause.recurrence.periods} turns starting turn ${clause.recurrence.firstTurn}`;
  if(clause.condition){const condition=clause.condition;text+="; activates "+(condition.kind==="clause-fulfilled"?`when clause ${condition.clauseId} is fulfilled`:condition.event.kind==="entry-left"?`when ${entry(condition.event.entry)} leaves play`:condition.event.kind==="war-started"?`when war begins between ${condition.event.parties.map(name).join(" and ")}`:condition.event.kind==="turn-started"?`at the start of turn ${condition.event.turn}`:`when ${selector(condition.event.selector)} is initiated`);}
  return `${clause.id}. ${text}.`;
 });
}
/** Compare only already-authorized structured terms; reconnect never fabricates an unseen earlier offer. */
export function monitoredRevisionChanges(previous:MonitoredTerms,next:MonitoredTerms):string[]{
 const changes:string[]=[];
 const compare=(path:string,before:unknown,after:unknown)=>{
  if(JSON.stringify(before)===JSON.stringify(after))return;
  if(before&&after&&typeof before==="object"&&typeof after==="object"&&!Array.isArray(before)&&!Array.isArray(after)){
   const a=before as Record<string,unknown>,b=after as Record<string,unknown>;for(const key of new Set([...Object.keys(a),...Object.keys(b)]))compare(`${path}.${key}`,a[key],b[key]);return;
  }
  changes.push(`${path}: ${before===undefined?"not set":JSON.stringify(before)} → ${after===undefined?"not set":JSON.stringify(after)}`);
 };
 compare("Parties",previous.parties,next.parties);
 for(const clause of previous.clauses){const current=next.clauses.find(c=>c.id===clause.id);if(current)compare(clause.id,clause,current);else changes.push(`${clause.id}: removed`);}
 for(const clause of next.clauses)if(!previous.clauses.some(c=>c.id===clause.id))changes.push(`${clause.id}: added ${clauseLabel(clause.kind)}`);
 return changes;
}
export class MonitoredComposerModel {
 terms:MonitoredTerms;
 selected=0;
 addKind:MonitoredClause["kind"]="no-war";
 private raw=new Map<string,string>();
 facts:MonitoredFacts;
 constructor(readonly actor:string,facts:MonitoredFacts,terms:MonitoredTerms,readonly names:Record<string,string>,readonly labels:Record<string,string>={}){this.facts=structuredClone(facts);this.terms=structuredClone(terms);}
 refreshFacts(facts:MonitoredFacts){this.facts=structuredClone(facts);}
 private choices(entries:Array<{id:string;generation:number}>){return entries.map(entry=>({id:entryKey(entry),label:`${this.labels[entry.id]??entry.id} · entry ${entry.generation}`}));}
 private number(id:string,label:string,value:number){return {id,label,value:this.raw.get(`${this.terms.clauses[this.selected]?.id}:${id}`)??String(value),kind:"number" as const};}
 private choice(id:string,label:string,value:string,choices:Array<{id:string;label:string}>){return {id,label,value,choices,kind:"choice" as const};}
 private selectorFields(selector:MonitoredConflictSelector,prefix="conflict"):CanvasFormField[]{
  const fields:CanvasFormField[]=prefix==="trigger"?[]:[this.choice(`${prefix}.kind`,"Conflict selection",selector.kind,[{id:"exact",label:"Named current conflict"},{id:"next",label:"Next qualifying conflict"}])];
  if(selector.kind==="exact")fields.push(this.choice(`${prefix}.id`,"Named conflict",selector.conflictId,this.facts.conflicts.filter(c=>c.status==="initiated").map(c=>({id:c.id,label:`${c.type} · ${c.id}`}))));
  else{
   fields.push(this.choice(`${prefix}.initiator`,"Initiating faction",selector.initiatorSeat,this.terms.parties.map(id=>({id,label:this.names[id]??id}))),this.choice(`${prefix}.target`,"Target faction (optional)",selector.targetSeat??"any",[{id:"any",label:"Any target"},...this.terms.parties.map(id=>({id,label:this.names[id]??id}))]));
   for(const type of TYPES)fields.push(this.choice(`${prefix}.type.${type}`,`Match ${type} conflicts`,String(selector.types?.includes(type)??false),[{id:"false",label:"No filter / exclude"},{id:"true",label:"Include"}]));
  }
  return fields;
 }
 fields():CanvasFormField[]{
  const clause=this.terms.clauses[this.selected],parties=this.terms.parties.map(id=>({id,label:this.names[id]??id}));
  const fields:CanvasFormField[]=[{id:"policy",kind:"note",label:MONITORED_CONSEQUENCE},this.choice("selected","Edit clause",clause?.id??"",this.terms.clauses.map(c=>({id:c.id,label:`${c.id} · ${this.names[c.obligatedSeat]??c.obligatedSeat}: ${clauseLabel(c.kind)}`})))];
  if(clause){
   fields.push(this.choice("obligated","Promising faction",clause.obligatedSeat,parties),this.choice("beneficiary","Beneficiary faction",clause.beneficiarySeat,parties),{id:"kind-note",kind:"note",label:clauseLabel(clause.kind)});
   if(clause.kind==="support"||clause.kind==="commit")fields.push(...this.selectorFields(clause.conflict));
   if(clause.kind==="support")fields.push(this.number("minimum","Minimum own live support at resolution",clause.minimum),this.choice("existing","Existing contributions",String(clause.existingContributions),[{id:"true",label:"Count existing and new contributions"},{id:"false",label:"Count contributions after mutual acceptance only"}]));
   if(clause.kind==="commit")fields.push(this.choice("entry","Exact public character or fleet",entryKey(clause.entry),this.choices(this.facts.entries.filter(e=>e.public&&e.inPlay&&e.controllerSeat===clause.obligatedSeat&&["character","fleet"].includes(e.type)))));
   if(clause.kind==="no-targeted-conflict")for(const type of TYPES)fields.push(this.choice(`blocked.${type}`,`Protect against ${type} conflicts`,String(clause.types?.includes(type)??false),[{id:"false",label:"No filter / exclude"},{id:"true",label:"Include"}]));
   if(clause.kind==="vote"){
    const ballots=this.facts.ballots.filter(b=>b.open),ballot=ballots.find(b=>b.id===clause.ballotId),selectedUnits=ballot?.entitlements.filter(e=>clause.entitlementIds.includes(e.id))??[],options=ballot?.optionIds.filter(id=>selectedUnits.every(e=>(e.optionIds??ballot.optionIds).includes(id)))??[];
    fields.push(this.choice("ballot","Current legal ballot",clause.ballotId,ballots.map(b=>({id:b.id,label:b.id}))),this.choice("ballotOption","Promised ballot option",clause.optionId,options.map(id=>({id,label:id}))),this.choice("votesMode","Vote quantity",clause.votes==="all"?"all":"number",[{id:"all",label:"All votes in selected whole entitlements"},{id:"number",label:"Editable minimum number"}]));
    if(clause.votes!=="all")fields.push(this.number("votes","Minimum promised votes (whole entitlements remain indivisible)",clause.votes));
    for(const entitlement of ballot?.entitlements.filter(e=>e.controllerSeat===clause.obligatedSeat)??[])fields.push(this.choice(`entitlement.${entitlement.id}`,`Whole entitlement ${entitlement.id} (${entitlement.remainingVotes} remaining of ${entitlement.votes} votes)`,String(clause.entitlementIds.includes(entitlement.id)),[{id:"false",label:"Exclude"},{id:"true",label:"Include"}]));
    if(!ballot)fields.push({id:"ballot-empty",kind:"note",label:"No current legal ballot is available. A vote promise cannot be sent until its ballot and whole entitlements exist."});
   }
   fields.push(this.choice("untilKind","Ends",clause.until.kind,[{id:"turn",label:"After an editable game turn (inclusive)"},{id:"match",label:"At match end"},{id:"entry-leaves",label:"When an exact public entry leaves"}]));
   if(clause.until.kind==="turn")fields.push(this.number("untilTurn","Final game turn (inclusive)",clause.until.turn),this.number("duration","Number of game turns including this turn",clause.until.turn-this.facts.clock.turn+1));
   if(clause.until.kind==="entry-leaves")fields.push(this.choice("untilEntry","Public entry ending this promise",entryKey(clause.until.entry),this.choices(this.facts.entries.filter(e=>e.public&&e.inPlay))));
   fields.push(this.choice("conditionKind","Activates",clause.condition?.kind==="clause-fulfilled"?"clause":clause.condition?.event.kind??"now",[{id:"now",label:"Immediately on mutual acceptance"},{id:"clause",label:"After another clause is fulfilled"},{id:"entry-left",label:"When a public entry leaves"},{id:"war-started",label:"When war starts between the parties"},{id:"conflict-initiated",label:"When a qualifying conflict is initiated"},{id:"turn-started",label:"At an editable turn start"}]));
   const condition=clause.condition;
   if(condition?.kind==="clause-fulfilled")fields.push(this.choice("conditionClause","Prerequisite clause",condition.clauseId,this.terms.clauses.filter(c=>c.id!==clause.id&&["support","commit","vote"].includes(c.kind)).map(c=>({id:c.id,label:c.id}))));
   if(condition?.kind==="public-event"){
    if(condition.event.kind==="entry-left")fields.push(this.choice("conditionEntry","Exact public entry",entryKey(condition.event.entry),this.choices(this.facts.entries.filter(e=>e.public&&e.inPlay))));
    if(condition.event.kind==="turn-started")fields.push(this.number("conditionTurn","Activation turn",condition.event.turn));
    if(condition.event.kind==="conflict-initiated")fields.push(...this.selectorFields(condition.event.selector,"trigger"));
   }
   fields.push(this.choice("recurring","Recurrence",String(Boolean(clause.recurrence)),[{id:"false",label:"One obligation"},{id:"true",label:"Once per game turn"}]));
   if(clause.recurrence){fields.push(this.number("firstTurn","First recurrence turn",clause.recurrence.firstTurn),{...this.number("periods",clause.kind==="vote"?"A fixed current ballot has one occurrence":"Editable recurrence count",clause.recurrence.periods),disabled:clause.kind==="vote"});if(clause.kind==="vote")fields.push({id:"fixed-ballot",kind:"note",label:"A fixed current ballot cannot recur across multiple periods. Choose a single ballot occurrence."});}
   fields.push({id:"remove",kind:"action",label:"Remove this clause"});
  }
  fields.push(this.choice("addKind","Add promise type",this.addKind,CLAUSE_KINDS.map(id=>({id,label:clauseLabel(id)}))),{id:"add",kind:"action",label:"Add this promise"});
  const errors=this.errors();if(errors.length)fields.push({id:"errors",kind:"note",label:errors.join(" ")});
  fields.push(...monitoredTermsText(this.terms,this.names).map((label,n)=>({id:`preview-${n}`,kind:"note" as const,label})));
  return fields;
 }
 change(id:string,value:string){
  const clause=this.terms.clauses[this.selected];
  if(id==="selected"){this.selected=this.terms.clauses.findIndex(c=>c.id===value);return;}
  if(id==="addKind"){this.addKind=value as MonitoredClause["kind"];return;}
  if(!clause)return;
  const numeric=["minimum","votes","untilTurn","duration","firstTurn","periods","conditionTurn"].includes(id);
  if(numeric){this.raw.set(`${clause.id}:${id}`,value);if(id==="duration")this.raw.delete(`${clause.id}:untilTurn`);if(id==="untilTurn")this.raw.delete(`${clause.id}:duration`);const n=parseMonitoredInteger(value);if(n===undefined)return;
   if(id==="minimum"&&clause.kind==="support")clause.minimum=n;
   if(id==="votes"&&clause.kind==="vote")clause.votes=n;
   if(id==="untilTurn"||id==="duration")clause.until={kind:"turn",turn:id==="duration"?this.facts.clock.turn+n-1:n};
   if(id==="firstTurn"&&clause.recurrence)clause.recurrence.firstTurn=n;
   if(id==="periods"&&clause.recurrence)clause.recurrence.periods=n;
   if(id==="conditionTurn")clause.condition={kind:"public-event",event:{kind:"turn-started",turn:n}};
   return;
  }
  if(id==="obligated"){clause.obligatedSeat=value;clause.beneficiarySeat=this.terms.parties.find(p=>p!==value)!;if(clause.kind==="vote"){const ballot=this.facts.ballots.find(b=>b.id===clause.ballotId);clause.entitlementIds=ballot?.entitlements.filter(e=>e.controllerSeat===value&&e.remainingVotes>0).map(e=>e.id)??[];}}
  if(id==="beneficiary")clause.beneficiarySeat=value;
  if(id==="existing"&&clause.kind==="support")clause.existingContributions=value==="true";
  if(id.startsWith("conflict.")&&(clause.kind==="support"||clause.kind==="commit"))clause.conflict=this.changeSelector(clause.conflict,id.slice(9),value);
  if(id.startsWith("trigger.")&&clause.condition?.kind==="public-event"&&clause.condition.event.kind==="conflict-initiated")clause.condition.event.selector=this.changeSelector(clause.condition.event.selector,id.slice(8),value) as Exclude<MonitoredConflictSelector,{kind:"exact"}>;
  if(id==="entry"&&clause.kind==="commit"){const entry=entryFrom(value,this.facts);if(entry)clause.entry={id:entry.id,generation:entry.generation};}
  if(id.startsWith("blocked.")&&clause.kind==="no-targeted-conflict")clause.types=this.toggle(clause.types,id.slice(8) as MonitoredConflictType,value);
  if(id==="untilKind")clause.until=value==="match"?{kind:"match"}:value==="entry-leaves"?{kind:"entry-leaves",entry:this.firstEntry()}:{kind:"turn",turn:this.facts.clock.turn+2};
  if(id==="untilEntry"){const entry=entryFrom(value,this.facts);if(entry)clause.until={kind:"entry-leaves",entry:{id:entry.id,generation:entry.generation}};}
  if(id==="recurring")clause.recurrence=value==="true"?{firstTurn:this.facts.clock.turn,periods:clause.kind==="vote"?1:3}:undefined;
  if(id==="conditionKind")clause.condition=this.newCondition(value,clause.id);
  if(id==="conditionClause")clause.condition={kind:"clause-fulfilled",clauseId:value};
  if(id==="conditionEntry"){const entry=entryFrom(value,this.facts);if(entry)clause.condition={kind:"public-event",event:{kind:"entry-left",entry:{id:entry.id,generation:entry.generation}}};}
  if(clause.kind==="vote"){
   if(id==="ballot"){clause.ballotId=value;const ballot=this.facts.ballots.find(b=>b.id===value);clause.optionId=ballot?.optionIds[0]??"";clause.entitlementIds=ballot?.entitlements.filter(e=>e.controllerSeat===clause.obligatedSeat&&e.remainingVotes>0).map(e=>e.id)??[];}
   if(id==="ballotOption")clause.optionId=value;
   if(id==="votesMode")clause.votes=value==="all"?"all":1;
   if(id.startsWith("entitlement.")){const key=id.slice(12);clause.entitlementIds=value==="true"?[...new Set([...clause.entitlementIds,key])]:clause.entitlementIds.filter(e=>e!==key);}
  }
 }
 private toggle(values:MonitoredConflictType[]|undefined,type:MonitoredConflictType,value:string){const result=value==="true"?[...new Set([...(values??[]),type])]:(values??[]).filter(v=>v!==type);return result.length?result:undefined;}
 private firstEntry(){const entry=this.facts.entries.find(e=>e.public&&e.inPlay);return {id:entry?.id??"",generation:entry?.generation??0};}
 private newSelector():Exclude<MonitoredConflictSelector,{kind:"exact"}>{return {kind:"next",initiatorSeat:this.terms.parties.find(p=>p!==this.actor)!};}
 private changeSelector(selector:MonitoredConflictSelector,id:string,value:string):MonitoredConflictSelector {
  if(id==="kind")return value==="exact"?{kind:"exact",conflictId:this.facts.conflicts.find(c=>c.status==="initiated")?.id??""}:this.newSelector();
  if(selector.kind==="exact"){if(id==="id")selector.conflictId=value;return selector;}
  if(id==="initiator")selector.initiatorSeat=value;if(id==="target")selector.targetSeat=value==="any"?undefined:value;
  if(id.startsWith("type."))selector.types=this.toggle(selector.types,id.slice(5) as MonitoredConflictType,value);
  return selector;
 }
 private newCondition(kind:string,clauseId:string):MonitoredCondition|undefined {
  if(kind==="now")return;
  if(kind==="clause")return {kind:"clause-fulfilled",clauseId:this.terms.clauses.find(c=>c.id!==clauseId&&["support","commit","vote"].includes(c.kind))?.id??""};
  if(kind==="entry-left")return {kind:"public-event",event:{kind:"entry-left",entry:this.firstEntry()}};
  if(kind==="war-started")return {kind:"public-event",event:{kind:"war-started",parties:[...this.terms.parties]}};
  if(kind==="conflict-initiated")return {kind:"public-event",event:{kind:"conflict-initiated",selector:this.newSelector()}};
  return {kind:"public-event",event:{kind:"turn-started",turn:this.facts.clock.turn+1}};
 }
 add(){
  const obligatedSeat=this.actor,beneficiarySeat=this.terms.parties.find(p=>p!==obligatedSeat)!,base={id:`clause-${Math.max(0,...this.terms.clauses.map(c=>Number(c.id.match(/(\d+)$/)?.[1]??0)))+1}`,obligatedSeat,beneficiarySeat,until:{kind:"turn",turn:this.facts.clock.turn+2} as MonitoredEnd},kind=this.addKind;
  const ballot=this.facts.ballots.find(b=>b.open),entry=this.facts.entries.find(e=>e.public&&e.inPlay&&e.controllerSeat===obligatedSeat&&["character","fleet"].includes(e.type));
  const clause:MonitoredClause=kind==="support"?{...base,kind,minimum:1,existingContributions:true,conflict:this.newSelector()}:kind==="commit"?{...base,kind,entry:{id:entry?.id??"",generation:entry?.generation??0},conflict:this.newSelector()}:kind==="vote"?{...base,kind,ballotId:ballot?.id??"",entitlementIds:ballot?.entitlements.filter(e=>e.controllerSeat===obligatedSeat&&e.remainingVotes>0).map(e=>e.id)??[],optionId:ballot?.optionIds[0]??"",votes:"all"}:{...base,kind};
  this.terms.clauses.push(clause);this.selected=this.terms.clauses.length-1;
 }
 remove(){const id=this.terms.clauses[this.selected]?.id;this.terms.clauses.splice(this.selected,1);this.selected=Math.max(0,this.selected-1);for(const key of this.raw.keys())if(key.startsWith(`${id}:`))this.raw.delete(key);}
 errors():string[]{
  const errors=[...this.raw].filter(([,value])=>parseMonitoredInteger(value)===undefined).map(([key])=>`${key}: enter a positive safe integer.`);
  if(!this.terms.clauses.length)errors.push("Add at least one promise.");
  for(const clause of this.terms.clauses){
   if(clause.recurrence&&clause.recurrence.periods>1){if(clause.kind==="vote")errors.push(`${clause.id}: a fixed current ballot cannot recur across multiple periods.`);if((clause.kind==="support"||clause.kind==="commit")&&clause.conflict.kind==="exact")errors.push(`${clause.id}: recurring cooperation needs an explicitly selected next qualifying conflict; a named conflict has one occurrence.`);}
   if(clause.condition?.kind==="clause-fulfilled"){const id=clause.condition.clauseId;if(!this.terms.clauses.some(c=>c.id===id&&c.id!==clause.id&&["support","commit","vote"].includes(c.kind)))errors.push(`${clause.id}: choose a positive support, commitment or vote prerequisite.`);}
   if(clause.obligatedSeat===clause.beneficiarySeat)errors.push(`${clause.id}: select different parties.`);
   if(clause.kind==="vote"){
    const ballot=this.facts.ballots.find(b=>b.id===clause.ballotId&&b.open);
    const entitlements=ballot?.entitlements.filter(e=>clause.entitlementIds.includes(e.id)&&e.controllerSeat===clause.obligatedSeat&&e.remainingVotes>0)??[];
    if(!ballot||!clause.entitlementIds.length||entitlements.length!==clause.entitlementIds.length||!ballot.optionIds.includes(clause.optionId)||entitlements.some(e=>!(e.optionIds??ballot!.optionIds).includes(clause.optionId)))errors.push(`${clause.id}: choose a current ballot and available whole entitlements.`);
    else if(clause.votes!=="all"&&entitlements.reduce((sum,e)=>sum+e.remainingVotes,0)<clause.votes)errors.push(`${clause.id}: selected whole entitlements do not have enough available votes for this minimum.`);
   }
   if(clause.kind==="commit"&&!this.facts.entries.some(e=>e.id===clause.entry.id&&e.generation===clause.entry.generation&&e.public&&e.inPlay&&e.controllerSeat===clause.obligatedSeat))errors.push(`${clause.id}: choose a current exact public card.`);
   if(clause.kind==="commit"||clause.kind==="support"){const selector=clause.conflict;if(selector.kind==="exact"&&!this.facts.conflicts.some(c=>c.id===selector.conflictId&&c.status==="initiated"))errors.push(`${clause.id}: choose a current initiated conflict.`);}
   if(clause.until.kind==="turn"&&clause.until.turn<this.facts.clock.turn)errors.push(`${clause.id}: expiry is in the past.`);
  }
  return errors;
 }
}
