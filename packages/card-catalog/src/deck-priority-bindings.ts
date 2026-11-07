import type {SourceReference} from "@b5/rules-api";
import type { OwnerCardFace } from "./card-face";

/** Supplied texts are matched exactly after whitespace/case normalization. */
export const DECK_PRIORITY_BINDINGS = [
  {
    "id": "owner:1309",
    "name": "Security Training",
    "text": "Target a character you control and choose a character for him to protect.  If ready and non-neutralized, target character takes damage in place of the protected character when the protected character is attacked in an Intrigue conflict.",
    "behaviorId": "enhancement.security-training"
  },
  {
    "id": "owner:415",
    "name": "Drop Your Barriers",
    "text": "Rotate this enhancement and target a teep you control with Psi of 7 or higher.The target applies 4 additional support/opposition when he uses Psi to support or oppose a conflict, but he also takes 2 extra damage when attacked using Psi. You may sustain this effect.",
    "behaviorId": "enhancement.drop-your-barriers"
  },
  {
    "id": "owner:311",
    "name": "Dark Legacy",
    "text": "When you play a non-agenda card, you may play it as if Shadow Influence was equal to the number of Shadow Marks in your faction.",
    "behaviorId": "enhancement.dark-legacy"
  },
  {
    "id": "owner:1263",
    "name": "Rule By the Masses",
    "text": "Unique. You may sponsor this agenda without rotating an Inner Circle character. If the number of species ambassadors in your Inner Circle is not greater than Babylon 5 influence, you may rotate this card as an action to promote a species ambassador you control for free. As an action, you may rotate this Agenda and remove it from play to draw a number of cards equal to the number of species in your faction.",
    "behaviorId": "agenda.rule-by-the-masses"
  },
  {
    "id": "owner:783",
    "name": "League Spokesbeing",
    "text": "Limited. If you are a Non-Aligned faction, rotate your ambassador to sponsor this card for free. Target another Species Ambassador in your Inner Circle. The target gains +2 Diplomacy, +2 Intrigue, and becomes your new faction ambassador; your previous faction ambassador remains in your Inner Circle (but transfer all attached cards that must target an ambassador). Once per turn, at the end of the ready round, you may transfer this Enhancement to another Species Ambassador in your Inner Circle.",
    "behaviorId": "enhancement.league-spokesbeing"
  },
  {
    "id": "owner:68",
    "name": "Alyt",
    "text": "Target a Warrior Caste character. The target may rotate to add half his Leadership to the military of a Minbari fleet that is being led by a Minbari. Neutralize the target if the fleet he aids is neutralized.",
    "behaviorId": "enhancement.alyt"
  },
  {
    "id": "owner:594",
    "name": "Goods and Services",
    "text": "Restore any amount of influence, up to an amount equal to Babylon 5's current influence. You may only use this restored influence to pay for the cost of promoting characters into your Inner Circle, or for repairing fleet damage.",
    "behaviorId": "event.goods-and-services"
  },
  {
    "id": "owner:1022",
    "name": "Now He's Ready",
    "text": "Promote your target participant supporting character for free. If the target supports a lost conflict or opposes a won conflict, discard this aftermath (demote the character). As an action, you may apply the amount of influence that would be required to promote the target if he were still a supporting character to return this aftermath to your hand and keep the target in your Inner Circle.",
    "behaviorId": "aftermath.now-hes-ready"
  },
  {
    "id": "owner:1594",
    "name": "United We Stand",
    "text": "Target your faction and place 1 Unity Token on this Aftermath for each different race and each different species that supported your conflict. Rotate this Aftermath to apply opposition to a conflict targeting you equal to the number of Unity tokens on this card; that conflict is considered to be contested.",
    "behaviorId": "aftermath.united-we-stand"
  },
  {
    "id": "owner:1377",
    "name": "Something in the Air",
    "text": "Draw a card when you sponsor this enhancement. Target your ambassador and designate another player. Whenever you or the designated player sponsors a character, fleet, or location, the other may restore 1 point of influence. Discard this card if either of your tensions toward the other exceeds 3.",
    "behaviorId": "enhancement.something-in-the-air"
  },
  {
    "id": "owner:1116",
    "name": "Power Brokers",
    "text": "Any player may rotate this group and target a character. The target character may support or oppose any one conflict this turn using his highest ability, instead of the normal ability for that conflict. If you use this ability, lose 1 influence. Any other player who uses this ability must transfer 1 influence to your faction.",
    "behaviorId": "group.power-brokers"
  },
  {
    "id": "owner:1235",
    "name": "Reprogramming Team",
    "text": "Psi Corps Group. Rotate Reprogramming Team and apply 8 influence to target an aftermath on a character you control. You may move the aftermath to another valid character you control, ignoring participation restrictions.",
    "behaviorId": "group.reprogramming-team"
  },
  {
    "id": "owner:1130",
    "name": "Presidential Coup",
    "text": "William Morgan Clark must be in play and you must have 3 Shadow Marks.  Discard Luis Santiago if he is in play, and he cannot subsequently enter play. Clark becomes Earth Alliance President and gains +5 Diplomacy. Human unrest increases by +1. This enhancement cannot be discarded or have its effect text blanked.",
    "behaviorId": "enhancement.presidential-coup"
  },
  {
    "id": "owner:1452",
    "name": "Team Player",
    "text": "Target an agenda that allows you to initiate conflicts by applying influence. Your ambassador's abilities are each reduced by an amount equal to your unrest. During the Conflict Round, you may rotate your ambassador to reduce the cost to initiate conflicts through the agenda by an amount equal to your ambassador's highest ability.",
    "behaviorId": "enhancement.team-player"
  }
] as const;

