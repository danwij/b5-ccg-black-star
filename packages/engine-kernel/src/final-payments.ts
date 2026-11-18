import type {CardInstance,FactionState,MatchState,ChoiceOption} from "./model";
import {applyInfluence,applyDevelopmentInfluence,spendable,developmentSpendable} from "./stats";

export class PaymentApplicationRefused extends Error {
  constructor(readonly actor:string,readonly sourceId:string,readonly eventId?:string){super("No willing player agreed to cover the proposed application.");}
}

export interface CharacterPaymentContext {
  actor:string;
  cardId:string;
  generation:number;
  key:string;
}
export interface PaymentHooks {
  live:(card:CardInstance)=>boolean;
  kind:(card:CardInstance)=>"chip"|"corporation"|undefined;
  applies:(source:CardInstance,recipient:CardInstance)=>boolean;
  choose:(actor:string,source:CardInstance,kind:string,key:unknown[],options:ChoiceOption[])=>string|undefined;
  discard:(card:CardInstance)=>void;
  currentActor?:string;
  minimumApplication?:number;
  eventSource?:{id:string;generation:number};
}
function seatOf(state:MatchState,id:string):FactionState {
  const seat=state.factions.find(f=>f.seatId===id);
  if(!seat)throw new Error("The payment player is no longer active.");
  return seat;
}
function character(state:MatchState,context?:CharacterPaymentContext):CardInstance|undefined {
  const card=context&&state.instances[context.cardId];
  return card&&card.entryGeneration===context?.generation?card:undefined;
}
function chips(state:MatchState,hooks:PaymentHooks,context?:CharacterPaymentContext):CardInstance[] {
  const host=character(state,context);
  return host?Object.values(state.instances).filter(c=>hooks.kind(c)==="chip"&&hooks.live(c)&&c.attachedTo===host.id&&hooks.applies(c,host)):[];
}
function corporation(state:MatchState,actor:string,hooks:PaymentHooks,context?:CharacterPaymentContext):CardInstance|undefined {
  const host=character(state,context);
  if(state.phase!=="action")return;
  return Object.values(state.instances).find(c=>c.controllerSeat===actor&&hooks.kind(c)==="corporation"&&hooks.live(c)&&(!host||hooks.applies(c,host)));
}
export function paymentCapacity(state:MatchState,seat:FactionState,hooks:PaymentHooks,context?:CharacterPaymentContext,development=false):number {
  const raw=development?developmentSpendable:spendable;
  if(!state.factions.includes(seat))return raw(seat);
  let total=raw(seat);
  if(context?.actor===seat.seatId){
    const row=state.characterPayments?.find(r=>r.key===context.key);
    total+=row?row.remaining:chips(state,hooks,context).length*2;
  }
  if((!hooks.currentActor||hooks.currentActor===seat.seatId)&&corporation(state,seat.seatId,hooks,context))
    total+=state.factions.filter(f=>f.seatId!==seat.seatId&&!f.eliminated).reduce((n,f)=>n+raw(f),0);
  return total;
}

