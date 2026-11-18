import type {OwnerCardFace} from "./card-face";
export const finalProtectionExchangeBindings=[
  {
    "id": "owner:23",
    "behavior": "aftermath.abandoned",
    "metadata": {
      "name": "Abandoned",
      "primaryType": "aftermath",
      "subtypes": [
        "Lost"
      ],
      "printedText": "Target a conflict participant.  The target ignores the effects of all cards targeting its faction and all cards in its faction which are not directly attached to the target.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:23",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:949",
    "behavior": "conflict.muddy-the-waters",
    "metadata": {
      "name": "Muddy the Waters",
      "primaryType": "conflict",
      "subtypes": [
        "Intrigue"
      ],
      "printedText": "If successful, this card becomes a faction enhancement for you.  While in play, at the end of each conflict round, you may exchange the conflict card you played (if any) with one from your hand.",
      "printedCost": 0,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:949",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:1604",
    "behavior": "aftermath.unstuck-in-time",
    "metadata": {
      "name": "Unstuck in Time",
      "primaryType": "aftermath",
      "subtypes": [
        "Participant"
      ],
      "printedText": "Target a participant non-ambassador character or fleet in a Babylon 4 Conflict. Place the target face-down in the target's controller's deck and shuffle that deck. Treat this aftermath as a copy of the target, which can take no actions, has no effect text or abilities, and cannot be affected by anything. All cards that were attached to the target are now attached to this aftermath. The target's controller may replace this aftermath with any exact copy of the target card, transferring all attached cards.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:1604",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:1614",
    "behavior": "enhancement.valarius",
    "metadata": {
      "name": "Valarius",
      "primaryType": "enhancement",
      "subtypes": [
        "Fleet"
      ],
      "printedText": "Limited.  You may only control one Flagship at a time.  You may move this enhancement to any other valid fleet you control during the Ready round.  You may sponsor fleet enhancements at double the normal influence cost, to make the enhancement a faction enhancement which affects all Centauri fleets.",
      "printedCost": 8,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [
        "Flagship."
      ],
      "printedRace": "Centauri",
      "identityKey": "owner:1614",
      "personalityKey": null,
      "identityClass": "limited",
      "startingAmbassador": false
    }
  }
] as const;
const normalized=(v:string)=>v.replace(/\s+/g," ").trim();
const numeric=(v:object)=>JSON.stringify(Object.entries(v).filter(([,n])=>typeof n==="number"&&n!==0).sort(([a],[b])=>a.localeCompare(b)));
export function finalProtectionExchangeBehavior(card:OwnerCardFace):string|null {
  const row=finalProtectionExchangeBindings.find(r=>r.id===card.id);if(!row)return null;const m=row.metadata;
  return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&normalized(card.rulesText)===normalized(m.printedText)&&card.printedCost===m.printedCost&&normalized(card.subtype)===normalized(m.subtypes.join(" "))&&normalized(card.boldText)===normalized(m.boldTraits.join(" "))&&card.race===m.printedRace&&numeric(card.abilities)===numeric(m.printedAbilities)&&numeric(card.marks)===numeric(m.printedMarks)?row.behavior:null;
}