const enabled = new Set<string>(DECK_PRIORITY_BINDINGS.map(card=>card.id));
const normalize = (value:string) => value.replace(/\s+/g," ").trim().toLowerCase();
export function deckPriorityBehavior(card:OwnerCardFace):string|null {
  const row=DECK_PRIORITY_BINDINGS.find(row=>row.id===card.id);
  return row && enabled.has(row.id) && card.name===row.name && normalize(card.rulesText)===normalize(row.text) ? row.behaviorId : null;
}

const rulings:Record<string,Array<{id:string;date:string;subject:string}>>={
  "owner:1309": [
    {
      "id": "R2:p105:e1",
      "date": "1999-05-20",
      "subject": "Security Training"
    }
  ],
  "owner:415": [],
  "owner:311": [
    {
      "id": "R2:p27:e13",
      "date": "2000-07-17",
      "subject": "Dark Legacy"
    }
  ],
  "owner:1263": [
    {
      "id": "R2:p102:e1",
      "date": "2000-05-19",
      "subject": "Rule By The Masses"
    },
    {
      "id": "R2:p112:e1",
      "date": "1999-09-07",
      "subject": "Species"
    }
  ],
  "owner:783": [
    {
      "id": "R2:p61:e1",
      "date": "2000-05-31",
      "subject": "League Spokesbeing"
    },
    {
      "id": "R2:p61:e2",
      "date": "2000-05-14",
      "subject": "League Spokesbeing"
    },
    {
      "id": "R2:p61:e3",
      "date": "2000-05-11",
      "subject": "League Spokesbeing"
    },
    {
      "id": "R2:p61:e4",
      "date": "2000-03-27",
      "subject": "League Spokesbeing"
    },
    {
      "id": "R2:p61:e5",
      "date": "2000-03-27",
      "subject": "League Spokesbeing"
    }
  ],
  "owner:68": [
    {
      "id": "R2:p13:e13",
      "date": "2000-01-20",
      "subject": "Border Raid"
    }
  ],
  "owner:594": [],
  "owner:1022": [
    {
      "id": "R2:p83:e11",
      "date": "1999-12-17",
      "subject": "Now He's Ready"
    },
    {
      "id": "R2:p83:e12",
      "date": "1999-11-24",
      "subject": "Now He's Ready"
    },
    {
      "id": "R2:p84:e1",
      "date": "1999-11-23",
      "subject": "Now He's Ready"
    }
  ],
  "owner:1594": [
    {
      "id": "R2:p130:e4",
      "date": "2000-06-06",
      "subject": "United We Stand"
    },
    {
      "id": "R2:p112:e1",
      "date": "1999-09-07",
      "subject": "Species"
    }
  ],
  "owner:1377": [],
  "owner:1116": [
    {
      "id": "R2:p63:e10",
      "date": "2000-07-05",
      "subject": "Level the Playing Field"
    },
    {
      "id": "R2:p90:e3",
      "date": "1999-03-12",
      "subject": "Power Brokers"
    }
  ],
  "owner:1235": [
    {
      "id": "R2:p100:e1",
      "date": "1999-08-21",
      "subject": "Reprogramming Team"
    }
  ],
  "owner:1130": [
    {
      "id": "R2:p91:e10",
      "date": "2000-01-20",
      "subject": "Presidential Coup"
    }
  ],
  "owner:1452": []
};
export function deckPrioritySources(id:string,behaviorId:string|null|undefined):SourceReference[]{
 if(!DECK_PRIORITY_BINDINGS.some(c=>c.id===id && c.behaviorId===behaviorId))return [];
 return [
  {id:"R1",title:"Babylon 5 CCG rulebook v1.3",publicationDate:"2000-03-10",locator:"rule_books/1. B5r13.md",url:null,category:"rulebook",use:"Published-original-v1 timing, targeting, costs and duration."},
  ...(rulings[id]??[]).map(r=>({id:r.id,title:"Babylon 5 CCG dated rulings",publicationDate:r.date,locator:r.id+" "+r.subject,url:"https://obj.vassalengine.org/images/b/b1/Rulings.pdf",category:"rulings" as const,use:"Card-specific ruling reviewed in docs/deck-priority-card-rulings.json."})),
  {id:"DECK-PRIORITY-2026-11-06",title:"Deck priority implementation worksheet",publicationDate:"2026-11-06",locator:"docs/deck-priority-card-rulings.json#"+id,url:null,category:"technical",use:"Native and boundary fixtures: phase4-deck-priority*.test.ts; all five matrix layers. R3 unavailable; no new R3 errata claimed. Applicable dated R2 entries: "+(rulings[id]?.length??0)+"."}
 ];
}