/** Only actual applications enter this function. Quote clones retain the pure rules helpers. */
export function payWithPolicy(state:MatchState,seat:FactionState,amount:number,hooks:PaymentHooks,context?:CharacterPaymentContext,development=false,payment?:{ordinary?:number;temporary?:number}):string|null {
  const raw=development?developmentSpendable:spendable;
  const apply=(payer:FactionState,n:number)=>development?applyDevelopmentInfluence(payer,n):applyInfluence(payer,n,payer===seat?payment:undefined);
  if(!state.factions.includes(seat)||!hooks.currentActor)return apply(seat,amount);
  if(!Number.isFinite(amount)||amount<0)return "Influence costs must be finite and nonnegative.";
  if(amount===0)return null;
  const actor=seat.seatId;
  const application=state.paymentReceipts?.length??0;
  let remaining=amount,discount=0;
  if(context?.actor===actor&&character(state,context)){
    let row=state.characterPayments?.find(r=>r.key===context.key);
    const availableChips=chips(state,hooks,context);
    if(!row&&availableChips.length){
      row={key:context.key,actor,cardId:context.cardId,generation:context.generation,remaining:0};
      (state.characterPayments??=[]).push(row);
      for(const source of availableChips){
        const answer=hooks.choose(actor,source,"credit-chip",[context.key,application,amount],[{id:"keep",label:"Keep Credit Chip"},{id:"discard",label:"Discard Credit Chip: reduce this character action's cost by 2"}]);
        if(answer==="discard"){
          hooks.discard(source);
          row.remaining+=2;
        }
      }
    }
    if(row){
      discount=Math.min(Math.max(0,remaining-(hooks.minimumApplication??0)),row.remaining);
      row.remaining-=discount;
      remaining-=discount;
    }
  }
  const plans:Array<{payer:string;amount:number;debtId?:string;loan?:{sourceId:string;sourceGeneration:number}}>=[];
  const available=(payer:FactionState)=>Math.max(0,raw(payer)-plans.filter(p=>p.payer===payer.seatId).reduce((n,p)=>n+p.amount,0));
  // An accepted future obligation is independent of its granting group's lifetime.
  if(state.phase==="action"&&hooks.currentActor===actor)for(const debt of state.corporateDebts??[]){
    if(debt.lender!==actor||debt.settled||debt.turn>=state.turn||debt.amount>remaining)continue;
    const payer=state.factions.find(f=>f.seatId===debt.borrower&&!f.eliminated);
    const source=state.instances[debt.sourceId];
    if(!payer||!source||available(payer)<debt.amount)continue;
    const answer=hooks.choose(actor,source,"corporation-require",[debt.id,application,remaining],[{id:"later",label:"Keep the future reimbursement requirement"},{id:"require",label:`Require the agreed ${debt.amount} influence for this action`}]);
    if(answer!=="require")continue;
    plans.push({payer:payer.seatId,amount:debt.amount,debtId:debt.id});
    remaining-=debt.amount;
  }
  const source=hooks.currentActor===actor?corporation(state,actor,hooks,context):undefined;
  if(source&&remaining>0){
    const considered=new Set<string>();
    for(let n=0;n<state.factions.length&&remaining>0;n++){
      const own=available(seat),others=state.factions.filter(f=>f.seatId!==actor&&!f.eliminated&&!considered.has(f.seatId)&&available(f)>0);
      const options:ChoiceOption[]=[...(own>=remaining?[{id:"self",label:`Apply the remaining ${remaining} influence yourself`}]:[]),...others.flatMap(f=>Array.from({length:Math.min(remaining,available(f))},(_,i)=>({id:JSON.stringify([f.seatId,i+1]),label:`Ask ${f.displayName} to apply ${i+1} influence`})))];
      if(!options.length)throw new PaymentApplicationRefused(actor,source.id,hooks.eventSource?.id);
      const chosen=hooks.choose(actor,source,"corporation-request",[application,n,remaining,[...considered]],options);
      if(chosen==="self"||chosen===undefined)break;
      const [payerId,quantity]=JSON.parse(chosen) as [string,number];
      const payer=others.find(f=>f.seatId===payerId);
      if(!payer||!Number.isSafeInteger(quantity)||quantity<1||quantity>Math.min(remaining,available(payer)))return "That foreign payment changed.";
      considered.add(payerId);
      const answer=hooks.choose(payerId,source,"corporation-willing",[application,n,actor,quantity],[{id:"decline",label:"Decline to apply influence"},{id:"gift",label:`Apply ${quantity} influence without reimbursement`},{id:"require",label:`Apply ${quantity} influence, requiring exact future reimbursement`}]);
      if(answer==="decline"||answer===undefined)continue;
      if(answer==="require"){
        const consent=hooks.choose(actor,source,"corporation-permission",[application,n,payerId,quantity],[{id:"decline",label:"Decline that reimbursement requirement"},{id:"accept",label:`Accept the future ${quantity} influence requirement`}]);
        if(consent!=="accept")continue;
      }
      plans.push({payer:payerId,amount:quantity,...(answer==="require"?{loan:{sourceId:source.id,sourceGeneration:source.entryGeneration}}:{})});
      remaining-=quantity;
    }
  }
  if(available(seat)<remaining){if(source)throw new PaymentApplicationRefused(actor,source.id,hooks.eventSource?.id);return "Not enough influence after the willing payments.";}
  if(remaining>0)plans.push({payer:actor,amount:remaining});
  for(const plan of plans){
    const payer=seatOf(state,plan.payer),before=payer.appliedInfluence,temp=payer.temporaryInfluence;
    const restricted=structuredClone(payer.restrictedRestorations??[]);
    const error=apply(payer,plan.amount);
    if(error)return error;
    const id=`payment-${state.nextSerial++}`;
    const restrictedPaid=restricted.map(g=>({id:g.id,amount:g.remaining-(payer.restrictedRestorations?.find(r=>r.id===g.id)?.remaining??0)})).filter(g=>g.amount>0);
    (state.paymentReceipts??=[]).push({id,actor,payer:plan.payer,amount:plan.amount,ordinary:payer.appliedInfluence-before-restrictedPaid.reduce((n,g)=>n+g.amount,0),temporary:temp-payer.temporaryInfluence,restricted:restrictedPaid,turn:state.turn,sequence:state.sequence,...(context?{characterId:context.cardId,characterGeneration:context.generation,actionKey:context.key}:{}),...(hooks.eventSource?{eventSourceId:hooks.eventSource.id,eventSourceGeneration:hooks.eventSource.generation}:{}),...(discount?{discount}:{}),refunded:false});
    if(plan.debtId){const debt=state.corporateDebts!.find(d=>d.id===plan.debtId)!;debt.settled=true;debt.paymentId=id;}
    if(plan.loan)(state.corporateDebts??=[]).push({id:`corporation-debt-${state.nextSerial++}`,borrower:actor,lender:plan.payer,amount:plan.amount,turn:state.turn,sourceId:plan.loan.sourceId,sourceGeneration:plan.loan.sourceGeneration,settled:false});
  }
  return null;
}

export interface ApplicationPaymentRefund {
  paymentId:string;
  payer:string;
  amount:number;
  ordinary:number;
  temporary:number;
  restricted:Array<{id:string;amount:number}>;
}
/** Printed-bubble application precedes effect-text application within an event payment. */
export function refundablePaymentTail(receipts:NonNullable<MatchState["paymentReceipts"]>,amount:number):ApplicationPaymentRefund[] {
  let remaining=amount;
  const refunds:ApplicationPaymentRefund[]=[];
  for(const payment of [...receipts].reverse()){
    if(remaining<=0)break;
    let due=Math.min(remaining,payment.amount),allocated=due;
    const temporary=Math.min(due,payment.temporary);due-=temporary;
    const ordinary=Math.min(due,payment.ordinary);due-=ordinary;
    const restricted:Array<{id:string;amount:number}>=[];
    for(const grant of [...payment.restricted].reverse()){
      const value=Math.min(due,grant.amount);due-=value;
      if(value)restricted.push({id:grant.id,amount:value});
    }
    refunds.push({paymentId:payment.id,payer:payment.payer,amount:allocated,ordinary,temporary,restricted});
    remaining-=allocated;
  }
  return refunds;
}
