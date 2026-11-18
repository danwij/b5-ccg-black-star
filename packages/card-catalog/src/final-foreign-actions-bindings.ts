import type {OwnerCardFace} from "./card-face";
export const finalForeignActionsBindings=[
  {
    "id": "owner:402",
    "behavior": "character.draal-the-caretaker",
    "metadata": {
      "name": "Draal the Caretaker",
      "primaryType": "character",
      "subtypes": [],
      "printedText": "Must replace Draal, transferring all aftermaths and enhancements. Draal the Caretaker cannot be attacked unless he attacked this turn. Rotate this character to apply +5 support or opposition to a Babylon 4 conflict. Draal the Caretaker may sponsor any Zathras character at -2 cost. You may target any Zathras in play and apply 5 influence to cause the target to perform any legal action you choose.",
      "printedCost": 11,
      "printedAbilities": {
        "diplomacy": 5,
        "intrigue": 2
      },
      "printedMarks": {
        "destiny": 1
      },
      "boldTraits": [],
      "printedRace": "Neutral"
    }
  },
  {
    "id": "owner:1171",
    "behavior": "event.puppeteer",
    "metadata": {
      "name": "Puppeteer",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Requires 7 Shadow Marks to play.  Target an opponent's Ready non-Ambassador character. Apply influence equal to the target's influence cost.  Rotate the character and cause the character to act as if he were your character.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:1188",
    "behavior": "enhancement.racial-ties",
    "metadata": {
      "name": "Racial Ties",
      "primaryType": "enhancement",
      "subtypes": [
        "Character"
      ],
      "printedText": "Target a supporting character loyal to your race. Any player of the same race may apply 5 influence as an action to rotate the target character and cause him to act as if he were that player's character.",
      "printedCost": 8,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:1438",
    "behavior": "enhancement.sworn-to-shadows",
    "metadata": {
      "name": "Sworn to Shadows",
      "primaryType": "enhancement",
      "subtypes": [
        "Character"
      ],
      "printedText": "Target a non-Ambassador character with at least 1 Shadow Mark. The character gains a Shadow Mark and gains +2 Intrigue.  If any player has more Shadow Marks in his faction than the character's faction, that player may cause the character to act as if he were in the player's faction.",
      "printedCost": 5,
      "printedAbilities": {},
      "printedMarks": {
        "shadow": 1
      },
      "boldTraits": [],
      "printedRace": null
    }
  },
  {
    "id": "owner:1497",
    "behavior": "enhancement.the-messiah-effect",
    "metadata": {
      "name": "The Messiah Effect",
      "primaryType": "enhancement",
      "subtypes": [
        "Character"
      ],
      "printedText": "Irrevocable. Target an ambassador with 5 or more marks of the same type. Each turn, no supporting characters in your faction may rotate until the target has rotated. Supporting characters in your faction may only take the same type of action as the target, and if that action is to participate in a conflict, they must participate in the same conflict as the target. You may discard this card by purging a number of non-Doom Marks from the target equal to twice your unrest.",
      "printedCost": 10,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null
    }
  }
] as const;
const normalize=(s:string)=>s.replace(/\s+/g," ").trim();
const numbers=(o:object)=>JSON.stringify(Object.entries(o).filter(([,v])=>typeof v==="number"&&v!==0).sort(([a],[b])=>a.localeCompare(b)));
export function finalForeignActionsBehavior(card:OwnerCardFace):string|null {
  const row=finalForeignActionsBindings.find(row=>row.id===card.id);
  if(!row)return null;
  const m=row.metadata;
  return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&
    normalize(card.rulesText)===normalize(m.printedText)&&card.printedCost===m.printedCost&&
    normalize(card.subtype)===normalize(m.subtypes.join(" "))&&normalize(card.boldText)===normalize(m.boldTraits.join(" "))&&
    card.race===m.printedRace&&numbers(card.abilities)===numbers(m.printedAbilities)&&numbers(card.marks)===numbers(m.printedMarks)?row.behavior:null;
}
