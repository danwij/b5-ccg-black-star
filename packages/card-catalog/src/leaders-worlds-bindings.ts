import type {OwnerCardFace} from "./card-face";
export const leadersWorldsBindings=[
  {
    "id": "owner:69",
    "behavior": "character.ambassador-kosh",
    "metadata": {
      "name": "Ambassador Kosh",
      "primaryType": "character",
      "subtypes": [],
      "printedText": "Kosh Naranek is discarded and cannot reenter play. Vorlon Influence must be 10 or higher and you must have 3 Vorlon Marks to sponsor. Unless specifically permitted, no effect can target Ambassador Kosh. All Vorlon Mark requirements for card play are reduced by 2 (to a minimum of 1). The player with the single most Vorlon Marks may rotate him to apply support or opposition to a Diplomacy conflict equal to that player's Vorlon Marks, or to cast the Vorlon vote during a Babylon 5 vote.",
      "printedCost": 4,
      "printedAbilities": {},
      "printedMarks": {
        "vorlon": 1
      },
      "boldTraits": [],
      "printedRace": "Vorlon"
    }
  },
  {
    "id": "owner:173",
    "behavior": "character.brother-theo",
    "metadata": {
      "name": "Brother Theo",
      "primaryType": "character",
      "subtypes": [],
      "printedText": "Rotate Brother Theo to allow a character who was neutralized on a previous turn to take an action (later this turn) as if he were not neutralized.The target's abilities are still considered to be 0.",
      "printedCost": 5,
      "printedAbilities": {
        "diplomacy": 2,
        "intrigue": 1
      },
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": "Neutral"
    }
  },
  {
    "id": "owner:235",
    "behavior": "character.citizen-gkar",
    "metadata": {
      "name": "Citizen G'Kar",
      "primaryType": "character",
      "subtypes": [],
      "printedText": "Must either: replace your G'Kar; or replace another faction's G'Kar if that faction lost influence last turn from a conflict initiated by another player. Transfer all attached cards. Citizen G'Kar's controller has no Babylon 5 vote. Citizen G'Kar, or any fleet he leads, may participate in any conflict (using the appropriate ability), regardless of restrictions on which race or faction may participate.",
      "printedCost": 0,
      "printedAbilities": {
        "diplomacy": 5,
        "intrigue": 4,
        "leadership": 3
      },
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": "Narn"
    }
  },
  {
    "id": "owner:795",
    "behavior": "agenda.let-the-galaxy-burn",
    "metadata": {
      "name": "Let the Galaxy Burn",
      "primaryType": "agenda",
      "subtypes": [],
      "printedText": "Cannot be blanked or discarded. You may sponsor racial locations into any faction of that race at printed cost. Rotate this card as an action to declare war on a race with whom you have a tension of 5. When you conquer a location, you may remove it from the game instead. Each time a location controlled by another player is discarded or removed from play, except by replacement, place a Burn Token on this card. If this card has 5 Burn Tokens, you score a Major Victory this turn.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": "Drakh"
    }
  },
  {
    "id": "owner:1257",
    "behavior": "location.roam-the-stars",
    "metadata": {
      "name": "Roam the Stars",
      "primaryType": "location",
      "subtypes": [],
      "printedText": "Multiple. May replace a Limited location that is the Homeworld of the race controlling it, transferring all attached cards. When played, this Location becomes the \"Homeworld\" (boldface) of that race. Each time you win a conflict with no participation restrictions that was initiated by a conflict card and that did not provide you influence or power, you may rotate this location to search your discard pile for any agenda, character, fleet, or group, and take it into your hand.",
      "printedCost": 9,
      "printedAbilities": {
        "military": 20
      },
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:1491",
    "behavior": "group.the-hive",
    "metadata": {
      "name": "The Hive",
      "primaryType": "group",
      "subtypes": [],
      "printedText": "Rotate The Hive and target two unneutralized Gaim characters in the same faction. Select one of the characters, other than the Gaim Ambassador, who becomes a Character Enhancement card on the second target, adding his printed abilities to the second target's current abilities. (The selected card is no longer a character.)",
      "printedCost": 6,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:118",
    "behavior": "enhancement.backroom-dealing",
    "metadata": {
      "name": "Backroom Dealing",
      "primaryType": "enhancement",
      "subtypes": [
        "Character"
      ],
      "printedText": "Target your ambassador.  During a vote, you may alter one \"abstain\" vote cast by an ambassador beside the Vorlons (whether actively played or not) to a \"yes\" or \"no\".  Apply any amount of influence when you do this. Any player may apply 1 more influence than you applied to return the vote to \"abstain\".",
      "printedCost": 7,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  }
] as const;
const normalize=(value:string)=>value.replace(/\s+/g," ").trim();
const numeric=(value:object)=>JSON.stringify(Object.entries(value).filter(([,v])=>typeof v==="number"&&v!==0).sort(([a],[b])=>a.localeCompare(b)));
export function leadersWorldsBehavior(card:OwnerCardFace):string|null {
 const row=leadersWorldsBindings.find(r=>r.id===card.id);if(!row)return null;
 const m=row.metadata;
 return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&normalize(card.rulesText)===normalize(m.printedText)&&card.printedCost===m.printedCost&&normalize(card.subtype)===normalize(m.subtypes.join(" "))&&normalize(card.boldText)===normalize(m.boldTraits.join(" "))&&card.race===m.printedRace&&numeric(card.abilities)===numeric(m.printedAbilities)&&numeric(card.marks)===numeric(m.printedMarks)?row.behavior:null;
}
