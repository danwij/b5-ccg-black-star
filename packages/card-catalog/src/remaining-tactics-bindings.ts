import type {OwnerCardFace} from "./card-face";
export const remainingTacticsBindings=[
  {
    "id": "owner:22",
    "behavior": "event.a-world-gone-mad",
    "metadata": {
      "name": "A World Gone Mad",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Target a non-ambassador character controlled by a player whose race has a tension of 5 toward a race in play. Next turn, the target must initiate and win a conflict targeting that race (or a player/faction of that race). If he does not, he must demote or discard the target.",
      "printedCost": 5,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:22",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:199",
    "behavior": "character.captain-sheridan-combat",
    "metadata": {
      "name": "Captain Sheridan",
      "primaryType": "character",
      "subtypes": [],
      "printedText": "May be replaced by John Sheridan, transferring all attached cards and marks. John Sheridan is considered to have replaced Jeffrey Sinclair. Whenever Captain Sheridan, or a fleet he leads, is attacked, you may search through your deck until you come to the first Contingency you find that could be revealed if it had been under Captain Sheridan, or the fleet he leads, and immediately play and reveal it before resolving the attack. (Shuffle your deck afterwards.)",
      "printedCost": null,
      "printedAbilities": {
        "diplomacy": 4,
        "intrigue": 2,
        "leadership": 4
      },
      "printedMarks": {},
      "boldTraits": [
        "Human Starting Ambassador."
      ],
      "printedRace": "Human",
      "identityKey": "owner:199",
      "personalityKey": "owner-personality-199",
      "identityClass": "limited",
      "startingAmbassador": true
    }
  },
  {
    "id": "owner:499",
    "behavior": "enhancement.fate-awaits",
    "metadata": {
      "name": "Fate Awaits",
      "primaryType": "enhancement",
      "subtypes": [
        "Global"
      ],
      "printedText": "Any effect which requires the purging of a mark requires the purging of 2 marks of that type instead.  Any player may apply 5 influence to ignore this effect for the rest of the turn",
      "printedCost": 5,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:499",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:633",
    "behavior": "aftermath.hidden-agent",
    "metadata": {
      "name": "Hidden Agent",
      "primaryType": "aftermath",
      "subtypes": [
        "Won Intrigue"
      ],
      "printedText": "Target your ambassador.  Select another faction that participated in the conflict.  Discard any Hidden Agent that faction has affecting your faction.  The selected player must choose and show you his face-down conflict card before you choose your conflict each turn.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:633",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:1712",
    "behavior": "event.you-are-expendable",
    "metadata": {
      "name": "You Are Expendable",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Irrevocable. Cannot be played by a Drakh player. Search through your deck for a Drakh Ambassador who could be sponsored by a Drakh player and replace your ambassador with that Drakh Ambassador. This action overrides the normal restrictions against Drakh cards entering play. You may use any of the Drakh Ambassador's effect text as if you had just sponsored him. You are now a Drakh faction, as if you had just sponsored a Drakh Ambassador.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:1712",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:249",
    "behavior": "agenda.come-join-us",
    "metadata": {
      "name": "Come Join Us",
      "primaryType": "agenda",
      "subtypes": [],
      "printedText": "Rotate to initiate a Psi Conflict targeting another agenda in play. Intrigue may be used to oppose this conflict. If successful, the agenda gains a Conspiracy Mark (which it confers to that faction's ambassador). Any agenda that gives a bonus to power gives you the same gain of power that it gives to its controller, up to a limit equal to the number of Conspiracy Marks on such an agenda.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:249",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  },
  {
    "id": "owner:706",
    "behavior": "event.interstellar-alliance",
    "metadata": {
      "name": "Interstellar Alliance",
      "primaryType": "event",
      "subtypes": [],
      "printedText": "Irrevocable. If the ISA does not exist, target all non-Drakh factions. In any order you choose, ask each player whether or not he wishes to join the ISA. If at least one player in addition to yourself agrees to join: The ISA is formed, all players who agreed to join are members, you are the ISA Founder, and this card becomes an Irrevocable Global Aftermath with the following text: As an action, a non-Drakh player may apply 5 influence to call an ISA vote which, if it passes, admits that player to the ISA. Each ISA member counts +1 to his influence rating for each race that belongs to the ISA other than his own. ISA members cannot initiate Military Conflicts that either: target another ISA member or a card controlled by an ISA member; and/or could lower Babylon 5's influence. Each player who is not an ISA member has the amount of power he needs to win increased by +2 for each ISA member. If the ISA ever has only 1 member, discard this card; the ISA no longer exists.",
      "printedCost": null,
      "printedAbilities": {},
      "printedMarks": {},
      "boldTraits": [],
      "printedRace": null,
      "identityKey": "owner:706",
      "personalityKey": null,
      "identityClass": "multiple",
      "startingAmbassador": false
    }
  }
] as const;
const normalized=(v:string)=>v.replace(/\s+/g," ").trim();
const numeric=(v:object)=>JSON.stringify(Object.entries(v).filter(([,n])=>typeof n==="number"&&n!==0).sort(([a],[b])=>a.localeCompare(b)));
export function remainingTacticsBehavior(card:OwnerCardFace):string|null {
  const row=remainingTacticsBindings.find(r=>r.id===card.id);if(!row)return null;const m=row.metadata;
  return card.name===m.name&&card.primaryType.toLowerCase()===m.primaryType&&normalized(card.rulesText)===normalized(m.printedText)&&card.printedCost===m.printedCost&&normalized(card.subtype)===normalized(m.subtypes.join(" "))&&normalized(card.boldText)===normalized(m.boldTraits.join(" "))&&card.race===m.printedRace&&numeric(card.abilities)===numeric(m.printedAbilities)&&numeric(card.marks)===numeric(m.printedMarks)?row.behavior:null;
}
