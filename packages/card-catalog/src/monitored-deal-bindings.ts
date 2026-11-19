import type {OwnerCardFace} from "./card-face";
export const monitoredDealBindings=[
  {
    "id": "owner:936",
    "behavior": "event.monitored-deal",
    "metadata": {
      "name": "Monitored Deal",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Play before making a deal with another player.  Rotate a character with Psi of 5 or more.  If the deal is agreed upon by both players, then both players must honor the deal.  If either player literally cannot honor the deal, he loses 2 influence.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:936",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:1148",
    "behavior": "group.psi-arbitrators",
    "metadata": {
      "name": "Psi Arbitrators",
      "primaryType": "group",
      "subtypes": [],
      "printedText": "You may immediately ready any character who rotates as a result of a Monitored Deal.  Rotate this group to take the top Monitored Deal from your discard pile and put it in your hand.",
      "printedCost": 8,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:1148",
      "personalityKey": null,
      "identityClass": "limited",
      "startingAmbassador": false
    }
  }
] as const;
const normalized=(v:string)=>v.replace(/\s+/g," ").trim();
const numeric=(v:object)=>JSON.stringify(Object.entries(v).filter(([,n])=>typeof n==="number"&&n!==0).sort(([a],[b])=>a.localeCompare(b)));
export function monitoredDealBehavior(card:OwnerCardFace):string|null {
  const row=monitoredDealBindings.find(r=>r.id===card.id);if(!row)return null;const m=row.metadata;
  return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&normalized(card.rulesText)===normalized(m.printedText)&&card.printedCost===m.printedCost&&normalized(card.subtype)===normalized(m.subtypes.join(" "))&&normalized(card.boldText)===normalized(m.boldTraits.join(" "))&&card.race===m.printedRace&&numeric(card.abilities)===numeric(m.printedAbilities)&&numeric(card.marks)===numeric(m.printedMarks)?row.behavior:null;
}
