import type { PublicHealingExport } from "@b5/rules-api";
import type { MatchState } from "./model";

type World=PublicHealingExport["world"];
export const WORLD_SCALARS = ["actionFirstSeat","babylon5Influence","shadowInfluence","vorlonInfluence","shadowWar","shadowWarHasBegun",
  "babylonReachedTwentyBeforeShadowWar","shadowVorlonInfluenceLocked","skipActionRoundUntilTurn","forbidSustainUntilTurn",
  "forbidEventsUntilTurn","forbidCharacterSponsorUntilTurn","cannotAttackUntilTurn","onlyInitiatorMayDeclareSeat",
  "onlyInitiatorMayDeclareUntilTurn","readyRounds","cursor","sequence","actionOpportunitySeat"] as const;
export const FACTION_SCALARS = ["unrest","standardVictoryEligible","powerBonus","thresholdReduction","sponsorDiscount","originalRace",
  "conflictDeclared","drakh","psiCorps","homeFaction","voteWeight","lastPassSequence","lastSubstantiveSequence",
  "eliminated","forfeitCause","lastTargetOfWonWarTurn","diplomaticRatingBonus","directRatingBonusApplied","bankedSponsorshipDiscount",
  "extraCardConflictUsed","extraCardConflictsUsed","openDeclarationsDeclinedTurn","recaptureDeclinedTurn","printedConflictDeclinedTurn"] as const;
export const WORLD_FIELDS = [...WORLD_SCALARS,"changeLog","reactionPresidentConflictSeat","tensions","civilWarRaces","relations","isa","participationHistory","actionBans","conflictVictories","actionOrdinal","actionChances","passMarks","sponsoredCardHistory","turnRules","actionGrants","actionControls","participationEffects"];

