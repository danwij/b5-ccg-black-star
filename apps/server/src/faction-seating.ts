import {catalogMap,normalizeDesignations} from "@b5/card-catalog";
import {PHASE3_SELECTION} from "@b5/rules-original";
import {bundledDecks, practicePrinting, type DeckSource} from "./practice-decks";

type Seat = {race:string;designations:readonly string[];humanDeckId?:string;computerDeckId?:string};
export type FactionClaim = {factionKey:string;factionLabel:string;race:string;designations:string[];ambassadors:string[]};
const cache=new Map<string,FactionClaim>();
export function deckFactionClaim(id:string,source:DeckSource=bundledDecks,pinned=false):FactionClaim {
  const selected=source.get(id,pinned);
  if(!selected)throw new Error("This deck is no longer available. Refresh the deck choices and choose again.");
  let claim=source===bundledDecks?cache.get(id):undefined;if(claim)return claim;
  const race=selected.race,designations=normalizeDesignations(selected.designations,PHASE3_SELECTION);
  const catalog=catalogMap(),ambassadorId=practicePrinting(selected.ambassador),ambassador=catalog.get(ambassadorId)!;
  const identity=(id:string)=>catalog.get(id)?.personalityKey??catalog.get(id)?.identityKey??id;
  const role=designations.includes("psi-corps")?"psi-corps":designations.includes("home-faction")?"home-faction":"babylon-5";
  claim={race,designations,factionKey:race==="Non-Aligned"?`${race}:${identity(ambassadorId)}`:`${race}:${role}`,
    factionLabel:race==="Non-Aligned"?`Non-Aligned · ${ambassador.name}`:role==="psi-corps"?"Human · Psi Corps":`${race} · ${role==="home-faction"?"Home Faction":"Babylon 5"}`,
    ambassadors:[ambassadorId,...(selected.secondaryAmbassador?[practicePrinting(selected.secondaryAmbassador)]:[])].map(identity)};
  if(source===bundledDecks)cache.set(id,claim);return claim;
}
export function seatFactionClaim(seat:Seat,source:DeckSource=bundledDecks):FactionClaim {
  const id=seat.humanDeckId??seat.computerDeckId;if(id)return deckFactionClaim(id,source,true);
  const role=seat.designations.includes("psi-corps")?"psi-corps":seat.designations.includes("home-faction")?"home-faction":"babylon-5";
  return {race:seat.race,designations:[...seat.designations],factionKey:`${seat.race}:${role}`,factionLabel:`${seat.race} · ${role==="babylon-5"?"Babylon 5":role==="psi-corps"?"Psi Corps":"Home Faction"}`,ambassadors:[]};
}
/** R1 pp28–31: faction positions, not deck titles; Drakh retains its starting faction. */
export function assertFactionSeat(candidate:Seat,others:readonly Seat[],source:DeckSource=bundledDecks):void {
  const claim=seatFactionClaim(candidate,source);
  for(const other of others){
    const occupied=seatFactionClaim(other,source);
    if(claim.factionKey===occupied.factionKey)throw new Error(`${claim.factionLabel} is already taken. Choose a different faction.`);
    if(claim.race===occupied.race && (!claim.ambassadors.length||!occupied.ambassadors.length))throw new Error("Choose saved faction decks for all seats sharing a race.");
    if(claim.ambassadors.some(identity=>occupied.ambassadors.includes(identity)))throw new Error("A starting or secondary ambassador is already reserved by another faction.");
  }
}
