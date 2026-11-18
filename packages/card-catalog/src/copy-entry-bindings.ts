import type {OwnerCardFace} from "./card-face";
export const copyEntryBindings=[
  {
    "id": "owner:226",
    "behavior": "enhancement.changeling-net",
    "metadata": {
      "name": "Changeling Net",
      "primaryType": "enhancement",
      "subtypes": [
        "Character"
      ],
      "printedText": "Unique.  Target a non-ambassador character.  The target may rotate this enhancement to (while rotated) either treat the enhanced character as if he had the text of another character in play or cause the enhanced character to suffer no damage when attacked.  Each time this enhancement is rotated, flip a coin.  If the result is tails, remove the character from the game.",
      "printedCost": 10,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:414",
    "behavior": "fleet.drone-fleet",
    "metadata": {
      "name": "Drone Fleet",
      "primaryType": "fleet",
      "subtypes": [],
      "printedText": "When sponsored, target a fleet you control that is loyal to your race (even a Limited fleet). The cost to sponsor Drone Fleet is equal to the printed cost of the target. Drone Fleet gains the printed Military, cost, and effect text of the target.",
      "printedCost": 0,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": "Drakh"
    }
  },
  {
    "id": "owner:953",
    "behavior": "enhancement.mutual-defense",
    "metadata": {
      "name": "Mutual Defense",
      "primaryType": "enhancement",
      "subtypes": [
        "Global"
      ],
      "printedText": "Must be sponsored by an ISA member. Cannot be blanked. As an action, any ISA member may rotate a leaderless fleet controlled by another ISA member to oppose a conflict targeting an ISA member or a card controlled by an ISA member (even a conflict initiated by the fleet's controller). As an action, any ISA member may rotate a leaderless fleet controlled by another ISA member to attack a fleet controlled by a non-ISA member with whom any ISA member is at war.",
      "printedCost": 4,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [
        "ISA."
      ],
      "printedRace": null
    }
  },
  {
    "id": "owner:1250",
    "behavior": "conflict.reverse-engineering",
    "metadata": {
      "name": "Reverse Engineering",
      "primaryType": "conflict",
      "subtypes": [
        "Intrigue"
      ],
      "printedText": "Target an enhancement.  This conflict has 10 automatic opposition.  If successful, this conflict becomes a copy of that enhancement affecting a legal target of your choice (designated during the Conflict Round).",
      "printedCost": 0,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:1340",
    "behavior": "enhancement.shadow-of-a-shadow",
    "metadata": {
      "name": "Shadow of a Shadow",
      "primaryType": "enhancement",
      "subtypes": [
        "Faction"
      ],
      "printedText": "Remove 10 Chaos Tokens from this card to play a conflict or sponsor/replace a card, except an enhancement, that requires the Shadow War to be in effect.  You must meet and pay all other requirements and costs for the card. Once you use Shadow of a Shadow to play a card, you cannot use it to play that same card again.",
      "printedCost": 10,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": "Drakh"
    }
  },
  {
    "id": "owner:1675",
    "behavior": "conflict.we-think-alike",
    "metadata": {
      "name": "We Think Alike",
      "primaryType": "conflict",
      "subtypes": [
        "Psi"
      ],
      "printedText": "Target an agenda in play that you could sponsor or replace your current agenda with. Diplomacy may be used to oppose this conflict. If successful, this card becomes a copy of the target as printed in all respects and is your new Agenda (remove from play any Agenda you already had in play).",
      "printedCost": 0,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  }
] as const;
const normalize=(value:string)=>value.replace(/\s+/g," ").trim();
const numeric=(value:object)=>JSON.stringify(Object.entries(value).filter(([,v])=>typeof v==="number"&&v!==0).sort(([a],[b])=>a.localeCompare(b)));
export function copyEntryBehavior(card:OwnerCardFace):string|null {
 const row=copyEntryBindings.find(r=>r.id===card.id);if(!row)return null;
 const m=row.metadata;
 return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&normalize(card.rulesText)===normalize(m.printedText)&&card.printedCost===m.printedCost&&normalize(card.subtype)===normalize(m.subtypes.join(" "))&&normalize(card.boldText)===normalize(m.boldTraits.join(" "))&&card.race===m.printedRace&&numeric(card.abilities)===numeric(m.printedAbilities)&&numeric(card.marks)===numeric(m.printedMarks)?row.behavior:null;
}
