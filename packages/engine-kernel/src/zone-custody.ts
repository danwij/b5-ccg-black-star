import type {CardInstance,MatchState} from "./model";
export function privateZone(card:CardInstance):boolean{return ["hand","deck","submitted","crusade"].includes(card.zone);}
/** Custody never changes physical owner or ordinary in-play control. */
export function zoneCustodian(state:MatchState,card:CardInstance):string{
  const receipt=state.privateZoneCustody?.[card.id];
  return privateZone(card)&&receipt?.generation===card.entryGeneration?receipt.seatId:card.ownerSeat;
}
