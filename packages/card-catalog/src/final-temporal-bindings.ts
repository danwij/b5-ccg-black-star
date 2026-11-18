import type {OwnerCardFace} from "./card-face";
export const finalTemporalBindings=[
  {
    "id": "owner:1138",
    "behavior": "event.prolonged-talks",
    "metadata": {
      "name": "Prolonged Talks",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Target Diplomacy conflict in play does not resolve this turn.  Instead, the totals applied during resolution are noted, and it is reinitiated next turn with the prior totals already applied.  The initiator of the conflict may initiate an additional conflict next turn.  (Participants of the original conflict are not participants of the new conflict.)",
      "printedCost": 3,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:1511",
    "behavior": "event.the-third-age",
    "metadata": {
      "name": "The Third Age",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Draw two cards. If both cards have copyright dates of 1999 or later, draw two more cards. If not, pace the cards you drew back on top of your deck.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  }
] as const;
const normalize=(s:string)=>s.replace(/\s+/g," ").trim();
const numbers=(o:object)=>JSON.stringify(Object.entries(o).filter(([,v])=>typeof v==="number"&&v!==0).sort(([a],[b])=>a.localeCompare(b)));
export function finalTemporalBehavior(card:OwnerCardFace):string|null {
 const row=finalTemporalBindings.find(r=>r.id===card.id);if(!row)return null;const m=row.metadata;
 return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&normalize(card.rulesText)===normalize(m.printedText)&&card.printedCost===m.printedCost&&normalize(card.subtype)===normalize(m.subtypes.join(" "))&&normalize(card.boldText)===normalize(m.boldTraits.join(" "))&&card.race===m.printedRace&&numbers(card.abilities)===numbers(m.printedAbilities)&&numbers(card.marks)===numbers(m.printedMarks)?row.behavior:null;
}
