import type {MonitoredDealIntent,MonitoredDraft,MonitoredContext,MonitoredFacts,MonitoredTerms,SeatObservation} from "@b5/rules-api";
import type {ServerMessage} from "@b5/protocol";
import {CanvasForm,type CanvasFormField,type CanvasFormSpec} from "./canvas-form";
import {MonitoredComposerModel,initialMonitoredTerms,monitoredTermsText,monitoredRevisionChanges,MONITORED_CONSEQUENCE} from "./monitored-deal-model";
export type MonitoredVoiceControls={enabled:boolean;audience?:"table"|"awaiting-private"|"private";call:Extract<ServerMessage,{type:"voiceCall"}>|null;muted:boolean;invite:(seat:string)=>void;answer:(accept:boolean)=>void;leave:()=>void;toggle:()=>void;humans:Array<{seatId:string;displayName:string}>};
/** Shared canvas overlay for either board renderer. Only recipient-projected data enters this component. */
export class MonitoredDealUI {
 private readonly dock=document.createElement("canvas");
 private readonly dockButton=document.createElement("button");
 private form:CanvasForm|undefined;
 private observation:SeatObservation|undefined;
 private matchId:string|undefined;
 private voice:MonitoredVoiceControls|undefined;
 private mode:"list"|"compose"|"review"|"voice"|"warning"="list";
 private contextId:string|undefined;
 private model:MonitoredComposerModel|undefined;
 private partner="";
 private contextSeen=new Set<string>();
 private draftSeen=new Map<string,number>();
 private priorDrafts=new Map<string,MonitoredDraft>();
 private revisionChanges=new Map<string,string[]>();
 private callSeen=new Set<string>();
 private warningSeen=new Set<string>();
 private fulfillmentSelection=new Map<string,string>();
 private draftKey="";
 private updateKey="";
 private message="";
 constructor(private readonly background:HTMLElement,private readonly send:(intent:MonitoredDealIntent)=>boolean){
  Object.assign(this.dock.style,{position:"fixed",top:"8px",left:"calc(50% - 94px)",width:"188px",height:"40px",zIndex:"12",touchAction:"manipulation",display:"none"});
  this.dock.setAttribute("aria-hidden","true");this.dock.addEventListener("pointerup",event=>{event.preventDefault();event.stopPropagation();this.openList();});
  this.dockButton.textContent="Monitored deals and voice";Object.assign(this.dockButton.style,{position:"fixed",left:"-10000px",width:"1px",height:"1px"});
  this.dockButton.addEventListener("click",()=>this.openList());document.body.append(this.dock,this.dockButton);
 }
 get modalOpen(){return Boolean(this.form);}
 update(observation:SeatObservation|undefined,voice?:MonitoredVoiceControls,matchId?:string){
  const previousMatch=this.matchId;this.matchId=matchId;this.observation=observation;this.voice=voice;
  if(previousMatch&&previousMatch!==matchId){this.close();this.contextSeen.clear();this.draftSeen.clear();this.priorDrafts.clear();this.revisionChanges.clear();this.callSeen.clear();this.warningSeen.clear();this.fulfillmentSelection.clear();}
  const monitored=observation?.monitoredDeals,visible=Boolean(observation&&(voice?.enabled||monitored?.contexts.length||monitored?.drafts.length||monitored?.contracts.length));
  this.dock.style.display=visible?"block":"none";this.dockButton.disabled=!visible;
  const dpr=window.devicePixelRatio||1;this.dock.width=188*dpr;this.dock.height=40*dpr;const ctx=this.dock.getContext("2d")!;ctx.scale(dpr,dpr);ctx.fillStyle="#173a3a";ctx.fillRect(0,0,188,40);ctx.strokeStyle="#d6bf84";ctx.strokeRect(1,1,186,38);ctx.fillStyle="#f5eddb";ctx.font="bold 14px Arial";ctx.fillText(`Deals ${monitored?.contracts.filter(c=>c.status==="active").length??0}${voice?.enabled?" · Voice":""}`,12,25);this.dockButton.textContent=voice?.enabled?"Monitored deals and voice":"Monitored deals";
  if(!observation){this.close();return;}
  const context=monitored?.contexts.find(c=>c.proposerSeat===observation.recipient&&["available","drafting"].includes(c.status)&&!this.contextSeen.has(c.id));
  if(context){this.contextSeen.add(context.id);if(!this.form)this.openComposer(context);}
  const draft=monitored?.drafts.find(d=>(this.draftSeen.get(d.id)??0)<d.revision);
  if(draft){const previous=this.priorDrafts.get(draft.contextId);if(previous&&previous.revision<draft.revision)this.revisionChanges.set(draft.contextId,monitoredRevisionChanges(previous.terms,draft.terms));this.priorDrafts.set(draft.contextId,structuredClone(draft));this.draftSeen.set(draft.id,draft.revision);if(!this.form||this.contextId===draft.contextId){this.contextId=draft.contextId;this.mode="review";this.message="Review this exact revision. Both parties must explicitly accept it.";this.show();}}
  const call=voice?.call;if(call?.status==="invited"&&call.toSeatId===observation.recipient&&!this.callSeen.has(call.callId)){this.callSeen.add(call.callId);if(!this.form){this.mode="voice";this.show();}}
  if(monitored?.warning&&!this.warningSeen.has(monitored.warning.key)){this.warningSeen.add(monitored.warning.key);this.mode="warning";this.show();}
  if(this.mode==="warning"&&!monitored?.warning)this.mode="list";
  const updateKey=JSON.stringify([matchId,observation.version,voice?.call,voice?.muted,voice?.audience]);
  if(this.form&&updateKey!==this.updateKey){
   this.model?.refreshFacts(this.facts());
   const current=this.currentContext();if(this.mode==="compose"&&(!current||!["available","drafting"].includes(current.status))){this.mode=current?.status==="reversed"?"review":"list";this.model=undefined;this.message=current?.status==="reversed"?"The source event is temporarily reversed; negotiation is suspended.":"The card-authorized negotiation window ended.";}
   this.show();
  }
  this.updateKey=updateKey;
 }
 setError(message:string){if(this.form){this.message=message;this.show();}}
 private names(){return Object.fromEntries(this.observation!.factions.map(f=>[f.seatId,f.displayName]));}
 private facts():MonitoredFacts{return this.observation!.monitoredDeals?.authoring??{clock:{turn:this.observation!.turn,sequence:0,phase:this.observation!.phase},activeSeats:this.observation!.factions.filter(f=>!f.eliminated).map(f=>f.seatId),entries:[],conflicts:[],ballots:[]};}
 private currentContext(){return this.observation?.monitoredDeals?.contexts.find(c=>c.id===this.contextId);}
 private currentDraft(){return this.observation?.monitoredDeals?.drafts.find(d=>d.contextId===this.contextId);}
 private openComposer(context:MonitoredContext,draft?:MonitoredDraft){
  this.contextId=context.id;this.mode="compose";this.partner=draft?.terms.parties.find(p=>p!==this.observation!.recipient)??this.facts().activeSeats.find(s=>s!==this.observation!.recipient)??"";
  const terms=draft?.terms??initialMonitoredTerms(this.observation!.recipient,this.partner,this.observation!.turn);
  const labels=Object.fromEntries(this.observation!.cards.filter(c=>!c.hidden).map(c=>[c.viewRef,c.name??c.viewRef]));
  this.model=new MonitoredComposerModel(this.observation!.recipient,this.facts(),terms,this.names(),labels);this.draftKey=draft?`${draft.id}:${draft.revision}`:"";this.message="Private draft · accepted terms will be public. Sending an offer does not accept it.";this.show();
 }
 private openList(){if(!this.observation)return;this.mode="list";this.message="";this.show();}
 private close=()=>{this.form?.close();this.form=undefined;this.model=undefined;};
 dispose(){this.close();this.dock.remove();this.dockButton.remove();}
 private dispatch(intent:MonitoredDealIntent){if(this.send(intent)){this.message="Submitted. Waiting for the authoritative update; no acceptance is assumed.";this.show();}}
 private show(){
  if(!this.observation)return;const spec=this.spec();if(this.form)this.form.set(spec);else this.form=new CanvasForm(this.background,spec);
 }
 private spec():CanvasFormSpec {
  const observation=this.observation!,names=this.names(),monitored=observation.monitoredDeals,fields:CanvasFormField[]=[],actions:CanvasFormSpec["actions"]=[{id:"close",label:"Close"}];
  let title="Monitored deals",subtitle="Accepted terms are public. Draft terms are private to the parties.";
  if(this.message)fields.push({id:"message",kind:"note",label:this.message});
  if(this.mode==="compose"&&this.model){
   title="Compose monitored deal";const draft=this.currentDraft();
   if(!draft)fields.push({id:"partner",kind:"choice",label:"Other party",value:this.partner,choices:this.facts().activeSeats.filter(id=>id!==observation.recipient).map(id=>({id,label:names[id]??id}))});
   fields.push(...this.model.fields());actions.unshift({id:"send",label:draft?"Send counteroffer":"Send offer",disabled:!this.partner||this.model.errors().length>0},{id:"abandon",label:"End negotiation"});
  }else if(this.mode==="review"){
   const draft=this.currentDraft();title="Review exact offer revision";
   if(!draft){const reversed=this.currentContext()?.status==="reversed";fields.push({id:"closed",kind:"note",label:reversed?"This card authorization is temporarily reversed. You may end negotiation now; otherwise it can resume only if the source is reinstated within its original window.":"This draft is no longer pending. See the accepted tracker or current card context."});if(reversed)actions.unshift({id:"abandon",label:"End negotiation"});}
   else{
    fields.push({id:"revision",kind:"note",label:`Revision ${draft.revision}. Accepted by: ${draft.acceptedBy.map(id=>names[id]??id).join(", ")||"neither party"}.`},{id:"policy",kind:"note",label:MONITORED_CONSEQUENCE},...monitoredTermsText(draft.terms,names).map((label,n)=>({id:`review-${n}`,kind:"note" as const,label})));
    const changes=this.revisionChanges.get(draft.contextId);if(changes?.length)fields.unshift({id:"revision-changes",kind:"note",label:`Changed since the last offer you saw: ${changes.join("; ")}`});else if(draft.revision>1)fields.unshift({id:"revision-no-history",kind:"note",label:"An earlier revision is unavailable in this session. Review every term of the complete current offer before accepting."});
    if(this.currentContext()?.status==="reversed")fields.push({id:"reversed-source",kind:"note",label:"The source event is temporarily reversed. Acceptance and counteroffers are suspended; rejection or abandonment still closes this negotiation."});
    if(monitored?.acceptanceOpen===false)fields.push({id:"acceptance-wait",kind:"note",label:"Finish the current game choice before accepting this agreement. No acceptance is queued."});
    actions.unshift({id:"accept",label:draft.acceptedBy.includes(observation.recipient)?"Acceptance recorded":"Accept exact revision",disabled:this.currentContext()?.status==="reversed"||monitored?.acceptanceOpen===false||draft.acceptedBy.includes(observation.recipient)},{id:"counter",label:"Counteroffer",disabled:this.currentContext()?.status==="reversed"},{id:"reject",label:"Reject"});
   }
  }else if(this.mode==="warning"){
   title="Confirm monitored breach";subtitle="No breach payment has been taken for this pending action.";
   const warning=monitored?.warning;
   fields.push({id:"warning-policy",kind:"note",label:MONITORED_CONSEQUENCE});
   if(warning){fields.push({id:"warning",kind:"note",label:warning.warning});actions.unshift({id:"confirm-breach",label:"Confirm breach & continue"},{id:"cancel-breach",label:"Cancel action"});}
  }else if(this.mode==="voice"){
   title="Voice audience and consent";subtitle="Communication is independent of cards, monitored terms and game actions.";
   const voice=this.voice,call=voice?.call;
   fields.push({id:"audio-policy",kind:"note",label:"Table voice is heard by table peers. Private voice requires an invitation and explicit acceptance. Starting or accepting a private call stops table audio first. A private call starts muted. Text DM does not change the audio audience."});
   if(call&&call.status!=="ended"){
    fields.push({id:"call",kind:"note",label:`${call.status==="active"?"Private call":"Private invitation"}: ${names[call.fromSeatId]??call.fromSeatId} and ${names[call.toSeatId]??call.toSeatId}.`});
    if(call.status==="invited"&&call.toSeatId===observation.recipient)actions.unshift({id:"voice-accept",label:"Accept (muted)"},{id:"voice-decline",label:"Decline"});
    else if(call.status==="invited")actions.unshift({id:"voice-leave",label:"Cancel invitation"});
    else actions.unshift({id:"voice-toggle",label:voice?.muted?"Unmute private mic":"Mute private mic"},{id:"voice-leave",label:"Leave private call"});
   }else{
    fields.push({id:"table-audio",kind:"note",label:voice?.audience==="awaiting-private"?"Table audio is stopped while waiting for private-call consent.":`Current audience: table voice. Microphone ${voice?.muted?"muted":"unmuted"}.`});
    for(const human of voice?.humans.filter(h=>h.seatId!==observation.recipient)??[])fields.push({id:`voice-invite:${human.seatId}`,kind:"action",label:`Invite ${human.displayName} to private audio`});
    actions.unshift({id:"voice-toggle",label:voice?.muted?"Unmute table mic":"Mute table mic",disabled:!voice?.enabled||voice.audience==="awaiting-private"});
   }
  }else{
   fields.push({id:"policy",kind:"note",label:MONITORED_CONSEQUENCE});
   for(const context of monitored?.contexts.filter(c=>["available","drafting","reversed"].includes(c.status))??[]){const draft=monitored?.drafts.find(d=>d.contextId===context.id);fields.push({id:`context:${context.id}`,kind:"action",label:draft?`Review private offer revision ${draft.revision}`:context.status==="reversed"?"Inspect temporarily reversed authorization / end negotiation":`Compose card-authorized offer · ends this Action Round (turn ${context.expiresTurn})`});}
   for(const contract of monitored?.contracts??[]){
    fields.push({id:`contract:${contract.id}`,kind:"note",label:`${contract.id} · ${contract.status}${contract.endedReason?` (${contract.endedReason})`:""}. Accepted public terms revision ${contract.revision}.`},...monitoredTermsText(contract.terms,names).map((label,n)=>({id:`contract:${contract.id}:${n}`,kind:"note" as const,label})));
    for(const progress of contract.progress)fields.push({id:`progress:${contract.id}:${progress.clauseId}:${progress.period}`,kind:"note",label:`${progress.clauseId}, period ${progress.period}: ${progress.status}${progress.reason?` · ${progress.reason}`:""}.`});
    for(const penalty of contract.penalties)fields.push({id:`penalty:${penalty.id}`,kind:"note",label:`${names[penalty.seat]??penalty.seat}: 2 influence ${penalty.kind}${penalty.reversed?" (reversed)":""}.`});
   }
   if(!monitored?.contexts.length&&!monitored?.contracts.length)fields.push({id:"none",kind:"note",label:"No monitored agreement. Discuss ordinary bargains in table chat or the voice call; those bargains create no engine contract or automatic consequence."});
   for(const choice of monitored?.fulfillmentChoices??[]){
    if(!choice.actions.length)continue;
    const key=`${choice.contractId}|${choice.clauseId}`,selected=this.fulfillmentSelection.get(key),value=choice.actions.some(a=>a.id===selected)?selected!:choice.actions[0].id;
    this.fulfillmentSelection.set(key,value);
    fields.push({id:`fulfill-select:${key}`,kind:"choice",label:`${choice.contractId} / ${choice.clauseId}: current native fulfillment action`,value,choices:choice.actions},
      {id:`fulfill:${key}`,kind:"action",label:"Perform selected fulfillment using this normal gameplay opportunity"});
   }
   if(this.voice?.enabled)actions.unshift({id:"voice",label:"Voice & private calls"});
  }
  return {title,subtitle,fields,actions,onClose:this.close,onChange:(id,value)=>{
   if(id.startsWith("fulfill-select:")){this.fulfillmentSelection.set(id.slice(15),value);this.show();return;}
   if(id==="partner"&&this.model){this.partner=value;this.model.terms=initialMonitoredTerms(observation.recipient,value,observation.turn);this.model.selected=0;}
   else this.model?.change(id,value);
   // Text editing stays on its current native input; structural selectors redraw.
   if(!["minimum","votes","untilTurn","duration","firstTurn","periods","conditionTurn"].includes(id))this.show();
   else {const errors=this.model?.errors()??[];this.form?.setActionDisabled("send",!this.partner||errors.length>0);this.form?.setFeedback(errors.join(" "));}
  },onAction:id=>this.action(id)};
 }
 private action(id:string){
  const voice=this.voice,draft=this.currentDraft(),context=this.currentContext();
  if(id==="close"){this.close();return;}
  if(id==="confirm-breach"||id==="cancel-breach"){const warning=this.observation!.monitoredDeals?.warning;if(warning)this.dispatch({op:id,key:warning.key});return;}
  if(id.startsWith("fulfill:")){
   const key=id.slice(8),choice=this.observation!.monitoredDeals?.fulfillmentChoices?.find(c=>`${c.contractId}|${c.clauseId}`===key),actionId=this.fulfillmentSelection.get(key);
   if(choice&&actionId&&choice.actions.some(a=>a.id===actionId))this.dispatch({op:"fulfill",contractId:choice.contractId,clauseId:choice.clauseId,actionId});return;
  }
  if(id==="voice"){this.mode="voice";this.show();return;}
  if(id==="voice-toggle"){voice?.toggle();this.show();return;}
  if(id==="voice-accept"){voice?.answer(true);this.message="Accepting private call. Microphone remains muted.";this.show();return;}
  if(id==="voice-decline"){voice?.answer(false);return;}
  if(id==="voice-leave"){voice?.leave();return;}
  if(id.startsWith("voice-invite:")){voice?.invite(id.slice(13));this.message="Invitation sent; table audio stopped. Waiting for consent.";this.show();return;}
  if(id.startsWith("context:")){const selected=this.observation!.monitoredDeals!.contexts.find(c=>c.id===id.slice(8));if(!selected)return;const offered=this.observation!.monitoredDeals!.drafts.find(d=>d.contextId===selected.id);if(offered||selected.status==="reversed"){this.contextId=selected.id;this.mode="review";this.show();}else this.openComposer(selected);return;}
  if(id==="add"){this.model?.add();this.show();return;}
  if(id==="remove"){this.model?.remove();this.show();return;}
  if(id==="send"&&this.model&&context){if(this.model.errors().length)return;this.dispatch({op:draft?"counter":"propose",contextId:context.id,terms:structuredClone(this.model.terms),...(draft?{expectedRevision:draft.revision}:{})});return;}
  if(id==="accept"&&draft&&context?.status!=="reversed"&&this.observation!.monitoredDeals?.acceptanceOpen!==false){this.dispatch({op:"accept",contextId:draft.contextId,revision:draft.revision,fingerprint:draft.fingerprint});return;}
  if(id==="counter"&&draft&&context&&context.status!=="reversed"){this.openComposer(context,draft);return;}
  if((id==="reject"||id==="abandon")&&context){this.dispatch({op:id,contextId:context.id,...(draft?{expectedRevision:draft.revision}:{})});return;}
 }
}
