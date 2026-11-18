import type {Behavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import type {CardInstance,DiscardOrigin,DiscardResponseOffer,DiscardResponseBatch,MatchState,PendingChoice} from "./model";
import {faction,spendable,applyInfluence} from "./stats";

export interface DiscardResponseHooks {
 state:MatchState;paymentAvailable(actor:string):number;pay(actor:string,amount:number):string|null;behavior(card:CardInstance):Behavior|undefined;def(card:CardInstance):CardDefinition;
 inPlay(card:CardInstance):boolean;blanked(card:CardInstance):boolean;race(card:CardInstance):string|null;
 canRotate(card:CardInstance,actor:string):boolean;rotationCost(card:CardInstance):number;turnOrder():string[];
 prompt(choice:PendingChoice):void;choice(input:Omit<PendingChoice,"decisionId">):PendingChoice;
 name(seat:string):string;log(scope:"public",message:string):void;promptDiscard():void;offerBuy(actor:string):void;promptAction():void;promptAftermath():void;
 rotate(card:CardInstance,actor:string):void;ban(definition:CardDefinition):void;
 remove(card:CardInstance,zone:"discard"|"removed"):void;move(card:CardInstance,zone:CardInstance["zone"]):void;
 make(owner:string,definitionId:string,zone:CardInstance["zone"]):CardInstance;
}
/** Immediate triggered responses use explicit state; no callback or stale object is saved in a snapshot. */
export class DiscardResponses {
 constructor(private h:DiscardResponseHooks){}
 sources():DiscardOrigin["sources"]{
  return Object.values(this.h.state.instances).flatMap(source=>{const kind=this.h.behavior(source)?.discardResponse?.kind;if(!kind || !this.h.inPlay(source) || source.faceDown || this.h.blanked(source))return [];const host=source.attachedTo?this.h.state.instances[source.attachedTo]:undefined;if(kind==="salvage" && (!host || !this.h.inPlay(host) || this.h.def(host).primaryType!=="location"))return [];return [{id:source.id,generation:source.entryGeneration,actor:kind==="salvage"?host!.controllerSeat:source.controllerSeat,kind}];});
 }
 origin(card:CardInstance,sources=this.sources()):DiscardOrigin|undefined{
  if(!sources.length || !this.h.inPlay(card))return;const definition=this.h.def(card);
  return {id:card.id,generation:card.entryGeneration,type:definition.primaryType,race:this.h.race(card),owner:card.ownerSeat,controller:card.controllerSeat,fromPlay:true,identity:definition.identityClass,cost:definition.undefinedInfluenceCost?null:definition.printedCost,printedMaximum:Math.max(0,...Object.values(definition.printedAbilities).filter((v):v is number=>typeof v==="number")),printedMilitary:definition.printedAbilities.military??0,races:Object.fromEntries(this.h.state.factions.map(f=>[f.seatId,f.race])),venlesh:this.h.behavior(card)?.discardResponse?.kind==="venlesh"&&!this.h.blanked(card),sources};
 }
 enqueue(ids:string[],origins?:Map<string,DiscardOrigin>):void{
  const entries=ids.flatMap(id=>{const origin=origins?.get(id),card=this.h.state.instances[id];return origin && card?.zone==="discard"?[{...origin,generation:card.entryGeneration}]:[];});if(!entries.length)return;
  const batch:DiscardResponseBatch={id:`discard-responses-${this.h.state.nextSerial++}`,origins:entries,declined:[],used:[]};
  // Later direct operations in this same action can change affordability. Capture the
  // occurrence now; calculate the available offers at the immediate response boundary.
  (this.h.state.discardResponses??=[]).push(batch);
 }
 offers(batch:DiscardResponseBatch):DiscardResponseOffer[]{
  const offers:DiscardResponseOffer[]=[];
  for(const origin of batch.origins){const target=this.h.state.instances[origin.id];if(!target || target.zone!=="discard" || target.entryGeneration!==origin.generation)continue;
   for(const saved of origin.sources){const source=this.h.state.instances[saved.id],kind=saved.kind,actor=saved.actor,id=`${kind}:${saved.id}:${target.id}`;if(batch.used.includes(id)||batch.declined.includes(actor)||faction(this.h.state,actor).eliminated||!source)continue;
    if(kind==="venlesh"){if(source.id!==target.id || !origin.venlesh || origin.controller!==actor || origin.type!=="character")continue;}
    else{if(source.entryGeneration!==saved.generation || !this.h.inPlay(source)||source.faceDown||this.h.blanked(source)||this.h.behavior(source)?.discardResponse?.kind!==kind)continue;if(kind==="salvage"){const host=this.h.state.instances[source.attachedTo??""];if(!host||!this.h.inPlay(host)||host.controllerSeat!==actor)continue;}else if(source.controllerSeat!==actor)continue;}
    let cost=0,rotationCost=0;
    if(kind==="shambah"){if(origin.controller!==actor||origin.race!=="Drazi"||!["character","fleet","location"].includes(origin.type)||origin.cost===null)continue;cost=origin.cost;}
    else if(kind==="civil-servants"){if(origin.type!=="character"||origin.identity!=="multiple"||origin.controller!==actor||origin.race!==origin.races[actor]||origin.printedMaximum>3||origin.cost===null)continue;cost=origin.cost;}
    else if(kind==="salvage"){if(origin.type!=="fleet"||origin.race!==origin.races[actor]||origin.printedMilitary>=7||origin.cost===null)continue;cost=origin.cost;}
    else if(kind==="lurkers"){if(origin.type!=="character"||origin.identity==="multiple"||origin.cost===null||source.rotated||source.neutralized||source.neutralizedAtTurn===this.h.state.turn||!this.h.canRotate(source,actor))continue;cost=Math.ceil(origin.cost/2);rotationCost=this.h.rotationCost(source);}
    else cost=3;
    if(this.h.paymentAvailable(actor)<cost+rotationCost)continue;
    offers.push({id,kind,sourceId:source.id,sourceGeneration:source.entryGeneration,targetId:target.id,targetGeneration:target.entryGeneration,actor,cost,rotationCost});
   }
  }return offers;
 }
 process():boolean{
  const state=this.h.state;if(state.damageCommandContinuation||state.discardCommandContinuation||state.attackDamageBatch)return false;
  if(state.pending?.resume.flow==="discard-response"||state.pending?.resume.flow==="venlesh-prevention")return true;
  while(state.discardResponses?.length){const batch=state.discardResponses[0];if(state.status!=="playing"){state.discardResponses=[];break;}
   const prevention=batch.prevention;
   if(prevention){const target=state.instances[prevention.offer.targetId];if(!target||target.zone!=="discard"||target.entryGeneration!==prevention.offer.targetGeneration)throw new Error("The Venlesh discard entry changed.");const chooser=prevention.remaining.find(id=>!faction(state,id).eliminated&&this.h.paymentAvailable(id)>=5);
    if(chooser){state.discardResponseResume??={pending:state.pending,activeSeat:state.activeSeat};this.h.prompt(this.h.choice({questionSourceId:target.id,chooserSeat:chooser,kind:"list",optional:true,visibility:"public",prompt:"Apply 5 influence to prevent Venlesh returning to its owner's hand?",publicPrompt:`${this.h.name(chooser)} may prevent Venlesh's return.`,options:[{id:"decline",label:"Do not prevent the return"},{id:"prevent",label:"Apply 5 influence and prevent the return"}],min:1,max:1,resume:{flow:"venlesh-prevention",batchId:batch.id,targetId:target.id,generation:target.entryGeneration}}));return true;}
    this.returnCard(target);delete batch.prevention;continue;
   }
   const offers=this.offers(batch),chooser=this.h.turnOrder().find(actor=>offers.some(o=>o.actor===actor));if(!chooser){state.discardResponses.shift();continue;}
   const own=offers.filter(o=>o.actor===chooser);state.discardResponseResume??={pending:state.pending,activeSeat:state.activeSeat};
   this.h.prompt(this.h.choice({questionSourceId:new Set(own.map(offer=>offer.sourceId)).size===1?own[0].sourceId:undefined,chooserSeat:chooser,kind:"list",optional:true,visibility:"public",prompt:"Choose an immediate discard response, or decline remaining responses to this discard batch.",publicPrompt:`${this.h.name(chooser)} may respond to a discard.`,options:[{id:"decline",label:"Do not use another discard response"},...own.map(o=>({id:o.id,label:`${this.h.def(state.instances[o.sourceId]).name}: apply ${o.cost+o.rotationCost}${o.kind==="lurkers"?" and rotate to remove ":" to return "}${this.h.def(state.instances[o.targetId]).name}${o.kind==="lurkers"?" from the game":" to its owner's hand"}`}))],min:1,max:1,resume:{flow:"discard-response",batchId:batch.id,offers:own}}));return true;
  }
  if(state.discardResponseResume){const resume=state.discardResponseResume;delete state.discardResponseResume;if(resume.pending){if(resume.pending.resume.flow==="discard")this.h.promptDiscard();else if(resume.pending.resume.flow==="buy")this.h.offerBuy(resume.pending.chooserSeat);else if(resume.pending.resume.flow==="action")this.h.promptAction();else if(resume.pending.resume.flow==="aftermath")this.h.promptAftermath();else this.h.prompt(resume.pending);}else{state.pending=null;state.activeSeat=resume.activeSeat;}}
  return false;
 }
 finish(actor:string,pending:PendingChoice,optionId:string):void{
  const state=this.h.state,batch=state.discardResponses?.[0];if(!batch||batch.id!==pending.resume.batchId)throw new Error("That discard opportunity expired.");
  if(optionId==="decline")batch.declined.push(actor);
  else{const quoted=(pending.resume.offers as DiscardResponseOffer[]).find(o=>o.id===optionId),offer=this.offers(batch).find(o=>o.id===optionId&&o.actor===actor);if(!offer||!quoted||offer.sourceGeneration!==quoted.sourceGeneration||offer.targetGeneration!==quoted.targetGeneration||offer.cost!==quoted.cost||offer.rotationCost!==quoted.rotationCost)throw new Error("That discard response changed.");const error=this.h.pay(actor,offer.cost);if(error)throw new Error(error);batch.used.push(offer.id);
   const target=state.instances[offer.targetId];if(offer.kind==="lurkers"){this.h.rotate(state.instances[offer.sourceId],actor);this.h.ban(this.h.def(target));this.h.remove(target,"removed");this.h.log("public",`${this.h.name(actor)} removes ${this.h.def(target).name} with Pak'ma'ra Lurkers.`);}
   else if(offer.kind==="venlesh")batch.prevention={offer,remaining:this.h.turnOrder().filter(id=>id!==actor)};
   else this.returnCard(target);
  }this.process();
 }
 prevent(actor:string,pending:PendingChoice,optionId:string):void{
  const state=this.h.state,batch=state.discardResponses?.[0],prevention=batch?.prevention,target=state.instances[String(pending.resume.targetId)];if(!batch||batch.id!==pending.resume.batchId||!prevention||!target||target.zone!=="discard"||target.entryGeneration!==pending.resume.generation||!prevention.remaining.includes(actor))throw new Error("That Venlesh response changed.");
  if(optionId==="prevent"){const error=this.h.pay(actor,5);if(error)throw new Error(error);delete batch.prevention;this.h.log("public",`${this.h.name(actor)} prevents Venlesh's return.`);}else if(optionId==="decline")prevention.remaining=prevention.remaining.filter(id=>id!==actor);else throw new Error("Choose whether to prevent the return.");this.process();
 }
 private returnCard(card:CardInstance):void{
  const state=this.h.state,id=card.id,generation=card.entryGeneration+1,owner=card.ownerSeat,name=this.h.def(card).name;this.h.move(card,"hand");const fresh=this.h.make(owner,card.definitionId,"hand");delete state.instances[fresh.id];for(const key of Object.keys(card))delete (card as unknown as Record<string,unknown>)[key];Object.assign(card,fresh,{id,entryGeneration:generation});state.instances[id]=card;this.h.log("public",`${name} returns to ${this.h.name(owner)}'s hand.`);
 }
}