function scalars(source:object, keys:readonly string[]): World["scalars"] {
  const record=source as Record<string,unknown>;
  return Object.fromEntries(keys.flatMap(key=>record[key]===undefined?[]:[[key,record[key]]])) as World["scalars"];
}
export function exportPublicWorld(state:MatchState, recruitIdentities:readonly string[]=[]):World {
  return structuredClone({changeLog:state.changeLog.map(c=>({id:c.id,kind:c.kind,before:c.before,turn:c.turn,tensionKey:c.tensionKey,unrestSeatId:c.unrestSeatId,amount:c.amount,sequence:c.sequence,reversed:c.reversed,actionOrdinals:c.actionOrdinals?{...c.actionOrdinals}:undefined})),reactionPresidentConflictSeat:state.reactionPresidentConflictSeat?{turn:state.reactionPresidentConflictSeat.turn,...(state.reactionPresidentConflictSeat.actor!==undefined?{actor:state.reactionPresidentConflictSeat.actor}:{})}:undefined,sponsoredCardHistory:(state.sponsoredCardHistory??[]).map(h=>({definitionId:h.definitionId,playerSeat:h.playerSeat,turn:h.turn})),usedRecruitIdentities:state.usedUnique.filter(identity=>recruitIdentities.includes(identity)),scalars:scalars(state,WORLD_SCALARS),tensions:{...state.tensions},civilWarRaces:[...state.civilWarRaces],initiative:[...state.initiative],passMarks:[...state.passMarks],
    isa:{exists:state.isa.exists,founderSeat:state.isa.founderSeat,members:[...state.isa.members]},
    relations:state.relations.map(r=>({id:r.id,kind:r.kind,parties:[...r.parties],duringCivilWar:r.duringCivilWar,civilWarRacesAtCreation:r.civilWarRacesAtCreation?[...r.civilWarRacesAtCreation]:undefined,ratingBonus:r.ratingBonus,
      treaty:r.treaty?{id:r.treaty.id,races:[...r.treaty.races],partners:[...r.treaty.partners],sourceId:r.treaty.sourceId}:undefined})),
    factions:state.factions.map(f=>({seatId:f.seatId,values:scalars(f,FACTION_SCALARS),beginningTurnRating:f.beginningTurnRating?{turn:f.beginningTurnRating.turn,rating:f.beginningTurnRating.rating}:undefined,healRotations:[...f.healRotations],assistantDiscounts:(f.assistantDiscounts??[]).map(d=>({anySponsor:d.anySponsor,printedExtra:d.printedExtra,ambassadorId:d.ambassadorId,generation:d.generation,turn:d.turn,amount:d.amount,actionId:d.actionId}))})),
    actionGrants:(state.actionGrants??[]).map(g=>({actionId:g.actionId,targetId:g.targetId,generation:g.generation,turn:g.turn,kind:g.kind,sustainActionId:g.sustainActionId,amount:g.amount,ability:g.ability,seatId:g.seatId})),
    actionControls:(state.actionControls??[]).map(g=>({actionId:g.actionId,targetId:g.targetId,generation:g.generation,turn:g.turn,priorSeat:g.priorSeat,seat:g.seat,appliedSeat:g.appliedSeat})),
    participationEffects:(state.participationEffects??[]).map(e=>({id:e.id,kind:e.kind,turn:e.turn,sourceSeat:e.sourceSeat,triggerActionId:e.triggerActionId,consumed:e.consumed,targetId:e.targetId,generation:e.generation,conflictId:e.conflictId,ability:e.ability,actionId:e.actionId,active:e.active})),
    turnRules:(state.turnRules??[]).map(r=>({id:r.id,kind:r.kind,sourceId:r.sourceId,startTurn:r.startTurn,endTurn:r.endTurn,race:r.race,passedSeats:[...r.passedSeats],
      observedPlays:r.observedPlays,targetId:r.targetId,targetGeneration:r.targetGeneration,actorSeat:r.actorSeat,targetSeat:r.targetSeat,cardActionId:r.cardActionId,fromRace:r.fromRace,
      sponsoredAbilityReductions:r.sponsoredAbilityReductions?.map(e=>({id:e.id,generation:e.generation,amounts:{...e.amounts}}))})),
    participationHistory:(state.participationHistory??[]).map(h=>({sourceId:h.sourceId,generation:h.generation,turn:h.turn,conflictId:h.conflictId,...(h.supported?{supported:true}:{})})),
    actionBans:(state.actionBans??[]).map(h=>({id:h.id,sourceId:h.sourceId,generation:h.generation,turn:h.turn,key:h.key})),
    conflictVictories:(state.conflictVictories??[]).map(h=>({conflictId:h.conflictId,seatId:h.seatId,turn:h.turn})),
    lastChanceSequence:{...state.lastChanceSequence},actionOrdinal:{...state.actionOrdinal},actionChances:Object.fromEntries(Object.entries(state.actionChances??{}).map(([seat,h])=>[seat,{turn:h.turn,count:h.count}]))});
}
export function restorePublicWorld(state:MatchState, world:World):void {
  if(publicEffectKindProblem(world))throw new Error("Unsupported public effect kind.");
  if(world.reactionPresidentConflictSeat!==undefined&&!validPresidentSnapshot(world.reactionPresidentConflictSeat,state.factions.map(f=>f.seatId),state.turn))throw new Error("Invalid Conflict Round presidency snapshot.");
  const assign=(target:object, values:World["scalars"], keys:readonly string[])=>{
    if(Object.entries(values).some(([key,value])=>!keys.includes(key) || value!==null && !["number","string","boolean"].includes(typeof value) || typeof value==="number" && !Number.isFinite(value)))throw new Error("Invalid public world field.");
    Object.assign(target,values);
  };
  assign(state,world.scalars,WORLD_SCALARS);
  if(world.reactionPresidentConflictSeat)state.reactionPresidentConflictSeat={...world.reactionPresidentConflictSeat};else delete state.reactionPresidentConflictSeat;
  if(!validDirectedHistory(world.changeLog,state.factions.map(f=>f.seatId),state.turn))throw new Error("Invalid public directed-change history.");
  state.changeLog=structuredClone(world.changeLog??[]);
  state.usedUnique=[...world.usedRecruitIdentities];
  state.sponsoredCardHistory=structuredClone(world.sponsoredCardHistory);
  state.tensions={...world.tensions};state.civilWarRaces=[...world.civilWarRaces];state.initiative=[...world.initiative];state.passMarks=[...world.passMarks];
  state.isa=structuredClone(world.isa);state.relations=structuredClone(world.relations);
  for(const f of world.factions){const target=state.factions.find(t=>t.seatId===f.seatId);if(!target)throw new Error("Unknown public faction.");assign(target,f.values,FACTION_SCALARS);if(f.beginningTurnRating && !validBeginningRating(f.beginningTurnRating))throw new Error("Invalid beginning-turn rating.");target.beginningTurnRating=f.beginningTurnRating?{...f.beginningTurnRating}:undefined;target.healRotations=[...f.healRotations];target.assistantDiscounts=structuredClone(f.assistantDiscounts);}
  if(world.turnRules.some(rule=>rule.kind==="catchup-draw"))throw new Error("Unknown draw transition: catchup-draw.");
  state.actionGrants=structuredClone(world.actionGrants) as MatchState["actionGrants"];
  state.actionControls=structuredClone(world.actionControls);
  state.participationEffects=structuredClone(world.participationEffects) as MatchState["participationEffects"];
  state.turnRules=structuredClone(world.turnRules) as MatchState["turnRules"];
  state.participationHistory=structuredClone(world.participationHistory);state.actionBans=structuredClone(world.actionBans);
  state.conflictVictories=structuredClone(world.conflictVictories);state.lastChanceSequence={...world.lastChanceSequence};state.actionOrdinal={...world.actionOrdinal};state.actionChances=structuredClone(world.actionChances);
}


