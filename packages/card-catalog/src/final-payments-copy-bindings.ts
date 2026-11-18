import type {OwnerCardFace} from "./card-face";
export const finalPaymentsCopyBindings=[
  {
    "id": "owner:240",
    "behavior": "event.coincidence",
    "metadata": {
      "name": "Coincidence",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Target an event played since your last action. Apply 3 more influence than the amount applied for the target event. You must meet all other requirements to play the target event. This card gains the effect text of the target event (as if you had applied the same amount of influence as the original player).",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:240",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:295",
    "behavior": "enhancement.credit-chip",
    "metadata": {
      "name": "Credit Chip",
      "primaryType": "enhancement",
      "subtypes": [
        "Character"
      ],
      "printedText": "Target character may discard this enhancement to reduce the Influence cost of an action by 2.",
      "printedCost": 5,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:295",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:707",
    "behavior": "group.interstellar-corporation",
    "metadata": {
      "name": "Interstellar Corporation",
      "primaryType": "group",
      "subtypes": [],
      "printedText": "Multiple. Any other willing player may apply influence for you on your turn with your permission.  That player may require you to apply the same amount of influence for him during any of his actions on a future turn.",
      "printedCost": 4,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:707",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:1128",
    "behavior": "enhancement.premonition",
    "metadata": {
      "name": "Premonition",
      "primaryType": "enhancement",
      "subtypes": [
        "Faction"
      ],
      "printedText": "Must be sponsored by a Seeress or a Techno-Mage.  Play an event card face down under this enhancement as a contingency.  If another player plays a copy of the event, you may negate the event being played.  You may then play your copy (with your choice of legal target) as if you had applied the same amount of influence, though you must meet all other requirements to play the event.  Discard Premonition when you negate an event.",
      "printedCost": 5,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:1128",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  }
] as const;
const normalized=(v:string)=>v.replace(/\s+/g," ").trim();
const numeric=(v:object)=>JSON.stringify(Object.entries(v).filter(([,n])=>typeof n==="number"&&n!==0).sort(([a],[b])=>a.localeCompare(b)));
export function finalPaymentsCopyBehavior(card:OwnerCardFace):string|null {
  const row=finalPaymentsCopyBindings.find(r=>r.id===card.id);if(!row)return null;const m=row.metadata;
  return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&normalized(card.rulesText)===normalized(m.printedText)&&card.printedCost===m.printedCost&&normalized(card.subtype)===normalized(m.subtypes.join(" "))&&normalized(card.boldText)===normalized(m.boldTraits.join(" "))&&card.race===m.printedRace&&numeric(card.abilities)===numeric(m.printedAbilities)&&numeric(card.marks)===numeric(m.printedMarks)?row.behavior:null;
}
