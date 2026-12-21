// Development-only visual fixtures using the production table, choices and projection.
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { TablePreviewScreen, type LiveTableView } from "./table-preview-screen";
import { matchPresentation } from "./match-presentation";
import { turnActionPrompt } from "../turn-action-prompt";
import { cardTargetOption } from "../card-actions";
import { ChoiceSelection } from "../choice-selection";
import { conflictParticipationChoices } from "../conflict-briefing";
import { TARGETS_BACK } from "../turn-action-prompt";

const canvas=document.querySelector<HTMLCanvasElement>("#review")!;
const report=document.querySelector<HTMLElement>("#result")!;
const catalog:OwnerCardFace[]=await fetch("/review/catalog").then(response=>response.json());
const characters=catalog.filter(card=>card.primaryType==="Character"&&card.race==="Human"&&card.imageFile);
const faces=(type:string)=>catalog.filter(card=>card.primaryType===type&&card.imageFile);
const makeCard=(face:OwnerCardFace,index:number,zone:PublicCard["zone"],seat="you"):PublicCard=>({
  viewRef:`review-${index}`,definitionId:face.id,name:face.name,primaryType:face.primaryType.toLowerCase() as PublicCard["primaryType"],
  race:face.race,ownerSeat:seat,controllerSeat:seat,zone,hidden:false,rotated:index%5===1,
  neutralized:false,normalDamage:0,severeDamage:0,marks:face.marks,abilities:face.abilities,printedCost:face.printedCost,
});
const cards=[...characters.slice(0,12).map((face,i)=>makeCard(face,i,"support")),
  ...faces("Fleet").slice(0,3).map((face,i)=>makeCard(face,20+i,"support")),
  ...faces("Group").slice(0,2).map((face,i)=>makeCard(face,30+i,"support")),
  ...faces("Location").slice(0,2).map((face,i)=>makeCard(face,40+i,"support")),
  ...characters.slice(13,17).map((face,i)=>makeCard(face,50+i,"innerCircle")),
  ...characters.slice(18,24).map((face,i)=>makeCard(face,60+i,"support","other"))];
const conflictCards=faces("Conflict").slice(0,2).map((face,i)=>makeCard(face,90+i,"support","other"));
const hand=characters.slice(25,29).map((face,i)=>makeCard(face,80+i,"hand"));
const factions=Array.from({length:10},(_,i)=>({seatId:i===0?"you":i===1?"other":`seat-${i}`,factionId:`faction-${i}`,
  displayName:["Earth Alliance","Psi Corps","Centauri Republic","Narn Regime","Minbari Federation"][i%5]+(i>=5?" II":""),
  race:["Human","Human","Centauri","Narn","Minbari"][i%5],unrest:i%5+1,
  influenceRating:8,availableInfluence:5,appliedInfluence:3,temporaryInfluence:0,power:10+i,innerCircle:4,
  ambassadorViewRef:i===0?"review-50":null}));
let scenario="Board",version=1,selection=new ChoiceSelection(),screen:TablePreviewScreen;
const base=():SeatObservation=>({recipient:"you",version,turn:4,phase:"action",substep:"action",activeSeat:"you",initiative:["you","other"],
  cards,hand,factions:factions.slice(0,scenario==="Ten factions"?10:5),deckCounts:{you:30,other:30},discardCounts:{},opponentHandCounts:{other:4},
  conflicts:[],tensions:[],globals:{babylon5Influence:5,shadowInfluence:3,vorlonInfluence:2},legalActions:[],pending:null} as unknown as SeatObservation);