/** New state fields must be reviewed, rather than silently dropped by an older serializer. */
export function publicWorldProblem(state:MatchState):string|undefined {
  const kindProblem=publicEffectKindProblem(state);if(kindProblem)return kindProblem;
  if(!validDirectedHistory(state.changeLog,state.factions.map(f=>f.seatId),state.turn))return "changeLog";
  if(state.reactionPresidentConflictSeat!==undefined&&!validPresidentSnapshot(state.reactionPresidentConflictSeat,state.factions.map(f=>f.seatId),state.turn))return "reactionPresidentConflictSeat";
  if(state.factions.some(f=>f.beginningTurnRating && !validBeginningRating(f.beginningTurnRating)))return "beginningTurnRating";
  const extra=(entries:readonly object[], allowed:readonly string[])=>entries.some(entry=>Object.entries(entry).some(([key,value])=>value!==undefined && !allowed.includes(key)));
  const sections:Array<[string,readonly object[],string[]]>=[
    ["sponsoredCardHistory",state.sponsoredCardHistory??[],["definitionId","playerSeat","turn"]],
    ["assistantDiscounts",state.factions.flatMap(f=>f.assistantDiscounts??[]),["printedExtra","ambassadorId","generation","turn","amount","actionId"]],
    ["relations",state.relations,["id","kind","parties","duringCivilWar","civilWarRacesAtCreation","treaty","ratingBonus"]],
    ["treaties",state.relations.flatMap(r=>r.treaty?[r.treaty]:[]),["id","races","partners","sourceId"]],
    ["turnRules",state.turnRules??[],["id","kind","sourceId","startTurn","endTurn","race","passedSeats","observedPlays","targetId","targetGeneration","actorSeat","targetSeat","cardActionId","fromRace","sponsoredAbilityReductions"]],
    ["actionGrants",state.actionGrants??[],["actionId","targetId","generation","turn","kind","sustainActionId","amount","ability","seatId"]],
    ["actionControls",state.actionControls??[],["actionId","targetId","generation","turn","priorSeat","seat","appliedSeat"]],
    ["participationEffects",state.participationEffects??[],["id","kind","turn","sourceSeat","triggerActionId","consumed","targetId","generation","conflictId","ability","actionId","active"]],
    ["participationHistory",state.participationHistory??[],["sourceId","generation","turn","conflictId","supported"]],
    ["actionBans",state.actionBans??[],["id","sourceId","generation","turn","key"]],
    ["conflictVictories",state.conflictVictories??[],["conflictId","seatId","turn"]],
    ["actionChances",Object.values(state.actionChances??{}),["turn","count"]],
    ["isa",[state.isa],["exists","founderSeat","members"]],
  ];
  return sections.find(([,entries,fields])=>extra(entries,fields))?.[0];
}


