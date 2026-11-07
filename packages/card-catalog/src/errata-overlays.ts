/**
 * Idempotent errata overlays for §16.2 seed cards.
 * Patches are keyed by owner printing id + expected name; ambiguous matches are rejected.
 */

export interface ErrataOverlay {
  printingId: number;
  expectedName: string;
  cardId: string;
  sourceIds: readonly string[];
  decisionIds?: readonly string[];
  clarificationIds?: readonly string[];
  /** Effective rules text after errata (owner printed text remains separate). */
  effectiveText: string;
  /** Why this card may stay blocked. */
  blockedReason?: string;
  /** Coverage target once behavior + fixtures exist. */
  enableWhenReady: boolean;
}

export const ERRATA_OVERLAYS: readonly ErrataOverlay[] = [
  {
    printingId: 270,
    expectedName: "Consultants",
    cardId: "published.consultants",
    sourceIds: ["R1", "R3"],
    clarificationIds: ["C34"],
    effectiveText:
      "You may play Limited, non-Unique character cards as contingencies to this group. If that character is not in play (and you could sponsor him), you may apply half the printed cost of the character to put it into play as your supporting character (not ordinary sponsorship). That character cannot attack. At the end of the Resolution Round, if he is not neutralized or discarded, return him face-down to this card.",
    enableWhenReady: true,
  },
  {
    printingId: 314,
    expectedName: "Day of the Dead",
    cardId: "published.day-of-the-dead",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "Unique. All players may return to play one character from their discard pile into their supporting row. If Limited, that character cannot currently be in play. The character may act normally. Discard all these characters at the end of the turn. Return-to-play is not a sponsorship and must not bypass entry rules.",
    enableWhenReady: true,
  },
  {
    printingId: 422,
    expectedName: "Dust",
    cardId: "published.dust",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "Target a character you control. For the rest of the turn, the target gains +6 Psi (this bonus does apply to characters with 0 Psi). Characters who started the turn at 0 Psi are permanently returned to 0 Psi at the end of the turn. Neutralize the character at the end of the turn.",
    enableWhenReady: true,
  },
  {
    printingId: 1009,
    expectedName: "Non-Aligned Agent",
    cardId: "published.non-aligned-agent",
    sourceIds: ["R1", "R3"],
    decisionIds: ["D03"],
    effectiveText:
      "Multiple. Hyach. Rotate Non-Aligned Agent and reduce this character's printed Intrigue by one to remove all severe damage tokens from a character with an Intrigue of 4 or more. (The character is still neutralized.) Payment changes printed Intrigue; R5 Diplomacy wording is rejected (D03).",
    enableWhenReady: true,
  },
  {
    printingId: 1010,
    expectedName: "Non-Aligned Aide",
    cardId: "published.non-aligned-aide",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "Multiple. Gaim. Rotate Non-Aligned Aide and reduce this character's printed Diplomacy by one to apply 10 support to a target Diplomacy conflict in which this character can participate. Payment changes printed Diplomacy.",
    enableWhenReady: true,
  },
  {
    printingId: 1011,
    expectedName: "Non-Aligned Captain",
    cardId: "published.non-aligned-captain",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "Multiple. Brakiri. Rotate Non-Aligned Captain and reduce this character's printed Leadership by one to place the top Non-Aligned fleet in your discard pile back into your hand. Payment changes printed Leadership.",
    enableWhenReady: true,
  },
  {
    printingId: 353,
    expectedName: "Destined to Be",
    cardId: "published.destined-to-be",
    sourceIds: ["R3"],
    effectiveText:
      "Target a conflict. Choose a type of conflict and either won or lost. You may then play aftermath cards on the targeted conflict that match the selected conditions during this conflict's resolution. It does not reclassify the conflict for everyone.",
    enableWhenReady: true,
  },
  {
    printingId: 1569,
    expectedName: "Tualakh Vit'lokh",
    cardId: "published.tualakh-vitlokh",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "Llort. Name one ability (Diplomacy, Intrigue or Leadership) when this character is put into play. Tualakh Vit'lokh's other printed abilities become zero. Entry trigger is put into play.",
    enableWhenReady: true,
  },
  {
    printingId: 204,
    expectedName: "Carrier Group",
    cardId: "published.carrier-group",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "This fleet may be the target of any number of each squadron enhancement. If one of your fleets participating in the same conflict as Carrier Group is neutralized, you may transfer all squadron enhancements from that fleet to the Carrier Group. The relevant fleet must participate in the same conflict.",
    enableWhenReady: true,
  },
  {
    printingId: 1666,
    expectedName: "Wastelands",
    cardId: "published.wastelands",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "Psi Corps Enhancement. Each player may only control one copy of Wastelands. All characters you control inflict additional attack damage equal to their Conspiracy marks. Rotate, apply 7 influence, and target a character you control to give that character a Conspiracy mark.",
    enableWhenReady: true,
  },
  {
    printingId: 1351,
    expectedName: "Sheridan Reborn",
    cardId: "published.sheridan-reborn",
    sourceIds: ["R1", "R3"],
    effectiveText:
      "Cannot be sponsored. If John Sheridan is your ambassador, rotate Lorien to replace John Sheridan with Sheridan Reborn, transferring all enhancements and marks. Sheridan Reborn gains Diplomacy and Leadership equal to his Destiny Marks. Rotate Sheridan Reborn as an action and play a conflict card. You must apply 3 influence (in addition to any other requirements) for each prior action you have had this turn to initiate this additional conflict.",
    enableWhenReady: true,
  },
  {
    printingId: 1016,
    expectedName: "Not Meant to Be",
    cardId: "published.not-meant-to-be",
    sourceIds: ["R4"],
    clarificationIds: ["C33"],
    effectiveText:
      "Reverse the printed effect text of an event played since your last act. You must apply influence equal to that applied by the event's player, plus 2 influence per mark required to play the event. Irreversibility rules apply (no snapshot undo). Unique use stays consumed (C33).",
    enableWhenReady: true,
  },
  {
    printingId: 5,
    expectedName: "A Crusade...",
    cardId: "published.a-crusade",
    sourceIds: ["R2", "R3"],
    decisionIds: ["D04"],
    clarificationIds: ["C39", "C45", "C46"],
    effectiveText:
      "...for a cure. Irrevocable. Cannot be targeted. Play this card at the same time as your starting ambassador; it is not considered to be a card in your starting hand. Take any number of Crusade (boldface) cards from your deck and place them, in random order, under this card as your Crusade Pile. After using this effect, you must have at least 20 cards in the Crusade Pile and at least 70 cards left in your deck. Rotate this enhancement as an action to draw the top card from your Crusade Pile.",
    enableWhenReady: true,
  },
];

export function overlayForPrinting(printingId: number, name: string): ErrataOverlay | null {
  const match = ERRATA_OVERLAYS.find((overlay) => overlay.printingId === printingId);
  if (!match) return null;
  if (match.expectedName !== name && !name.startsWith(match.expectedName.replace(/\.\.\.$/, ""))) {
    throw new Error(`Errata overlay for printing ${printingId} expected "${match.expectedName}" but found "${name}".`);
  }
  return match;
}