let input:SeatObservation;
function observation():SeatObservation {
  input=base();
  if(scenario==="Targeting"||scenario==="Host"||scenario==="Sustain") {
    const sustain = scenario === "Sustain";
    const options = sustain ? [
      {id:"sustain:none",label:"Sustain nothing",targetRefs:[]},
      {id:"sustain:review-30",label:"Commercial Telepaths\n+3 Diplomacy for Bester",targetRefs:["review-30"]},
      {id:"sustain:review-0",label:"Pilot\nLead Black Omega Squadron",targetRefs:["review-0"]},
    ] : [...cards.slice(0,6).map(card=>({id:card.viewRef,label:card.name!,targetRefs:[card.viewRef]})),
      {id:"decline",label:"Decline",targetRefs:[]}];
    const prompt = sustain ? "Check the actions you want to continue. Their cards stay rotated." : scenario==="Host" ? "Choose a host for this enhancement." : "Choose a character target.";
    input.pending={decisionId:`review-${version}`,chooserSeat:"you",youAreChooser:true,publicPrompt:prompt,decision:{
      decisionId:`review-${version}`,kind:sustain?"sustain":scenario==="Host"?"attach-enhancement":"target",chooserSeat:"you",optional:true,
      min:1,max:sustain?2:1,prompt,options}};
    input.legalActions=options.map(option=>({...option,explanation:option.label}));
  }
  if(scenario==="Join conflict"||scenario==="Sides") {
    // One many-sided conflict and one of support against opposition, as the choice of which to join and then of whose side.
    input.cards=[...cards,...conflictCards];
    const conflict=(id:string,card:PublicCard,standing:object,targetLabel?:string)=>({id,initiatorSeat:"other",type:"intrigue",faceDown:false,name:card.name,
      status:"initiated",cardViewRef:card.viewRef,briefing:{targetLabel,standing:{concealed:false,...standing},participants:[]}});
    input.conflicts=[conflict("c1",conflictCards[0]!,{sides:{other:1,"seat-2":3}}),conflict("c2",conflictCards[1]!,{support:1,opposition:0},"Centauri Republic")] as unknown as SeatObservation["conflicts"];
    const sides=scenario==="Sides";
    const options=sides ? input.factions.slice(0,4).reverse().map((seat,i)=>({id:seat.seatId,conflictId:"c1",
        label:`Support the ${seat.displayName} in ${conflictCards[0]!.name} (intrigue), started by Psi Corps — that side is ${i}`}))
      : [...conflictParticipationChoices(input,"review-0",input.conflicts.map(entry=>({id:`support:review-0:${entry.id}`,label:`Support ${entry.name} with ${cards[0]!.name}`,explanation:""}))),
        {id:TARGETS_BACK,label:"Back to actions"}];
    const prompt=sides?`Choose which side ${cards[0]!.name} supports in ${conflictCards[0]!.name} (intrigue), started by Psi Corps.`:"Support: choose a target.";
    input.pending={decisionId:`review-${version}`,chooserSeat:"you",youAreChooser:true,publicPrompt:prompt,decision:{
      decisionId:`review-${version}`,kind:sides?"list":"target",chooserSeat:"you",optional:false,min:1,max:1,prompt,options,...(sides?{conflictId:"c1"}:{})}} as SeatObservation["pending"];
    input.legalActions=[...options.map(option=>({...option,explanation:option.label})),
      ...(sides?[{id:"take-back",label:"Take back this action",explanation:"Nothing has happened yet"}]:[])];
  }
  if(scenario==="Discard") {
    const options=[{id:"none",label:"Done discarding"},...hand.map(card=>({id:`discard:${card.viewRef}`,label:`Discard ${card.name}`}))];
    const prompt="Discard cards from hand, then choose Done discarding to continue to the draw step.";
    input.pending={decisionId:`review-${version}`,chooserSeat:"you",youAreChooser:true,publicPrompt:prompt,decision:{
      decisionId:`review-${version}`,kind:"discard",chooserSeat:"you",optional:true,min:1,max:1,prompt,options}};
    input.legalActions=options.map(option=>({...option,explanation:option.label}));
  }
  return selection.view(input);
}
function view():LiveTableView {
  const projected=observation(),refs=new Set([...projected.cards,...hand].filter(card=>cardTargetOption(projected,card.viewRef)).map(card=>card.viewRef));
  return {observation:projected,presentation:matchPresentation(projected,catalog),status:projected.pending?.publicPrompt??"Inspect the support row and faction unrest.",
    turnPrompt:turnActionPrompt(projected),actions:projected.legalActions.map(action=>({...action,id:`legal:${action.id}`,disabled:false})),
    boardChoiceActions:projected.legalActions.map(action=>({...action,id:`legal:${action.id}`,disabled:false})),
    targetCardRefs:refs,legalCardRefs:refs,decisionFocus:refs.size?{prompt:projected.pending?.publicPrompt??"",refs}:undefined,
    onAction:id=>{const action=id.replace(/^legal:/,"");
      if(action.startsWith("local:selection:")){const committed=selection.choose(input,action);report.textContent=committed?`Committed ${committed.filter(id=>id!=="sustain:none").length} effects`:`Selection updated`;void screen.updateLive(view());}
      else report.textContent=`Chosen: ${action}`;
    },onCard:ref=>{const option=cardTargetOption(projected,ref);if(option)view().onAction(`legal:${option}`);},
  };
}
try {
  screen=await TablePreviewScreen.createLive(canvas,{onExit(){},onAccessibility(){},onContextLost(){report.textContent="Context lost";}},view(),"full");
  screen.activate();
  window.addEventListener("resize",()=>screen.resize(canvas.clientWidth,canvas.clientHeight));
  report.textContent="Ready · Board";
  for(const button of document.querySelectorAll("nav button"))button.addEventListener("click",()=>{
    scenario=button.textContent!;version++;selection=new ChoiceSelection();report.textContent=`Ready · ${scenario}`;void screen.updateLive(view());
  });
}catch(error){report.textContent=String(error);console.error(error);}