function validDirectedHistory(value:unknown,seats:readonly string[],turn:number):boolean{
  if(value===undefined)return true;if(!Array.isArray(value))return false;const integer=(n:unknown)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
  return value.every(c=>{if(!c||typeof c!=="object"||Array.isArray(c)||Object.keys(c).some(key=>!["id","kind","before","turn","tensionKey","unrestSeatId","amount","sequence","reversed","actionOrdinals"].includes(key)))return false;
    if(typeof c.id!=="string"||!c.id||!["tension","unrest"].includes(c.kind)||!Number.isSafeInteger(c.amount)||!integer(c.sequence)||typeof c.reversed!=="boolean"||c.before!==undefined&&!integer(c.before)||c.turn!==undefined&&(!integer(c.turn)||c.turn>turn))return false;
    if(c.kind==="unrest"?typeof c.unrestSeatId!=="string"||!seats.includes(c.unrestSeatId)||c.tensionKey!==undefined:typeof c.tensionKey!=="string"||!c.tensionKey||c.unrestSeatId!==undefined)return false;
    return c.actionOrdinals===undefined||!!c.actionOrdinals&&typeof c.actionOrdinals==="object"&&!Array.isArray(c.actionOrdinals)&&Object.entries(c.actionOrdinals).every(([seat,n])=>seats.includes(seat)&&integer(n));});
}

function publicEffectKindProblem(world:{turnRules?:readonly {kind:string}[];actionGrants?:readonly {kind:string}[];participationEffects?:readonly {kind:string}[]}):string|undefined {
  const turnKinds=["influence-gain-ban","automatic-conflict-support","protect-babylon-loss","next-card-saving","ban-shadow-plays","ban-vorlon-plays","ban-own-shadow-plays","ban-own-vorlon-plays","discard-enhancement-eot","ignore-character-strife","no-conflict-income","open-conflict-declarations","no-victory-checks","event-cost-surcharge","no-free-draws","relaxation","doom-rotation-damage","same-race-attack-damage","fleet-severe-to-leader","unrest-play-surcharge","halve-sponsored-abilities","location-sponsorship","extra-card-conflict","catchup-draw","ignore-player-power","avert-tension","block-transfers","bogged-down","ignore-aftermath-outcome","no-conflicts","open-season","military-elder-fleets-only","no-draws"];
  if(world.turnRules?.some(r=>!turnKinds.includes(r.kind)))return "turnRules.kind";
  if(world.actionGrants?.some(g=>!["oppositionAbility","protectLeader","resistance","halfDamage","outgoing","participantHalfDamage","ignoreDamage","clearSuppression","suppressStrife"].includes(g.kind)))return "actionGrants.kind";
  if(world.participationEffects?.some(e=>!["suppress-support","resolution-psi","supply-only","next-fleet-half","block-entry","suppress-opposition","ban-ability","global-entry-ban"].includes(e.kind)))return "participationEffects.kind";
  return undefined;
}

function validBeginningRating(value:{turn:number;rating:number}):boolean{return Object.keys(value).every(key=>key==="turn" || key==="rating") && Number.isInteger(value.turn) && value.turn>=0 && Number.isFinite(value.rating) && value.rating>=0;}

function validPresidentSnapshot(value:unknown,seats:readonly string[],turn:number):boolean{if(!value||typeof value!=="object"||Array.isArray(value))return false;const record=value as Record<string,unknown>;return Object.keys(record).every(key=>key==="turn"||key==="actor")&&Number.isInteger(record.turn)&&Number(record.turn)>=0&&Number(record.turn)<=turn&&(record.actor===undefined||typeof record.actor==="string"&&seats.includes(record.actor));}
