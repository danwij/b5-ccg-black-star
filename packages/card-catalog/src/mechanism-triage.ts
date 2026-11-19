import {finalProtectionExchangeBindings,finalProtectionExchangeBehavior} from "./final-protection-exchange-bindings";
import {remainingTacticsBindings,remainingTacticsBehavior} from "./remaining-tactics-bindings";
import {monitoredDealBindings,monitoredDealBehavior} from "./monitored-deal-bindings";
import {finalPaymentsCopyBindings,finalPaymentsCopyBehavior} from "./final-payments-copy-bindings";
import {finalForeignActionsBindings,finalForeignActionsBehavior} from "./final-foreign-actions-bindings";
import {finalTemporalBindings,finalTemporalBehavior} from "./final-temporal-bindings";
import type { OwnerCardFace } from "./card-face";
import {leadersWorldsBindings,leadersWorldsBehavior} from "./leaders-worlds-bindings";
import {copyEntryBindings,copyEntryBehavior} from "./copy-entry-bindings";
import {combatSearchFiveBindings,combatSearchFiveBehavior} from "./combat-search-five-bindings";
import { deckPriorityBehavior } from "./deck-priority-bindings";

/** Heuristic mechanism buckets — advisory only; never auto-enables unreviewed text. */
export type MechanismBucket =
  | "vanilla-body"
  | "identity-only"
  | "influence-economy"
  | "damage-attack"
  | "marks"
  | "sponsorship-replace"
  | "search-shuffle"
  | "vote-isa-war-civil"
  | "psi-corps"
  | "aftermath-targeting"
  | "reversal"
  | "capture-control"
  | "outside-game"
  | "contingency"
  | "conflict-declare"
  | "activated-rotate"
  | "enhancement-attach"
  | "agenda"
  | "complex-unclassified";

export type PrimitiveCoverage = "covered" | "needs-new-primitive" | "needs-decision" | "needs-review";

export type EnableWave =
  | "vanilla"
  | "simple-events"
  | "activated"
  | "conflict-aftermath"
  | "politics"
  | "replace-attach"
  | "reversal-uncommon"
  | "blocked";

export interface TriageEntry {
  printingId: number;
  id: string;
  name: string;
  primaryType: string;
  subtype: string;
  race: string | null;
  edition: string;
  buckets: MechanismBucket[];
  primitiveCoverage: PrimitiveCoverage;
  decisionGates: string[];
  suggestedWave: EnableWave;
  /** When triage proposes enablement under an existing primitive path. */
  proposedBehaviorId: string | null;
  overlayLinked: boolean;
  notes: string;
}

export interface TriageReport {
  generatedAt: string;
  ownerCards: number;
  bucketCounts: Record<string, number>;
  waveCounts: Record<string, number>;
  primitiveCounts: Record<string, number>;
  decisionGateCounts: Record<string, number>;
  missingPrimitiveBuckets: string[];
  entries: TriageEntry[];
}

const IDENTITY_ONLY =
  /^(unique\.?|limited\.?|multiple\.?|irrevocable\.?)(\s+(unique\.?|limited\.?|multiple\.?|irrevocable\.?))*$/i;

const BUCKET_PATTERNS: Array<{ bucket: MechanismBucket; re: RegExp }> = [
  { bucket: "influence-economy", re: /\b(gain|lose|transfer|apply|build)\b.*\binfluence\b|\binfluence\b.*\b(gain|lose|transfer|apply|build)\b/i },
  { bucket: "damage-attack", re: /\b(damage|attack|neutraliz|severe)\b/i },
  { bucket: "marks", re: /\b(conspiracy|destiny|doom|strife|shadow|vorlon)\s*marks?\b|\bgive\b.*\bmark\b|\bpurge\b.*\bmark\b/i },
  { bucket: "sponsorship-replace", re: /\b(sponsor|replace|promote|return to play|put into play)\b/i },
  { bucket: "search-shuffle", re: /\b(search|shuffle|look at the top)\b/i },
  { bucket: "vote-isa-war-civil", re: /\b(vote|isa|interstellar alliance|declare war|free trade|civil war|shadow war)\b/i },
  { bucket: "psi-corps", re: /\bpsi\s*corps\b/i },
  { bucket: "aftermath-targeting", re: /\baftermath\b/i },
  { bucket: "reversal", re: /\b(reverse|not meant to be|reversal)\b/i },
  // True control-transfer / capture language only — not ordinary "you control" permission text.
  {
    bucket: "capture-control",
    re: /\b(takes?\s+control|gains?\s+control|captur(?:e|es|ed|ing)|recaptur|steals?|lose[sd]?\s+control)\b/i,
  },
  { bucket: "outside-game", re: /\b(removed from the game|outside (the )?game|set aside)\b/i },
  { bucket: "contingency", re: /\bcontingen/i },
  { bucket: "activated-rotate", re: /\brotate\b/i },
  { bucket: "enhancement-attach", re: /\b(enhancement|attach|squadron)\b/i },
  { bucket: "agenda", re: /\bagenda\b/i },
];

/**
 * Unresolved decision gates only. Resolved decisions (D01 staged modifiers, D02
 * aftermath default-faction, D05 distinct elimination, D06 mercenary-tie skip,
 * D07 tournament) are not re-tagged — they no longer block enablement.
 */
const DECISION_GATES: Array<{ id: string; test: (card: OwnerCardFace, buckets: MechanismBucket[]) => boolean }> = [];

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function isVanillaBody(card: OwnerCardFace): boolean {
  if (!["Character", "Fleet", "Location", "Group"].includes(card.primaryType)) return false;
  const text = normalizeText(card.rulesText);
  return !text || IDENTITY_ONLY.test(text);
}

function isIdentityOnlyEnhancement(card: OwnerCardFace): boolean {
  if (card.primaryType !== "Enhancement") return false;
  const text = normalizeText(card.rulesText);
  return !text || IDENTITY_ONLY.test(text);
}

function conflictTypeFrom(card: OwnerCardFace): string | null {
  const subtype = card.subtype.trim().toLowerCase();
  if (subtype === "diplomacy") return "diplomacy";
  if (subtype === "military") return "military";
  if (subtype === "intrigue") return "intrigue";
  if (subtype === "psi") return "psi";
  if (subtype === "leadership") return "leadership";
  const blob = `${card.subtype} ${card.rulesText} ${card.name}`.toLowerCase();
  if (/\bdiplomacy\b/.test(blob)) return "diplomacy";
  if (/\bmilitary\b/.test(blob)) return "military";
  if (/\bintrigue\b/.test(blob)) return "intrigue";
  if (/\bpsi\b/.test(blob)) return "psi";
  if (/\bleadership\b/.test(blob)) return "leadership";
  return null;
}

function stripIdentityPrefix(text: string): string {
  // Prefer "unique if won" before bare "unique" (We Say It's Over).
  return text.replace(/^((unique if won|unique|limited|multiple|irrevocable)\.?\s+)*/i, "").trim();
}

function simpleEventBehavior(card: OwnerCardFace): string | null {
  if(card.id==="owner:277" && card.name==="Convene the Grey Council" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Each player may rotate any number of Grey Council Members who he controls when this card is played. If the number of Grey Council members who rotate is higher than the highest Minbari unrest level, reduce the unrest of all Minbari players by 1."))return "event.convene-grey-council";
  if(card.id==="owner:352" && card.name==="Desperate Measures" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("You must have an influence rating of 12 or higher to play this card. Neutralize and remove from the game a location you control that is loyal to your race. Choose either the Shadows or the Vorlons to lose influence equal to 1/5 the printed Military of the location."))return "event.desperate-measures";
  if(card.id==="owner:809" && card.name==="Liquidating Assets" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("If all other players agree, you gain +5 influence to apply during the current turn only.  If you gain this influence, all other players permanently gain +1 influence during the resolution round."))return "event.liquidating-assets";
  if(card.id==="owner:1209" && card.name==="Rebirth Ceremony" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Unique. All players may discard an aftermath of their choice that targets a card in their faction, or their faction as a whole. If no player discards an aftermath, this event is not considered to have been played for uniqueness purposes."))return "event.rebirth-ceremony";
  if(card.id==="owner:1590" && card.name==="Unexpected Return" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Irrevocable. Return to play, as a supporting card for you, a character in your discard pile who can only be brought into play through replacement. (There can be no other copy of that character in play.) The character must have been in play earlier in the game."))return "event.unexpected-return";
  if(card.id==="owner:189" && card.name==="Call Their Bluff" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target an un-revealed contingency card.  The target contingency card cannot be revealed this turn.  If successful, discard this contingency.  If you provide more support than the targeted faction provides opposition, the targeted faction loses 1 influence."))return "conflict.call-their-bluff";
  if(card.id==="owner:599" && card.name==="Grassroots Support" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a location loyal to your race controlled by another faction of your race. If successful, put the location back into the owner's hand. In addition, you may (immediately) sponsor a copy of the location from your hand for free."))return "conflict.grassroots-support";
  if(card.id==="owner:870" && card.name==="Mars Conference" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Intrigue may be used to oppose this conflict. If successful, each ISA member may: discard one aftermath and/or one enhancement that targets his faction or a card in his faction, fully heal all of his Inner Circle characters, and/or draw the top 3 cards from his Crusade Pile."))return "conflict.mars-conference";
  if(card.id==="owner:606" && card.name==="Growing Distrust" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Target an opposable conflict. During resolution, for each player who could have participated in the conflict but did not, apply opposition to the conflict equal to that player's tension toward the initiating race."))return "event.growing-distrust";
  if(card.id==="owner:1174" && card.name==="Pushed to War" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("If your tension toward another player is at 5, your two races enter a state of war. This tension requirement drops by 1 for each 2 Shadow marks he has if you have any Vorlon marks, or by 1 for each 2 Vorlon Marks he has if you have any Shadow Marks."))return "event.pushed-to-war";
  if(card.id==="owner:28" && card.name==="Accommodations" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Play this event as your first action. Target an opposable conflict initiated by another player. If, at resolution, you provide more support to the conflict than any other player, at resolution you may draw a number of cards equal to three times the influence gained from the conflict by the initiator, and the initiator cannot draw any cards during the Draw Round this turn."))return "event.accommodations";
  if(card.id==="owner:123" && card.name==="Battle Momentum" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Target a war conflict.  The target of the war conflict must have not initiated a conflict this turn.  The next fleet that rotates to oppose the conflict applies no opposition during resolution, and does not cause the conflict to become contested."))return "event.battle-momentum";
  if(card.id==="owner:647" && card.name==="Holo-Demons" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Rotate a Techno-mage character you control and target a Crusade or Legacy conflict you initiated. Whenever a player rotates a character or fleet to oppose that conflict, the player must also apply 2 influence or the character/fleet applies no opposition at resolution."))return "event.holo-demons";
  if(card.id==="owner:1251" && card.name==="Right Makes Might" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Requires 3 Destiny and/or Vorlon Marks. Target a conflict. For the rest of this turn, your characters inflict extra damage when attacking participant characters in the faction that initiated the target conflict. The extra damage is equal to the total number of Destiny and Vorlon Marks in your faction."))return "event.right-makes-might";
  if(card.id==="owner:1409" && card.name==="Strange Happenings" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Cannot be reversed. Target a Diplomacy, Intrigue, Psi, Leadership, or Military Conflict you did not initiate and lose 1 influence. Target conflict changes its conflict type: Diplomacy to Intrigue, Intrigue to Psi, Psi to Leadership, Leadership to Military, Military to Diplomacy.  Participants in the initiator's faction who support the conflict using the new ability type apply double support at resolution. Prior participants are still participating, with the ability they originally used, and their support and opposition still applies at resolution."))return "event.strange-happenings";
  if(card.id==="owner:225" && card.name==="Change of Plans" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target all of your characters who are currently participants in the one conflict.  Apply 2 influence per targeted character.  Ready the targeted characters.  The support or opposition of those characters no longer applies to the conflict.  They cannot participate in the same conflict again."))return "event.change-of-plans";
  if(card.id==="owner:1671" && card.name==="We Can't Allow That" && card.printedCost===2 && normalizeText(card.rulesText)===normalizeText("You may participate in a conflict that excludes your race or faction. The restriction is lifted for cards in your faction only. You must abide by all other restrictions in the conflict. Any other players who participate in the conflict may raise their tension toward you by 1 during resolution."))return "event.we-cant-allow-that";
  if(card.id==="owner:99" && card.name==="At Any Cost" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Unneutralize and fully heal a participant supporting character who did not attack this turn. If still unneutralized during resolution, double his support or opposition, then remove him from the game at the end of the turn."))return "event.at-any-cost";
  if(card.id==="owner:868" && card.name==="Marked Out" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Target a ready character and a conflict in which he could participate. The character is now a participant in the conflict. If the character could use more than one ability to participate in the conflict, his controller must designate one of them. The character may still participate in the conflict normally."))return "event.marked-out";
  if(card.id==="owner:1125" && card.name==="Predestination" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You must have initiated an opposable Babylon 4 conflict this turn. Target a ready card that could support that conflict. Apply half of its (printed) cost to rotate the target and have it support that conflict. No aftermaths may be played on the target this turn."))return "event.predestination";
  if(card.id==="owner:51" && card.name==="Ain't I a Stinker?" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Target a player. Cannot be reversed. Rotate all non-character, non-fleet cards he controls for no effect.  The target cannot sponsor, replace, or discard his agenda for the rest of this turn.  The target draws no free cards during the draw round this turn. Discard all copies of Egyptian God of Frustration targeting any of the target's cards."))return "event.aint-i-a-stinker";
  if(card.id==="owner:59" && card.name==="All In the Cards" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("This card cannot be in your starting hand. You cannot play this event if you have an agenda in play with the word \"transfer\" in its effect text. If your influence rating is less than 10, gain as much influence as you need to raise it to 10, ready all cards you control, and draw one card for each point of influence you gained from this event."))return "event.all-in-the-cards";
  if(card.id==="owner:342" && card.name==="Delegate Authority" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target any number of ready characters you control. Rotate your ambassador and apply 1 influence for each character targeted. Promote all targeted characters to the Inner Circle. At the end of the turn, return those characters to the supporting cards row."))return "event.delegate-authority";
  if(card.id==="owner:1240" && card.name==="Resigned to His Fate" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Rotate your Ambassador and target an Ambassador controlled by another player. Rotate the target for no effect. For each 5 additional influence that you apply when you play this event, both ambassadors remain rotated for an additional turn."))return "event.resigned-to-his-fate";
  if(card.id==="owner:354" && card.name==="Destiny Fulfilled" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("For the rest of the turn, all your ambassador's abilities increase by +1 for each Destiny Mark he has.  For an additional 5 influence, all your other characters gain +1 to each of their abilities for each Destiny Mark they have.  For an additional 5 influence (11 total), this card becomes a permanent enhancement for your ambassador (with the bonus fixed at play)."))return "event.destiny-fulfilled";
  if(card.id==="owner:229" && card.name==="Charting the Course" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("If you have no agenda in play (hidden or not), rotate your ambassador.  Select any agenda from your deck and put it into play, then shuffle your deck.  Your agenda becomes a Major Agenda for as long as it remains in play."))return "event.charting-the-course";
  if(card.id==="owner:1704" && card.name==="Working Together" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You may not play this event if any of your tension levels toward another race is higher than its starting level. For each race being played with whom your tension toward them is lower than its starting level, you may return to your supporting row a fleet in your discard pile which you could sponsor."))return "event.working-together";
  if(card.id==="owner:1478" && card.name==="The Circle is Joined" && card.printedCost===13 && normalizeText(card.rulesText)===normalizeText("All agendas currently in play permanently become Unique (no additional copies may be played for the rest of this game). If more than one copy of the same agenda is currently in play, they may remain in play even though both are Unique, but both still retain the \"Unique\" designation. The cost to play this event is reduced by 2 for each Techno-Mage you control."))return "event.circle-is-joined";
  if(card.id==="owner:418" && card.name==="Duel to the Death" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a War Conflict you initiated. At resolution, only count support and opposition from participants if they are controlled by you or by the target of the conflict. If the conflict is successful and there is no opposition at resolution from participant fleets, treat the conflict as if it was uncontested. If the conflict is successful by 10 or more, you may apply 3 influence to return this card to your hand."))return "event.duel-to-the-death";
  if(card.id==="owner:198" && card.name==="Captain Sheridan" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You begin the game with one additional card in your starting hand. You must still conform to all other starting hand restrictions. John Sheridan is considered to have replaced Jeffrey Sinclair. You may apply 10 influence to replace Captain Sheridan with John Sheridan, transferring all attached cards and marks."))return "character.captain-sheridan-opening";
  if(card.id==="owner:535" && card.name==="For the Good of All" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("For each of your characters or fleets that is neutralized this turn, and for each Destiny Mark you have, you gain +2 influence to use on the next turn only.  This influence does not count toward power."))return "event.for-good-of-all";
  if(card.id==="owner:800" && card.name==="Liberating Resources" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a player who gained permanent influence this turn from an event or agenda.  Apply 5 times the amount of influence gained.  You gain that same amount of influence.  Your target loses the gained influence."))return "event.liberating-resources";
  if(card.id==="owner:658" && card.name==="How to Succeed in Business" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Discard a number of cards from your hand equal to the printed cost of a Corporate character in your hand to sponsor that character for free directly to your Inner Circle."))return "event.business-success";
  if(card.id==="owner:682" && card.name==="Important Visitor" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Sponsor a limited character loyal to your race for free. This character cannot attack. Discard the character at the end of the turn. Any player may sponsor a copy of that character at 3 less cost next turn."))return "event.important-visitor";
  if(card.id==="owner:760" && card.name==="Knowledge of the Soul" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate a Soul Hunter you control.  Target a character in another player's discard pile who is not currently in play.  The character becomes your supporting character for the rest of the turn, and is then discarded (to the same discard pile)."))return "event.knowledge-soul";
  if(card.id==="owner:345" && card.name==="Delenn" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Once per game, you may rotate Delenn to search your deck and take Delenn Transformed, Triluminary, and Chrysalis into your hand. The Chrysalis Event does not require Vorlon Marks and does not increase Minbari unrest when played."))return "character.delenn-transformer";
  if(card.id==="owner:347" && card.name==="Delenn Transformed" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("You may sponsor character from other races at -2 cost.  The Chrysalis event is required to bring Delenn Transformed into play."))return "character.delenn-transformed";
  if(card.id==="owner:234" && card.name==="Chrysalis" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Requires 2 Vorlon Marks and the Triluminary.  Rotate Delenn. Replace Delenn with Delenn transformed from your hand, and transfer her aftermaths and enhancements.  Your unrest increases by 2.  Neutralize Delenn transformed."))return "event.chrysalis";
  if(card.id==="owner:565" && card.name==="G'Kar" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You begin the game with one additional card in your starting hand. You must still conform to all other starting hand restrictions. To replace G'Kar, you must discard 4 cards from your hand (in addition to any other costs.)"))return "character.gkar-four-cards";
  if(card.id==="owner:84" && card.name==="Apriori Flentak & Nix" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique. If you have at least 10 influence, you may play this character directly from your hand immediately after winning an Explorer conflict (as if he was an aftermath). This character has +1 damage resistance for each Marata Fleet you control."))return "character.apriori-flentak-nix";
  if(card.id==="owner:630" && card.name==="Hello, Old Friend" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Babylon 4 Conflict. Each player may only initiate this conflict once per game. If successful, search your deck and take one character of your choice into your hand. (Shuffle your deck afterwards.) You may sponsor the character you retrieved at half cost during the next turn. If successful, this card becomes a Won Aftermath targeting your faction."))return "conflict.hello-old-friend";
  if(card.id==="owner:676" && card.name==="Illegal Raid" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("You may support this conflict with one fleet, using Military; if you do not do so, this conflict fails. If successful, search your deck for Natchok Var or a character loyal to a race other than your own and take it into your hand, and gain +1 influence unless the ISA exists and you are not a member."))return "conflict.illegal-raid";
  if(card.id==="owner:1574" && card.name==="Ulterior Motives" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("You must purge a non-Doom Mark from a Techno-mage character to initiate this conflict. Target a non-Drakh player. If successful, choose one of the following: draw 4 cards, the target loses 1 influence, or the target must shuffle his non-Major Agenda into his deck."))return "conflict.ulterior-motives";
  if(card.id==="owner:1102" && card.name==="Planet-wide Unrest" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a location.  If the location is loyal to a race other than your own, apply opposition to this conflict equal to your tension toward that race.  If successful, rotate the target location.  For each 5 by which this conflict succeeds, the location cannot ready for one turn.  Remove any tokens from the location which are not damage or severe damage tokens."))return "conflict.planet-wide-unrest";
  if(card.id==="owner:592" && card.name==="Good Press" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("If successful, on the next turn the cost for any other faction to sponsor cards of your race increases by an amount equal to the amount by which this conflict succeeds, and you may sponsor one card loyal to your race at a discount equal to that same amount."))return "conflict.good-press";
  if(card.id==="owner:48" && card.name==="Agitation" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("You may participate in this conflict using Intrigue. Target 2 races.  If successful, raise the mutual tensions between the target races by 1, plus an additional 1 for every 10 by which this conflict succeeds.  If this conflict would increase either tension above 5, the races enter a state of war. If the races' mutual tensions are at 5 after this conflict succeeds, cancel all non-war states between them."))return "conflict.agitation";
  if(card.id==="owner:357" && card.name==="Destroy the Opposition" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Characters of your race double their Diplomacy while participating in this conflict.  If support exceeds opposition by at least your unrest times 5, reduce reduce your unrest to 1. Otherwise your unrest rises to 5. Other players may sponsor characters of your race at -1 influence cost for the rest of the game."))return "conflict.destroy-the-opposition";
  if(card.id==="owner:462" && card.name==="Euphrates Treaty" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique.  Target the Narn or the Centauri. Narn - Centauri tension drops by 1. Narn and Centauri characters gain +2 Diplomacy while participating in this conflict. If successful, the target race gains +1 influence and gains +1 additional influence for each 10 strength by which the conflict succeeded. If it fails, the other race gains both these benefits."))return "conflict.euphrates-treaty";
  if(card.id==="owner:1139" && card.name==="Proof of Genocide" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique. Intrigue may be used in this conflict. Target a race. If successful, all races' tensions toward the target race increase by 2.  If this would increase a race's tension above 5, then the target race declares war on that race. If successful, cancel all non-war states with the target race, and all neutralized characters loyal to the target race take 3 extra severe damage."))return "conflict.proof-of-genocide";
  if(card.id==="owner:1547" && card.name==="Tomorrow's Children" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Characters and fleets which participate in this conflict using an ability other than Diplomacy are immediately neutralized after resolution of this conflict.  If successful, reduce all your mutual tension levels and your unrest by 1. If, after this effect, all your mutual tension levels and your unrest are 1, gain +1 influence."))return "conflict.tomorrows-children";
  if(card.id==="owner:205" && card.name==="Carve Up the Galaxy" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("If successful, gain +1 influence, then choose another player to gain +1 influence. (You do not have to specify which player will gain influence until this conflict resolves.) No additional influence may be gained from this conflict by any means (e.g. aftermaths, homeworlds, contingencies, etc.)."))return "conflict.carve-up-the-galaxy";
  if(card.id==="owner:395" && card.name==="Don't You Trust Me?" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Designate another player as your partner in this conflict. If successful, your partner must choose either that you and he each gain +1 influence, or that you lose 1 influence. No additional influence may be gained from this conflict by any means (e.g., Aftermaths, Locations, Contingencies, etc.)."))return "conflict.dont-you-trust-me";
  if(card.id==="owner:1069" && card.name==="Partnership for Peace" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target another player, and designate a third player as your partner in this conflict. If successful, the target loses 1 influence, and you and your partner may each apply an additional amount of influence next turn equal to half of each other's influence rating as of the end of this turn."))return "conflict.partnership-for-peace";
  if(card.id==="owner:341" && card.name==="Delay the War" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("All abilities may be used in this conflict. Aftermaths restricted by ability cannot be played on this conflict.  If successful, Shadow and Vorlon Influence cannot increase by more than 1 each during the next turn. This effect lasts an additional turn for each 5 strength by which this conflict succeeds."))return "conflict.delay-the-war";
  if(card.id==="owner:507" && card.name==="Final Destiny" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any ability may be used in this conflict, but each participant provides a maximum of 5 support or opposition at resolution. If successful, you may give your ambassador a Destiny Mark and a Vorlon Mark; or give one of your participant characters a Vorlon Mark and return this conflict to your hand."))return "conflict.final-destiny";
  if(card.id==="owner:645" && card.name==="Hole In Your Mind" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target any character and designate their Diplomacy, Intrigue, or Leadership. Any character may use the designated ability to oppose this conflict. If you win by 5 or more, this conflict becomes an aftermath that reduces the target's designated ability to 1."))return "conflict.hole-in-your-mind";
  if(card.id==="owner:1079" && card.name==="Penultimate Revenge" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a non-ambassador Limited character. You and the target's controller each choose one ability which may be used in this conflict. If successful, this card becomes an aftermath on the target that will remove him from the game if he becomes neutralized."))return "conflict.penultimate-revenge";
  if(card.id==="owner:1155" && card.name==="Psi Suppressors" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a character with Psi. If you win by an amount greater than the target's printed Psi, this card becomes an aftermath on the target. If the target participates in a conflict you initiate, you may discard this aftermath to reduce the target's Psi to 1 for the rest of the turn."))return "conflict.psi-suppressors";
  if(card.id==="owner:1466" && card.name==="Temptations" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a supporting character. If you succeed by 5 or more, conflict becomes a character enhancement on the target. The target's owner must apply the character's influence cost each turn during the draw round or discard him.  Discard this card if the character is promoted to an Inner Circle character."))return "conflict.temptations";
  if(card.id==="owner:1523" && card.name==="They're Killing Us!" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Babylon 4 Conflict. If successful, this card becomes a Won Aftermath targeting your faction. You may discard this aftermath to sponsor one character or fleet that requires the Shadow War to be in effect. You must meet and pay all other requirements to sponsor that card."))return "conflict.theyre-killing-us";

  if(card.id==="owner:787" && card.name==="Led Astray No More" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target the agenda that was the source of the conflict.  No conflict can be initiated from that agenda next turn.  This effect lasts for an additional turn for each 5 by which the conflict failed.  Discard this aftermath when its effect expires."))return "aftermath.led-astray-no-more";
  if(card.id==="owner:300" && card.name==="Cultural Connections" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Play on your ambassador after a successful conflict where you and another race both supported the conflict and the other race gained influence.  Your ambassador may now sponsor characters of the other race at -2 influence cost."))return "aftermath.cultural-connections";
  if(card.id==="owner:485" && card.name==="Extreme Sanction" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Your ambassador gains a Doom Mark.  Target a supporting character of another faction.  If successful, apply influence equal to the target character's cost.  Remove the character from play.  (If limited, no copy of that character can reenter play.)"))return "conflict.extreme-sanction";
  if(card.id==="owner:553" && card.name==="Friendless & Forgotten" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target an agenda with a race requirement. All factions except the conflict initiator must have opposed the conflict. The target agenda is blanked, and may not be discarded or replaced by another copy of the same agenda."))return "aftermath.friendless-forgotten";
  if(card.id==="owner:1616" && card.name==="Valen's War" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Unique. If this is at least the sixth Babylon 4 conflict you have won, target your faction. You may discard this aftermath during the Resolution Round and target either the Vorlons or the Shadows; the target loses half of its influence and you gain +2 influence."))return "aftermath.valens-war";

  if(card.id==="owner:1186" && card.name==="Racial Cooperation" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Target your faction. All players of your race may apply influence to aid any other player of your race. For each 2 influence so applied, the selected player may apply 1 extra influence during the turn."))return "enhancement.racial-cooperation";
  if(card.id==="owner:1200" && card.name==="Ranger Strike Team" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("While you control this group, you may rotate any of your fleets to increase Babylon 5's influence for the rest of the turn by +1 per 5 Military of the fleet.  This bonus cannot contribute to raising Babylon 5's influence above 19 unless the Shadow War has begun."))return "group.ranger-strike-team";
  if(card.id==="owner:1201" && card.name==="Ranger Training" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Target one of your non-Homeworld locations. Apply 10 influence and target a ready non-Ranger character you control with no Shadow Marks. Rotate the character. The character gains a Vorlon Mark and \"Ranger.\" is added to his effect text."))return "enhancement.ranger-training";
  if(card.id==="owner:1584" && card.name==="Underground Resistance" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Target a location which is not loyal to the same race as the faction that controls it.  During resolution, apply opposition to any Intrigue conflicts initiated by that faction equal to 1/5 of the location's normal Military. Discard this enhancement if the location is ever controlled by a faction of the same race as the location."))return "enhancement.underground-resistance";
  if(card.id==="owner:1717" && card.name==="You Have a Destiny" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("As an action, you may rotate this enhancement, purge a Destiny Mark or Conspiracy Mark from any character you control, and target a character or fleet that is supporting a conflict targeting you. The target applies no support during resolution of that conflict."))return "enhancement.you-have-a-destiny";

  if(card.id==="owner:190" && card.name==="Calling the Shots" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("If the target faction has the highest initiative, the player may choose to act first during the action round instead of being the last to act."))return "enhancement.calling-the-shots";
  if(card.id==="owner:283" && card.name==="Corporations Go On" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Target your faction. You cannot play Defense in Depth. Discard this card if Defense in Depth is your agenda. If you control more locations than any other player, no conflicts may target your faction or your race, although cards you control may still be targeted by conflicts."))return "enhancement.corporations-go-on";
  if(card.id==="owner:687" && card.name==="Incentives" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Contingencies may not be played on this card. You may discard this enhancement when an opposable conflict you initiated resolves and target another player who provided support for that conflict. The target gains +1 influence."))return "enhancement.incentives";
  if(card.id==="owner:1083" && card.name==="Personal Crusade" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Target a ready non-ambassador Inner Circle character who was sponsored. If the target is neutralized, return the target and this card to their owners' hands. If the target's controller wins a conflict, he may discard this enhancement from the target."))return "enhancement.personal-crusade";
  if(card.id==="owner:1140" && card.name==="Propaganda" && card.printedCost===2 && normalizeText(card.rulesText)===normalizeText("Target your faction.  Select a race with whom you are at war.  Each time a fleet of your race attacks and neutralizes a fleet of the selected race, draw one card.  Discard this enhancement if the war ends."))return "enhancement.propaganda";

  if(card.id==="owner:142" && card.name==="Black Rose Killer" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target one of your participant characters.  When you win a subsequent conflict, you may immediately discard this card from play to inflict 5 points of damage on a target of your choice who participated in that conflict."))return "aftermath.black-rose-killer";
  if(card.id==="owner:788" && card.name==="Left Vulnerable" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Each turn, all players may apply influence to lower 1 of the target ambassador's abilities.  For every 3 influence a player applies, 1 ability of his choice is reduced by 1 until the end of the turn (minimum 0)."))return "aftermath.left-vulnerable";
  if(card.id==="owner:1215" && card.name==="Red Tape" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target player cannot draw any cards during the draw round this turn. You may return this card to your hand by applying 3 influence, rotating a Senator, or rotating a character with a Diplomacy of 7 or higher; otherwise discard it after play."))return "aftermath.red-tape";
  if(card.id==="owner:1274" && card.name==="Sanctuary" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Play after a war conflict which targeted your faction.  Target your ambassador.  Place a number of sanctuary tokens on your ambassador equal to Babylon 5's influence.  Each point of damage your ambassador suffers removes one sanctuary token instead of damaging your ambassador.  Discard this aftermath once all tokens are removed."))return "aftermath.sanctuary";
  if(card.id==="owner:1575" && card.name==="Unauthorized Scan" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a participant in a conflict other than a Psi Conflict. The target must have participated using Psi or using an ability that received a bonus based on his Psi. The character suffers damage equal to the number of Strife Marks in your faction.  (Discard this aftermath after play.)"))return "aftermath.unauthorized-scan";

  if(card.id==="owner:268" && card.name==="Consolidated Position" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Only members of your race may participate in this conflict.  If the conflict is uncontested and support exceeds at least your unrest times 5, this card becomes an aftermath targeting your ambassador.  While in effect, no other player may play aftermath cards targeting your ambassador."))return "conflict.consolidated-position";
  if(card.id==="owner:495" && card.name==="Far Reaching Schemes" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("You must control three or more Techno-mage characters to initiate this conflict. Only Techno-mages may support this conflict. If successful, this card becomes a Faction Enhancement targeting you with the following text: As an action, discard this enhancement and target a player. That player must discard half the cards in his hand (round up)."))return "conflict.far-reaching-schemes";
  if(card.id==="owner:1082" && card.name==="Perpetual Conflict" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Requires 2 Shadow Marks to initiate.  If successful, this conflict becomes a faction enhancement for you.  While at war, this enhancement allows you to initiate an additional war conflict on any turn you initiate a conflict from a conflict card."))return "conflict.perpetual-conflict";
  if(card.id==="owner:1213" && card.name==="Record Returns" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Limited. You must rotate a Corporate Character to initiate this conflict. Cannot be initiated if any player is targeted by Record Returns. Only Corporate Characters may support this conflict. If successful, this card becomes a Faction Enhancement targeting you with the following text: Each turn you may apply additional influence equal to half your influence rating (round up) as of the beginning of the turn."))return "conflict.record-returns";
  if(card.id==="owner:1222" && card.name==="Reign of Terror" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("If successful, draw 2 cards and this card becomes an Aftermath targeting your faction with the following text: You cannot be the target of Expelled; discard it if you are already targeted by it. Any player may initiate a Military Conflict targeting this Aftermath which, if successful, discards it."))return "conflict.reign-of-terror";
  if(card.id==="owner:317" && card.name==="Death of Kosh" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Your ambassador must have 5 of the same type of mark for you to initiate this conflict.  Psi may be used in this conflict.  Target Kosh Naranek, Ambassador Kosh, or any other Vorlon character.  Vorlon influence is applied as automatic opposition to this conflict.  Purge all your Vorlon Marks.  If successful, remove the target card from the game."))return "conflict.death-of-kosh";
  if(card.id==="owner:393" && card.name==="Dogfight" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Babylon 4 Conflict. All participant fleets with a printed Military of 4 or less gain a Strife Mark while participating in this conflict. If successful, choose either the Vorlons, Shadows, or Babylon 5 to lose 2 influence. Also, if successful, this card becomes a Won Aftermath targeting your faction."))return "conflict.dogfight";
  if(card.id==="owner:1314" && card.name==="Seeing Shadows" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a faction with Shadow Marks. Psi may be used in this conflict. If successful, Shadow influence is reduced by 1, and for every 5 points by which this conflict succeeded you may purge one Shadow Mark from a character of your choice in the target faction."))return "conflict.seeing-shadows";
  if(card.id==="owner:1321" && card.name==="Serendipity" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a non-ambassador character in another faction. If successful, draw 2 cards, and the target is neutralized and receives additional severe damage equal to his controller's Unrest. Also, if successful, you may remove from the game an undamaged Inner Circle character you control to gain +1 influence."))return "conflict.serendipity";
  if(card.id==="owner:1561" && card.name==="Trial By Fire" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a non-Drakh, non-Major Agenda controlled by another player. That player's ambassador may participate in this conflict using any ability. If successful, you may take one agenda in your discard pile and place it in your hand. If successful by 10 or more, shuffle the target into its controller's deck."))return "conflict.trial-by-fire";
  if(card.id==="owner:222" && card.name==="Challenge Psi Corps" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("While this is your agenda, immediately discard any Psi Corps cards you control. Your cost to sponsor and promote teeps is reduced by 2. Every teep you control gains 1 point of damage resistance for each teep in your Inner Circle. This damage resistance is usable only when attacking or being attacked by teeps. Count each 10 Psi you have from ready characters you control as +1 power."))return "agenda.challenge-psi-corps";
  if(card.id==="owner:616" && card.name==="Hand of Valen" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You may sponsor and promote Ranger characters at 2 less cost. Ranger groups you control cannot be discarded. All Ranger characters you control with a printed 0 Leadership gain a printed Leadership of 1. Ranger characters you control gain +1 to each of their non-zero abilities."))return "agenda.hand-of-valen";
  if(card.id==="owner:891" && card.name==="Media Mogul" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You may sponsor and promote media characters and groups at 2 less cost. Your Media groups cannot be discarded. Your faction is immune to the effects of Suppress the Media. Your Media characters gain +1 to all non-zero abilities. Count each 2 ready Media characters in your Inner Circle as 1 power."))return "agenda.media-mogul";
  if(card.id==="owner:536" && card.name==="Force Majeure" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You must have at least 20 power to sponsor this agenda.  If the sum of your fleet's Military is at least double and at least 20 more than the combined fleet Military of all other factions, and you win a war conflict initiated while this agenda is in play, you score a Major Victory that turn.  Your Expeditionary Fleet may support or oppose Diplomacy conflicts."))return "agenda.force-majeure";
  if(card.id==="owner:531" && card.name==="Foment Discord" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("At resolution, apply opposition to all conflicts equal to all conflicts equal to the initator's unrest times 5. This effect is not cumulative with other copies of Foment Discord. Each time a conflict initiated by another player fails, place a Discord Token on this card. Discard 5 Discord Tokens from this card to reduce any player's power by 1 or increase his Unrest by 1. If your Unrest is 1, you have at least 15 power, and all other players have an Unrest of 5, you score a Major Victory this turn."))return "agenda.foment-discord";
  if(card.id==="owner:185" && card.name==="Byron" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Byron cannot become a Psi Corps character. No faction with a Psi Cop can sponsor Byron, and Byron's faction cannot sponsor Psi Cops. While supporting a conflict, other characters supporting the same conflict suffer half damage when attacked. While opposing a conflict, other characters opposing the same conflict suffer half damage when attacked."))return "character.byron";
  if(card.id==="owner:497" && card.name==="Fast Learner" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Each time the target character participates in a conflict and is not neutralized that turn, he gains +1 to the printed ability he used in the conflict, to a maximum of 5."))return "enhancement.fast-learner";
  if(card.id==="owner:540" && card.name==="Forced Commitment" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Target yourself.  Any war conflict initiated against you must be supported by at least two fleets or the initiator automatically loses the conflict.  Apply 5 influence during the draw round, or discard this enhancement."))return "enhancement.forced-commitment";
  if(card.id==="owner:1645" && card.name==="Vorlon" && card.printedCost===15 && normalizeText(card.rulesText)===normalizeText("Multiple. Requires 5 Vorlon Marks to sponsor. Any player with 8 Vorlon Marks may sponsor this character at normal cost. May use half his Psi as Diplomacy, Intrigue, or Military. Cannot be blanked. Each Ready Round, remove 2 points of damage or severe damage from this character. Cannot participate in a conflict unless it requires Shadow or Vorlon Marks."))return "character.vorlon";
  if(card.id==="owner:1639" && card.name==="Vorlon Renegade" && card.printedCost===15 && normalizeText(card.rulesText)===normalizeText("Requires 10 Vorlon Marks to sponsor. For each Vorlon Mark in your faction, reduce your cost to promote this character by 1. Cannot be targeted by enhancements. May use half his Psi as Diplomacy, Intrigue, or Military. Each Ready Round, remove 2 points of damage or severe damage from this character. Cannot support a conflict unless it requires Vorlon Marks. Cannot oppose a conflict unless it requires Shadow Marks."))return "character.vorlon-renegade";
  if(card.id==="owner:697" && card.name==="Information Overload" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("The player with the largest hand size at the beginning of each turn's Draw round must discard all cards he draws during that Draw round."))return "enhancement.information-overload";
  if(card.id==="owner:699" && card.name==="Insurrection" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Any time a faction's unrest level should increase above 5, that faction loses 1 influence. Double this penalty if the unrest increase occurs during that faction's action."))return "enhancement.insurrection";
  if(card.id==="owner:721" && card.name==="Isolationism" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Target your faction.  When players not of your race sponsor characters of your race, the cost for the character increases by an amount equal to your tension toward their race.  Apply influence equal to your lowest tension during the draw round, or discard this enhancement."))return "enhancement.isolationism";
  if(card.id==="owner:1024" && card.name==="Nowhere to Hide" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Limited. Your ambassador gains +2 to all his abilities and a Destiny Mark. Whenever a player's tension toward another race increases or attempts to increase because of a card he plays or controls, he must discard a card from his hand if possible."))return "enhancement.nowhere-to-hide";
  if(card.id==="owner:1115" && card.name==="Power Block" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Target your faction. Your Homeworld must be in play, but controlled by another player of your race. Discard Power Block if this is no longer true. Whenever you gain influence from a conflict, rotate this enhancement to gain +1 additional influence."))return "enhancement.power-block";

  if(card.id==="owner:586" && card.name==="Gerontocracy" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("You must apply influence equal to the number of Hyach cards in play to sponsor this Enhancement. Rotate this card to place a number of Wisdom Tokens on it equal to the number of Hyach characters in play. As an action, remove 5 Wisdom tokens and target a Hyach character to give the target +1 Diplomacy, Intrigue, or Leadership (permanently)."))return "enhancement.gerontocracy";
  if(card.id==="owner:759" && card.name==="Knowledge of Shadows" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Requires 1 Shadow Mark to play.  Go through your deck and select 1 event card of your choice which directly modifies Military or Leadership.  Show it to your opponent, then put it in your hand.  Shuffle your deck."))return "event.knowledge-of-shadows";
  if(card.id==="owner:1063" && card.name==="Pak'ma'ra's Hump" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Target a Pak'ma'ra Character with no printed ability above 5. Rotate this enhancement to give the target +1 Diplomacy, Intrigue, and Leadership while this card remains rotated.  Or rotate this enhancement to allow the target, later this turn, to apply 1 influence less than usual when sponsoring a card."))return "enhancement.pakmaras-hump";
  if(card.id==="owner:1091" && card.name==="Pestilence, Famine, Death" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Go through your deck and take into your hand the first card you find with \"Wife of Londo\" in its game text. Or target a Wife of Londo; the target gains +1 to each of her non-zero abilities for each Destiny Mark attached to any version of Londo Mollari in play (for the rest of this turn)."))return "event.pestilence-famine-death";
  if(card.id==="owner:1711" && card.name==="Yellow Journalism" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("As an action, rotate this enhancement and target a Media character to allow that character to participate in one conflict this turn using Diplomacy, no matter which ability would normally be appropriate. As an action, rotate a Media character you control to restore 1 point of spent influence."))return "enhancement.yellow-journalism";
  if(card.id==="owner:66" && card.name==="Alwyn" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Immediately demote Alwyn if your Unrest is higher than 1. As an action, rotate Alwyn to apply damage to a fleet equal to any of Alwyn's abilities; Alwyn takes damage in return equal to the fleet's Military."))return "character.alwyn";
  if(card.id==="owner:744" && card.name==="Justin" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Requires 8 Shadow Marks to sponsor.  Lost Aftermaths cannot be played on conflicts you initiated.  Rotate Justin and target any character you control.  Apply 5 influence per Shadow Mark on that character.  The target character gains a number of Shadow Marks equal to his current number of Shadow marks."))return "character.justin";
  if(card.id==="owner:880" && card.name==="Master of Darkness" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Multiple. Each player may only control one Master of Darkness. Rotate this character and target a non-Drakh character with a Shadow mark to transfer a Shadow Mark from the target to Master of Darkness. You may not use this ability if it would remove the last Shadow Mark from that faction."))return "character.master-darkness";
  if(card.id==="owner:1026" && card.name==="Nug/Ulg" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Rotate to search your deck and take into your hand the first card you find with \"Babylon 4\" in its effect text. Each time you win a Babylon 4 conflict, you may give a Destiny Mark to a participant Inner Circle character you control who does not have any Destiny marks."))return "character.nug-ulg";
  if(card.id==="owner:1416" && card.name==="Suarez Cil'tlakh" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("While in the Inner Circle, rotate Suarez Cil'tlakh and target a group. Rotate the group (for no effect). The group's effect text is considered blank while it remains rotated. The group's controller must apply 3 influence during the ready round to ready the group, or it remains rotated."))return "character.suarez";
  if(card.id==="owner:191" && card.name==="Campaign for Support" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any player may be supported in this conflict.  Whichever player generates the highest total gains an influence bonus on his next turn equal to the amount by which he exceeded the next highest total. This influence may only be applied to sponsor a new character, and it does not count towards power."))return "conflict.campaign-support";
  if(card.id==="owner:541" && card.name==="Forced Down" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any player may be supported in this conflict. Whichever player has the single most support gains +1 influence and must, if possible, neutralize one supporting (row) character (of his choice) controlled by the player with the least support (or one controlled by each player with the least support if there is a tie)."))return "conflict.forced-down";
  if(card.id==="owner:961" && card.name==="Na'Ka'Leen Feeder" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any player may be supported in this conflict.  Whichever player generates the lowest total must return one supporting character to his hand, or demote an Inner Circle character. If there is a tie for the lowest total, all tied players must do so."))return "conflict.feeder";
  if(card.id==="owner:1471" && card.name==="Terrorist Bombings" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any player may be supported in this conflict.  The ambassadors belonging to the players with the two lowest generated totals take damage equal to the difference between their individual total and the highest individual total.  If there is a tie for second lowest total, all tied players' ambassadors also take damage."))return "conflict.terrorist-bombings";
  if(card.id==="owner:1683" && card.name==="Wheel of Fire" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any ability may be used in this conflict. Any faction may be supported in this conflict. At resolution, for each participant character who supported this conflict, add his current abilities he did not use in this conflict to the support from the ability he did use. The player with the highest total may neutralize one location in play of his choice, including Z'ha'dum Awakened or Vorlon Space."))return "conflict.wheel-fire";
  if(card.id==="owner:89" && card.name==="Arrest Dissidents" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Fleets of your race apply double Military during resolution. For each 20 by which this conflict succeeds, discard one supporting character of your race (controlled by any faction)."))return "conflict.arrest-dissidents";
  if(card.id==="owner:257" && card.name==="Complete Support" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Each character of your race gains +1 Diplomacy while this conflict is being resolved.  If this conflict succeeds by at least five times your unrest, alter one of your tensions to any level you desire."))return "conflict.complete-support";
  if(card.id==="owner:617" && card.name==="Handy Dandy Micro Helper" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique. Diplomacy and Intrigue may be used in this conflict. Any player may be supported in this conflict. The player with the most support may apply additional influence next turn equal to his influence rating at the end of this turn."))return "conflict.micro-helper";
  if(card.id==="owner:858" && card.name==="Make Them Angry" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target one race (in play). If successful, you may increase the unrest of any number of factions of the target race by 1 each. If successful, you may also increase the race's tension(s) toward any number of other race(s) you choose by 1 each."))return "conflict.make-angry";
  if(card.id==="owner:1405" && card.name==="Stop Hostilities" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target two players at war.  If this conflict succeeds, hold a Babylon 5 vote.  If the vote passes, and if each player's influence is lower than Babylon 5's, the war ends.  If the conflict succeeds by 10 or more, the players' tensions toward each other drop by 1."))return "conflict.stop-hostilities";
  if(card.id==="owner:25" && card.name==="Above it All" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Apply any amount of influence, and for each influence you apply target one of your characters who is supporting you in a conflict in which any player may be supported. At resolution of that conflict, each of those characters applies +3 additional support."))return "event.above-it-all";
  if(card.id==="owner:130" && card.name==="Between You & The Abyss" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Apply 2 influence for each Nightwatch and Psi Corps character in your faction. All Nightwatch and Psi Corps characters in your faction gain +1 to their highest ability for each Nightwatch character in your Inner Circle while participating in a conflict. (This effect expires at the end of the turn.)"))return "event.between-you-and-the-abyss";
  if(card.id==="owner:1268" && card.name==="Sacrifice Play" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Target a participant limited non-ambassador character leading a fleet. Double the target's Leadership for the rest of the turn. After the conflict resolves, neutralize the character, and the character suffers severe damage equal to his printed Leadership."))return "event.sacrifice-play";
  if(card.id==="owner:1541" && card.name==="To Fight Legends" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target one of your characters. Purge a Destiny Mark from that character.  Double the character's Leadership while a fleet he is leading is attacking or being attacked by Shadow or Vorlon fleets this turn."))return "event.to-fight-legends";
  if(card.id==="owner:1612" && card.name==="VIP Involvement" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Target an opposable conflict with no participation restrictions in which there are 3 or more characters supporting the conflict who are Grey Council Members, Senators, Generals, Lords, Ministers, Kha'Ri characters, and/or Species Ambassadors. Each unneutralized character supporting the conflict that has any of these titles applies +5 support during resolution."))return "event.vip-involvement";
  if(card.id==="owner:510" && card.printedCost===null && card.name==="Fireball" && normalizeText(card.rulesText)===normalizeText("Target a character controlled by another player. Apply any amount of influence when you play this event, up to the number of Techno-mage characters and/or fleets in your faction. Inflict one point of damage to the target for each point of influence you applied."))return "event.fireball";
  if(card.id==="owner:742" && card.printedCost===1 && card.name==="Junk Food" && normalizeText(card.rulesText)===normalizeText("Target a character. The effects of this event depend on the character's race or species: Human: Gain +3 to highest ability (abilities, if tied) until end of turn. Pak'ma'ra: Take 2 points of damage. Non-Aligned except Pak'ma'ra, and all other races: Take 1 point of damage.."))return "event.junk-food";
  if(card.id==="owner:753" && card.printedCost===null && card.name==="Kill Them All" && normalizeText(card.rulesText)===normalizeText("Target a fleet that is participating in a War Conflict you initiated or in a conflict targeting you, and choose one of your fleets that is not being led by your ambassador. Apply damage to the target equal to twice the current Military of your chosen fleet, then discard your chosen fleet and all of its leaders."))return "event.kill-them-all";
  if(card.id==="owner:1443" && card.printedCost===5 && card.name==="Tactical Nuke" && normalizeText(card.rulesText)===normalizeText("Cannot be played by a Minbari player. Your ambassador must be leading a fleet that is participating in a conflict. Target another player's fleet participating in that same conflict. Apply damage equal to your ambassador's Leadership plus 3 to the target."))return "event.tactical-nuke";
  if(card.id==="owner:1477" && card.printedCost===5 && card.name==="The Chosen Ones" && normalizeText(card.rulesText)===normalizeText("Narn players cannot play this event. Neutralize a non-ambassador teep you control who is loyal to your race and target a non-ambassador teep, not loyal to your race, who has a lower printed Psi than your teep. Remove the target from the game if he is Neutral, or discard him otherwise."))return "event.chosen-ones";

  if(card.id==="owner:447" && card.printedCost===0 && card.name==="Emperor Mollari" && normalizeText(card.rulesText)===normalizeText("Cannot be blanked. Must replace your Prime Minister Mollari, transferring any attached cards and marks you choose. Rotate to gain +1 power. You cannot score a Standard Victory."))return "character.emperor-mollari";
  if(card.id==="owner:448" && card.printedCost===0 && card.name==="Emperor Mollari II" && normalizeText(card.rulesText)===normalizeText("Must replace Prime Minister Mollari, transferring all attached cards and marks. Emperor Mollari II may sponsor and promote Ministers for free. Whenever you would score a Standard Victory, you score a Major Victory instead."))return "character.emperor-mollari-ii";
  if(card.id==="owner:449" && card.printedCost===0 && card.name==="Emperor Mollari II" && normalizeText(card.rulesText)===normalizeText("Must replace Prime Minister Mollari, transferring all attached cards and marks. Emperor Mollari II may sponsor and promote Ministers for free. Whenever you would score a Standard Victory, you score a Major Victory instead."))return "character.emperor-mollari-ii";
  if(card.id==="owner:60" && card.name==="All or Nothing" && normalizeText(card.rulesText)===normalizeText("Target a Military Conflict you initiated. All of your characters gain +2 Leadership while participating in the conflict. If you lose the conflict, neutralize all of your participant fleets."))return "event.all-or-nothing";
  if(card.id==="owner:756" && card.name==="Know Your Enemy" && normalizeText(card.rulesText)===normalizeText("Target a Military conflict. All of your fleets participating in the conflict gain +2 Military while fleets of fewer than three races are participating in the conflict."))return "event.know-your-enemy";
  if(card.id==="owner:797" && card.name==="Level the Playing Field" && normalizeText(card.rulesText)===normalizeText("Target character or fleet may apply its highest ability to support or oppose one conflict of your choice (no matter which ability would normally be appropriate)."))return "event.level-the-playing-field";
  if(card.id==="owner:1017" && card.name==="Not Our Concern" && normalizeText(card.rulesText)===normalizeText("Target a faction with unrest of 3 or more. For the rest of the turn, that faction's characters and fleets may only participate in conflicts initiated by that faction and conflicts that target that faction (or cards in that faction)."))return "event.not-our-concern";
  if(card.id==="owner:1020" && card.name==="Not in Vain" && normalizeText(card.rulesText)===normalizeText("Target a character who was neutralized after supporting or opposing a conflict this turn.  Apply the character's full ability during resolution, as if he had not been damaged or neutralized."))return "event.not-in-vain";
  if(card.id==="owner:956" && card.name==="My Hands Are Tied" && normalizeText(card.rulesText)===normalizeText("If the target player initiated any conflicts this turn, then his characters and fleets may only participate further in: those conflicts, conflicts that target his faction, and conflicts that target a card in his faction. (This restriction lasts until the end of the turn.)"))return "event.my-hands-are-tied";
  if(card.id==="owner:1045" && card.name==="Order Maintained" && normalizeText(card.rulesText)===normalizeText("Requires 3 Vorlon Marks to initiate. If successful, only Vorlon and Shadow fleets can participate in Military conflicts next turn.  The Vorlons gain +1 influence for each 10 by which this conflict succeeds."))return "conflict.order-maintained";
  if(card.id==="owner:1131" && card.name==="Prey on the Weak" && normalizeText(card.rulesText)===normalizeText("Any player may be supported in this conflict.  Whichever player (or players, if tied) generates the most support gains +1 Influence.  The player (or players, if tied) who generates the least support loses 1 influence."))return "conflict.prey-on-the-weak";
  if(card.id==="owner:1167" && card.name==="Pull From Behind" && normalizeText(card.rulesText)===normalizeText("You may only initiate this conflict if you have 10 or more influence and have the single lowest influence and single lowest power in the game.  Only members of your race may participate in this conflict.  If you win, gain +1 power."))return "conflict.pull-from-behind";
  if(card.id==="owner:1358" && card.name==="Show the Colors" && normalizeText(card.rulesText)===normalizeText("Any faction may be supported.  Participants in this conflict can only be attacked by fleets with whom they are in a state of war.  The faction with the single most support gains +2 influence."))return "conflict.show-the-colors";
  if(card.id==="owner:171" && card.name==="Brevari!" && normalizeText(card.rulesText)===normalizeText("Target a character.  The effects of this event depend on the character's race.  Centauri: Gain +1 to each ability until end of turn.  Human: Gain +1 damage resistance until end of turn. Narn: Take 1 point of damage. Minbari: Gain a Strife Mark until end of turn. Non-Aligned (except Pak'ma'ra): target's controller must apply 1 influence (if possible)."))return "event.brevari";
  if(card.id==="owner:522" && card.name==="Flarn" && normalizeText(card.rulesText)===normalizeText("Target a character. The effects of this event depend on the character's race.: Minbari: Gain +1 to each ability until the end of turn, Human: Rotate for no effect, Narn or Centauri: Take 1 point of damage, Non-Aligned (except Pak'ma'ra): target's controller must apply 1 influence (if possible)."))return "event.flarn";
  if(card.id==="owner:1558" && card.name==="Transcendence" && normalizeText(card.rulesText)===normalizeText("You must have at least 20 influence to play this agenda. Count your Destiny Marks, Shadow Marks, and Vorlon Marks as power. Ignore any effect that would require you to only count your influence as power. If you have more power than any other player, you score a Major Victory. Rotate to discard a target (non-irrevocable) enhancement."))return "agenda.transcendence";
  if(card.id==="owner:432" && card.name==="Elder Races Triumph" && normalizeText(card.rulesText)===normalizeText("When checking for victory, if the Shadows or the Vorlons have 50 or more influence, and one is higher than the other, the player with the single most marks of the higher race scores a Major Victory."))return "enhancement.elder-races-triumph";
  if(card.id==="owner:1019" && card.name==="Not Without a Fight" && normalizeText(card.rulesText)===normalizeText("Rotate this agenda to add +5 opposition to a conflict initiated by another player that targets your faction or a card in your faction. (This does not cause the conflict to become contested.) Count +1 power for each 2 Lost Aftermaths in play that target another faction or a card in another faction."))return "agenda.not-without-a-fight";
  if(card.id==="owner:505" && card.name==="Fifth Column" && normalizeText(card.rulesText)===normalizeText("You may purge any mark from the target, except a Doom Mark, to purge an identical mark from any character of your choice."))return "enhancement.fifth-column";
  if(card.id==="owner:1070" && card.name==="Past Victories" && normalizeText(card.rulesText)===normalizeText("Target character may discard this card to discard one enhancement or aftermath which lowers any of his abilities."))return "enhancement.past-victories";
  if(card.id==="owner:1089" && card.name==="Personal Quest" && normalizeText(card.rulesText)===normalizeText("Target a character who you control. Target gains +2 to a non-zero ability of your choice. Target may be attacked using Intrigue by any characters on the turn after this card is sponsored."))return "enhancement.personal-quest";
  if(card.id==="owner:1101" && card.name==="Planetary Defenses" && normalizeText(card.rulesText)===normalizeText("Target one of your locations.  If you are the target of a Military conflict, you may rotate the target location to add half its Military to a fleet that has already supported or opposed the conflict for the rest of the turn."))return "enhancement.planetary-defenses";
  if(card.id==="owner:1490" && card.name==="The Growing Conspiracy" && normalizeText(card.rulesText)===normalizeText("Target character you control gains a Conspiracy Mark. When sponsored, either Babylon 5, the Shadows, or the Vorlons (your choice) lose 1 influence. The Shadows and Vorlons both require 1 less influence to start the Shadow War."))return "enhancement.the-growing-conspiracy";
  if(card.id==="owner:371" && card.name==="Direct Link" && normalizeText(card.rulesText)===normalizeText("Play on a teep.  Reveal when this teep takes damage. You may have another unneutralized teep who you control take the damage instead."))return "contingency.direct-link";
  if(card.id==="owner:518" && card.name==="First One Protection" && normalizeText(card.rulesText)===normalizeText("Play on your ambassador while the Shadow War is in effect. You cannot reveal this card if you have any Shadow or Vorlon Marks.  Reveal this card when a card you control is attacked.  If the attacker is a Shadow or Vorlon fleet or has any Shadow or Vorlon Marks, the target of the attack suffers no damage from the attack."))return "contingency.first-one-protection";
  if(card.id==="owner:1173" && card.name==="Purple Files" && normalizeText(card.rulesText)===normalizeText("Play on a character with 4 or more Intrigue.  Reveal when the character receives enough damage to neutralize the character.  The damage is not applied."))return "contingency.purple-files";
  if(card.id==="owner:1281" && card.name==="Screened" && normalizeText(card.rulesText)===normalizeText("Reveal when the fleet is attacked.  Any damage the fleet suffers is instead applied to another ready fleet you control.  The fleet damages its attacker normally."))return "contingency.screened";
  if(card.id==="owner:1672" && card.name==="We Die for The One" && normalizeText(card.rulesText)===normalizeText("Play on a Ranger Character. Reveal when Ranger One takes damage, if the target is ready. The target takes the damage in Ranger One's place."))return "contingency.we-die-for-the-one";
  if(card.id==="owner:143" && card.name==="Blackmail" && normalizeText(card.rulesText)===normalizeText("Intrigue may be used to oppose this conflict. Target a non-ambassador character. If you win by 5 or more, the target's controller must do one of the following: transfer 1 influence to you, discard the target, or demote the target."))return "conflict.blackmail";
  if(card.id==="owner:383" && card.name==="Disinformation" && normalizeText(card.rulesText)===normalizeText("Requires 2 Conspiracy Marks. Target a player. The target may increase his race's tension towards you by 1. If successful, gain +1 influence and the target's unrest is raised by 1. If unsuccessful, lose 1 influence and your unrest is raised by 1."))return "conflict.disinformation";
  if(card.id==="owner:1182" && card.name==="Question Authority" && normalizeText(card.rulesText)===normalizeText("Target a non-ambassador Inner Circle character. Only the target's highest base ability type can be used in this conflict (target's controller chooses an ability if there is a tie). If successful, demote the target."))return "conflict.question-authority";
  if(card.id==="owner:1193" && card.name==="Rally the People" && normalizeText(card.rulesText)===normalizeText("Requires a Destiny Mark for you to initiate this conflict.  Each player may only play this conflict once per game.  Only characters of your race may participate in this conflict.  For each 15 points by which this conflict succeeds, gain +1 influence."))return "conflict.rally-the-people";
  if(card.id==="owner:1265" && card.name==="Saber Rattling" && normalizeText(card.rulesText)===normalizeText("Military may be used to support or oppose this conflict. Target a player. If successful, you gain +1 influence and the target increases his tension toward all players who supported the conflict by 1.  If unsuccessful, the target gains +1 influence."))return "conflict.saber-rattling";
  if(card.id==="owner:282" && card.name==="Corporate Connections" && normalizeText(card.rulesText)===normalizeText("Reveal when you have 8 or less influence and you rotate to build influence. Gain +1 influence. If this card is in your starting hand, it does not count as a Contingency for starting hand selection purposes."))return "contingency.corporate-connections";
  if(card.id==="owner:370" && card.name==="Dire Consequences" && normalizeText(card.rulesText)===normalizeText("Target a Techno-mage you control. Reveal at the resolution of a lost conflict which was initiated by another player and targeted you. You must have provided more opposition to the conflict than any other player. You gain +1 Influence and the conflict's initiator loses 1 influence."))return "contingency.dire-consequences";
  if(card.id==="owner:777" && card.name==="Last Ditch Effort" && normalizeText(card.rulesText)===normalizeText("Reveal at resolution if you are losing. Designate one of your unneutralized non-ambassador participant Inner Circle characters (you must have one). Add five support to the conflict (or a side of your choice). At the end of the Resolution Round, discard the designated character."))return "contingency.last-ditch-effort";
  if(card.id==="owner:1376" && card.name==="Something Always Happens" && normalizeText(card.rulesText)===normalizeText("Target a Techno-mage. Reveal at resolution of a conflict and rotate the target to have him support or oppose that conflict. (The target must be able to participate in the conflict. This contingency may only be revealed once for each conflict.)"))return "contingency.something-always-happens";
  if(card.id==="owner:1560" && card.name==="Treachery" && normalizeText(card.rulesText)===normalizeText("Reveal at the beginning of the resolution of a Won Conflict initiated by another player which this character, or a fleet led by this character, supported. Reduce the total support from your participants to zero. The initiator of the conflict may increase his tension towards your race by 1. If the Conflict is now a Lost Conflict, gain +1 influence."))return "contingency.treachery";
  if(card.id==="owner:155" && card.name==="Bluff" && normalizeText(card.rulesText)===normalizeText("Play on any card.  Reveal as an action if you have not revealed a Bluff this turn.  Return this card to your hand."))return "contingency.bluff";
  if(card.id==="owner:158" && card.name==="Bolstered Defenses" && normalizeText(card.rulesText)===normalizeText("Reveal as an action when the location is the target of a conflict.  Apply 5 damage to a participant fleet of your choice."))return "contingency.bolstered-defenses";
  if(card.id==="owner:501" && card.name==="Fate Favors" && normalizeText(card.rulesText)===normalizeText("Reveal when the conflict resolves.  If the conflict was supported by a character with a Destiny Mark or opposed by another faction's character with a Doom Mark, Lost aftermaths cannot be played on this conflict."))return "contingency.fate-favors";
  if(card.id==="owner:639" && card.name==="Hidden Treasury" && normalizeText(card.rulesText)===normalizeText("Reveal when it is not your action and you lose influence. Gain +1 influence."))return "contingency.hidden-treasury";
  if(card.id==="owner:1398" && card.name==="Steal Skills" && normalizeText(card.rulesText)===normalizeText("Play on a teep. Reveal during the resolution of a conflict that this teep is supporting or opposing. This teep applies his Psi ability in the conflict, instead of the appropriate ability."))return "contingency.steal-skills";
  if(card.id==="owner:65" && card.name==="Altruism" && normalizeText(card.rulesText)===normalizeText("If you provide more support to a Won conflict than the initiator, you may rotate your homeworld to gain +1 influence.  All of your unneutralized characters provide +2 additional support when supporting a conflict initiated by another player."))return "agenda.altruism";
  if(card.id==="owner:304" && card.name==="Cynthia Torqueman" && normalizeText(card.rulesText)===normalizeText("Rotate Cynthia Torqueman to support or oppose any number of conflicts at the same time. You decide whether she supports or opposes each conflict."))return "character.cynthia-torqueman";
  if(card.id==="owner:1028" && card.name==="Number One" && normalizeText(card.rulesText)===normalizeText("You may rotate Number One and apply 5 influence to apply support or opposition to a conflict in which Number One could participate as if she had actually participated. (This does not cause Number One to become a participant.) Number One does not ready during the next Ready Round when this effect is used."))return "character.number-one";
  if(card.id==="owner:1411" && card.name==="Strength in Adversity" && normalizeText(card.rulesText)===normalizeText("Rotate this agenda to apply support or opposition to any target.  The amount applied is equal to the difference between the highest player influence rating minus your influence rating.  If the player with the most power has 1 to 4 more power than you do, count the difference as power."))return "agenda.strength-in-adversity";
  if(card.id==="owner:1582" && card.name==="Underground Leader" && normalizeText(card.rulesText)===normalizeText("This character cannot become a Psi Corps character. No faction with a Psi Cop can sponsor this character, and this character's faction cannot sponsor Psi Cops. Rotate Underground Leader to apply 7 opposition to any conflict that targets a non-Psi Corps teep. (This does not cause Underground Leader to become a participant.)"))return "character.underground-leader";
  if(card.id==="owner:57" && card.name==="Alisa Beldon" && normalizeText(card.rulesText)===normalizeText("The Psi Corps faction may sponsor Alisa Beldon as if she were a Human Psi Corps character. While controlled by the Psi Corps faction, Alisa Beldon is considered to be a Human Psi Corps character. Alisa Beldon's abilities are doubled while she is participating in a conflict which targets her."))return "character.alisa-beldon";
  if(card.id==="owner:762" && card.name==="Korrinine" && normalizeText(card.rulesText)===normalizeText("Any Centauri Emperor may sponsor Korrinine at -3 cost. Korrinine gains +1 Diplomacy for every Centauri Seeress character in play, including herself. Korrinine gains +2 Psi for every Imperial Telepath character in play, including herself. Korrinine gains +4 Psi while any Centauri Emperor is targeted by a conflict that you did not initiate."))return "character.korrinine";
  if(card.id==="owner:771" && card.name==="Lady Mariel" && normalizeText(card.rulesText)===normalizeText("Any ambassador may sponsor Lady Mariel at normal cost. For each Wife of Londo in her faction (including herself), Lady Mariel gains +1 Intrigue. If at least two other Wives of Londo are in her faction, Lady Mariel gains an additional Strife Mark. For each Wife of Londo in another faction, Lady Mariel loses 1 Intrigue."))return "character.lady-mariel";
  if(card.id==="owner:801" && card.name==="Lieutenant Carr" && normalizeText(card.rulesText)===normalizeText("As an action, rotate Lieutenant Carr: your characters ignore Strife Mark damage this turn (your Strife Marks do not cause additional damage and your characters do not take additional damage due to Strife Marks). If you control Mars Colony you may rotate it to promote your Lieutenant Carr for free."))return "character.lieutenant-carr";
  if(card.id==="owner:1567" && card.name==="Trulann" && normalizeText(card.rulesText)===normalizeText("Crusade characters may sponsor Trulann at normal cost. Trulann, and any fleet he leads, have +1 damage resistance and provide +3 additional support while supporting a Crusade conflict or a conflict initiated by an ISA member."))return "character.trulann";
  if(card.id==="owner:378" && card.name==="Disciple of Light" && normalizeText(card.rulesText)===normalizeText("Your Ambassador gains a Vorlon Mark.  You may apply 7 Influence as an action add a Vorlon Mark to any character you control.  You may apply 4 Influence as an action to add +1 support or opposition to any conflict. This does not cause a conflict to become contested."))return "agenda.disciple-of-light";
  if(card.id==="owner:509" && card.name==="Finish the War" && normalizeText(card.rulesText)===normalizeText("Once per turn you may lose 1 influence to raise your tension toward the Humans by 1.  If your tension toward the Humans is at 5, you may declare war conflicts against human factions and they may declare war conflicts against you."))return "agenda.finish-the-war";
  if(card.id==="owner:608" && card.name==="Growth in Chaos" && normalizeText(card.rulesText)===normalizeText("Your ambassador gains a Shadow Mark. The cost for you to play cards requiring Shadow Marks is reduced by 1 for each Shadow Mark you have.  You may rotate this agenda to give a character +1 Leadership per Shadow Mark you have for the rest of the turn.  Count each 2 Shadow Marks you have as 1 power."))return "agenda.growth-in-chaos";
  if(card.id==="owner:1300" && card.name==="Secure the Home Front" && normalizeText(card.rulesText)===normalizeText("While there is another faction of your race, your influence minus the highest influence of any other faction of your race counts as power. Unneutralized participants of your race apply +2 opposition while opposing conflicts initiated by another faction of your race."))return "agenda.secure-the-home-front";
  if(card.id==="owner:1496" && card.name==="The Lure of Shadow" && normalizeText(card.rulesText)===normalizeText("Your Ambassador gains a Shadow Mark.  You may apply 7 Influence as an action add a Shadow Mark to any character you control.  Target a character participating in a conflict and apply 5 influence as an action.  For the rest of the turn, the target character loses 1 point from the ability he used in the conflict."))return "agenda.the-lure-of-shadow";
  if(card.id==="owner:1322" && card.name==="Servants of Order" && normalizeText(card.rulesText)===normalizeText("Your ambassador gains a Vorlon Mark.  Purge a Vorlon Mark to go through your deck until you find the first card requiring or picturing Vorlon Marks.  Place that card in your hand, then shuffle your deck.  Count each 2 Vorlon Marks you have as 1 power."))return "agenda.servants-of-order";
  if(card.id==="owner:1542" && card.name==="To Make a Stand" && normalizeText(card.rulesText)===normalizeText("If the Shadows or Vorlons influence is higher than Babylon 5's influence, rotate this agenda to cause Babylon 5 to gain +1 influence.  Rotate this agenda to cause a character to gain Leadership equal to his number of Destiny Marks for the rest of the turn.  Count each 3 influence Babylon 5 has as 1 power."))return "agenda.to-make-a-stand";
  if(card.id==="owner:291" && card.name==="Courtly Intrigue" && normalizeText(card.rulesText)===normalizeText("May only be sponsored by a Home Faction Ambassador. If your race has no vote in Babylon 5 votes, you may cast the vote for your race. You may sponsor cards as if 2 factions of your race were in play. All Lords and Ladies you control gain +1 Intrigue. While your ambassador is a Prime Minister or Emperor, he gains +3 Diplomacy and a Destiny Mark."))return "agenda.courtly-intrigue";
  if(card.id==="owner:338" && card.name==="Defense in Depth" && normalizeText(card.rulesText)===normalizeText("All of your fleets gain +2 Military while you are the target of a Military conflict.  All of your locations gain +5 Military.  Your influence rating is increased by 1 for each location of your race you control."))return "agenda.defense-in-depth";
  if(card.id==="owner:1479" && card.name==="The Conspiracy Deepens" && normalizeText(card.rulesText)===normalizeText("May only be sponsored by a Home Faction Ambassador. If your race has no vote in Babylon 5 votes, you may cast the vote for your race. You may sponsor cards as if 2 factions of your race were in play. All of your Senators gain +1 Intrigue. While your ambassador is Earth Alliance President, he gains +3 Intrigue and a Strife Mark."))return "agenda.the-conspiracy-deepens";
  if(card.id==="owner:1502" && card.name==="The Path to Peace" && normalizeText(card.rulesText)===normalizeText("May only be sponsored by a Home Faction Ambassador. If your race has no vote in Babylon 5 votes, you may cast the vote for your race. You may sponsor cards as if 2 factions of your race were in play. Every Narn character in your Inner Circle gains +1 Diplomacy. While your ambassador is Councilor Na'Far, he gains +2 Diplomacy and +3 points of damage resistance."))return "agenda.the-path-to-peace";
  if(card.id==="owner:1665" && card.name==="Warriors Council" && normalizeText(card.rulesText)===normalizeText("May only be sponsored by a Home Faction Ambassador. If your race has no vote in Babylon 5 votes, you may cast the vote for your race. You may sponsor cards as if 2 factions of your race were in play. All of your Warrior Caste characters gain +1 Diplomacy. While your ambassador is Alyt Neroon or Shai Alyt Neroon, he gains a Destiny Mark and a Strife Mark."))return "agenda.warriors-council";
  if(card.id==="owner:435" && card.name==="Electron Incantation" && normalizeText(card.rulesText)===normalizeText("Limited. Rotate a Techno-mage to play this aftermath. Target a participant with a printed cost in a conflict which gave the participant's controller influence. The target cannot ready or be readied. As an action, the target's controller may return this aftermath to its owner's hand by applying influence equal to half the target's printed cost (round up), or discard this aftermath by applying influence equal to 3 greater than the target's printed cost."))return "aftermath.electron-incantation";
  if(card.id==="owner:560" && card.name==="Futility" && normalizeText(card.rulesText)===normalizeText("The initiator must have lost the conflict by 10 or more.  Target a participant non-ambassador character.  The target character cannot participate in any conflict unless the controller applies an amount of influence equal to the ability the character is using to participate in the conflict."))return "aftermath.futility";
  if(card.id==="owner:892" && card.name==="Medical Assistance" && normalizeText(card.rulesText)===normalizeText("Target a neutralized supporting character.  Treat him as an Inner Circle character until he is unneutralized."))return "event.medical-assistance";
  if(card.id==="owner:1345" && card.name==="Shakat" && normalizeText(card.rulesText)===normalizeText("For each point of damage Shakat heals you must apply 1 influence."))return "character.shakat";
  if(card.id==="owner:1503" && card.name==="The Price of Fame" && normalizeText(card.rulesText)===normalizeText("Target participant character must apply influence equal to his Destiny Marks to ready.  The character may purge half his Destiny Marks as an action to discard this aftermath."))return "aftermath.the-price-of-fame";
  if(card.id==="owner:115" && card.name==="Babylon 5 Unrest" && normalizeText(card.rulesText)===normalizeText("Babylon 5 loses 1 influence each turn during the draw round.  Any player may initiate a Diplomacy conflict with 5 automatic opposition; if this conflict is successful, discard this enhancement."))return "enhancement.babylon-5-unrest";
  if(card.id==="owner:252" && card.name==="Commerce Raiding" && normalizeText(card.rulesText)===normalizeText("All Free Trade states are suspended (they are not in effect), and your faction has +1 influence rating while Commerce Raiding is in play.  Any player may initiate a Military conflict with 10 automatic opposition.  If this conflict is successful, discard this enhancement."))return "enhancement.commerce-raiding";
  if(card.id==="owner:1075" && card.name==="Peace In Our Time" && normalizeText(card.rulesText)===normalizeText("Count every 3 points of Babylon 5 influence as 1 power.  Target a race.  You may apply 10 influence plus 1 per fleet of that race in play to lower that race's tension toward one other race by 1."))return "agenda.peace-in-our-time";
  if(card.id==="owner:1118" && card.name==="Power Politics" && normalizeText(card.rulesText)===normalizeText("Your ambassador gains +1 Diplomacy.  Apply 9 influence to initiate a Diplomacy Conflict. Any player may be supported in this conflict. Whichever player generates the most support gains +2 influence."))return "agenda.power-politics";
  if(card.id==="owner:1315" && card.name==="Seeking Knowledge" && normalizeText(card.rulesText)===normalizeText("Rotate this card to initiate an additional Diplomacy conflict if you are not in a State of War. If successful, draw 1 card for each 10 points by which the conflict succeeds, then discard an equal number of cards."))return "enhancement.seeking-knowledge";
  if(card.id==="owner:152" && card.name==="Bloodied but Unbowed" && normalizeText(card.rulesText)===normalizeText("Target a neutralized fleet.  Apply influence equal to the fleet's base military plus 1 per point of severe damage.  The fleet becomes face-up and unneutralized  with damage equal to its military minus 1."))return "event.bloodied-but-unbowed";
  if(card.id==="owner:524" && card.name==="Fleet Support Base" && normalizeText(card.rulesText)===normalizeText("Target one of your locations.  Rotate this enhancement to repair up to 4 total points of damage from any combination of fleets you control."))return "enhancement.fleet-support-base";
  if(card.id==="owner:624" && card.name==="Healing Artifact" && normalizeText(card.rulesText)===normalizeText("Unique.  Rotate this enhancement and neutralize one of your Ready non-Ambassador Inner Circle characters.  Transfer any number of severe damage tokens to the character you just neutralized."))return "enhancement.healing-artifact";
  if(card.id==="owner:781" && card.name==="Lazarenn" && normalizeText(card.rulesText)===normalizeText("Rotate to remove all normal damage from a character, or one severe damage from a character, or up to two severe damage from a Non-Aligned Character. Any player may apply 5 influence as an action to immediately use Lazarenn's effect text as if he controlled Lazarenn."))return "character.lazarenn";
  if(card.id==="owner:995" && card.name==="Nhuk/Vrek" && normalizeText(card.rulesText)===normalizeText("You may select a character in your discard pile who was once in play but is not currently in play and remove him from the game to fully heal any Pak'ma'ra character, even if the character is neutralized."))return "character.nhuk-vrek";
  if(card.id==="owner:621" && card.name==="Harvest Souls" && normalizeText(card.rulesText)===normalizeText("Rotate a Soul Hunter you control.  Your ambassador gains all the Destiny Marks from all supporting characters neutralized in the conflict.  (Discard this aftermath after play.)"))return "aftermath.harvest-souls";
  if(card.id==="owner:872" && card.name==="Martyr" && normalizeText(card.rulesText)===normalizeText("Play on yourself. Discard any number of Inner Circle characters. For each character thus discarded, you may convert one of your Doom Marks into a Destiny Mark. (Discard this aftermath after play.)"))return "aftermath.martyr";
  if(card.id==="owner:1057" && card.name==="Overwhelming Emotions" && normalizeText(card.rulesText)===normalizeText("Target a participant teep. The target takes damage equal to the printed rating (in the ability used to participate) of all characters neutralized in the conflict, minus his current Psi ability. (Discard this aftermath after play.)"))return "aftermath.overwhelming-emotions";
  if(card.id==="owner:1187" && card.name==="Racial Hatred" && normalizeText(card.rulesText)===normalizeText("Target player must have an unrest of 4 or more.  Player must discard all characters he has in play who are not loyal to his ambassador's race, and may not sponsor any more."))return "aftermath.racial-hatred";
  if(card.id==="owner:1229" && card.name==="Renowned Victory" && normalizeText(card.rulesText)===normalizeText("The initiator must have won the conflict by at least 5 strength and must have neutralized at least 5 Military strength of fleets with attacks.  Target ambassador gains +1 Diplomacy, +2 Leadership and a Destiny Mark."))return "aftermath.renowned-victory";
  if(card.id==="owner:477" && card.name==="Expendable" && normalizeText(card.rulesText)===normalizeText("Target a neutralized Inner Circle character with Conspiracy Marks. You may neutralize and discard a supporting character (who you control) loyal to your race to completely heal, unneutralize, and ready the target character."))return "event.expendable";
  if(card.id==="owner:1081" && card.name==="Permanent Wound" && normalizeText(card.rulesText)===normalizeText("Target a participant character who suffered damage during the turn.  The character cannot heal 1 point of the damage he suffered, and always has 1 point of normal damage."))return "aftermath.permanent-wound";
  if(card.id==="owner:1419" && card.name==="Subversion" && normalizeText(card.rulesText)===normalizeText("Discard a limited character of your race from your hand. Discard any copy of that character in any faction's supporting cards row. Then, demote any Inner Circle copy of that character in play to the supporting cards row."))return "event.subversion";
  if(card.id==="owner:1422" && card.name==="Suicide Run" && normalizeText(card.rulesText)===normalizeText("Discard a target supporting character by discarding a number of your supporting characters equal to half the target's printed cost."))return "event.suicide-run";
  if(card.id==="owner:1521" && card.name==="They Are Not For You" && normalizeText(card.rulesText)===normalizeText("Target a non-Ambassador Inner Circle character with Shadow Marks. Target character is neutralized and takes severe damage equal to his number of shadow marks. Until unneutralized, the character's effect text is blanked."))return "event.they-are-not-for-you";
  if(card.id==="owner:236" && card.name==="Civil Servants" && normalizeText(card.rulesText)===normalizeText("When a Multiple character of your race you control whose highest printed ability is 3 or less is discarded you may apply the character's influence cost to place him in your hand instead of the discard pile."))return "group.civil-servants";
  if(card.id==="owner:685" && card.name==="In the Line of Duty" && normalizeText(card.rulesText)===normalizeText("Play when a limited supporting character was neutralized during an attack. Remove the character from play.  (No copy of the character can reenter play.)  (Discard this aftermath after play.)"))return "aftermath.in-the-line-of-duty";
  if(card.id==="owner:1061" && card.name==="Pak'ma'ra Lurkers" && normalizeText(card.rulesText)===normalizeText("When a limited character is discarded, rotate Pak'ma'ra Lurkers and apply half the character's influence cost to remove that character from the game."))return "group.pakmara-lurkers";
  if(card.id==="owner:1270" && card.name==="Salvage Yard" && normalizeText(card.rulesText)===normalizeText("Target one of your locations.  Whenever a fleet of your race is discarded, you may apply influence equal to its cost to place it in its owner's hand instead of the discard pile, provided the Military rating printed on the card is less than 7."))return "enhancement.salvage-yard";
  if(card.id==="owner:1619" && card.name==="Venlesh" && normalizeText(card.rulesText)===normalizeText("When Venlesh is discarded, you may apply 3 influence to place this card in its owner's hand instead.  Any other player may apply 5 influence to prevent this effect."))return "character.venlesh";
  if(card.id==="owner:87" && card.name==="Armistice" && normalizeText(card.rulesText)===normalizeText("Rotate your ambassador.  If the mutual tensions of two races at war are each below 4, the war ends during the draw round."))return "event.armistice";
  if(card.id==="owner:188" && card.name==="Call In A Marker" && normalizeText(card.rulesText)===normalizeText("Target another faction. If this conflict succeeds, you cast all votes controlled by the target in the next Babylon 5 vote. If this conflict succeeds by 10 or more, gain +1 influence."))return "conflict.call-in-a-marker";
  if(card.id==="owner:548" && card.name==="Fray at the Edges" && normalizeText(card.rulesText)===normalizeText("Requires 4 Shadow Marks to play. All players skip the Ready round next turn. (Cards which can sustain must sustain.)"))return "event.fray-at-the-edges";
  if(card.id==="owner:1566" && card.name==="Truce" && normalizeText(card.rulesText)===normalizeText("Target two players in a state of war. Neither may initiate a war conflict against the other for one turn for each 5 influence you apply when playing this event"))return "event.truce";
  if(card.id==="owner:1657" && card.name==="War by Popular Decree" && normalizeText(card.rulesText)===normalizeText("Target a player who has 3 or more unrest and choose a race toward whom the player's race has a tension of 5.  The player's race declares war against the chosen race."))return "event.war-by-popular-decree";
  if(card.id==="owner:210" && card.name==="Cease-Fire" && normalizeText(card.rulesText)===normalizeText("Target another player. If successful, neither of you may initiate a Military conflict that targets the other next turn. For each 10 by which this conflict succeeds, extend the duration of this effect by one turn."))return "conflict.cease-fire";
  if(card.id==="owner:979" && card.name==="Negotiated Surrender" && normalizeText(card.rulesText)===normalizeText("Target both parties in a war conflict.  Reduce both parties' tension towards each other to 4 and end the war.  The loser of the conflict loses 2 influence, and the winner gains 2 influence.  If either participant has more influence than Babylon 5, he may negate this card.  (Discard this aftermath after play.)"))return "aftermath.negotiated-surrender";
  if(card.id==="owner:1078" && card.name==="Peacekeeping" && normalizeText(card.rulesText)===normalizeText("Target two players at war. Add half of Babylon 5's influence as support to this conflict (round up).  If you succeed, the war ends and both participants lose 2 influence.  If you fail, you and Babylon 5 each lose 2 influence."))return "conflict.peacekeeping";
  if(card.id==="owner:1323" && card.name==="Severed Ties" && normalizeText(card.rulesText)===normalizeText("Requires 3 Shadow Marks to initiate.  Target any two factions.  For each 5 by which this conflict succeeds, you may end one non-war state in effect between the two factions."))return "conflict.severed-ties";
  if(card.id==="owner:1656" && card.name==="War Protesters" && normalizeText(card.rulesText)===normalizeText("Target two factions in a state of War.  If successful, each of those two factions must apply additional influence equal to their unrest to initiate war conflicts against the other.  This effect expires when the war ends."))return "conflict.war-protesters";
  if(card.id==="owner:79" && card.name==="Annex Neutral World" && normalizeText(card.rulesText)===normalizeText("All participants may increase their tension toward the initiator of this conflict by +1.  If successful, gain +1 Influence.  Gain an additional +1 Influence if you win the conflict by 10 or more."))return "conflict.annex-neutral-world";
  if(card.id==="owner:146" && card.name==="Blind the Watchers" && normalizeText(card.rulesText)===normalizeText("Requires 1 Shadow Mark to initiate.  Military may be used in this conflict.  Target a Ranger character, group or fleet.  If successful, discard the target if it is a group or neutralize the target card if it is not a group."))return "conflict.blind-the-watchers";
  if(card.id==="owner:284" && card.name==="Corrupted Destiny" && normalizeText(card.rulesText)===normalizeText("Target one character.  If successful, and for every additional 10 by which this conflict succeeds, the target must purge one Destiny Mark.  If he has no Destiny Marks remaining, he must gain Doom Marks instead."))return "conflict.corrupted-destiny";
  if(card.id==="owner:588" && card.name==="Ghost Ship" && normalizeText(card.rulesText)===normalizeText("Target another player. Psi may be used to oppose this conflict. If successful, you may neutralize a character and/or a fleet of your choice controlled by the target. If you succeed by 10 or more, gain +1 power."))return "conflict.ghost-ship";
  if(card.id==="owner:1433" && card.name==="Surgical Strike" && normalizeText(card.rulesText)===normalizeText("Target a location, non-major agenda, or group controlled by a faction with whom you are at war. If successful, discard the target, gain +1 influence, and place this conflict on the bottom of your discard pile."))return "conflict.surgical-strike";
  if(card.id==="owner:663" && card.name==="Humanitarian Aid" && normalizeText(card.rulesText)===normalizeText("Target a race that was the target of a won war conflict last turn.   If successful, Babylon 5 gains +2 influence, and each faction of the target race gains +1 influence."))return "conflict.humanitarian-aid";
  if(card.id==="owner:996" && card.name==="Night of the Long Knives" && normalizeText(card.rulesText)===normalizeText("Target a player with an unrest of 4 or 5. For every 5 points by which this conflict succeeds, you may neutralize one character of your choice controlled by the target."))return "conflict.night-of-the-long-knives";
  if(card.id==="owner:1041" && card.name==="Opportunity Knocks" && normalizeText(card.rulesText)===normalizeText("Rotate a Corporate character you control to play this aftermath. The conflict's initiator must transfer 1 influence to the faction that provided the single most opposition. (Discard this aftermath after play.)"))return "aftermath.opportunity-knocks";
  if(card.id==="owner:1176" && card.name==="Put on the Squeeze" && normalizeText(card.rulesText)===normalizeText("Target an aftermath, group, or enhancement in another faction  If successful, the owner must either discard the target or discard any 4 cards from his hand."))return "conflict.put-on-the-squeeze";
  if(card.id==="owner:1254" && card.name==="Rise to Power" && normalizeText(card.rulesText)===normalizeText("Rotate your ambassador and one other character you control with at least 3 Intrigue.  Purge up to two Destiny marks from your ambassador. Gain 1 influence for each mark purged. Ambassador gains a Doom mark."))return "aftermath.rise-to-power";
  if(card.id==="owner:32" && card.name==="Additional Force" && normalizeText(card.rulesText)===normalizeText("Target one of your characters or fleets that attacked this turn.  The target is now supporting or opposing (your choice) the same conflict with the same ability."))return "event.additional-force";
  if(card.id==="owner:489" && card.name==="Eyes on the Border" && normalizeText(card.rulesText)===normalizeText("Rotate a Ranger character you control and target either a war conflict or a Military conflict which requires Shadow Marks to initiate.  The next fleet which rotates to support the conflict applies only half its support during resolution."))return "event.eyes-on-the-border";
  if(card.id==="owner:554" && card.name==="From the Sidelines" && normalizeText(card.rulesText)===normalizeText("Target any character. This turn, when that character rotates to support or oppose a conflict, he does not become a conflict participant, though his ability is still applied during resolution."))return "event.from-the-sidelines";
  if(card.id==="owner:1027" && card.name==="Null Field" && normalizeText(card.rulesText)===normalizeText("Target up to 4 fleets you control; those fleets cannot attack or be attacked this turn.  Or target a fleet with no leader that is opposing a conflict you initiated. It applies no opposition at resolution."))return "event.null-field";
  if(card.id==="owner:1700" && card.name==="Withdrawal" && normalizeText(card.rulesText)===normalizeText("Target a participating fleet you control.  The fleet is no longer participating in any conflicts.  If this was the only fleet that attacked or opposed its conflict, that conflict is now uncontested."))return "event.withdrawal";
  if(card.id==="owner:31" && card.name==="Act of War" && normalizeText(card.rulesText)===normalizeText("Play when an attack has been made against one of your fleets since your last action. Increase your tension toward the race whose fleet attacked your fleet by 1.  If your tension toward that race is now at 5, your two races are now at War."))return "event.act-of-war";
  if(card.id==="owner:710" && card.name==="Intolerable Interference" && normalizeText(card.rulesText)===normalizeText("Play after a conflict you initiated.  Target one player who opposed your conflict, or attacked one of your characters, but who was not a target of the conflict.  Increase your tension toward that player by 2.  (Discard this aftermath after play.)"))return "aftermath.intolerable-interference";
  if(card.id==="owner:1164" && card.name==="Public Apology" && normalizeText(card.rulesText)===normalizeText("If the initiator of the conflict neutralized another player's fleet in an attack, his ambassador loses 2 Diplomacy, he loses 1 influence and his unrest grows by 1.  The player whose fleet was attacked gains 1 influence.  (Discard this aftermath after play.)"))return "aftermath.public-apology";
  if(card.id==="owner:1195" && card.name==="Ramming" && normalizeText(card.rulesText)===normalizeText("Target one of your fleets that was attacked and neutralized.  Purge a Destiny Mark.  The fleet that attacked your fleet takes damage equal to your neutralized fleet's base Military."))return "event.ramming";
  if(card.id==="owner:1436" && card.name==="Survivor's Guilt" && normalizeText(card.rulesText)===normalizeText("The target player must immediately discard two cards from the top of his deck for each of his characters and fleets that was neutralized in the conflict. The number of cards discarded through this aftermath cannot be greater than the target's current influence rating.  (Discard this aftermath after play.)"))return "aftermath.survivors-guilt";
  if(card.id==="owner:111" && card.name==="Automated Fleet" && normalizeText(card.rulesText)===normalizeText("Unique. If you have at least 10 influence, you may play this fleet directly from your hand immediately after winning a Crusade conflict (as if it was an aftermath). While this fleet is supporting a Crusade conflict you may cause it to add an additional 15 support at resolution, but you must then discard it at the end of the turn and all races' tensions toward you increase by 2."))return "fleet.automated-fleet";
  if(card.id==="owner:266" && card.name==="Conquest Fleet" && normalizeText(card.rulesText)===normalizeText("Each time this fleet attacks and neutralizes another fleet, place a number of Chaos tokens on this fleet equal to half the other fleet's printed Military. Remove a Chaos Token from this fleet to negate one State of Free Trade for the rest of this turn."))return "fleet.conquest-fleet";
  if(card.id==="owner:466" && card.name==="Excalibur" && normalizeText(card.rulesText)===normalizeText("Rotate when you promote a Crusade or Explorer character to reduce the cost by 4. Excalibur has +3 damage resistance during attacks involving a Drakh Fleet. Excalibur has +1 Military for each Crusade character you control. Excalibur applies +7 support at resolution if supporting a Crusade or Explorer conflict."))return "fleet.excalibur";
  if(card.id==="owner:865" && card.name==="Marata Fleet" && normalizeText(card.rulesText)===normalizeText("Multiple. If you have at least 10 influence, you may play this fleet directly from your hand immediately after winning an Explorer conflict (as if it was an aftermath). Damage to this fleet may not be removed or repaired."))return "fleet.marata-fleet";
  if(card.id==="owner:1403" && card.name==="Stirring Rebuke" && normalizeText(card.rulesText)===normalizeText("Play if your ambassador was attacked since your last action. The attacker suffers damage equal to half the amount of damage that your ambassador took during the attack."))return "event.stirring-rebuke";
  if(card.id==="owner:47" && card.name==="Aggressive Action" && normalizeText(card.rulesText)===normalizeText("Target another faction.  Diplomacy may be used in this conflict.  If successful, return this conflict to your hand.  In addition, you may choose during resolution either to gain +1 influence or to cause your target to lose 1 influence."))return "conflict.aggressive-action";
  if(card.id==="owner:292" && card.name==="Covering Weaknesses" && normalizeText(card.rulesText)===normalizeText("Requires 1 Vorlon Mark to play.  Move an enhancement on a card you control to any other card you control that is a valid target for the enhancement."))return "event.covering-weaknesses";
  if(card.id==="owner:358" && card.name==="Detailed Data Analysis" && normalizeText(card.rulesText)===normalizeText("Intrigue may be used to oppose this conflict. Babylon 5 fleets and Excalibur may support this conflict using Military. If successful, this conflict becomes an enhancement on your agenda. This enhancement grants you +1 power."))return "conflict.detailed-data-analysis";
  if(card.id==="owner:641" && card.name==="High-Tech Weapons" && normalizeText(card.rulesText)===normalizeText("Target a fleet you control. If successful, search your deck for the first Fleet Enhancement you find and take it into your hand, and this card becomes a Fleet Enhancement on the target which gives the target +3 Military."))return "conflict.high-tech-weapons";
  if(card.id==="owner:1325" && card.name==="Shadow Aid" && normalizeText(card.rulesText)===normalizeText("If successful, this conflict becomes a faction enhancement.  The enhancement allows you to purge 2 Shadow Marks to add Military equal to half the Shadow's Influence to one fleet that is supporting a war conflict targeting a location."))return "conflict.shadow-aid";
  if(card.id==="owner:121" && card.name==="Barren Worlds" && normalizeText(card.rulesText)===normalizeText("Multiple. May replace a Limited location that is the Homeworld of the race controlling it, transferring all attached cards. When played, this Location becomes loyal to the race that controls it, and becomes the \"Homeworld\" (boldface) of that race. Rotate this location and apply any amount of damage to it, that would not lower its Military below 5, to restore an equal amount of influence. Remove 1 point of damage from this Location during each Ready Round."))return "location.barren-worlds";
  if(card.id==="owner:134" && card.name==="Bio-Adaptive Shielding" && normalizeText(card.rulesText)===normalizeText("Target a fleet you control. You may target Excalibur or Victory for -12 cost. Cannot become a faction enhancement. The target gains +2 damage resistance for every 5 points of its printed Military.  Remove 2 points of damage from the target at the start of each ready round. As an action, discard this enhancement to remove all damage from the target."))return "enhancement.bio-adaptive-shielding";
  if(card.id==="owner:285" && card.name==="Cosmopolis" && normalizeText(card.rulesText)===normalizeText("Multiple. May replace a Limited location that is the Homeworld of the race controlling it, transferring all attached cards. When played, this Location becomes loyal to the race that controls it, and becomes the \"Homeworld\" (boldface) of that race. Rotate to draw 5 cards from your deck, then place 4 of those cards back on top of your deck without changing their order."))return "location.cosmopolis";
  if(card.id==="owner:895" && card.name==="Megalopolis" && normalizeText(card.rulesText)===normalizeText("Multiple. May replace a Limited location that is the Homeworld of the race controlling it, transferring all attached cards. When played, this Location becomes loyal to the race that controls it, and becomes the \"Homeworld\" (boldface) of that race. Rotate and target a non-ambassador character of your race or a fleet of your race. For the rest of this turn, the target may support or oppose one conflict using its highest ability, no matter which ability would normally be appropriate."))return "location.megalopolis";
  if(card.id==="owner:1449" && card.name==="Taralenn II" && normalizeText(card.rulesText)===normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Rotate and target a Minbari character.  For the rest of the turn, if that character's Caste is Warrior, he may use his Leadership as Intrigue; if Religious, he may use his Diplomacy as Psi; if Worker, he may use his Intrigue as Diplomacy."))return "location.taralenn-ii";
  if(card.id==="owner:674" && card.name==="I'd Die First" && normalizeText(card.rulesText)===normalizeText("May not be played by the Psi Corps faction. Draw a card, or target a Neutral teep who is in the same faction as a Psi Cop. The target becomes a supporting character for you."))return "event.id-die-first";
  if(card.id==="owner:703" && card.name==="Internal Opposition" && normalizeText(card.rulesText)===normalizeText("Target a player.  Discard one of his enhancements.  Any player may prevent this card from taking effect by applying 3 times the target player's race's unrest."))return "event.internal-opposition";
  if(card.id==="owner:939" && card.name==="Moral Quandary" && normalizeText(card.rulesText)===normalizeText("Target a character.  The target character is rotated for no effect.  The owner of the character may negate this event by applying influence equal to the character's cost."))return "event.moral-quandary";
  if(card.id==="owner:1504" && card.name==="The Price of Power" && normalizeText(card.rulesText)===normalizeText("Target a player.  He must discard a character he controls or he does not gain any influence from conflicts this turn."))return "event.the-price-of-power";
  if(card.id==="owner:1564" && card.name==="Trivial Gains" && normalizeText(card.rulesText)===normalizeText("Target a player who gained influence this turn.  Apply 3 times the amount of influence gained.  The target loses the gained influence."))return "event.trivial-gains";
  if(card.id==="owner:611" && card.name==="Guilds" && normalizeText(card.rulesText)===normalizeText("Draw a card when you sponsor this Group. You may sponsor and promote Merchants, Vree cards, and Brakiri cards at -1 cost (non-cumulative for the same card). You may apply additional influence each turn equal to the number of Merchants you control."))return "group.guilds";
  if(card.id==="owner:1135" && card.name==="Pro Zeta Corporation" && normalizeText(card.rulesText)===normalizeText("Must be sponsored by a Corporate character. As an action, rotate this group, target any number of Corporate Characters you control who are not participating in a conflict, and apply 3 influence for each character to ready those characters."))return "group.pro-zeta-corporation";
  if(card.id==="owner:1243" && card.name==="Resupply Network" && normalizeText(card.rulesText)===normalizeText("Rotate Resupply Network to remove 2 damage from one fleet of your race.  Rotate Resupply Network and apply 3 influence to return a Support Fleet to your hand from your discard pile if you were not the target of a won war conflict last turn."))return "group.resupply-network";
  if(card.id==="owner:1302" && card.name==="Security Detail" && normalizeText(card.rulesText)===normalizeText("Multiple.  Apply 6 influence and target a conflict.  All weapon enhancements on participant characters in the target conflict (including attacking characters) are blanked."))return "group.security-detail";
  if(card.id==="owner:1524" && card.name==="Thieves' Guild" && normalizeText(card.rulesText)===normalizeText("Your ambassador gains a Doom Mark and +2 Intrigue. Rotate this group and target a player who took a pass action since your last action. The target must apply 3 influence (or all of his influence if less than 3) for no effect, and you may restore up to 3 spent influence."))return "group.thieves-guild";
  if(card.id==="owner:95" && card.name==="Assault Troops" && normalizeText(card.rulesText)===normalizeText("For every influence the target player applies, he may apply +2 Military support to a Military conflict targeting a location."))return "enhancement.assault-troops";
  if(card.id==="owner:1002" && card.name==="No Compromises" && normalizeText(card.rulesText)===normalizeText("Vorlon fleets and characters with Vorlon Marks cannot support opposable conflicts initiated by a faction with Shadow Marks. Shadow fleets and characters with Shadow Marks cannot support opposable conflicts initiated by a faction with Vorlon Marks."))return "enhancement.no-compromises";
  if(card.id==="owner:1482" && card.name==="The Dreaming" && normalizeText(card.rulesText)===normalizeText("Each time you win a conflict, place a Dreaming token on this card.  As an action, remove all Dreaming tokens on this card to apply support or opposition to a conflict equal to the number of Dreaming tokens you removed."))return "enhancement.the-dreaming";
  if(card.id==="owner:1631" && card.name==="Vorlon Allies" && normalizeText(card.rulesText)===normalizeText("Requires 3 Vorlon Marks to sponsor.  Target one of your locations.  The target location gains a Vorlon Mark (which applies to your faction total) and gains +5 Military.  While targeted by a conflict which requires Shadow Marks to initiate, this location gains +10 Military."))return "enhancement.vorlon-allies";
  if(card.id==="owner:1653" && card.name==="War Fever" && normalizeText(card.rulesText)===normalizeText("Target your faction.  All your characters lose 1 Diplomacy.  Rotate War Fever and target a Military conflict you initiated which targets a card in another player's faction or that faction as a whole.  Apply support to the conflict equal to your tension toward that faction."))return "enhancement.war-fever";
  if(card.id==="owner:881" && card.name==="Master of Deception" && normalizeText(card.rulesText)===normalizeText("Target a participant character you control. Rotate this aftermath to ready the target character and remove him from participation in an Intrigue conflict. (His support or opposition no longer applies.)  He may not participate in the same conflict this turn. Discard this aftermath if the target attacks."))return "aftermath.master-of-deception";
  if(card.id==="owner:1004" && card.name==="No Mercy" && normalizeText(card.rulesText)===normalizeText("Target your ambassador, and designate one player who attacked one of your fleets during the conflict. All of your fleets gain a Strife Mark while attacking fleets controlled by the designated player."))return "aftermath.no-mercy";
  if(card.id==="owner:1166" && card.name==="Public Resentment" && normalizeText(card.rulesText)===normalizeText("The target ambassador's controller must apply influence equal to his unrest (for no effect) at the beginning of each Action round or his unrest grows by 1. Discard this aftermath if the target's faction wins a Military conflict by 10 or more."))return "aftermath.public-resentment";
  if(card.id==="owner:1520" && card.name==="There Is Danger, Remember" && normalizeText(card.rulesText)===normalizeText("Target one of your characters who supported or opposed the conflict and note the conflict type (Diplomacy, Intrigue, Psi, Leadership, or Military only) and the ability the target used. The target may continue to participate in conflicts of that type using this ability."))return "aftermath.there-is-danger-remember";
  if(card.id==="owner:1650" && card.name==="Walkabout" && normalizeText(card.rulesText)===normalizeText("Target a non-Ambassador participant character.  If the initiator lost the conflict by 5 or more, the target cannot sustain or ready next turn. For each additional 5 by which the conflict was lost and for each Doom Mark on the target character, the target cannot ready for an additional turn.  Discard this aftermath when its effect expires."))return "aftermath.walkabout";
  if(card.id==="owner:1117" && card.name==="Power Play" && normalizeText(card.rulesText)===normalizeText("Target a character you control. Increase your unrest by any amount (up to your maximum unrest). The target character gains a number of Shadow Marks equal to the change in your unrest."))return "event.power-play";
  if(card.id==="owner:1696" && card.name==="Wisdom of G'Quan" && normalizeText(card.rulesText)===normalizeText("You may not play Wisdom of G'Quan if you have any Shadow Marks. All Narn characters you control gain +3 damage resistance when attacked this turn. If you have 5 or more Destiny Marks when you play this event, you may return this card to your hand or to the top of your deck at the end of the turn."))return "event.wisdom-of-gquan";
  if(card.id==="owner:1718" && card.name==="You Know My Reputation" && normalizeText(card.rulesText)===normalizeText("For the rest of the turn, your ambassador gains Diplomacy equal to his Destiny Marks, Shadow Marks and Vorlon Marks, plus 1 per fleet you rotate when playing this card."))return "event.you-know-my-reputation";
  if(card.id==="owner:388" && card.name==="Do as You Are Told" && normalizeText(card.rulesText)===normalizeText("At the beginning of each turn, raise each player's unrest to one third of their combined Shadow and Vorlon Marks, if less than that amount, to a maximum unrest of 5. (Round fractions up.)"))return "enhancement.do-as-you-are-told";
  if(card.id==="owner:1329" && card.name==="Shadow Contact" && normalizeText(card.rulesText)===normalizeText("Requires 1 Shadow Mark to play.  Any card requiring Vorlon Marks requires 1 additional mark to play while Shadow Contact is ready.  If a card requiring Vorlon Marks is played, rotate Shadow Contact."))return "character.shadow-contact";
  if(card.id==="owner:1373" && card.name==="Sogayu" && normalizeText(card.rulesText)===normalizeText("If another Corporate character you control becomes neutralized, you may immediately promote Sogayu for free."))return "character.sogayu";
  if(card.id==="owner:1393" && card.name==="Stasis" && normalizeText(card.rulesText)===normalizeText("The Vorlons must have at least 10 influence for you to sponsor this enhancement.  At the end of the Ready round, all players must apply 1 influence for each Vorlon Mark in their faction (for no effect)."))return "enhancement.stasis";
  if(card.id==="owner:1454" && card.name==="Techno-mage" && normalizeText(card.rulesText)===normalizeText("Techno-mage.  Discard Techno-mage if you have any Shadow Marks or Vorlon Marks.  Techno-mage suffers 1 point of damage each time a card is played or sponsored that requires Shadow or Vorlon Marks."))return "character.techno-mage";

  if(card.id==="owner:15" && card.name==="A New Era" && normalizeText(card.rulesText)===normalizeText("If any opposable Military conflicts are in play, any player may rotate his ambassador as an action to rotate this enhancement and call a Babylon 5 vote. If successful, all opposable Military conflicts in play gain 2 opposition for each yes vote."))return "enhancement.a-new-era";
  if(card.id==="owner:20" && card.name==="A Time for Peace" && normalizeText(card.rulesText)===normalizeText("Call a Babylon 5 vote. If the vote passes, all (opposable) Military conflicts in play gain opposition equal to Babylon 5's influence. Reduce Babylon 5's influence by one for each of these conflicts that succeeds."))return "event.a-time-for-peace";
  if(card.id==="owner:369" && card.name==="Diplomatic Recognition" && normalizeText(card.rulesText)===normalizeText("Any player may rotate this card and target a location loyal to a race other than the race of the faction that controls it to call a Babylon 5 vote.  If the vote is successful, Babylon 5 gains 1 influence and the location becomes loyal to the race that currently controls it, allowing its game text to be used as normal. (It retains its new loyalty even if re-conquered by another race.)"))return "enhancement.diplomatic-recognition";
  if(card.id==="owner:954" && card.name==="Mutual Understanding" && normalizeText(card.rulesText)===normalizeText("Limited. Call a Babylon 5 vote. (Even if the vote fails,) each player who votes \"Yes\" may apply 2 additional influence next turn for each \"Yes\" vote that was cast in this vote. If the vote passes, no more cards may participate in any conflicts this turn."))return "event.mutual-understanding";
  if(card.id==="owner:1106" && card.name==="Point of No Return" && normalizeText(card.rulesText)===normalizeText("Unique. May only be played if the influence rating of each player is 10 or higher. Cannot be targeted by events. Draw a card when you sponsor this Enhancement. As an action, any player may rotate his ambassador and call a Babylon 5 vote, which, if successful, discards this enhancement. While Point of No Return is in play, no player may build influence."))return "enhancement.point-of-no-return";

  if(card.id==="owner:944" && card.name==="Mr. Adams" && normalizeText(card.rulesText)===normalizeText("Rotate Mr. Adams to give one character you control +2  in any ability, if that character is participating in a conflict that can increase one player's influence while reducing another player's influence."))return "character.mr-adams";
  if(card.id==="owner:286" && card.name==="Councilor La'shan" && normalizeText(card.rulesText)===normalizeText("When sponsored, you may search through your deck and take one Drakh card of your choice into your hand. If another player controls Councilor La'shan, you may discard this card from your hand as an action to search your deck and take a different Drakh Ambassador into your hand. If a fleet led by Councilor La'shan is neutralized, Councilor La'shan is not neutralized."))return "character.councilor-lashan";
  if(card.id==="owner:1252" && card.name==="Rimush" && normalizeText(card.rulesText)===normalizeText("When sponsored, you may search through your deck and take one Drakh card of your choice into your hand. As an action, you may (permanently) reduce Rimush's printed Leadership by 1 to increase the Military of a fleet he is leading by +3 for the rest of this turn. If another player controls Rimush, you may discard this card from your hand as an action to search your deck and take a different Drakh Ambassador into your hand."))return "character.rimush";
  if(card.id==="owner:1324" && card.name==="Sh'Sak" && normalizeText(card.rulesText)===normalizeText("At the end of the resolution round, if you played an aftermath that was not discarded after play, you may search through your deck and take into your hand one copy of that aftermath. Reshuffle your deck afterwards."))return "character.shsak";
  if(card.id==="owner:1348" && card.name==="Shar'kali" && normalizeText(card.rulesText)===normalizeText("When sponsored, you may search your deck and take one Drakh Group of your choice into your hand. While being attacked with Psi, Shar'kali gains damage resistance equal to half his Psi. If another player controls Shar'kali, you may discard this card from your hand as an action to search your deck and take a different Drakh Ambassador into your hand."))return "character.sharkali";
  if(card.id==="owner:1355" && card.name==="Shiv'kala" && normalizeText(card.rulesText)===normalizeText("When sponsored, you may search through your deck and take one non-ambassador Drakh card of your choice into your hand. Any Drakh player may rotate Shiv'kala to reduce his Unrest by 1. If another player controls Shiv'kala, you may discard this card from your hand as an action to search your deck and take a different Drakh Ambassador into your hand."))return "character.shivkala";
  if(card.id==="owner:808" && card.name==="Lindstrom" && normalizeText(card.rulesText)===normalizeText("Rotate and discard Lindstrom to search your deck and take into your hand the first event you find that gives a bonus to Psi.  Reshuffle your deck afterwards."))return "character.lindstrom";
  if(card.id==="owner:389" && card.name==="Doctor Franklin" && normalizeText(card.rulesText)===normalizeText("Any player may rotate Doctor Franklin as an action to heal any target character as if that character had rotated to heal.  Doctor Franklin is discarded if Stephen Franklin is in play."))return "character.doctor-franklin";
  if(card.id==="owner:812" && card.name==="Lise Hampton" && normalizeText(card.rulesText)===normalizeText("Lise Hampton may not attack. Cards that require Conspiracy Marks require 1 additional Conspiracy Mark to play when they target you or a card in your faction."))return "character.lise-hampton";
  if(card.id==="owner:945" && card.name==="Mr. Chase" && normalizeText(card.rulesText)===normalizeText("Characters in the same faction as Mr. Chase may sponsor Weapon and Armor enhancements at 2 less influence cost.  If Mr. Chase's faction is not at war, his faction may apply 1 additional influence for each turn for each pair of races at war."))return "character.mr-chase";
  if(card.id==="owner:733" && card.name==="John Matheson" && normalizeText(card.rulesText)===normalizeText("As an action, rotate to give a target Crusade character +2 to an ability of your choice while John Matheson remains rotated, or to remove up to 3 points of damage from the target. John Matheson applies double opposition at resolution while opposing a Psi Conflict that targets you."))return "character.john-matheson";
  if(card.id==="owner:734" && card.name==="John Matheson" && normalizeText(card.rulesText)===normalizeText("As an action, rotate to give a target Crusade character +2 to an ability of your choice while John Matheson remains rotated, or to remove up to 3 points of damage from the target. John Matheson applies double opposition at resolution while opposing a Psi Conflict that targets you."))return "character.john-matheson";
  if(card.id==="owner:755" && card.name==="Kirrin" && normalizeText(card.rulesText)===normalizeText("Kirrin acts as a Non-Aligned Ambassador's Assistant for Hyach Ambassadors only. During the Resolution Round, add +1 automatic opposition to any conflict that targets you.  (This does not, by itself, cause that conflict to become contested.)"))return "character.kirrin";
  if(card.id==="owner:882" && card.name==="Matthew Gideon" && normalizeText(card.rulesText)===normalizeText("If you control a Human Fleet and no Psi Corps Fleets, you may sponsor Matthew Gideon at -9 cost. If Matthew Gideon is targeted by the Apocalypse Box, you may promote him at -9 cost. If a fleet led by Matthew Gideon would be neutralized if he readies, he cannot ready."))return "character.matthew-gideon";
  if(card.id==="owner:883" && card.name==="Matthew Gideon" && normalizeText(card.rulesText)===normalizeText("If you control a Human Fleet and no Psi Corps Fleets, you may sponsor Matthew Gideon at -9 cost. If Matthew Gideon is targeted by the Apocalypse Box, you may promote him at -9 cost. If a fleet led by Matthew Gideon would be neutralized if he readies, he cannot ready."))return "character.matthew-gideon";
  if(card.id==="owner:186" && card.name==="Calenn" && normalizeText(card.rulesText)===normalizeText("Rotate and Neutralize this character to cause him to gain +1 Diplomacy.  This character loses 1 Diplomacy whenever any player sponsors a Minbari character."))return "character.calenn";
  if(card.id==="owner:417" && card.name==="Du'Rog" && normalizeText(card.rulesText)===normalizeText("If Du'Rog is discarded from play, you may cause 4 points of damage to any Narn character."))return "character.du-rog";
  if(card.id==="owner:790" && card.name==="Lemm Uh'Ekim" && normalizeText(card.rulesText)===normalizeText("Unique. Cannot be blanked. This character may only ready or be readied during the ready round. As an action, rotate Lemm Uh'Ekim to gain +1 power, but you lose 2 power at the end of the turn."))return "character.lemm-uh-ekim";
  if(card.id==="owner:1628" && card.name==="Vizak" && normalizeText(card.rulesText)===normalizeText("Every time Vizak rotates to support or oppose a conflict, you must apply 1 point of damage to a non-neutralized character you control."))return "character.vizak";
  if(card.id==="owner:1644" && card.name==="Vorlon War Fleet" && normalizeText(card.rulesText)===normalizeText("Any player with 6 or more Vorlon Marks may sponsor this fleet at normal cost if the Shadow War is in effect.  This fleet has 5 damage resistance.  May only be targeted by Vorlon enhancements.  May only be led by Vorlon characters.  This fleet must support a Military conflict requiring Vorlon marks to initiate if any are in play.  May not support any other conflict.  May only oppose conflicts which require Shadow Marks."))return "fleet.vorlon-war-fleet";
  if(card.id==="owner:1333" && card.name==="Shadow Scouts" && normalizeText(card.rulesText)===normalizeText("Any player may sponsor this fleet if they have at least 3 Shadow Marks for normal cost.  This fleet has 1 damage resistance.  May only be targeted by Shadow enhancements.  May only be led by Shadow characters.  All Shadow Fleets gain +1 Military while Shadow Scouts is ready."))return "fleet.shadow-scouts";
  if(card.id==="owner:1334" && card.name==="Shadow Ship" && normalizeText(card.rulesText)===normalizeText("Multiple. Any player with 3 Shadow Marks may sponsor this fleet at normal cost if a Z'ha'dum location is in play. This fleet cannot be led or targeted by a non-Shadow enhancement.  This fleet ignores the first 2 points of damage suffered in any attack. Rotate to add this fleet's Military to any other Shadow Fleet in play. This fleet is neutralized if the fleet it is aiding is neutralized."))return "fleet.shadow-ship";
  if(card.id==="owner:1335" && card.name==="Shadow Strike Fleet" && normalizeText(card.rulesText)===normalizeText("Any player with 4 or more Shadow Marks may sponsor this fleet at normal cost if the Shadow War is in effect.  This fleet has 3 damage resistance.  May only be targeted by Shadow enhancements.  May only be led by Shadow characters.  You may only rotate this fleet to support a Military conflict requiring Shadow Marks, to attack, or to repair."))return "fleet.shadow-strike-fleet";
  if(card.id==="owner:1673" && card.name==="We Have Always Been Here" && normalizeText(card.rulesText)===normalizeText("When you play a non-agenda card, you may play it as if Vorlon Influence was equal to the number of Vorlon Marks in your faction."))return "enhancement.we-have-always-been-here";
  if(card.id==="owner:1632" && card.name==="Vorlon Cruiser" && normalizeText(card.rulesText)===normalizeText("Multiple. Any player with 3 Vorlon Marks may sponsor this fleet at normal cost if a Vorlon location is in play. This fleet cannot be led or targeted by a non-Vorlon enhancement. This fleet ignores the first 3 points of damage suffered in any attack. Rotate to add this fleet's Military and 1 point of damage resistance to any other Vorlon Fleet in play. This fleet is neutralized if the fleet it is aiding is neutralized."))return "fleet.vorlon-cruiser";
  if(card.id==="owner:1642" && card.name==="Vorlon Strike Fleet" && normalizeText(card.rulesText)===normalizeText("Any player with 4 or more Vorlon Marks may sponsor this fleet at normal cost if the Shadow War is in effect.  This fleet has 4 damage resistance.  May only be targeted by Vorlon enhancements.  May only be led by Vorlon characters.  This fleet must support a Military conflict requiring Vorlon Marks to initiate if any are in play.  May not support any other conflict."))return "fleet.vorlon-strike-fleet";

  if(card.id==="owner:601" && card.name==="Greed" && normalizeText(card.rulesText)===normalizeText("Target a Neutral Character with no Destiny Marks. The target gains the text \"Mercenary.\" The target cannot attack. Discard this enhancement if the target is an Inner Circle character."))return "enhancement.greed";
  if(card.id==="owner:1001" && card.name==="No Alternatives" && normalizeText(card.rulesText)===normalizeText("Target a faction with an unrest of 4 or 5.  The target faction cannot discard its agenda, and can only replace the agenda with a Major Agenda.  Discard this enhancement if the target's unrest drops to 2 or lower."))return "enhancement.no-alternatives";
  if(card.id==="owner:1058" && card.name==="Overworked" && normalizeText(card.rulesText)===normalizeText("Target an ambassador whose Ambassador's assistant is not in play.  The controller must apply 1 influence to ready his ambassador each ready round, or he does not ready.  Discard this enhancement when the Ambassador's assistant enters play."))return "enhancement.overworked";
  if(card.id==="owner:1536" && card.name==="Ties to the Mighty" && normalizeText(card.rulesText)===normalizeText("Target a character who cannot become an Inner Circle character.  This enhancement's cost is equal to that character's influence cost.  The target character is no longer restricted against becoming an Inner Circle Character."))return "enhancement.ties-to-the-mighty";
  if(card.id==="owner:1603" && card.name==="Unrelenting Pressure" && normalizeText(card.rulesText)===normalizeText("Target a rotated non-ambassador character and apply any amount of influence.  The target character cannot ready.  Any player may apply 1 more influence than you applied when sponsoring this card to remove it."))return "enhancement.unrelenting-pressure";

  if(card.id==="owner:74" && card.name==="Ancient Rivals" && normalizeText(card.rulesText)===normalizeText("If at least one card requiring Shadow Marks and one card requiring Vorlon Marks were played during this turn, Babylon 5 loses 2 influence.  May only be played once per turn.  (Discard this aftermath after play.)"))return "aftermath.ancient-rivals";
  if(card.id==="owner:97" && card.name==="Associates Revealed" && normalizeText(card.rulesText)===normalizeText("Target an ambassador with a Shadow Mark. The player of that faction must have played a card which required Shadow Marks this turn.The target ambassador loses 2 Diplomacy. His faction and the Shadows lose 1 Influence."))return "aftermath.associates-revealed";
  if(card.id==="owner:145" && card.name==="Blessings" && normalizeText(card.rulesText)===normalizeText("Play after any conflict during which Vorlon Rescue has been played.  Babylon 5 gains 3 influence."))return "aftermath.blessings";
  if(card.id==="owner:181" && card.name==="Burnt Out" && normalizeText(card.rulesText)===normalizeText("Target a non-ambassador participant character. Target's controller can no longer use the target for any actions. The target gains a Doom Mark. Discard this aftermath if the target has no Doom Marks."))return "aftermath.burnt-out";
  if(card.id==="owner:272" && card.name==="Contact First Ones" && normalizeText(card.rulesText)===normalizeText("Play only after the Great Machine conflict, if either you or Babylon 5 gained influence.  Target one character with a Shadow Mark. Convert all the character's Destiny Marks to Doom Marks."))return "aftermath.contact-first-ones";

  if(card.id==="owner:793" && card.name==="Leonard Anderson" && normalizeText(card.rulesText)===normalizeText("Any player who controls a Babylon 5 fleet may sponsor Leonard Anderson at normal cost. As an action, rotate Leonard Anderson and discard a fleet from your hand to search your deck for a Babylon 5 fleet and take it into your hand."))return "character.leonard-anderson";
  if(card.id==="owner:824" && card.name==="Lord Kiro" && normalizeText(card.rulesText)===normalizeText("Rotate and discard Lord Kiro to go through your deck, find The Eye, and play it on your ambassador for no cost, then shuffle your deck."))return "character.lord-kiro";
  if(card.id==="owner:842" && card.name==="Luis Santiago" && normalizeText(card.rulesText)===normalizeText("Luis Santiago cannot become an Inner Circle character.  Rotate Luis Santiago to move any altered Human tension or unrest to the level at which it began the turn."))return "character.luis-santiago";
  if(card.id==="owner:919" && card.name==="Minister Chorlini" && normalizeText(card.rulesText)===normalizeText("As an action, rotate Minister Chorlini and apply 2 influence to search your deck and take into your hand the first fleet with the text \"Can only participate in conflicts targeting you\" (shuffle your deck afterwards). While leading a fleet that is opposing a conflict that targets you, Minister Chorlini has +3 Leadership.  While you control a non-homeworld Centauri Location, you may promote Minister Chorlini at -3 cost."))return "character.minister-chorlini";
  if(card.id==="owner:920" && card.name==="Minister Durano" && normalizeText(card.rulesText)===normalizeText("Strife Marks cannot be attached to this character.  Rotate this character and lose 1 influence to put any contingency card in your discard pile back into your hand."))return "character.minister-durano";
  if(card.id==="owner:132" && card.name==="Biased Reporting" && normalizeText(card.rulesText)===normalizeText("Target your faction.  Rotate and target a conflict.  Any character that attacks one of your participant characters suffers 1 point of damage before the attack is resolved."))return "enhancement.biased-reporting";
  if(card.id==="owner:239" && card.name==="Cocksure" && normalizeText(card.rulesText)===normalizeText("While participating in a conflict that you initiated, your Nightwatch characters have +1 to all non-zero abilities, plus an additional +1 for each Conspiracy Mark they have. This bonus applies only at resolution."))return "enhancement.cocksure";
  if(card.id==="owner:911" && card.name==="Minbari Fighting Pike" && normalizeText(card.rulesText)===normalizeText("Cannot be used with any other Weapon enhancement. Can only target a Minbari or Ranger character or Marcus Cole.  Character gains a Strife Mark.  Character gains an additional Strife Mark while participating in an Intrigue conflict."))return "enhancement.minbari-fighting-pike";
  if(card.id==="owner:950" && card.name==="Munitions Convoy" && normalizeText(card.rulesText)===normalizeText("While this fleet is unneutralized and supporting or opposing a Military conflict, all other Non-Aligned fleets participating on the same side gain +1 Military. If there are any other unneutralized Non-Aligned fleets participating in the conflict on the same side, this fleet cannot be attacked."))return "fleet.munitions-convoy";
  if(card.id==="owner:1599" && card.name==="University Complex" && normalizeText(card.rulesText)===normalizeText("Target a location loyal to its controller's race.  All Aides, Agents and Captains loyal to the target location's race gain +1 to their starting ability.  This bonus is not cumulative with other University Complexes."))return "enhancement.university-complex";
  if (card.id === "owner:90" && card.name === "Arsenal of Yesterdays" && normalizeText(card.rulesText) === normalizeText("As an action, rotate this card to sponsor a Character Enhancement onto one of your characters (as if this card were an Inner Circle character). You may sponsor Character Enhancements on your characters at -1 cost, -4 cost if the target of the enhancement is Corporate or Explorer.")) return "enhancement.arsenal-of-yesterdays";
  if (card.id === "owner:116" && card.name === "Babylon 5 War Council" && normalizeText(card.rulesText) === normalizeText("You cannot sponsor this enhancement if you have any Shadow or Vorlon Marks.  All players with no Shadow or Vorlon Marks may sponsor fleets at 1 less influence cost and their fleets repair 2 points of damage for each point of influence, rather than 1.")) return "enhancement.babylon-5-war-council";
  if (card.id === "owner:1021" && card.name === "Nova Dreadnoughts" && normalizeText(card.rulesText) === normalizeText("Multiple. If you are at war, as an action you may rotate a General you control and discard a card from your hand to return one of your neutralized Nova Dreadnoughts to your hand.")) return "fleet.nova-dreadnoughts";
  if (card.id === "owner:1307" && card.name === "Security Fleet" && normalizeText(card.rulesText) === normalizeText("May only be sponsored if there are at least two Non-Aligned factions in the game. This fleet may attack any Non-Aligned fleet controlled by another player. Other Non-Aligned fleets may attack this fleet in return.")) return "fleet.security-fleet";
  if (card.id === "owner:1647" && card.name === "Vree Saucers" && normalizeText(card.rulesText) === normalizeText("Any player may sponsor this fleet at double normal influence cost.  While ready, any fleet that attacks one of your fleets suffers 1 point of damage after the attack is resolved.")) return "fleet.vree-saucers";
  if (card.id === "owner:998" && card.name === "Nightwatch Agent" && normalizeText(card.boldText) === normalizeText("Nightwatch.") && normalizeText(card.rulesText) === normalizeText("Rotate and discard this character to reverse a change in Human unrest that occurred since your last action.")) return "character.nightwatch-reverse-human-unrest";
  if (card.id === "owner:373" && card.name === "Disaffected Centauri" && normalizeText(card.rulesText) === normalizeText("Multiple.  Each player may only have 1 Disaffected Centauri in play.  While Disaffected Centauri is a member of your Inner Circle, you may sponsor Centauri characters at normal (instead of double) influence cost.  If you use this ability, you cannot apply any other cost reduction.")) return "character.disaffected-centauri";
  if (card.id === "owner:374" && card.name === "Disaffected Human" && normalizeText(card.rulesText) === normalizeText("Multiple.  Each player may only have 1 Disaffected Human in play.  While Disaffected Human is a member of your Inner Circle, you may sponsor Human characters at normal (instead of double) influence cost.  If you use this ability, you cannot apply any other cost reduction.")) return "character.disaffected-human";
  if (card.id === "owner:375" && card.name === "Disaffected Minbari" && normalizeText(card.rulesText) === normalizeText("Multiple.  Each player may only have 1 Disaffected Minbari in play.  While Disaffected Minbari is a member of your Inner Circle, you may sponsor Minbari characters at normal (instead of double) influence cost.  If you use this ability, you cannot apply any other cost reduction.")) return "character.disaffected-minbari";
  if (card.id === "owner:376" && card.name === "Disaffected Narn" && normalizeText(card.rulesText) === normalizeText("Multiple.  Each player may only have 1 Disaffected Narn in play.  While Disaffected Narn is a member of your Inner Circle, you may sponsor Narn characters at normal (instead of double) influence cost.  If you use this ability, you cannot apply any other cost reduction.")) return "character.disaffected-narn";
  if (card.id === "owner:1234" && card.name === "Reprogrammer" && normalizeText(card.rulesText) === normalizeText("If your ambassador is a Psi Cop, you may promote Reprogrammer for 10 influence (no modifiers are applied). The cost for Reprogrammer to promote a Psi Corps character is reduced by an amount equal to the number of Psi Cops in your Inner Circle.")) return "character.reprogrammer";
  if (card.id === "owner:446" && card.name === "Emperor Cartagia" && normalizeText(card.rulesText) === normalizeText("Emperor Turhan is discarded and cannot reenter play once Emperor Cartagia enters play.  Centauri unrest grows by 1 when Emperor Cartagia is sponsored. Emperor Cartagia gains +2 Diplomacy for each Inner Circle Centauri Character who is currently neutralized.")) return "character.emperor-cartagia";
  if (card.id === "owner:719" && card.name === "Isdrell" && normalizeText(card.rulesText) === normalizeText("Any Centauri Emperor may sponsor Isdrell at -3 cost. Isdrell gains +1 Diplomacy, Intrigue, and Psi for every Imperial Telepath character in play, including herself. Isdrell gains +4 Psi while any Centauri Emperor is targeted by a conflict that you did not initiate.")) return "character.isdrell";
  if (card.id === "owner:730" && card.name === "Jecinda" && normalizeText(card.rulesText) === normalizeText("Any Centauri Emperor may sponsor Jecinda at -3 cost. Jecinda gains +1 Psi for every Centauri Seeress character in play, including herself.  Jecinda gains +4 Psi while any Centauri Emperor is targeted by a conflict that you did not initiate.")) return "character.jecinda";
  if (card.id === "owner:774" && card.name === "Lady Timov" && normalizeText(card.rulesText) === normalizeText("For each Wife of Londo in her faction (including herself), Lady Timov gains +1 Diplomacy. Lady Timov gains +2 Diplomacy while your ambassador is a Lord, +4 Diplomacy while your ambassador is a Prime Minister, and +8 Diplomacy while your ambassador is an Emperor")) return "character.lady-timov";
  if (card.id === "owner:780" && card.name === "Lavindra" && normalizeText(card.rulesText) === normalizeText("Rotate Lavindra to provide each Imperial Telepath and Centauri Emperor in play with 2 points of damage resistance. This damage resistance lasts until the end of the turn. Lavindra gains +4 Psi while any Centauri Emperor is targeted by a conflict that you did not initiate.")) return "character.lavindra";
  if (card.id === "owner:978" && card.name === "Nay-Sayer" && normalizeText(card.rulesText) === normalizeText("Target an ambassador. Each time the character's race votes No in a Babylon 5 vote, place a Nay-Sayer Token on this card. The target counts -1 Diplomacy for each Nay-Sayer Token on this card.")) return "enhancement.nay-sayer";
  if (card.id === "owner:1168" && card.name === "Pulling Strings" && normalizeText(card.rulesText) === normalizeText("If target character does not have a Destiny Mark, discard this enhancement.  As an action, the character's controller may rotate this enhancement and apply 2 influence to give the target character +2 Diplomacy for the rest of the turn.")) return "enhancement.pulling-strings";
  if (card.id === "owner:1175" && card.name === "Pushing Limits" && normalizeText(card.rulesText) === normalizeText("Target a participant character.  Once per turn, the target character may, as an action, gain +2 to any ability for the rest of the turn.  At the end of each turn he does so, he suffers 2 points of damage.")) return "aftermath.pushing-limits";
  if (card.id === "owner:1439" && card.name === "Sycophant" && normalizeText(card.rulesText) === normalizeText("Rotate to give your ambassador +1 to all of his non-zero abilities for the rest of this turn. Sycophant may not sustain this action. During each ready round, move Sycophant to the supporting row of the player (if any) with the single most influence.")) return "character.sycophant";
  if (card.id === "owner:1535" && card.name === "Thug" && normalizeText(card.rulesText) === normalizeText("Multiple. This character becomes loyal to your race when you sponsor him. While Thug is a Nightwatch character, he gains +1 Intrigue and a Strife Mark, and may rotate to give a Nightwatch character loyal to your race a Strife Mark for the rest of this turn.")) return "character.thug";
  if (card.id === "owner:211" && card.name === "Censure" && normalizeText(card.rulesText) === normalizeText("Rotate your ambassador and select a target fleet. Call a Babylon 5 vote.  If the vote passes, Babylon 5 gains +1 influence and the target fleet loses Military equal to half Babylon 5's influence, rounded up, to a minimum ability of 1.")) return "enhancement.censure";
  if (card.id === "owner:720" && card.name === "Isolated" && normalizeText(card.rulesText) === normalizeText("Rotate your ambassador and select a target character. Call a Babylon 5 vote.  If the vote passes, B5 gains +1 influence and the target character loses Intrigue equal to half of Babylon 5's influence, rounded up, to minimum ability of 1.")) return "enhancement.isolated";
  if (card.id === "owner:1359" && card.name === "Shunned" && normalizeText(card.rulesText) === normalizeText("Rotate your ambassador and target a character. Call a Babylon 5 vote.  If the passes Babylon 5 gains +1 influence and the target character loses Diplomacy equal to half Babylon 5's influence, rounded up, to a minimum ability of 1.")) return "enhancement.shunned";
  if (card.id === "owner:851" && card.name === "Machiavellian Politics" && normalizeText(card.rulesText) === normalizeText("Hold a Babylon 5 vote.  If the vote passes, Babylon 5 gains +2 influence, and each ambassador who voted against the measure must abstain from the next Babylon 5 vote..")) return "event.machiavellian-politics";
  if (card.id === "owner:1048" && card.name === "Ostracized" && normalizeText(card.rulesText) === normalizeText("Target faction's race must abstain from the next Babylon 5 vote.  Discard after that vote.")) return "aftermath.ostracized";
  if (card.id === "owner:334" && normalizeText(card.rulesText) === normalizeText("The target ambassador's faction must have lost influence as a result of the conflict. The target's controller must discard all free cards drawn during the Draw round. Discard this aftermath when the target's faction initiates and wins a conflict.")) return "aftermath.defeated";
  if (card.id === "owner:411" && normalizeText(card.rulesText) === normalizeText("Multiple. Any player may sponsor this fleet at double normal influence cost.  If Drazi Sunhawk becomes damaged, discard it during next draw round.")) return "fleet.drazi-sunhawk";
  if (card.id === "owner:429" && normalizeText(card.rulesText) === normalizeText("For each ready Inner Circle character the target faction rotates during the Draw round, that player may discard one card from his hand and draw one card from his deck.")) return "enhancement.efficiency";
  if (card.id === "owner:440" && card.name === "Elizabeth Trent" && normalizeText(card.rulesText) === normalizeText("If Elizabeth Trent is not in your Inner Circle during the Draw Round, discard a random card from your hand.  As an action, you may apply any amount of influence to add +1 support to a target conflict for every point of influence applied.")) return "character.elizabeth-trent";
  if (card.id === "owner:670" && normalizeText(card.rulesText) === normalizeText("Multiple. During the draw round you may apply 2 influence to draw the top card from your Crusade pile. (You may only do this once per turn no matter how many copies of this character are in play.)")) return "character.ipx-official";
  if (card.id === "owner:276" && normalizeText(card.rulesText) === normalizeText("If only one player wins a conflict next turn, he gains +1 influence during that turn's draw round.")) return "event.continued-progress";
  if (card.id === "owner:351" && normalizeText(card.rulesText) === normalizeText("Target a player with a Doom mark.  Whenever the player loses a conflict, all of his characters have -1 to each ability on the following turn (minimum 0).")) return "aftermath.despair";
  if (card.id === "owner:454" && normalizeText(card.rulesText) === normalizeText("Target ambassador must apply 1 influence each turn at the beginning of the action round, or his Diplomacy ability for the turn is 0.")) return "aftermath.enrage";
  if (card.id === "owner:539" && normalizeText(card.rulesText) === normalizeText("Requires 1 Shadow Mark to play.  Target any player.  On the next turn, he must initiate a conflict or lose 1 influence.")) return "event.force-the-issue";
  if (card.id === "owner:1390" && normalizeText(card.rulesText) === normalizeText("The target player must apply 1 Influence for no effect as an action each turn, or he must discard his free card during the following Draw round.")) return "enhancement.stagnation";
  if (card.id === "owner:385" && normalizeText(card.rulesText) === normalizeText("The target agenda's controller must apply influence equal to his unrest at the end of each Ready round or the agenda is blanked for the rest of the turn.")) return "enhancement.dissent";
  if (card.id === "owner:983" && normalizeText(card.rulesText) === normalizeText("You may choose to play aftermath cards which target your ambassador on Neroon instead.  If this is done, anytime the card refers to your ambassador, it affects Neroon instead.")) return "character.neroon-aftermath";
  if (card.id === "owner:1179" && normalizeText(card.rulesText) === normalizeText("Target your faction. You may play aftermaths which can normally only target an ambassador on any other character you control instead.")) return "enhancement.quality-leadership";
  if (card.id === "owner:1238" && normalizeText(card.rulesText) === normalizeText("At the end of the Ready round, any play that no longer has the ability to sponsor his agenda has that agenda blanked for the rest of the turn..")) return "enhancement.reservations";
  if (card.id === "owner:1261" && normalizeText(card.rulesText) === normalizeText("Target a Neutral teep who you control. The target gains +2 Psi while opposing a conflict initiated by the Psi Corps faction. The target cannot become a Psi Corps character. The target's faction cannot sponsor Psi Cops.")) return "enhancement.rogue";
  if (card.id === "owner:44" && normalizeText(card.rulesText) === normalizeText("May not target Imperialism. Reveal when you conquer a location from another player to gain +2 influence and draw 3 cards.")) return "contingency.age-of-conquest";
  if (card.id === "owner:86" && normalizeText(card.rulesText) === normalizeText("Target a location you played which was conquered.  The unrest level of the current controller of the location increases by 1.  You may initiate an extra Intrigue conflict each turn.  If you win this conflict by 10 or more, you reconquer the location and this enhancement is discarded.")) return "enhancement.armed-resistance";
  if (card.id === "owner:605" && normalizeText(card.rulesText) === normalizeText("Reveal when the location is targeted by a conflict which could conquer the location.  This card becomes an enhancement which provides the location +10 Military.")) return "contingency.ground-forces";
  if (card.id === "owner:1248" && normalizeText(card.rulesText) === normalizeText("All of your fleets gain +2 Military while attacking Centauri fleets.  Your tension towards the Centauri counts as power.  Gain +2 influence whenever you conquer a Centauri location.")) return "agenda.revenge";
  if (card.id === "owner:1469" && normalizeText(card.rulesText) === normalizeText("If you conquer a homeworld, gain +2 influence.  If you control at least 3 homeworlds, and the homeworld of every faction in the game, you score a Major Victory this turn.")) return "agenda.terra-firma";
  if (card.id === "owner:307" && normalizeText(card.rulesText) === normalizeText("While any player's unrest is at 5, he can be targeted with Lost aftermaths even if the resolving conflict was Won.")) return "enhancement.damaged-from-within";
  if (card.id === "owner:690" && normalizeText(card.rulesText) === normalizeText("Target your agenda.  Discard this enhancement if you have any Shadow or Vorlon Marks.  You may apply additional influence each turn equal to one fifth of your Influence Rating.")) return "enhancement.independent-support";
  if (card.id === "owner:1218" && normalizeText(card.rulesText) === normalizeText("If a player loses Influence from a conflict, that player's faction cannot perform a Build Influence action on the next turn.")) return "enhancement.reeling-from-the-blows";
  if (card.id === "owner:1627" && normalizeText(card.rulesText) === normalizeText("If you initiate a war conflict, and the conflict is successful, your target loses 1 influence.  Apply 5 influence during the draw round, or discard this enhancement.")) return "enhancement.vital-interests";
  if (card.id === "owner:1634" && normalizeText(card.rulesText) === normalizeText("Requires 4 Vorlon marks to play.  Target a character with a Psi of 1 or more.  That characters Psi is raised to 15.")) return "enhancement.vorlon-enhancement";
  if (card.id === "owner:193" && normalizeText(card.rulesText) === normalizeText("You may apply +1 automatic opposition for each location you control to any conflict targeting you, or +2 automatic opposition for each location you control to a Military Conflict targeting you.")) return "character.captain-daniels";
  if (card.id === "owner:562" && normalizeText(card.rulesText) === normalizeText("Must replace G'Kar.  G'Kar must have a Psi above 0.  Transfer all aftermaths, enhancements and marks, then rotate and neutralize G'Kar Enlightened.  Damage to G'Kar Enlightened does not reduce his abilities, unless the damage is enough to neutralize him.  All Strife Marks attached to G'Kar Enlightened are ignored.")) return "character.gkar-enlightened";
  if (card.id === "owner:728" && normalizeText(card.rulesText) === normalizeText("Unique.  Jason Ironheart gains +2 Psi during each ready round.  If Jason Ironheart's Psi is 20 or higher during the resolution round, discard him.  Jason Ironheart cannot become an Inner Circle character.")) return "character.jason-ironheart";
  if (card.id === "owner:825" && normalizeText(card.rulesText) === normalizeText("Replaces Londo Mollari if he has 3 or more Shadow Marks. Transfer all Marks, Aftermaths and Enhancements from Londo Mollari.  Lord Mollari gains Leadership equal to his Shadow Marks.")) return "character.lord-mollari";
  if (card.id === "owner:928" && normalizeText(card.rulesText) === normalizeText("Must replace Zack Allan, transferring all Enhancements and Marks. Mister Allan gains +1 Diplomacy and +1 Intrigue for each Human Nightwatch character in your Inner Circle. Mister Allan loses 3 Intrigue for each character you control who is not Human.")) return "character.mister-allan";
  if (card.id === "owner:556" && normalizeText(card.rulesText) === normalizeText("Rotate a Media card you control and target a faction with a Conspiracy Mark. Raise the Unrest of the target by +1. If the conflict failed by 10 or more raise the target's Unrest by an additional +1. (Discard this aftermath after play.)")) return "aftermath.front-page-exposure";
  if (card.id === "owner:1256" && normalizeText(card.rulesText) === normalizeText("Choose two non-ambassador Inner Circle characters the target controls, at least one of whom must be a participant character.  The target must demote one of the two characters to a supporting character.  (Discard this aftermath after play.)")) return "aftermath.rivalry";
  if (card.id === "owner:1453" && normalizeText(card.rulesText) === normalizeText("Rotate a Techno-mage to play this aftermath on a conflict you initiated. You may neutralize up to one participant of your choice in each faction that does not control a Techno-mage character or fleet. (Discard this aftermath after play.)")) return "aftermath.techno-virus";
  if (card.id === "owner:1622" && normalizeText(card.rulesText) === normalizeText("Target a participant character with a Doom Mark.  The target's highest ability is reduced by 1.  The target faction's unrest increases by +1.  Purge a Doom Mark from the target character.  (Discard this aftermath after play.)")) return "aftermath.vicious-rumors";
  if (card.id === "owner:1668" && normalizeText(card.rulesText) === normalizeText("Target two characters in the initiator's faction. Choose one of the two characters (but not the ambassador) and reduce all of his abilities by an amount equal to both characters' combined Doom Marks. (Discard this aftermath after play.)")) return "aftermath.we-are-both-damned";
  if (card.id === "owner:180" && normalizeText(card.rulesText) === normalizeText("Neutralize a target character who you control. You may restore influence from your applied influence to your available influence, up to the printed influence cost of the target character.")) return "event.burnt-from-both-ends";
  if (card.id === "owner:1214" && normalizeText(card.rulesText) === normalizeText("Target a neutralized character.  Purge a Destiny Mark from one of your characters.  The character becomes face-up and unneutralized but rotated with no damage. The character is no longer participating in any conflict.")) return "event.recover-and-regroup";
  if (card.id === "owner:1279" && normalizeText(card.rulesText) === normalizeText("Target any number of neutralized Inner Circle character characters you control. The characters are rotated, healed and unneutralized, but are demoted to the supporting cards row.")) return "event.scapegoats";
  if (card.id === "owner:1336" && normalizeText(card.rulesText) === normalizeText("Requires 2 Shadow Marks to play.  Target a fleet.  Apply an amount of influence equal to the target fleet's current Military.  If target fleet's current Military is not greater than current Shadow influence, neutralize it.")) return "event.shadow-strike";
  if (card.id === "owner:1640" && normalizeText(card.rulesText) === normalizeText("Requires 2 or more Vorlon Marks on the target neutralized participant Inner Circle character. The character becomes rotated (if ready), unneutralized with no damage.  Discard any enhancement or aftermath targeting this character which can cause damage to this character.")) return "event.vorlon-rescue";
  if (card.id === "owner:1" && normalizeText(card.rulesText) === normalizeText("You must rotate a Nightwatch character to play this event. Search your deck and take into your hand the first two non-event cards you find, of different types, that have the word \"Nightwatch\" (boldface) in their game text or title (Shuffle your deck afterwards.)")) return "event.50-credits-a-week";
  if (card.id === "owner:72" && normalizeText(card.rulesText) === normalizeText("Play after participating in a Crusade, Explorer, or Legacy conflict with a Corporate, Crusade, Explorer, or Legacy character. Select up to two Enhancement cards in your discard pile and place them in your hand. (Discard this aftermath after play.)")) return "aftermath.ancient-data-crystal";
  if (card.id === "owner:425" && normalizeText(card.rulesText) === normalizeText("For each character controlled by another player that was neutralized during your conflict, you may take a character from your discard pile and place it in your hand. For each fleet controlled by another player that was neutralized during your conflict, you may take a fleet from your discard pile and place it in your hand. (Discard this aftermath after play.)")) return "aftermath.eva-salvaging";
  if (card.id === "owner:991" && normalizeText(card.rulesText) === normalizeText("Play on a conflict you initiated which had no target and did not provide you influence or power. Search your deck and take one character loyal to your race into your hand. (Discard this Aftermath after play.)")) return "aftermath.new-uniforms";
  if (card.id === "owner:1085" && normalizeText(card.rulesText) === normalizeText("Target a participant character you control who can be replaced.  Take one character from your deck who can replace the target character and place it in your hand.  Shuffle your deck. (Discard this aftermath after play.)")) return "aftermath.personal-growth";
  if (card.id === "owner:9" && normalizeText(card.rulesText) === normalizeText("As your first or second action, target an Intrigue Conflict initiated by a Centauri player or a Military Conflict initiated by a Narn player. The target conflict is canceled. You may not target a conflict initiated by a player who has 3 or more Vorlon Marks. This event is Irrevocable if the target's initiator has any Doom Marks or Shadow Marks.")) return "event.a-dying-people";
  if (card.id === "owner:21" && normalizeText(card.rulesText) === normalizeText("Each player may only play this event once per turn. For each Techno-mage character and fleet you control, apply +3 opposition to a conflict targeting you, or +3 support for a Crusade or Legacy conflict you initiated.")) return "event.a-warning";
  if (card.id === "owner:915" && normalizeText(card.rulesText) === normalizeText("Target a Psi conflict that is targeting you or a card in your faction. Add up the total current Diplomacy of all characters in your faction, and that of all characters in the conflict initiator's faction. If your total Diplomacy is higher, the Psi Conflict gains +20 opposition.")) return "event.minds-that-matter";
  if (card.id === "owner:1509" && normalizeText(card.rulesText) === normalizeText("Purge a Conspiracy Mark and target a participant character who is opposing a conflict you initiated. The target applies no opposition during resolution. The target remains rotated and is still a participant (e.g., he can still be attacked).")) return "event.the-spiders-web";
  if (card.id === "owner:1714" && normalizeText(card.rulesText) === normalizeText("Target a conflict that targets your race, your faction, or a card in your faction. You and the initiator must have a mutual tension of 1. The conflict must have no support or opposition. Negate the conflict. (The conflict does not resolve.)")) return "event.you-didnt-mean-that";
  if (card.id === "owner:38" && normalizeText(card.rulesText) === normalizeText("If this conflict succeeds, all tensions for all players are lowered by 1. Also if this conflict succeeds, hold a Babylon 5 vote. if the vote passes you and Babylon 5 each gain 2 influence.")) return "conflict.affirmation-of-peace";
  if (card.id === "owner:218" && normalizeText(card.rulesText) === normalizeText("Reveal after a successful Babylon 5 vote. Reduce the tension of all other races toward the Centauri by 1.")) return "contingency.centauri-festival";
  if (card.id === "owner:368" && normalizeText(card.rulesText) === normalizeText("Play on your ambassador.  Reveal this card during a Babylon 5 vote.  Rotate your ambassador.  Cancel the vote.  Lose one power.")) return "contingency.diplomatic-payoff";
  if (card.id === "owner:433" && normalizeText(card.rulesText) === normalizeText("The target character gains +1 Diplomacy.  The target gains an additional +1 Diplomacy each time a Babylon 5 vote passes in which your ambassador voted \"Yes\".")) return "enhancement.elder-statesman";
  if (card.id === "owner:1109" && normalizeText(card.rulesText) === normalizeText("Target your faction.  You may discard this aftermath when it is your turn to vote.  This will cancel a Babylon 5 vote, and all results of that vote.")) return "aftermath.political-pull";
  if (card.id === "owner:559" && normalizeText(card.rulesText) === normalizeText("Play as your first action on a conflict you initiated which has no participation restrictions (besides conflict type).  Reveal when the conflict resolves, if you win by 10 or more.  Gain +1 influence.")) return "contingency.further-gains";
  if (card.id === "owner:1067" && normalizeText(card.rulesText) === normalizeText("Play as your first action on a conflict you initiated which has no participation restrictions (besides conflict type). Reveal when the conflict resolves if you Won. This card becomes a character enhancement on a participant of your choice which provides +1 to all of that character's non-zero abilities.")) return "contingency.parlay-gains";
  if (card.id === "owner:1074" && normalizeText(card.rulesText) === normalizeText("Play as your first action on a conflict you initiated which has no participation restrictions (besides conflict type).  Reveal when the conflict resolves if there are no participants who attacked during the conflict.  Babylon 5 gains +2 influence.")) return "contingency.peace-dividend";
  if (card.id === "owner:1121" && normalizeText(card.rulesText) === normalizeText("Play as your first action on an opposable conflict you initiated.  Reveal when the conflict resolves if participants from three or more factions supported the conflict.  Gain +1 influence.")) return "contingency.power-in-consensus";
  if (card.id === "owner:1192" && normalizeText(card.rulesText) === normalizeText("You may only play this event as your first action during a turn. Target a conflict in play.  If the conflict is Won by 5 or more, the initiator's ambassador gains a Destiny Mark.  If it is Lost by 5 or more, the ambassador gains a Doom Mark.")) return "event.raising-the-stakes";
  if (card.id === "owner:754" && normalizeText(card.rulesText) === normalizeText("Rotate during the Conflict Round to initiate an additional Intrigue conflict. This character automatically supports the conflict using his Intrigue (this makes him a participant). If the conflict succeeds, draw a card.")) return "character.king-arthur";
  if (card.id === "owner:890" && normalizeText(card.rulesText) === normalizeText("Multiple. During the Conflict Round, rotate to initiated an additional Media Diplomacy Conflict targeting a Media Character. Participant Media Characters whose highest base ability is less than 3 cannot be attacked during this conflict. If successful, the target gains +1 Diplomacy.")) return "group.media-circus";
  if (card.id === "owner:1042" && normalizeText(card.rulesText) === normalizeText("Requires 5 Shadow marks to play. All players may initiate any number of conflicts on the next turn. Each player may only initiate one conflict from each source that is not a conflict card.")) return "event.opportunity-for-chaos";
  if (card.id === "owner:1285" && normalizeText(card.rulesText) === normalizeText("Unique. Requires 3 Vorlon Marks to sponsor.  Rotate Sebastian to initiate an additional Diplomacy conflict targeting a character. The conflict has automatic support equal to that character's Destiny Marks. If successful, purge one of that character's Destiny Marks. If it fails, discard Sebastian and the character gains a Vorlon Mark.")) return "character.sebastian";
  if (card.id === "owner:1295" && normalizeText(card.rulesText) === normalizeText("If you did not initiate a conflict this turn, rotate a character with Intrigue to do so immediately.")) return "event.secret-strike";
  if (card.id === "owner:400" && normalizeText(card.rulesText) === normalizeText("Any ISA Member may sponsor Dr. Sarah Chambers at normal cost. As an action, rotate Dr. Sarah Chambers and target a conflict. When your participants in that conflict are attacked, they take 1 less damage. Or rotate Dr. Sarah Chambers as an action to remove all damage or 1 severe damage from a character, or to unneutralize a neutralized character who has no severe damage tokens.")) return "character.dr-sarah-chambers";
  if (card.id === "owner:401" && normalizeText(card.rulesText) === normalizeText("Any ISA Member may sponsor Dr. Sarah Chambers at normal cost. As an action, rotate Dr. Sarah Chambers and target a conflict. When your participants in that conflict are attacked, they take 1 less damage. Or rotate Dr. Sarah Chambers as an action to remove all damage or 1 severe damage from a character, or to unneutralize a neutralized character who has no severe damage tokens.")) return "character.dr-sarah-chambers";
  if (card.id === "owner:887" && normalizeText(card.rulesText) === normalizeText("Any player may apply 6 influence to remove one point of severe damage from any target character with no Shadow or Vorlon Marks. Any player may apply 6 influence to remove all normal damage from any ready character with no Shadow or Vorlon Marks.")) return "enhancement.med-lab";
  if (card.id === "owner:1401" && normalizeText(card.rulesText) === normalizeText("Rotate to remove all damage tokens from a character who has not been neutralized, or up to 2 severe damage tokens from a neutralized character.  Any player may rotate Stephen Franklin as an action to heal the player's ambassador (as above) if the ambassador is injured.")) return "character.stephen-franklin";
  if (card.id === "owner:372" && normalizeText(card.rulesText) === normalizeText("Requires 1 Vorlon Mark to play.  You may rearrange the order in which conflicts will be resolved this turn.  You must designate the new sequence when you play this card.")) return "event.directing-events";
  if (card.id === "owner:646" && normalizeText(card.rulesText) === normalizeText("Target a conflict initiated by an agenda.  Apply influence equal to the cost of the conflict.  No player may gain influence from that conflict this turn.")) return "event.hollow-victory";
  if (card.id === "owner:1107" && normalizeText(card.rulesText) === normalizeText("Change the target of a conflict that targets a faction to another faction of the same race that is a valid target for the conflict.")) return "event.pointing-fingers";
  if (card.id === "owner:1532" && normalizeText(card.rulesText) === normalizeText("Target a conflict you initiated from a conflict card. The conflict must have no support or opposition. Discard the conflict. (The conflict and any other effects of the card are negated).")) return "event.this-was-a-mistake";
  if (card.id === "owner:1549" && normalizeText(card.rulesText) === normalizeText("Target a conflict which was not generated by a conflict or event card.  Apply influence equal to 3 plus the cost to initiate the conflict.  The conflict does not resolve.")) return "event.too-predictable";
  if (card.id === "owner:1551" && normalizeText(card.rulesText) === normalizeText("Limited. Target a Participant Character with a base Psi of 13 or higher in a faction with no Shadow Marks. The target gains a Vorlon Mark and a Strife Mark. During each Ready Round, remove up to 5 damage or 2 severe damage from the character.")) return "aftermath.touched-by-vorlons";
  if (card.id === "owner:93" && normalizeText(card.rulesText) === normalizeText("Target a character.  If successful, this conflict becomes a character enhancement.  The enhancement prevents that character from attacking any of your characters.  If this conflict succeeds by 10 or more, the character also cannot oppose any conflict you initiate.")) return "conflict.asimov-laws";
  if (card.id === "owner:135" && normalizeText(card.rulesText) === normalizeText("Target one fleet you control.  If you win by 5 or more, this conflict becomes a fleet enhancement for that fleet.  During each ready round, place a bio-weapon token on the fleet.  The target fleet gains +1 Military for each bio-weapon token to a maximum of +5.  If you lose by 5 or more, discard one supporting or non-ambassador Inner Circle character.")) return "conflict.bio-weapon-discovery";
  if (card.id === "owner:254" && normalizeText(card.rulesText) === normalizeText("If this conflict succeeds by 5 or more, this card becomes aftermath targeting your ambassador.  Your ambassador may sponsor characters from any race whose ambassador is not in play at 2 less influence cost.")) return "conflict.compatible-goals";
  if (card.id === "owner:381" && normalizeText(card.rulesText) === normalizeText("Target another player's ambassador. Diplomacy may be used to support or oppose the conflict.  If successful, this card becomes an aftermath on the target ambassador, reducing all his abilities by 1 per 5 points by which the conflict succeeded (to a minimum of 0).")) return "conflict.dishonor";
  if (card.id === "owner:1354" && normalizeText(card.rulesText) === normalizeText("Unique. If successful, your ambassador gains a Vorlon Mark, and Babylon 5 and the Vorlons each gain +1 influence. If successful, this card becomes a Global Aftermath which gives any opposable conflict requiring Shadow Marks automatic opposition equal to Vorlon influence plus Babylon 5 influence.")) return "conflict.shining-beacon-in-space";
  if (card.id === "owner:192" && normalizeText(card.rulesText) === normalizeText("Babylon 4 Conflict. If successful, this card becomes a Won Aftermath targeting your faction. You may discard this aftermath as an action to prevent all players from checking for victory this turn.")) return "conflict.cannot-run-out-of-time";
  if (card.id === "owner:665" && normalizeText(card.rulesText) === normalizeText("If successful, this card becomes a faction enhancement which you can rotate to apply 2 Intrigue support or opposition to any Intrigue conflict.")) return "conflict.hunter-prey";
  if (card.id === "owner:1136" && normalizeText(card.rulesText) === normalizeText("If successful, this conflict becomes a Faction Enhancement targeting you with a Probe Token on it for each point by which the conflict succeeded. As an action, rotate this enhancement and remove any number of Probe Tokens to provide +1 support or opposition to a target conflict for each Probe Token removed. Discard this enhancement if it has no Probe Tokens.")) return "conflict.probes";
  if (card.id === "owner:1368" && normalizeText(card.rulesText) === normalizeText("Target a character.  If successful, this conflict becomes an aftermath affecting the target character. At the end of each turn's resolution round, the target character suffers 1 point of damage.")) return "conflict.slow-poison";
  if (card.id === "owner:1667" && normalizeText(card.rulesText) === normalizeText("Babylon 4 Conflict. If successful, this card becomes a Won Aftermath targeting your faction. As an action, you may discard this aftermath to fully heal a character you control and/or discard one aftermath or enhancement of your choice attached to that character.")) return "conflict.watch-your-back";
  if (card.id === "owner:1725" && normalizeText(card.rulesText) === normalizeText("Up to 12 Zathras cards may be in play at a time.  May replace any Zathras you control.  A Replaced Zathras may return to play.  If you Replace a Zathras, you may apply 3 Influence to put the Zathras being replaced back in your hand.  Rotate this character and target another Zathras.  Rotate the targeted character for no effect.")) return "character.z-prime-athras";
  if (card.id === "owner:1722" && normalizeText(card.rulesText) === normalizeText("Up to 12 Zathras cards may be in play at a time.  May replace any Zathras you control.  A Replaced Zathras may return to play.  If you Replace a Zathras, you may apply 3 Influence to put the Zathras being replaced back in your hand. Rotate this character and target a conflict.  All characters participating in that conflict apply 1 less support or opposition than normal (to a minimum of 0).")) return "character.zat-hras";
  if (card.id === "owner:1723" && normalizeText(card.rulesText) === normalizeText("Up to 12 Zathras cards may be in play at a time.  May replace any Zathras you control.  A Replaced Zathras may return to play.  If you Replace a Zathras, you may apply 3 Influence to put the Zathras being replaced back in your hand.  Rotate this character, apply 3 Influence and target a player.  That player must shuffle his deck.")) return "character.zath-ras";
  if (card.id === "owner:1728" && normalizeText(card.rulesText) === normalizeText("Up to 12 Zathras cards may be in play at a time.  May replace any Zathras you control.  A Replaced Zathras may return to play.  If you Replace a Zathras, you may apply 3 Influence to put the Zathras being replaced back in your hand. Rotate this character and target another character.  The targeted character cannot attack any character in your faction for the rest of the turn.")) return "character.zathr-as";
  if (card.id === "owner:1724" && normalizeText(card.rulesText) === normalizeText("Up to 12 Zathras cards may be in play at a time.  May replace any Zathras you control.  A replaced Zathras may return to play.  If you replace a Zathras, you may apply 3 Influence to put the Zathras being replaced back in your hand.  Rotate to increase the cost for all players to play events by +1 for the rest of the turn.")) return "character.zathra-s";
  if (card.id === "owner:195" && normalizeText(card.rulesText) === normalizeText("Must replace your Elizabeth Lochley, transferring all attached cards and marks.  Babylon 5 has +1 influence while Captain Lochley is in play. As an action, rotate to apply support to a Crusade conflict equal to Babylon 5's influence. At resolution of any conflict targeting one of your characters, you may apply additional opposition to the conflict equal to Babylon 5's influence.")) return "character.captain-lochley";
  if (card.id === "owner:196" && normalizeText(card.rulesText) === normalizeText("Must replace your Elizabeth Lochley, transferring all attached cards and marks.  Babylon 5 has +1 influence while Captain Lochley is in play. As an action, rotate to apply support to a Crusade conflict equal to Babylon 5's influence. At resolution of any conflict targeting one of your characters, you may apply additional opposition to the conflict equal to Babylon 5's influence.")) return "character.captain-lochley";
  if (card.id === "owner:232" && normalizeText(card.rulesText) === normalizeText("Only Human factions may play this card. Must replace Zack Allan or Mister Allan, transferring all attached cards and marks, except Conspiracy Marks. Promote Chief Allan when he enters play. Chief Allan counts +1 Intrigue for every 2 points of Babylon 5 Influence, +1 Diplomacy for every 4 points of Babylon 5 Influence, and +1 damage resistance for every 5 points of Babylon 5 Influence.")) return "character.chief-allan";
  if (card.id === "owner:281" && normalizeText(card.rulesText) === normalizeText("May replace Hedronn, transferring all attached cards and marks. Remove Hedronn from the game. You must purge one of your Vorlon Marks (if you have any) when Coplann enters play. When attacked, Coplann has +1 damage resistance for each Warrior Caste character in your Inner Circle.")) return "character.coplann";
  if (card.id === "owner:392" && normalizeText(card.rulesText) === normalizeText("May replace Private Durman. Remove Private Durman from the game.  Rotate and discard Dodger to discard one Lost Aftermath from a character you control.")) return "character.dodger";
  if (card.id === "owner:67" && normalizeText(card.rulesText) === normalizeText("Apply 10 influence to replace Neroon if he is your ambassador, transferring all attached cards and marks. You may sponsor Minbari fleets and Warrior Caste characters at -1 cost, or at -2 cost while Alyt Neroon is leading a fleet.")) return "character.alyt-neroon";
  if (card.id === "owner:103" && normalizeText(card.rulesText) === normalizeText("Must replace Vir Cotto, transferring all attached cards and marks. When he rotates to enhance the Centauri Ambassador, Attache Cotto reduces costs by an additional 1 or increases the ambassador's abilities by an additional +1. For each 2 points of Diplomacy he has, he gains +1 damage resistance, usable only when being attacked.")) return "character.attache-cotto";
  if (card.id === "owner:194" && normalizeText(card.rulesText) === normalizeText("Discard Captain Ivanova if your ambassador is not Human. Must either: replace Susan Ivanova if she has 2 or more Destiny Marks, or replace Commander Ivanova. Transfer all attached cards and marks. Whenever you win a war conflict, or a Military Conflict initiated by another player that targets you is lost, gain +1 influence and reduce your Unrest by 1.")) return "character.captain-ivanova";
  if (card.id === "owner:200" && normalizeText(card.rulesText) === normalizeText("Apply 11 influence to replace Jeffrey Sinclair, transferring all attached cards and marks. Rotate Captain Sinclair and choose a conflict that targets a player other than its initiator. Apply opposition to the conflict equal to Babylon 5's influence. Captain Sinclair gains +1 damage resistance for each of his Destiny Marks and Vorlon Marks.")) return "character.captain-sinclair";
  if (card.id === "owner:1133" && normalizeText(card.rulesText) === normalizeText("Apply 14 influence to replace your Londo or Lord Mollari.  Transfer all marks, aftermaths and enhancements.   Purge all your Shadow Marks.  The Shadows lose 1 Influence and Mollari gains +1 Diplomacy for each mark purged.  Remove from play all cards you control which provide or require Shadow marks, Including any Major Agenda.  Your faction cannot gain any Shadow Marks.")) return "character.prime-minister-mollari";
  if (card.id === "owner:564" && normalizeText(card.rulesText) === normalizeText("Must replace G'Kar Enlightened, transferring any attached cards and marks you choose. Rotate G'Kar the Prophet: Narn characters you control cannot be attacked while he remains rotated. (This action cannot be sustained.)")) return "character.gkar-the-prophet";
  if (card.id === "owner:802" && normalizeText(card.rulesText) === normalizeText("May replace Lt. David Corwin, transferring all attached cards and marks.  Rotate Lieutenant Corwin and target one of your Inner Circle characters to either give that character +1 Diplomacy, Intrigue, and Leadership while Lieutenant Corwin remains rotated, or to allow the character, later this turn, to apply 1 influence less than usual when sponsoring a card.")) return "character.lieutenant-corwin";
  if(card.id==="owner:613" && normalizeText(card.rulesText)===normalizeText("Target another race. If successful, players of that race lose 1 influence, and you gain +1 influence if you win by 5-9, or +2 influence if you win by 10 or more.  If unsuccessful, exchange recipients of these effects.  If one or more fleet attacks occur, Babylon 5 loses 1 influence and all players' tensions grow by 1 toward the race of the fleet that first attacked."))return "conflict.gunboat-diplomacy";
  if(card.id==="owner:758" && normalizeText(card.rulesText)===normalizeText("Your ambassador gains +2 intrigue.  Apply 7 influence to initiate an Intrigue conflict.  If you win by 5 or more, your target must either discard an Inner Circle character, or you gain +1 influence and your target loses 1 influence."))return "agenda.knowledge-is-power";
  if(card.id==="owner:807" && normalizeText(card.rulesText)===normalizeText("Target a player with whom you have a tension of 3 or higher.  No other player may participate in the conflict.  Tensions between the two races increase by 1.  Babylon 5 loses 1 influence.  If uncontested, your target loses 2 influence.  Gain +1 influence if you win the conflict by 10 or more."))return "conflict.limited-strike";
  if(card.id==="owner:1269" && normalizeText(card.rulesText)===normalizeText("Participant characters in your faction who are attacked have damage resistance equal to half the number of Non-Aligned species in your Inner Circle. Count each 2 Non-Aligned ambassadors in your Inner Circle as 1 power."))return "agenda.safety-in-numbers";
  if(card.id==="owner:1481" && normalizeText(card.rulesText)===normalizeText("Psi Corps Enhancement. You may sponsor this enhancement for free and without rotating an Inner Circle Character. Target The Corps is Mother. As an action, you may discard this enhancement and The Corps is Mother (from play) to search your deck, place one Agenda from it that you could sponsor into play, take one Psi Cop and one Psi Corps Group into your hand, and no player may target you with an event as his next action. (Shuffle your deck afterwards.)"))return "enhancement.the-corps-is-father";
  if (card.id === "owner:1134" && normalizeText(card.rulesText) === normalizeText("Apply 15 influence, minus 1 for each Lord, Lady, or Minister you control, to replace Lord Refa if he is your ambassador, transferring all attached cards and marks. For each mark type transferred, Prime Minister Refa gains an additional mark of that type. Your cost to sponsor and promote Lords, Ladies, and Ministers is reduced by an amount equal to Prime Minister Refa's Destiny Marks.")) return "character.prime-minister-refa";
  if (card.id === "owner:223" && normalizeText(card.rulesText) === normalizeText("Requires 4 Shadow Marks to play.  Target a player with unrest of 3 or higher.  He must reveal his current hand to you.  If he currently has an agenda in play, and has a legal replacement in his hand, you may replace it for him. If he does not have an agenda in play, you may play any legal agenda in his hand for him.")) return "event.change-of-direction";
  if (card.id === "owner:955" && normalizeText(card.rulesText) === normalizeText("Cannot be reversed. Reveal cards one by one from the top of your deck until you reveal a character, then restore any amount of your spent influence, up to the character's printed cost. Take that character into your hand, then discard all of the other revealed cards.")) return "event.my-good-friend";
  if (card.id === "owner:1399" && normalizeText(card.rulesText) === normalizeText("Target a player. If successful, the target must go through his deck and show all players every agenda card in it. He must also reveal every agenda card in his hand. Reshuffle the deck afterwards.")) return "conflict.stealing-secrets";
  if (card.id === "owner:1435" && normalizeText(card.rulesText) === normalizeText("Target another player.  If successful, he must reveal his hand to you. If he has a location in his hand that is playable, it is brought into play under his control during the resolution round at no cost.")) return "conflict.survey-in-force";
  if (card.id === "owner:1679" && normalizeText(card.rulesText) === normalizeText("Requires 2 Destiny Marks. Any player may be supported in this conflict.  Only Legacy and Crusade characters may participate in this conflict, using their single highest ability. The player with the single most support gains +1 influence. Also, he may look at the hand of one player in the game, and may choose to discard 1 card of his choice found in that hand.")) return "conflict.well-of-forever";
  if (card.id === "owner:450" && normalizeText(card.rulesText) === normalizeText("Must replace Prime Minister Refa, transferring all attached cards and marks. Rotate to return another player's face-down contingency card to the top of his deck. Your minimum power required to score a Standard Victory is 19. To score a Major Victory, you need at least 19 power and at least 9 more than each other player. Ignore these power minimums if you fulfill an agenda's victory conditions.")) return "character.emperor-refa";
  if (card.id === "owner:796" && normalizeText(card.rulesText) === normalizeText("Rotate Lethke Zum Bartrado to look at the top card of each player's deck. Place one of those cards under him, and put the rest back on top of those player's decks. Lethke Zum Bartrado cannot take this action if there is already a card from any player's deck under him. If Lethke Zum Bartrado is neutralized, return the card to the top of its owner's deck.")) return "character.lethke-zum-bartrado";
  if (card.id === "owner:1154" && normalizeText(card.rulesText) === normalizeText("Rotate this enhancement and one or more teeps you control to look at one face-down contingency card in play.  The teeps you rotate for this action must have a total Psi higher than the highest current Psi and the highest current Intrigue in the faction that controls the contingency.")) return "enhancement.psi-spies";
  if (card.id === "owner:1557" && normalizeText(card.rulesText) === normalizeText("Apply 4 influence to rotate Trakis, target a contingency, and guess the target's title. Look at the target. If you guessed correctly, shuffle the target back into its controller's deck. If the target was on a Centauri card, or a card controlled by a Centauri faction, discard it instead. If you did not guess the title correctly, return the target (face-down).")) return "character.trakis";
  if (card.id === "owner:1581" && normalizeText(card.rulesText) === normalizeText("Target a race other than your own.  Only members of the target race may oppose this conflict.  During this conflict, ignore effects which would reduce the damage your participant characters and fleets take during attacks. If successful, look at the hand of every player of that race. If you win by 15 or more, gain +1 influence.")) return "conflict.undercover-investigation";
  if (card.id === "owner:1124" && normalizeText(card.rulesText) === normalizeText("Requires 3 Shadow Marks to play.  Target one player.  If successful, look at one player's hand and, for each 5 points by which this conflict succeeded, discard one card of your choice.")) return "conflict.precision-strike";
  if (card.id === "owner:1464" && normalizeText(card.rulesText) === normalizeText("Target another player.  If successful, the target player must show you a number of random cards from his hand equal to the base Psi score of the character you first rotated to support the conflict (up to his entire hand).  Select and discard one of the cards.")) return "conflict.telepathic-scan";
  if (card.id === "owner:1513" && normalizeText(card.rulesText) === normalizeText("Target your ambassador's assistant. As an action, rotate the target and apply 4 influence to look at another player's hand. You may then apply 1 influence to place one Event card of your choice that you find there on top of that player's deck. You may not use this ability on a race-specific event or an event with \"Irrevocable\" in its effect text.")) return "enhancement.the-truth-is-out";
  if (card.id === "owner:1587" && normalizeText(card.rulesText) === normalizeText("Rotate this enhancement to initiate an Intrigue conflict targeting another player. If this conflict succeeds, look at the target's hand. He must discard each card in his hand which is identical to a face-up card in play that he controls.")) return "enhancement.underutilized-resources";
  if (card.id === "owner:1626" && normalizeText(card.rulesText) === normalizeText("Target another faction. Any Seeress or Techno-Mage may participate using her highest ability, which is doubled (during resolution). Seeress and Techno-Mage participants cannot be attacked (in this conflict). If successful, look at the top 10 cards of the target's deck. For each Seeress or Techno-Mage that supported the conflict, you may discard 1 of the cards. Place the remaining cards on top of his deck, in any order you choose.")) return "conflict.visions-in-time";
  if (card.id === "owner:220" && normalizeText(card.rulesText) === normalizeText("Rotate Centauri Telepath to look at 3 random cards from one player's hand.  You may place one of these cards on the top of his deck.")) return "character.centauri-telepath";
  if (card.id === "owner:636" && normalizeText(card.rulesText) === normalizeText("Requires 2 Vorlon Marks to play.  Apply up to 5 influence per player.  You may look at a number of cards from the top of each player's deck equal to the amount of influence you applied for that player.  Replace the cards in any order you desire.")) return "event.hidden-knowledge";
  if (card.id === "owner:693" && normalizeText(card.rulesText) === normalizeText("Target a player with a Doom Mark. Look at the player's hand, and discard all but one copy of each event in his hand.")) return "event.inflexible-plans";
  if (card.id === "owner:823" && normalizeText(card.rulesText) === normalizeText("If successful, this conflict becomes a faction enhancement for you.  This enhancement allows you to, once per turn, look at the top card of your deck, then replace it either at the top or bottom of your deck.")) return "conflict.looking-ahead";
  if (card.id === "owner:1372" && normalizeText(card.rulesText) === normalizeText("Target a character you control with a Conspiracy Mark. You may rotate the target to look at one face-down Contingency Card in play.")) return "enhancement.snoop";
  if (card.id === "owner:859" && normalizeText(card.rulesText) === normalizeText("Multiple. This character becomes loyal to your race when you sponsor him. While Malcontent is a Nightwatch character, he gains +1 Diplomacy and +1 Intrigue, and inflicts +3 extra damage when attacking a target who is not loyal to your race.")) return "character.malcontent";
  if (card.id === "owner:994" && normalizeText(card.rulesText) === normalizeText("Target a character you control who is loyal to your race. Reveal after the target attacks a character loyal to a race other than the target's race. The target gains the text Nightwatch.")) return "contingency.newtons-third-law";
  if (card.id === "owner:999" && normalizeText(card.rulesText) === normalizeText("Multiple. Each player may only control one copy of this group. When a character that you control becomes Nightwatch, choose to give that character one of the following: +2 Diplomacy; +1 Intrigue; or a Conspiracy Mark.")) return "group.nightwatch-collaborators";
  if (card.id === "owner:1371" && normalizeText(card.rulesText) === normalizeText("Multiple. This character becomes loyal to your race when you sponsor him. While Sniper is a Nightwatch character, he gains +1 Intrigue and a Strife Mark. While Sniper is a Nightwatch character, you may rotate him and apply 4 influence to inflict 1 point of damage on a target character. Reduce this cost by 1 if the target is not loyal to your race, and by 1 if you are at war with the target's race.")) return "character.sniper";
  if (card.id === "owner:1709" && normalizeText(card.rulesText) === normalizeText("No human faction may play this event. Target a character you control who is loyal to your race. The target permanently gains the text Nightwatch.")) return "event.xenophobia";

  if (card.id === "owner:230" && normalizeText(card.rulesText) === normalizeText("Purge any number of Destiny Marks from a character you control. You may purge up to twice as many Doom Marks from any combination of characters you control.")) return "event.cheat-fate";
  if (card.id === "owner:876" && normalizeText(card.rulesText) === normalizeText("Every player with an Unrest of 4 loses 1 influence. Every player with an Unrest of 5 loses 3 influence. You may choose to have such players lose that much power instead.")) return "event.mass-rioting";
  if (card.id === "owner:1388" && normalizeText(card.rulesText) === normalizeText("Requires 3 Shadow Marks to play.  Target all players who do not have any Shadow or Vorlon Marks. Their unrest increases by an amount equal to Shadow Influence divided by 10 (.5 rounds up).")) return "event.spread-unrest";
  if (card.id === "owner:1681" && normalizeText(card.rulesText) === normalizeText("Any player who wishes rotates his ambassador.  Each ambassador who rotates gains a Shadow Mark.  The Shadows gain +1 influence for each mark taken.")) return "event.what-do-you-want";
  if (card.id === "owner:1686" && normalizeText(card.rulesText) === normalizeText("Any player who wishes rotates his ambassador.  Each ambassador who rotates gains a Vorlon Mark.  The Vorlons gain +1 influence for each mark taken.")) return "event.who-are-you";

  if (card.id === "owner:326" && normalizeText(card.rulesText) === normalizeText("Multiple. This character becomes loyal to your race when you sponsor him. While Deep Agent is a Nightwatch character, he gains +2 Intrigue. While Deep Agent is a Nightwatch character, you may rotate him, apply 4 influence, and target a player not of your race to cause that player to draw no free cards this turn.")) return "character.deep-agent";
  if (card.id === "owner:988" && normalizeText(card.rulesText) === normalizeText("Each player may, once per turn as an action, apply 5 influence to cause any player to immediately draw a card from his deck.")) return "enhancement.new-opportunities";
  if (card.id === "owner:1223" && normalizeText(card.rulesText) === normalizeText("Limited. Target another player.  During this turn's Draw Round, if that player spends influence to draw one or more additional cards, you draw 3 additional cards.")) return "event.relaxation";
  if (card.id === "owner:1394" && normalizeText(card.rulesText) === normalizeText("You cannot play this card if you are an ISA member. Rotate your ambassador to draw a card. Or target a character to give him +2 to one ability of your choice for the rest of this turn. Or remove all severe damage from one of your Inner Circle characters.")) return "event.state-visit";
  if (card.id === "owner:1507" && normalizeText(card.rulesText) === normalizeText("Before drawing your first free card in the Draw round, you may name a card type. If you do so, show your free card to all players. If it matches the card type you named, immediately draw an additional free card.")) return "group.the-right-contacts";

  if (card.id === "owner:88" && normalizeText(card.rulesText) === normalizeText("Target a race toward whom you have a tension of 4 or more. Rotate your ambassador to sponsor a fleet. The cost is reduced by one for each fleet in play loyal to the target race. Players of other races may increase their tension toward you by one.")) return "event.arms-race";
  if (card.id === "owner:1432" && normalizeText(card.rulesText) === normalizeText("Rotate to place a Chaos Token on this character. Remove any number of Chaos Tokens from this character to reduce the cost of the next Character Enhancement he sponsors this turn by an equal amount.  Character Enhancements sponsored by this character gain the effect text Irrevocable.")) return "character.surgeon-of-darkness";
  if (card.id === "owner:1559" && normalizeText(card.rulesText) === normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Rotate with a character when you sponsor a card besides a character. Reduce the cost of that card by the number of Trade Pacts in play.")) return "location.transfer-point-io";
  if (card.id === "owner:1583" && normalizeText(card.rulesText) === normalizeText("Discard this group if it is in the same faction as a Psi Cop. While ready, your cost to sponsor and promote Neutral teeps is reduced by 2. Rotate this group and target a Neutral teep. The target cannot be attacked using Psi for the rest of this turn.")) return "group.underground-railroad";
  if (card.id === "owner:1649" && normalizeText(card.rulesText) === normalizeText("Your cost to sponsor and promote Wade is reduced by an amount equal to your race's tension level with the race (if any) with the single highest total Psi in play.")) return "character.wade";

  if (card.id === "owner:37" && normalizeText(card.rulesText) === normalizeText("Rotate your ambassador to sponsor or promote a character at a cost reduced by half the ambassador's Diplomacy.")) return "event.affirm-alliance";
  if (card.id === "owner:294" && normalizeText(card.rulesText) === normalizeText("Discard any number of Chaos Tokens when you play this card. The cost for your next sponsor or promote action this turn is reduced by 2 for every Chaos Token you discard. You may apply 3 influence to draw a card.")) return "event.crawling-chaos";
  if (card.id === "owner:643" && normalizeText(card.rulesText) === normalizeText("Ready all of your Inner Circle characters who rotated to sponsor or promote a card this turn. For the rest of this turn, your supporting characters can sponsor and promote cards as if they were Inner Circle characters.")) return "event.hindsight";
  if (card.id === "owner:1311" && normalizeText(card.rulesText) === normalizeText("Sponsor or promote a character loyal to a race other than your own as if they were loyal to your own race (you do not have to apply double influence). You cannot apply any other cost reductions to this action.")) return "event.seductive-arguments";
  if (card.id === "owner:187" && normalizeText(card.rulesText) === normalizeText("Rotate Caliban and target any character. The target character inflicts no additional damage due to any Strife Marks for the rest of the turn. Caliban may sustain this action. Caliban suffers 2 less damage during attacks for each Strife Mark attached to his opponent.")) return "character.caliban";
  if (card.id === "owner:561" && normalizeText(card.rulesText) === normalizeText("Any ready fleet led by  G'Drog can take damage in place of any Narn fleet being attacked.  G'Drog's fleet is then rotated.")) return "character.gdrog";
  if (card.id === "owner:792" && normalizeText(card.rulesText) === normalizeText("Lennier's intrigue may only be used to oppose Intrigue conflicts.  While Lennier is ready, Lennier may take all damage inflicted in an attack on Delenn in her place. He then rotates.")) return "character.lennier";
  if (card.id === "owner:959" && normalizeText(card.rulesText) === normalizeText("Whenever any Narn Character is damaged, you may rotate Na'Far to reduce the damage inflicted by 3 (to a minimum of 0).")) return "character.nafar-starting";
  if (card.id === "owner:960" && normalizeText(card.rulesText) === normalizeText("While ready, you may cause any Narn character who is attacked to suffer 3 less damage.  Rotate Na'Far when this effect is used..")) return "character.nafar-supporting";
  if (card.id === "owner:310" && normalizeText(card.rulesText) === normalizeText("Target a conflict. All participants who are opposing the conflict apply additional opposition and gain additional damage resistance while being attacked this turn equal to one less than the initiator's unrest.")) return "event.dangerous-game";
  if (card.id === "owner:437" && normalizeText(card.rulesText) === normalizeText("Psi Corps Fleet. May only be led by a teep. Elite Black Omega may participate in Psi conflicts and Intrigue conflicts (using Military). Elite Black Omega has damage resistance equal to its leader's Conspiracy Marks.")) return "fleet.elite-black-omega";
  if (card.id === "owner:584" && normalizeText(card.rulesText) === normalizeText("May replace Na'Kal, transferring all attached cards and marks. Remove Na'Kal from the game. Any fleet led by General Na'Tok has +1 damage resistance for each Strife Mark attached to him.")) return "character.general-natok";
  if (card.id === "owner:773" && normalizeText(card.rulesText) === normalizeText("Must replace Na'Toth, transferring all attached cards and marks. Treat as a Lady. Lady Na'Toth has damage resistance equal to the highest tension toward the Narn race among the races being played.")) return "character.lady-natoth";
  if (card.id === "owner:1538" && normalizeText(card.rulesText) === normalizeText("Target a character or fleet. The target gains +1 damage resistance for each Time Stabilizer that targets a card in your faction (including this one). This damage resistance is usable only while the target is participating in a Babylon 4 Conflict.")) return "enhancement.time-stabilizer";
  if (card.id === "owner:151" && normalizeText(card.rulesText) === normalizeText("Multiple. Rotate this character and apply 5 influence to attack any target Human teep or target Neutral teep using Psi. Characters in the target's faction may attack this Bloodhound in return (using Psi). May not attack Psi Corps characters.")) return "character.bloodhound";
  if (card.id === "owner:614" && normalizeText(card.rulesText) === normalizeText("Gyor has 2 points of damage resistance.  Rotate Gyor to attack any (non-neutralized) character who has one or more Doom Marks using Diplomacy.  Any character can then rotate to attack Gyor using Diplomacy.")) return "character.gyor";
  if (card.id === "owner:1568" && normalizeText(card.rulesText) === normalizeText("Rotate Tu'Pari and apply 8 influence to attack any character using whichever of the target's abilities is highest (target's choice if there is a tie).  Any character in the target character's faction may attack Tu'Pari in return.")) return "character.tupari";
  if (card.id === "owner:836" && normalizeText(card.rulesText) === normalizeText("Rotate Lovell to attack a Human character using Lovell's Intrigue.  Lovell is discarded when he makes this attack.")) return "character.lovell";
  if (card.id === "owner:779" && normalizeText(card.rulesText) === normalizeText("Rotate Laurel Takashima and target a non-ambassador character. For the rest of this turn, the target may rotate to attack any character in play using the victim's highest ability.  Discard the target after he performs this attack.")) return "character.laurel-takashima";
  if (card.id === "owner:175" && normalizeText(card.rulesText) === normalizeText("You may sponsor Psi Corps cards using your Destiny Marks as if they were Conspiracy Marks.")) return "enhancement.build-bridges";
  if (card.id === "owner:1292" && normalizeText(card.rulesText) === normalizeText("Target yourself. You may sponsor groups of another race.  To do so, the sponsoring character must be of the group's race, and you must apply double the group's influence cost.")) return "enhancement.secondary-control";
  if (card.id === "owner:1703" && normalizeText(card.rulesText) === normalizeText("Target your ambassador, and choose a race other than your own.  Your ambassador can sponsor characters of that race at -2 influence cost.  You may play this card once for each race.")) return "enhancement.working-relationship";
  if (card.id === "owner:1461" && normalizeText(card.rulesText) === normalizeText("Psi Corps Group. You may rotate this group to sponsor or promote a card (as if this group were an Inner Circle character).")) return "group.telepath-recruiters";
  if (card.id === "owner:750" && normalizeText(card.rulesText) === normalizeText("Cannot become an Inner Circle character.  Rotate to reduce the cost of the next Narn character you sponsor this turn by 2.  Your influence rating is increased by +1 while you control Kha'Mak.")) return "character.khamak";
  if (card.id === "owner:751" && normalizeText(card.rulesText) === normalizeText("Limited. All Kha'Ri characters gain +1 Diplomacy, +1 Intrigue, and +1 Leadership. Members of the Kha'Ri gain +1 damage resistance for every 2 Members of the Kha'Ri in play.")) return "enhancement.khari-citadel";
  if (card.id === "owner:1112" && normalizeText(card.rulesText) === normalizeText("All Free Trade states where either faction has a tension toward the other of 4 or more are suspended (they are not in effect).  Such states still end if the factions go to war.")) return "enhancement.popular-tariffs";
  if (card.id === "owner:1517" && normalizeText(card.rulesText) === normalizeText("For each 5 influence Babylon 5 possesses, the Influence needed by the Shadows and the Vorlons to begin the Shadow War increases by +1.")) return "enhancement.young-races-rise";
  if (card.id === "owner:1730" && normalizeText(card.rulesText) === normalizeText("Each agenda with more than one (revealed) copy in play generates no power bonuses.")) return "enhancement.zero-sum-game";
  if (card.id === "owner:1032" && normalizeText(card.rulesText) === normalizeText("All power conferred by the target agenda is halved.")) return "enhancement.obstacles-to-victory";
  if (card.id === "owner:293" && normalizeText(card.rulesText) === normalizeText("The target character gains a bonus to his Intrigue equal to half his Diplomacy (excluding any bonus from Power Posturing), rounded up.  This bonus is recalculated each determine initiative step..")) return "enhancement.covert-allies";
  if (card.id === "owner:363" && normalizeText(card.rulesText) === normalizeText("Target ready character with Diplomacy greater than 1 has his Diplomacy lowered to 1. (Bonuses applied later this turn raise the ability from the new base of 1.)  This effect expires at the end of the turn.")) return "event.diplomatic-blunder";
  if (card.id === "owner:768" && normalizeText(card.rulesText) === normalizeText("Target ready character with Intrigue greater than 1 has his Intrigue lowered to 1.  (Bonuses applied later this turn raise the ability from the new base of 1.)  This effect expires at the end of the turn.")) return "event.lack-of-subtlety";
  if (card.id === "owner:1119" && normalizeText(card.rulesText) === normalizeText("The target character gains a bonus to his Diplomacy equal to half his Intrigue (excluding any bonus from Covert Allies), rounded up. This bonus is recalculated every determine initiative step.")) return "enhancement.power-posturing";
  if (card.id === "owner:1485" && normalizeText(card.rulesText) === normalizeText("Limited. Target a ready fleet: Its printed Military is reduced by 5 (to a minimum of zero), and any increase in Military due to leaders is ignored.  These effects expire at the end of this turn.")) return "event.the-fen";
  if (card.id === "owner:217" && normalizeText(card.rulesText) === normalizeText("Multiple. This character cannot be sponsored if there are not at least 2 Centauri factions in the game. Centauri Fanatic may rotate to attack any Centauri character whose Intrigue is greater than 0 using Intrigue.")) return "character.centauri-fanatic";
  if (card.id === "owner:662" && normalizeText(card.rulesText) === normalizeText("Multiple. This character cannot be sponsored if there are not at least 2 Human factions in the game. Human Fanatic may rotate to attack any Human character whose Diplomacy is greater than 0 using Diplomacy.")) return "character.human-fanatic";
  if (card.id === "owner:910" && normalizeText(card.rulesText) === normalizeText("Multiple. This character cannot be sponsored if there are not at least 2 Minbari factions in the game. Minbari Fanatic may rotate to attack any Minbari character whose Diplomacy is greater than 0 using Diplomacy.")) return "character.minbari-fanatic";
  if (card.id === "owner:972" && normalizeText(card.rulesText) === normalizeText("Multiple. This character cannot be sponsored if there are not at least 2 Narn factions in the game. Narn Fanatic may rotate to attack any Narn character whose Leadership is greater than 0 using Leadership.")) return "character.narn-fanatic";
  if (card.id === "owner:1039" && normalizeText(card.rulesText) === normalizeText("For the rest of the turn, any fleet whose race is at war with another race may attack fleets of that race.")) return "event.open-season";
  if (card.id === "owner:472" && normalizeText(card.rulesText) === normalizeText("If you have tension toward another race at 5, you may rotate this fleet to attack any fleet from that race.  Fleets from that race may attack this fleet in return.")) return "fleet.expeditionary";
  if (card.id === "owner:473" && normalizeText(card.rulesText) === normalizeText("If you have tension toward another race at 5, you may rotate this fleet to attack any fleet from that race.  Fleets from that race may attack this fleet in return.")) return "fleet.expeditionary";
  if (card.id === "owner:474" && normalizeText(card.rulesText) === normalizeText("If you have tension toward another race at 5, you may rotate this fleet to attack any fleet from that race.  Fleets from that race may attack this fleet in return.")) return "fleet.expeditionary";
  if (card.id === "owner:475" && normalizeText(card.rulesText) === normalizeText("If you have tension toward another race at 5, you may rotate this fleet to attack any fleet from that race.  Fleets from that race may attack this fleet in return.")) return "fleet.expeditionary";
  if (card.id === "owner:732" && normalizeText(card.rulesText) === normalizeText("Unique.  Any fleet may rotate to attack a fleet led by Jha'Dur.")) return "character.jha-dur";
  if (card.id === "owner:14" && normalizeText(card.rulesText) === normalizeText("All players with Vorlon Marks gain +3 temporary Influence to apply next turn only. This influence does not count toward power.  This card cannot be played more than once per turn.")) return "event.a-moment-of-beauty";
  if (card.id === "owner:279" && normalizeText(card.rulesText) === normalizeText("Target all ISA members. Each target player may apply additional influence next turn equal to twice the number of target players. This event cannot be played more than once per turn.")) return "event.cooperative-measure";
  if (card.id === "owner:712" && normalizeText(card.rulesText) === normalizeText("Hold a Babylon 5 vote. If the vote passes, the Shadows and Vorlons each lose 1 influence per \"yes\" vote and Babylon 5 gains +1 influence. If the vote fails, apply 4 influence for no effect during the next Ready round.")) return "event.invent-the-future";
  if (card.id === "owner:1554" && normalizeText(card.rulesText) === normalizeText("Target any player and hold a Babylon 5 vote. If the vote passes, Babylon 5 gains +1 influence and the target must apply 4 influence for no effect at the end of the next ready round.")) return "event.trade-sanctions";
  if (card.id === "owner:1555" && normalizeText(card.rulesText) === normalizeText("At the end of the Ready round next turn, all players in a state of Free Trade must apply 2 influence for no effect for each state of Free Trade they are in.")) return "event.trade-war";
  if (card.id === "owner:40" && normalizeText(card.rulesText) === normalizeText("Target an opposable conflict.  Hold a Babylon 5 vote.  If the vote passes, apply Babylon 5's influence in support of the conflict.  If the vote fails, apply 1 opposition against the conflict for each vote against.")) return "event.affirmation-of-support";
  if (card.id === "owner:1073" && normalizeText(card.rulesText) === normalizeText("Hold a Babylon 5 vote. If the vote passes, reduce all tensions of all players by 1 (to a minimum of 1). If the vote fails, reduce Babylon 5's influence by 2.")) return "event.peace-accord";
  if (card.id === "owner:1385" && normalizeText(card.rulesText) === normalizeText("Hold a Babylon 5 vote. If the vote passes, your ambassador gains a Destiny mark. In addition, each player who voted for the measure draws 2 cards. If the vote fails, you must discard 2 cards from your hand.")) return "event.spirit-of-cooperation";
  if (card.id === "owner:1425" && normalizeText(card.rulesText) === normalizeText("Rotate your ambassador.  Hold a Babylon 5 vote.  Babylon 5 gains +1 influence for each yes vote.  If the vote passes Babylon 5 gains +1 additional influence.")) return "event.support-babylon-5";
  if (card.id === "owner:13" && normalizeText(card.rulesText) === normalizeText("Rotate a character with Psi greater than zero.  Add half that character's Psi to all non-zero abilities of another target character with Psi greater than zero.")) return "event.a-meeting-of-minds";
  if (card.id === "owner:19" && normalizeText(card.rulesText) === normalizeText("Apply 1 influence for each character you control who has a Leadership greater than 0.  For the rest of the turn, all those characters gain +1 Leadership. For the rest of the turn, all characters you control lose 1 Intrigue and 1 Diplomacy.")) return "event.a-time-for-heroes";
  if (card.id === "owner:237" && normalizeText(card.rulesText) === normalizeText("Apply 1 influence for each character you control who has a Intrigue greater than 0. For the rest of the turn, all those characters gain +1 Intrigue. For the rest of the turn, all characters you control lose 1 Diplomacy and 1 Leadership.")) return "event.cloak-and-dagger";
  if (card.id === "owner:1363" && normalizeText(card.rulesText) === normalizeText("Apply 1 influence for each character you control who has a Diplomacy greater than 0. For the rest of the turn, all those characters gain +1 Diplomacy. For the rest of the turn, all characters you control lose 1 Intrigue and 1 Leadership.")) return "event.silver-tongue";
  if (card.id === "owner:1658" && normalizeText(card.rulesText) === normalizeText("Apply 1 influence for each teep you control. All those characters gain +1 Psi (for the rest of the turn). All characters you control lose 1 Diplomacy, 1 Intrigue, and 1 Leadership (for the rest of the turn).")) return "event.war-of-information";
  if (card.id === "owner:106" && normalizeText(card.rulesText) === normalizeText("Target 2 or more of your fleets supporting or opposing the same conflict.  Each of those fleets gains +2 Military for the rest of the turn")) return "event.attack-formation";
  if (card.id === "owner:1052" && normalizeText(card.rulesText) === normalizeText("Target any number of cards that were sponsored this turn. Apply 4 influence per target. Rotate the targets (for no effect).")) return "event.out-of-the-loop";
  if (card.id === "owner:1194" && normalizeText(card.rulesText) === normalizeText("Apply any amount of influence.  Remove that amount of severe damage tokens from cards you control.")) return "event.rally-to-the-cause";
  if (card.id === "owner:1301" && normalizeText(card.rulesText) === normalizeText("Target any number of weapon enhancements, and apply the influence cost of each enhancement. Discard those enhancements.")) return "event.security-crackdown";
  if (card.id === "owner:1417" && normalizeText(card.rulesText) === normalizeText("You may move each of your tension ratings and your unrest level up or down 1.")) return "event.subliminal-influence";

  if (card.name === "Psychic Blunder" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target ready teep has his Psi lowered to 1. (Bonuses applied later this turn raise the ability from a new base of 1.) (This effect expires at the end of the turn.)"))) return "event.psychic-blunder";
  if (card.name === "Religious Festival" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a (Non-Aligned) species. Rotate all members of that species for no effect."))) return "event.religious-festival";
  if (card.name === "Chaos Reigns" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Requires 2 Shadow Marks to play.  Shuffle your hand into your deck.  Draw a new hand of cards, equal in size to the number of Shadow Marks you have.  All other players with Shadow Marks may do the same."))) return "event.chaos-reigns";
  if (card.name === "Different Perspectives" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Apply any amount of influence. Draw that many cards, then shuffle the same number of cards back into your deck."))) return "event.different-perspectives";
  if (card.name === "For the Future" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Apply any even amount of influence.  Place half that many cards from your hand on top of your deck, then shuffle your deck."))) return "event.for-the-future";
  if (card.name === "Search for Direction" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Apply any amount of influence.  Reveal that many cards from the top of your deck to all players.  Put any revealed agendas into your hand. Replace the rest of the cards, then shuffle your deck."))) return "event.search-for-direction";
  if (card.name === "You Do Not Understand" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Requires 1 Vorlon Mark to play. Shuffle your discard pile. Randomly select 2 cards from the pile and put them on the bottom of your deck without looking at the cards."))) return "event.you-do-not-understand";
  if (card.name === "Eliminate Threats" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target one enhancement.  Apply influence equal to twice the cost of the enhancement. The minimum cost for this card is 4 Influence.  Discard the enhancement."))) return "event.eliminate-threats";
  if (card.name === "Emergency Military Aid" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("For every 2 influence you apply when playing this card, apply 1 Military to support or oppose target conflict."))) return "event.emergency-military-aid";
  if (card.name === "Expanded Network" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a supporting character who you control, loyal to your race, who has a Conspiracy Mark. Promote the target to your Inner Circle by applying its printed influence cost."))) return "event.expanded-network";
  if (card.name === "Forces Collide" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Requires 3 Shadow Marks to play.  Target one enhancement.  Apply influence equal to the cost of the enhancement, plus 1 per Vorlon Mark required to play the card.  Discard the enhancement."))) return "event.forces-collide";
  if (card.name === "Short Term Investment" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Apply any amount of influence.  For each 3 influence you apply, you gain +1 influence for the next turn only.  This additional influence does not count toward power."))) return "event.short-term-investment";
  if (card.name === "Alien Scum" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate a Nightwatch character you control and target a character loyal to a race other than your own. The target suffers damage equal to your tension toward the target's race."))) return "event.alien-scum";
  if (card.name === "Early Warning" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate a character with 2 or more Vorlon Marks.  Apply the Vorlon's influence as opposition to a target Intrigue conflict.  The Vorlons then gain +1 influence."))) return "event.early-warning";
  if (card.name === "Redeemed" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate a character you control who has a Destiny Mark to purge a Conspiracy Mark from any character of your choice."))) return "event.redeemed";
  if (card.name === "Secret Vorlon Aid" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate a character with 2 Vorlon marks.  Apply +5 Intrigue to support or oppose an Intrigue conflict."))) return "event.secret-vorlon-aid";
  if (card.name === "Victory in My Grasp" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate your ambassador.  Increase all fleets' Military ratings by +1 for each Destiny Mark your ambassador has for the rest of the turn."))) return "event.victory-in-my-grasp";
  if (card.name === "Status Quo" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Requires 1 Vorlon Mark to play.  No aftermaths may be played which target you or your faction this turn."))) return "event.status-quo";
  if (card.name === "Tense Situation" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Apply one influence for each ready Neutral character. Target a conflict. No more Neutral characters can participate in the conflict."))) return "event.tense-situation";
  if (card.name === "Insufficient Support" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a conflict. At resolution, if the conflict is supported by 3 or fewer participants, the initiator gains no influence from the conflict."))) return "event.insufficient-support";
  if (card.name === "Lockdown" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("All Intrigue conflicts have +5 Intrigue added to their opposition total.  You must apply 5 influence per Intrigue conflict in play."))) return "event.lockdown";
  if (card.name === "Uncertain Times" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("The cost for any player to sponsor Neutral characters is increased by 2 for the rest of this turn and for all of the next turn."))) return "event.uncertain-times";
  if (card.primaryType !== "Event") return null;
  const text = normalizeText(card.rulesText);
  if (!text || IDENTITY_ONLY.test(text)) return "event.noop-identity";
  const body = stripIdentityPrefix(text);
  if (body === stripIdentityPrefix(normalizeText("Convert up to 2 of your Ambassador's Destiny Marks to Shadow or Vorlon Marks."))) return "event.dedicated-follower";
  if (body === stripIdentityPrefix(normalizeText("Target a character. The effects of this event depend on the character's race. Narn: Gain +1 to each ability until end of turn. Human: Gain +1 damage resistance until end of turn. Centauri: Take 1 point of damage. Minbari: Gain a Strife Mark until end of turn. Non-Aligned (except Pak'ma'ra): target's controller must apply 1 influence (if possible)."))) return "event.taree";
  if (body === stripIdentityPrefix(normalizeText("All characters in play with one Destiny Mark gain +3 to all their abilities for the rest of the turn. All characters with more than one Destiny Mark gain an additional +2 (+5 total) to all their abilities for the rest of the turn."))) return "event.living-legends";
  if (body === stripIdentityPrefix(normalizeText("Target any character who has both Doom Marks and Destiny marks. Convert one of those marks into the other type."))) return "event.time-of-decision";
  if (body === stripIdentityPrefix(normalizeText("Target Drakh Character you control gains Chaos tokens equal to his Shadow Marks plus one. Draw a card."))) return "event.power-of-darkness";
  if (body === stripIdentityPrefix(normalizeText("Tension levels toward your race cannot increase for the rest of the turn."))) return "event.avert-incident";
  if (body === stripIdentityPrefix(normalizeText("Card effects allowing the transfer of influence cannot be used for the rest of the turn."))) return "event.block-progress";
  if (body === stripIdentityPrefix(normalizeText("For the rest of the turn, any player who passes can only pass for the rest of the turn."))) return "event.bogged-down";
  if (body === stripIdentityPrefix(normalizeText("Requires 2 Shadow Mark to play.  Ignore Won and Lost requirements for all Aftermaths during the resolution round this turn."))) return "event.in-chaos-uncertainty";
  if (body === stripIdentityPrefix(normalizeText("No conflicts may be played next turn.  News of Galactic Import cannot be played next turn."))) return "event.news-of-galactic-import";
  if (body === stripIdentityPrefix(normalizeText("Requires 1 Vorlon Mark to play.  Target a player and apply any amount of Influence. The target player must discard 1 aftermath from his hand for each 4 Influence you apply. If the target cannot discard enough aftermaths, he must show you his hand."))) return "event.uncertain-futures";
  if (body === stripIdentityPrefix(normalizeText("Rotate a character you control with a Psi of 4 or more to look at all cards in another player's hand."))) return "event.minds-eye";
  if (body === stripIdentityPrefix(normalizeText("Rotate a Seeress.  Look at the top 10 cards in your deck, but do not change their order."))) return "event.things-to-come";
  if (body === stripIdentityPrefix(normalizeText("Target character you control gains a Conspiracy Mark. You may look at one randomly-selected card in another player's hand."))) return "event.conspiracy";
  if (body === stripIdentityPrefix(normalizeText("Draw 5 cards. Discard 2 of the cards you drew."))) return "event.buy-new-resources";
  if (body === stripIdentityPrefix(normalizeText("Requires 1 Shadow Mark to play.  Target a player. The target player must discard a group from his hand.  If he cannot discard a group, he must show you his hand."))) return "event.hidden-corruption";
  if (body === stripIdentityPrefix(normalizeText("Requires 1 Shadow Mark to play.  Target a player. The target player must discard a fleet from his hand.  If he cannot discard a fleet, he must show you his hand."))) return "event.lost-in-shadows";
  if (body === stripIdentityPrefix(normalizeText("Requires 1 Shadow Mark to play.  Target a player. The target player must discard a character from his hand.  If he cannot discard a character, he must show you his hand."))) return "event.unheralded-losses";
  if (body === stripIdentityPrefix(normalizeText("Requires 1 Vorlon Mark to play.  Target a player and apply any amount of Influence. The target player must discard 1 event from his hand for each 3 Influence you apply. If the target cannot discard enough events, he must show you his hand."))) return "event.reducing-risk";
  if (body === stripIdentityPrefix(normalizeText("Requires 1 Vorlon Mark to play.  Target a player and apply any amount of Influence. The target player must discard 1 enhancement from his hand for each 5 Influence you apply.  If the target cannot discard enough enhancements, he must show you his hand."))) return "event.stripped-bare";
  if (body === stripIdentityPrefix(normalizeText("Target one fleet you control.  Repair as much damage as you wish, at a cost of 2 Influence per point of damage repaired."))) return "event.emergency-repairs";
  if (body === stripIdentityPrefix(normalizeText("Target a non-neutralized character.  Heal as much damage as you wish, at a cost of 1 Influence per point of damage healed."))) return "event.rapid-recovery";
  if (body === stripIdentityPrefix(normalizeText("Target a character.  Character's Intrigue is reduced for the rest of the turn by 1 per influence you apply (to a minimum of 1)."))) return "event.seduction";
  if (body === stripIdentityPrefix(normalizeText("All of the target ambassador's abilities are halved.  This effect expires at the end of the turn."))) return "event.defame-ambassador";
  if (body === stripIdentityPrefix(normalizeText("Target a character.  The target loses 1 from each of his abilities for the rest of the turn for each Doom Mark in the character's faction."))) return "event.troubles-brewing";
  if (body === stripIdentityPrefix(normalizeText("Target a character with neither Shadow nor Doom marks who is controlled by a player with Shadow or Doom marks.  The target character takes 3 damage"))) return "event.the-just-suffer";
  if (body === stripIdentityPrefix(normalizeText("Target an Intrigue conflict. All characters currently supporting or opposing (your choice) the conflict gain +1 Intrigue for the rest of the turn."))) return "event.security-override";
  if (body === stripIdentityPrefix(normalizeText("Target any card with a Strife Mark. It gains an additional Strife Mark for the rest of the turn."))) return "event.big-guns";
  if (body === stripIdentityPrefix(normalizeText("All ambassadors with Shadow or Vorlon marks gain an additional mark of the same type. The Shadows gain +1 Influence."))) return "event.evidence-of-shadows";
  if (body === stripIdentityPrefix(normalizeText("If every player has a Major Agenda in play, and the Shadow War has not yet begun, the Shadow War begins immediately."))) return "event.like-unto-the-gods";
  if (body === stripIdentityPrefix(normalizeText("Requires 3 Vorlon Marks to play. Discard 1 conflict in play. It does not resolve. The Vorlons gain 2 influence."))) return "event.you-are-not-ready";
  if (body === stripIdentityPrefix(normalizeText("Neutralize a fleet you control with a military ability of at least twice your current unrest. Reduce your current unrest by 1."))) return "event.garrison-duty";
  if (body === stripIdentityPrefix(normalizeText("Inflict 2 points of damage on each Ambassador's Assistant in play. If you have less than 10 influence, gain +1 influence."))) return "event.airlock-mishap";
  if (body === stripIdentityPrefix(normalizeText("Target an enhancement.  The enhancement's effect is negated for the rest of the turn."))) return "event.glitch";
  if (body === stripIdentityPrefix(normalizeText("The target player must apply influence equal to twice his unrest (or all the influence he currently has available to apply) for no effect."))) return "event.labor-strike";
  if (body === stripIdentityPrefix(normalizeText("Target any character.  If that character has 2 or more marks of the same type, purge one of those marks."))) return "event.misdirected-force";
  if (body === stripIdentityPrefix(normalizeText("Target a player.  For each 3 cards in his hand, he must immediately apply 1 influence for no effect, up to a limit of his available influence."))) return "event.squandered-chances";
  if (body === stripIdentityPrefix(normalizeText("Target player's ambassador and ambassador's assistant cannot be attacked this turn."))) return "event.diplomatic-immunity";
  if (body === stripIdentityPrefix(normalizeText("Target a character or fleet.  The target inflicts and receives no damage during attacks this turn."))) return "event.inconclusive-strike";
  if (body === stripIdentityPrefix(normalizeText("Rotate a technomage.  Target a character.  The target character takes no damage when attacked for the rest of the turn."))) return "event.mysterious-protections";
  if (body === stripIdentityPrefix(normalizeText("Target a fleet with a printed Military of 4 or less. Fleets with a printed Military of 5 or more cannot attack the target fleet this turn."))) return "event.skirmish";
  if (body === stripIdentityPrefix(normalizeText("All characters you control who have a Destiny Mark may not attack or be attacked for the rest of this turn."))) return "event.written-in-stars";
  if (body === stripIdentityPrefix(normalizeText("Unique. Rotate your ambassador and a Techno-mage character you control. Search your deck and take the first three characters you find into your hand.  (Shuffle your deck afterwards.)"))) return "event.faces-in-stone";
  // Reviewed temporary-modifier / damage-removal wave: exact full printing text.
  if (body === stripIdentityPrefix(normalizeText("Target a fleet that is supporting a conflict targeting a location.  The fleet gains +5 Military for the rest of the turn."))) return "event.bombing-run";

  // Reviewed utility events: full owner text must match before enabling.
  if (body === normalizeText("Select an event in your discard pile.  Show that card to your opponents.  Put that event in your hand.")) return "event.carpe-diem";
  if (body === normalizeText("Purge a Vorlon mark. Target any character. That character must purge a Shadow Mark. The Vorlons gain +1 influence.")) return "event.light-shines";
  if (body === normalizeText("Select a character in your discard pile.  Show that card to your opponents.  Put that character in your hand.")) return "event.recalled-to-service";
  if (body === normalizeText("Purge a Shadow Mark. Target any character. That character must purge a Vorlon mark. The Shadows gain +1 influence.")) return "event.shadows-fall";
  if (body === normalizeText("Purge a Destiny Mark. Increase Babylon 5's influence by +1 and decrease Shadow and Vorlon Influence by 1.")) return "event.the-greater-good";

  // Reviewed half-Psi opposition / leadership utility wave: exact full printing text.
  if (body === normalizeText("All characters may use half their Psi to oppose a target Intrigue conflict.")) return "event.hidden-hand";
  if (body === normalizeText("All characters may use half their Psi to oppose a target Military conflict.")) return "event.psionic-sabotage";
  if (body === normalizeText("All characters may use half their Psi to oppose a target Diplomacy conflict.")) return "event.say-what-they-want";
  if (body === normalizeText("Target one of your characters leading a fleet. He is no longer leading the fleet, but he remains rotated.")) {
    return "event.strategic-reassignment";
  }

  const gain = body.match(/^gain (\d+) influence\.?$/i);
  if (gain) return `event.gain-${gain[1]}`;

  const lose = body.match(/^lose (\d+) influence\.?$/i);
  if (lose) return `event.lose-${lose[1]}`;

  const transfer = body.match(/^transfer (\d+) influence\.?$/i);
  if (transfer) return `event.transfer-${transfer[1]}`;

  if (/^cancel (a |the )?conflict\.?$/i.test(body)) return "event.cancel-conflict";
  if (/^call a (babylon 5 |isa )?vote\.?$/i.test(body)) return "event.call-vote";
  if (/^found( the)? (the )?interstellar alliance\.?$/i.test(body) || /^found the isa\.?$/i.test(body)) {
    return "event.found-isa";
  }
  if (/^join( the)? (the )?interstellar alliance\.?$/i.test(body) || /^join the isa\.?$/i.test(body)) {
    return "event.join-isa";
  }
  if (/^begin( a)? civil war\.?$/i.test(body)) return "event.civil-war";
  if (/^end( the)? civil war\.?$/i.test(body)) return "event.end-civil-war";
  if (/^start( the)? shadow war\.?$/i.test(body)) return "event.shadow-war";
  if (/^declare war\.?$/i.test(body)) return "event.declare-war";
  if (/^create free trade\.?$/i.test(body) || /^free trade\.?$/i.test(body)) return "event.free-trade";

  const draw = body.match(/^draw (\d+) cards?\.?$/i);
  if (draw) return `event.draw-${draw[1]}`;

  const damage =
    body.match(/^target (one |a )?(character or fleet|character|fleet)\.\s*target suffers (\d+) points? of damage\.?$/i) ||
    body.match(/^target (one |a )?(character or fleet|character|fleet)\.\s*(the )?target suffers (\d+) points? of damage\.?$/i) ||
    body.match(/^target .{0,50}\.\s*target suffers (\d+) points? of damage\.?$/i) ||
    body.match(/^inflict (\d+) points? of damage on (a |one )?target (character or fleet|character|fleet)\.?$/i);
  if (damage) {
    const amount = damage.find((part, index) => index > 0 && /^\d+$/.test(part ?? "")) ?? damage[1];
    if (amount === "1" || amount === "2" || amount === "3") return `event.damage-${amount}`;
  }

  if (/^the shadows gain 1 influence\. target character you control gains a shadow mark\.?$/i.test(body)) {
    return "event.shadow-inf-1";
  }
  if (/^the vorlons gain 1 influence\. target character you control gains a vorlon mark\.?$/i.test(body)) {
    return "event.vorlon-inf-1";
  }

  const markGrant = body.match(
    /^target (a |one )?(character you control|character)\. (the )?target (character )?gains (a |an )?(\w+) marks?\.?$/i,
  );
  if (markGrant) {
    const mark = markGrant[6]?.toLowerCase();
    if (mark === "conspiracy") return "event.mark-conspiracy";
    if (mark === "destiny") return "event.mark-destiny";
    if (mark === "doom") return "event.mark-doom";
    if (mark === "strife") return "event.mark-strife";
    if (mark === "shadow") return "event.mark-shadow";
    if (mark === "vorlon") return "event.mark-vorlon";
  }
  if (/^target character you control gains a conspiracy mark\.?$/i.test(body)) return "event.mark-conspiracy";

  if (/^target player('s)? unrest increases by \+?1\.?$/i.test(body)) return "event.unrest-plus-1";

  const tempBoost = body.match(
    /^target (a |one )?character gains? \+?([12]) (diplomacy|intrigue|leadership|psi) for (the rest of )?this turn\.?$/i,
  );
  if (tempBoost) {
    const amount = tempBoost[2];
    const ability = tempBoost[3]?.toLowerCase();
    if (ability === "diplomacy") return `event.temp-dip-${amount}`;
    if (ability === "intrigue") return `event.temp-int-${amount}`;
    if (ability === "leadership") return `event.temp-lead-${amount}`;
    if (ability === "psi") return `event.temp-psi-${amount}`;
  }

  const permBoost = body.match(/^target (a |one )?character gains? \+?([12]) (diplomacy|intrigue|leadership)\.?$/i);
  if (permBoost) {
    const amount = permBoost[2];
    const ability = permBoost[3]?.toLowerCase();
    if (ability === "diplomacy") return `event.perm-dip-${amount}`;
    if (ability === "intrigue") return `event.perm-int-${amount}`;
    if (ability === "leadership") return `event.perm-lead-${amount}`;
  }

  if (/^purge a destiny marks?\. gain \+?1 influence\.?$/i.test(body)) return "event.purge-destiny-gain-1";
  if (/^gain \+?1 power\.?$/i.test(body)) return "event.power-plus-1";
  if (/^lose \+?1 power\.?$/i.test(body)) return "event.power-minus-1";
  if (/^lose 1 influence\.?\s*gain \+?1 power\.?$/i.test(body)) return "event.lose-1-power-plus-1";
  if (
    /^rotate your ambassador and lose 1 influence\.?\s*babylon 5 gains 2 influence\.?$/i.test(body)
  ) {
    return "event.rotate-amb-lose-1-b5-2";
  }
  if (
    /^target a supporting character\.?\s*rotate the character for no effect\.?$/i.test(body)
  ) {
    return "event.rotate-supporting";
  }
  if (/^gain \+?1 influence if your influence is less than 10\.?$/i.test(body)) {
    return "event.gain-1-if-below-10";
  }
  if (
    /^all of your fleets do \+?1 damage this turn when they attack\.?$/i.test(body)
  ) {
    return "event.fleets-outgoing-1";
  }

  if (
    /^target character gains \+?2 leadership for (this|the) turn\. target character gains an additional \+?1 leadership for each destiny mark (he|she|they|it) has\.?$/i.test(
      body,
    )
  ) {
    return "event.temp-lead-2-per-destiny";
  }
  if (
    /^target teep gains \+?2 psi for the rest of the turn\. (he|she|they|it) gains an additional \+?1 psi for each conspiracy mark (he|she|they|it) has\.?$/i.test(
      body,
    )
  ) {
    return "event.temp-psi-2-per-conspiracy";
  }
  if (
    /^target character gains \+?2 diplomacy for the turn\. in addition, (he|she|they|it) gains \+?1 diplomacy for each destiny mark (he|she|they|it) has\.?$/i.test(
      body,
    )
  ) {
    return "event.temp-dip-2-per-destiny";
  }
  if (
    /^target character gains \+?2 intrigue for the rest of the turn\. (he|she|they|it) gains an additional \+?1 intrigue for each doom mark (he|she|they|it) has\.?$/i.test(
      body,
    )
  ) {
    return "event.temp-int-2-per-doom";
  }

  if (
    /^all players may use diplomacy to support or oppose a target intrigue conflict\.?$/i.test(body)
  ) {
    return "event.ability-as-dip-on-int";
  }
  if (
    /^all players may use intrigue to support or oppose a target military conflict\.?$/i.test(body)
  ) {
    return "event.ability-as-int-on-mil";
  }
  if (
    /^all players may use intrigue to support or oppose a target diplomacy conflict\.?$/i.test(body)
  ) {
    return "event.ability-as-int-on-dip";
  }
  if (
    /^all players may use diplomacy to support or oppose a target military conflict\.?$/i.test(body)
  ) {
    return "event.ability-as-dip-on-mil";
  }
  if (
    /^all players may use military to support or oppose a target intrigue conflict\.?$/i.test(body)
  ) {
    return "event.ability-as-mil-on-int";
  }
  if (
    /^all players may use leadership to support or oppose a target diplomacy conflict\.?$/i.test(body)
  ) {
    return "event.ability-as-lead-on-dip";
  }
  if (
    /^all players may use (their )?military to support or oppose a target diplomacy conflict\.?$/i.test(
      body,
    )
  ) {
    return "event.ability-as-mil-on-dip";
  }
  if (
    /^gain \+?1 influence if you are in a state of free trade with another race\.?$/i.test(body)
  ) {
    return "event.trade-windfall";
  }
  if (
    /^requires a tension of 5 towards the target race\.?\s*rotate your ambassador\.?\s*your race and the target race are at war\.?$/i.test(
      body,
    )
  ) {
    return "event.declaration-of-war";
  }
  if (
    /^target a conflict\. all participants in the target conflict gain 2 damage resistance\.?$/i.test(body)
  ) {
    return "event.participants-attack-resist-2";
  }
  if (
    /^increase or decrease one other race'?s tension toward any one race by 1\.?$/i.test(body)
  ) {
    return "event.universe-today-feature";
  }
  if (/^increase the tensions between your race and a target race by 1\.?$/i.test(body)) {
    return "event.tension-mutual-plus-1";
  }
  if (
    /^select 1 card of your choice from outside the game and place that card in your hand\.?\s*each player may play this card only once per game\.?$/i.test(
      body,
    )
  ) {
    return "event.great-maker";
  }
  if (
    /^your influence must be higher than combined shadow and vorlon influence\.?\s*discard a number of cards from the top of your deck equal to combined shadow and vorlon influence\.?\s*kosh naranek and all shadow and vorlon locations and characters are removed from the game,? including ambassador kosh\.?\s*discard all shadow and vorlon fleets\.?\s*purge all shadow and vorlon marks not on drakh characters\.?\s*the shadow war is over\.?\s*shadow and vorlon influence drops to zero and cannot increase\.?\s*put a chaos token on every drakh card in play\.?$/i.test(
      body,
    )
  ) {
    return "event.who-do-you-serve";
  }
  if (
    /^show the other players a babylon 5 ccg card of yours from outside the game \(even if there are already 3 or more copies in your deck\)\.?\s*hold a player vote \(each player still in the game votes once,? even if they have no babylon 5 vote\)\.?\s*if the vote passes,? take the card into your hand\.?$/i.test(
      body,
    )
  ) {
    return "event.secrets-of-success";
  }
  if (
    /^requires 1 conspiracy mark\.?\s*you may not play this event if there is a psi corps faction in the game\.?\s*replace your ambassador with alfred bester and your ambassador'?s assistant \(if any\) with a psi corps ambassador'?s assistant\.?\s*these cards are taken from outside the game\.?\s*you are now the psi corps faction\.?\s*your tensions,? unrest,? and states remain as they were before\.?$/i.test(
      body,
    )
  ) {
    return "event.psi-world";
  }
  if (/^move one of your own tension levels up or down 1\.?$/i.test(body)) {
    return "event.tension-own-signed-1";
  }
  if (/^increase or decrease one race'?s unrest by 1\.?$/i.test(body)) {
    return "event.unrest-signed-1";
  }

  if (
    /^target character'?s non-zero abilities are increased by 2 for the rest of the turn\.?$/i.test(body)
  ) {
    return "event.boost-nonzero-2";
  }
  if (
    /^rotate and neutralize your ambassador\.?\s*your ambassador gains a destiny marks?\.?$/i.test(body)
  ) {
    return "event.rotate-neutralize-amb-destiny";
  }
  if (
    /^discard any target non-ambassador character with 3 or more doom marks?\.?$/i.test(body)
  ) {
    return "event.discard-doom-3";
  }

  if (/^target a fleet\. the target fleet takes only half damage when attacked this turn\.?$/i.test(body)) {
    return "event.half-damage-attack-fleet";
  }
  if (
    /^target a character\. the target character takes only half damage when attacked with diplomacy this turn\.?$/i.test(
      body,
    )
  ) {
    return "event.half-damage-diplomacy";
  }
  if (
    /^target a character\. the target character takes only half damage when attacked with intrigue this turn\.?$/i.test(
      body,
    )
  ) {
    return "event.half-damage-intrigue";
  }
  if (/^target a fleet\. the target fleet cannot be attacked for the rest of the turn\.?$/i.test(body)) {
    return "event.cannot-be-attacked-fleet";
  }

  return null;
}

function simpleAftermathBehavior(card: OwnerCardFace): string | null {
  if (card.id === "owner:604" && normalizeText(card.rulesText) === normalizeText("Target the winner of the conflict.  Hold a Babylon 5 vote.  If the vote passes, target loses 1 influence, while you and Babylon 5 gain 1 influence.  If the vote fails, you lose 1 influence.  (Discard this aftermath after play.)")) return "aftermath.grievance";
  if (card.id === "owner:12" && normalizeText(card.rulesText) === normalizeText("Target one of your Crusade, Explorer, or Legacy participant characters who supported your Crusade, Explorer, or Legacy conflict. As an action, discard this aftermath to draw 2 cards from your deck or Crusade Pile.")) return "aftermath.a-good-lead";
  if (card.id === "owner:18" && normalizeText(card.rulesText) === normalizeText("A character opposing the conflict must have been neutralized.  Target your ambassador.  Your ambassador may now participate in Intrigue conflicts using Diplomacy.  Discard this aftermath if you initiate and lose an Intrigue conflict.")) return "aftermath.a-show-of-guile";
  if (card.id === "owner:1097" && normalizeText(card.rulesText) === normalizeText("Target one of your participants in the conflict.  As an action, you may discard 3 copies of this card from play to gain +1 influence.")) return "aftermath.pieces-of-the-puzzle";
  if (card.id === "owner:1219" && normalizeText(card.rulesText) === normalizeText("Target your faction immediately after you win an Explorer conflict. As an action, rotate this aftermath and target an Explorer character you control. That character cannot be attacked this turn.")) return "aftermath.refuge";
  if (card.id === "owner:1499" && normalizeText(card.rulesText) === normalizeText("Limited. Target a participant in a Babylon 4 Conflict who has at least 3 Destiny Marks. You may discard this Aftermath as an action to reduce Shadow, Vorlon, or Babylon 5 influence by the number of destiny marks attached to the target.")) return "aftermath.the-one";

  if (card.id === "owner:124" && normalizeText(card.rulesText) === normalizeText("Target a character who led a participating fleet. Increase the target's Leadership by 1.  If the target's fleet supported a Lost conflict or opposed a won conflict, the total damage he can sustain drops by 2.")) return "aftermath.battle-tested";
  if (card.id === "owner:170" && normalizeText(card.rulesText) === normalizeText("Target a participant Media Character you control. Promote the target to your Inner Circle for free, and remove all damage and severe damage tokens from the target. (Discard this Aftermath after play.)")) return "aftermath.breaking-news";
  if (card.id === "owner:976" && normalizeText(card.rulesText) === normalizeText("Target your ambassador after winning an opposable conflict, if he has at least 2 Destiny Marks. The target gains +1 to one non-zero ability of your choice for each faction that provided support for the conflict, including your own faction.")) return "aftermath.natural-born-leader";
  if (card.id === "owner:990" && normalizeText(card.rulesText) === normalizeText("Promote (for free) your Crusade character who supported your Crusade conflict, your Explorer character who supported your Explorer conflict, or your Legacy character who supported your Legacy conflict. (Discard this aftermath after play.)")) return "aftermath.new-team";
  if (card.id === "owner:1090" && normalizeText(card.rulesText) === normalizeText("Target your participant ambassador.  The amount of damage required to neutralize your ambassador drops by 2.  However, apply +2 Diplomacy when your ambassador supports a conflict (this is not an ability increase).")) return "aftermath.personal-sacrifice";

  if (card.id === "owner:324" && normalizeText(card.rulesText) === normalizeText("Target an Ambassadors Assistant who rotated to enhance his ambassador.The ambassador must have participated in the conflict. When the Assistant rotates to enhance the ambassador, he reduces costs by 2 or increases the Ambassadors abilities by 2.")) return "aftermath.dedicated-assistant";
  if (card.id === "owner:2" && normalizeText(card.rulesText) === normalizeText("Remove from the game one of your limited Inner Circle participant teeps. The effect text of the conflict is reversed. The conflict is still considered won for aftermath purposes. (Discard this aftermath after play.)")) return "aftermath.a-better-place";
  if (card.id === "owner:58" && normalizeText(card.rulesText) === normalizeText("If the conflict was won, each participant who opposed it suffers damage equal to his controller's Unrest.  If the conflict was lost, each participant who supported it suffers damage equal to his controller's Unrest. (Discard this Aftermath after play.)")) return "aftermath.all-alone-in-the-night";
  if (card.id === "owner:1169" && normalizeText(card.rulesText) === normalizeText("You must rotate at least one Media card to play this aftermath. Won Aftermaths may now be played on this conflict. Further Lost Aftermaths may not be played on this conflict. If you rotate four Media cards, the conflict is considered to have succeeded by 10 for aftermath purposes. (Discard this aftermath after play.)")) return "aftermath.pundits";
  if (card.primaryType !== "Aftermath") return null;
  const body = stripIdentityPrefix(normalizeText(card.rulesText));
  if (!body) return null;
  if (body === stripIdentityPrefix(normalizeText("Cannot target an ambassador. Rotate target participant character if he is ready.  Owner must apply twice the character's influence cost to ready him. Discard this aftermath when this cost is applied."))) return "aftermath.crisis-of-self";
  if (body === stripIdentityPrefix(normalizeText("Demote target participant Inner Circle character, other than an ambassador, to a supporting character.  The target character does not ready during the next ready round.  (Discard this aftermath after play.)"))) return "aftermath.disenchantment";
  if (body === stripIdentityPrefix(normalizeText("You must have no Shadow or Vorlon Marks and the Shadow War must be in effect.  Neutralize one target participant fleet.  The fleet must have supported a conflict requiring Shadow or Vorlon Marks to initiate."))) return "aftermath.first-one-intervention";
  if (body === stripIdentityPrefix(normalizeText("Unique. You may only play this card as an aftermath to a Babylon 4 Conflict. The initiator may return one non-Unique conflict card in any discard pile to its owner's hand. (Discard this aftermath after play.)"))) return "aftermath.flashback";
  if (body === stripIdentityPrefix(normalizeText("Play when a multiple character you control was neutralized during the conflict. Promote one target Lord or Lady character to your Inner Circle for free.  (Discard this aftermath after play.)"))) return "aftermath.with-a-sacrifice";

  if (/^(target )?ambassador loses 2 diplomacy\.?$/i.test(body)) return "aftermath.amb-lose-dip-2";
  if (/^(target )?ambassador gains \+?1 intrigue and \+?1 diplomacy\.?$/i.test(body)) return "aftermath.amb-int-dip-1";
  if (/^(target )?ambassador gains \+?2 intrigue\.?$/i.test(body)) return "aftermath.amb-int-2";
  if (/^(target )?ambassador gains \+?1 intrigue\.?$/i.test(body)) return "aftermath.amb-int-1";
  if (/^(target )?ambassador gains \+?2 diplomacy\.?$/i.test(body)) return "aftermath.amb-dip-2";
  if (/^(target )?ambassador gains \+?1 diplomacy\.?$/i.test(body)) return "aftermath.amb-dip-1";
  if (/^(target )?ambassador gains \+?2 leadership\.?$/i.test(body)) return "aftermath.amb-lead-2";
  if (/^(target )?ambassador gains \+?1 leadership\.?$/i.test(body)) return "aftermath.amb-lead-1";
  if (/^(target )?ambassador gains a destiny marks?\.?$/i.test(body)) return "aftermath.amb-destiny";
  if (/^participant character gains \+?1 intrigue\.?$/i.test(body)) return "aftermath.part-int-1";
  if (/^participant character gains \+?1 diplomacy\.?$/i.test(body)) return "aftermath.part-dip-1";
  if (/^participant character gains \+?1 leadership\.?$/i.test(body)) return "aftermath.part-lead-1";
  if (/^target participant (teep )?gains \+?2 psi\.?$/i.test(body) || /^target participant teep gains \+?2 psi\.?$/i.test(body)) {
    return "aftermath.part-psi-2";
  }
  if (/^exercises of the mind$/i.test(card.name)) return "aftermath.part-psi-2";
  if (/^target participant character gains a doom marks?\.?$/i.test(body)) return "aftermath.part-doom";
  if (/^target a neutralized non-ambassador participant character\. the character gains a destiny marks?\.?$/i.test(body)) {
    return "aftermath.part-destiny";
  }
  if (/^target player's unrest increases by \+?1\./i.test(body) || /^target player's unrest increases by \+?1\.?\s*\(discard/i.test(body)) {
    return "aftermath.unrest-plus-1";
  }
  if (/^target a fleet damaged in an attack\. the target fleet gains \+?2 military\.?$/i.test(body)) {
    return "aftermath.fleet-mil-2";
  }
  if (/^target (a |one )?participant (character )?gains? \+?2 diplomacy\.?$/i.test(body)) {
    return "aftermath.part-dip-2";
  }
  if (
    /^target an ambassador's assistant who participated in the conflict\. the character gains \+?2 diplomacy\.?$/i.test(
      body,
    )
  ) {
    return "aftermath.part-assistant-dip-2";
  }
  if (/^inflict 1 point of damage on every fleet that participated in the conflict\.?/i.test(body)) {
    return "aftermath.wear-and-tear";
  }
  if (/^neutralize all participant fleets with military of 2 or less\.?/i.test(body)) {
    return "aftermath.heavy-losses";
  }
  if (
    /^you must have a non-neutralized participant fleet\.?\s*target a participant fleet of your race with a military of 1\.?\s*you gain control of the target fleet\.?/i.test(
      body,
    )
  ) {
    return "aftermath.captured-fleet";
  }
  if (
    /^your ambassador gains \+?3 diplomacy while supporting conflicts you initiate\.?$/i.test(body)
  ) {
    return "aftermath.united-front";
  }
  if (
    /^target gains \+?1 to the ability he used in the conflict and \+?1 damage resistance\.?\s*your cost to promote the target is reduced by 2\.?$/i.test(
      body,
    )
  ) {
    return "aftermath.tip-top-shape";
  }
  if (
    /^target an ambassador after his faction captures a location\.?\s*the ambassador gains \+?2 diplomacy and \+?2 leadership\.?$/i.test(
      body,
    )
  ) {
    return "aftermath.war-hero";
  }
  if (
    /^play if a location was captured or neutralized during the conflict\.?\s*neutralize a target character in the faction that controlled the location\.?\s*that character suffers 5 severe damage\.?/i.test(
      body,
    )
  ) {
    return "aftermath.wrong-place-and-time";
  }
  if (
    /^requires 2 shadow marks? to play\.?\s*if your faction provided more support to a conflict than the initiator'?s faction,? reverse all influence gains for the initiator from the conflict; you gain this influence instead\.?/i.test(
      body,
    )
  ) {
    return "aftermath.stolen-spoils";
  }
  if (
    /^requires 3 vorlon marks? to play\.?\s*if your faction provided more support to a conflict than the initiator'?s faction,? reverse all effects applied to his faction from aftermath cards so far this round; play the aftermath cards on your faction,? if possible,? in the same order they were played\.?/i.test(
      body,
    )
  ) {
    return "aftermath.in-the-spotlight";
  }
  if (
    /^requires 3 shadow marks? to play\.?\s*if your faction provided more support to a conflict than the initiator'?s faction,? reverse all non-influence benefits the initiator gained; you gain these benefits instead\.?/i.test(
      body,
    )
  ) {
    return "aftermath.to-the-victor";
  }
  if (
    /^play after a war conflict\.?\s*target player loses 1 influence and babylon 5 gains 1 influence\.?/i.test(body)
  ) {
    return "aftermath.refugees";
  }
  if (
    /^target one of your characters who supported the conflict who has a shadow marks?\.?\s*the shadows gain \+?1 influence\.?\s*the character gains a shadow marks?\.?/i.test(
      body,
    )
  ) {
    return "aftermath.the-long-night";
  }
  if (
    /^target one of your characters who supported the conflict who has a vorlon marks?\.?\s*the vorlons gain \+?1 influence\.?\s*the character gains a vorlon marks?\.?/i.test(
      body,
    )
  ) {
    return "aftermath.vorlons-ascendent";
  }
  if (
    /^requires 1 shadow marks? to play\.?\s*play on a conflict supported by a character with a vorlon marks?\.?\s*the vorlons lose 2 influence\.?/i.test(
      body,
    )
  ) {
    return "aftermath.shadow-retribution";
  }
  if (
    /^requires 1 vorlon marks? to play\.?\s*play on a conflict supported by a character with a shadow marks?\.?\s*the shadows lose 2 influence\.?/i.test(
      body,
    )
  ) {
    return "aftermath.the-vorlons-respond";
  }
  if (
    /^if the final strength supporting the conflict was 0,? the initiator of the conflict loses 1 influence\.?/i.test(
      body,
    )
  ) {
    return "aftermath.loss-of-face";
  }
  if (
    /^play when a player other than the initiator gained influence from the conflict\.?\s*the initiator of the conflict loses 1 influence\.?/i.test(
      body,
    )
  ) {
    return "aftermath.what-were-you-thinking";
  }
  if (
    /^one of your characters must have supported the conflict\.?\s*the target of the conflict must have lost influence as a result of the conflict\.?\s*gain \+?1 influence\.?/i.test(
      body,
    )
  ) {
    return "aftermath.twisting-the-knife";
  }
  if (
    /^play after at least one card requiring shadow marks? or requiring vorlon marks? was played by the initiator during the turn\.?\s*babylon 5 gains \+?2 influence\.?/i.test(
      body,
    )
  ) {
    return "aftermath.freedom-of-choice";
  }
  if (
    /^reduce your unrest by 1\.?\s*if the conflict had no participation restrictions,? draw 1 card for every 2 characters you control who supported the conflict\.?/i.test(
      body,
    )
  ) {
    return "aftermath.feast-of-lights";
  }
  if (
    /^target a participant character whose ability used in the conflict is not his highest ability\.?\s*character gains \+?2 in the ability used in the conflict\.?/i.test(
      body,
    )
  ) {
    return "aftermath.secondary-experience";
  }
  if (
    /^discard a neutralized participant inner circle character\.?\s*cannot target an ambassador\.?/i.test(body)
  ) {
    return "aftermath.personal-involvement";
  }
  if (
    /^target participant character is neutralized,? and takes 1 point of severe damage for each doom marks? he has\.?/i.test(
      body,
    )
  ) {
    return "aftermath.wounded";
  }
  if (
    /^all participant characters suffer damage equal to their doom marks?\.?/i.test(body)
  ) {
    return "aftermath.backlash";
  }
  if (
    /^purge a destiny marks? and target a teep who participated using psi\.?\s*the target gains \+?3 psi\.?/i.test(
      body,
    )
  ) {
    return "aftermath.jasons-gift";
  }
  if (
    /^target player loses 1 influence for each doom marks? he has\.?\s*purge all his doom marks?\.?/i.test(body)
  ) {
    return "aftermath.it-will-be-his-undoing";
  }
  if (
    /^target participant character takes 1 damage for each inner circle character you control who is not neutralized\.?/i.test(
      body,
    )
  ) {
    return "aftermath.retribution";
  }
  if (
    /^target participant supporting character suffers damage equal to the number of doom marks? in his faction\.?/i.test(
      body,
    )
  ) {
    return "aftermath.casualties";
  }
  if (
    /^(irrevocable\.?\s*)?this aftermath can only be played as an aftermath to a babylon 4 conflict\.?\s*discard target participant neutralized non-ambassador character\.?/i.test(
      body,
    )
  ) {
    return "aftermath.rapid-aging";
  }
  if (
    /^target one of your participant supporting characters\.?\s*the cost to promote the target character to the inner circle is reduced by 4 influence\.?/i.test(
      body,
    )
  ) {
    return "aftermath.debt-of-gratitude";
  }
  if (
    /^target a participant media character\.?\s*the target gains \+?2 diplomacy\.?\s*the target cannot attack\.?/i.test(
      body,
    )
  ) {
    return "aftermath.journalistic-integrity";
  }
  if (
    /^target a supporting character who was damaged during the conflict\.?\s*the character cannot become an inner circle character\.?/i.test(
      body,
    )
  ) {
    return "aftermath.lack-of-direction";
  }
  if (
    /^target another player'?s participant character\.?\s*purge a marks? of your choice from that character\.?/i.test(
      body,
    )
  ) {
    return "aftermath.permanent-losses";
  }
  if (
    /^the target participant character suffers 1 point of damage whenever he rotates\.?/i.test(body)
  ) {
    return "aftermath.stim-addiction";
  }
  if (
    /^target non-ambassador character cannot participate in conflicts initiated by his controller\.?/i.test(body)
  ) {
    return "aftermath.pariah";
  }
  if (
    /^target participant character loses 3 intrigue \(to a minimum of 1\)\.?\s*discard this aftermath when his faction wins an intrigue conflict\.?/i.test(
      body,
    )
  ) {
    return "aftermath.under-pressure";
  }
  if (
    /^target one of your supporting characters who is a grey council member\.?\s*promote that character to the inner circle\.?/i.test(
      body,
    )
  ) {
    return "aftermath.approval-of-the-grey";
  }
  if (
    /^target a participant character\.?\s*all of the characters? abilities drop by 1 per doom marks? he has,? to a minimum of 1\.?\s*purge all his doom marks?\.?/i.test(
      body,
    )
  ) {
    return "aftermath.skeletons-in-the-closet";
  }
  if (
    /^target a participant character\.?\s*any conflicts targeting the target character gain \+?5 automatic opposition\.?/i.test(
      body,
    )
  ) {
    return "aftermath.acclaim";
  }
  if (
    /^discard one aftermath that targets a card in your faction,? or that targets your faction as a whole\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.repairing-the-past";
  }
  if (
    /^target the ambassador\.?\s*the controller must apply 1 influence to rotate this character\.?/i.test(body)
  ) {
    return "aftermath.personal-enemies";
  }
  if (
    /^participant character'?s abilities cannot be increased,? except through healing\.?/i.test(body)
  ) {
    return "aftermath.nowhere-but-down";
  }
  if (
    /^target a character damaged in the conflict\.?\s*the character cannot be healed next turn\.?\s*discard this aftermath at the end of the next turn\.?/i.test(
      body,
    )
  ) {
    return "aftermath.slow-recovery";
  }
  if (
    /^target ambassador cannot participate in any conflict\.?\s*discard this aftermath at the beginning of the next aftermath round\.?/i.test(
      body,
    )
  ) {
    return "aftermath.lamentations";
  }
  if (
    /^discard one aftermath that targets a card in another player'?s faction,? or that targets his faction as a whole\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.reverse-advances";
  }
  if (
    /^target a participant inner circle character,? besides the ambassador,? who has a doom marks?\.?\s*discard the target character\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.paying-for-sins";
  }
  if (
    /^target one of your participant characters\.?\s*reduce one of his abilities \(of 2 or more\) by 2,? and raise another of his abilities by 2\.?/i.test(
      body,
    )
  ) {
    return "aftermath.focus-your-efforts";
  }
  if (
    /^target a character who led a fleet that made an attack during the conflict\.?\s*any fleets the character leads may not attack\.?/i.test(
      body,
    )
  ) {
    return "aftermath.guilt";
  }
  if (
    /^target a participant character\.?\s*two influence must be applied each time the character is readied,? or he remains rotated\.?/i.test(
      body,
    )
  ) {
    return "aftermath.hunted";
  }
  if (
    /^discard a target neutralized participant non-ambassador character with 3 or more shadow marks?, vorlon marks?, or doom marks?\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.head-on-a-pike";
  }
  if (
    /^target an inner circle character loyal to a race other than its faction'?s race\.?\s*demote the target to a supporting character\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.what-are-you";
  }
  if (
    /^target a participating supporting character\.?\s*fleets led by the character may not support or attack during conflicts initiated by his controller\.?/i.test(
      body,
    )
  ) {
    return "aftermath.disgrace";
  }
  if (
    /^if you are playing the psi corps faction,? discard a human mundane participant from your inner circle to gain \+?1 influence\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.theyre-just-mundanes";
  }
  if (
    /^the leader of a neutralized participant fleet is returned to an undamaged,? but still rotated,? condition\.?\s*he gains a doom marks?\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.rescue";
  }
  if (
    /^discard one participant fleet that received at least half its base military ability in damage during the turn\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.no-escape";
  }
  if (
    /^target a fleet damaged in the conflict\.?\s*the fleet may only repair 1 point of damage per turn\.?\s*discard this aftermath when the fleet is fully repaired\.?/i.test(
      body,
    )
  ) {
    return "aftermath.catastrophic-damage";
  }
  if (
    /^all of the target faction'?s characters who supported the conflict take 1 point of damage for each 5 by which the conflict failed\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.political-firestorm";
  }
  if (
    /^target ambassador'?s race must have unrest of 4 or 5\.?\s*target ambassador'?s highest ability drops to 0\.?\s*discard this card if the race'?s unrest drops below 4\.?/i.test(
      body,
    )
  ) {
    return "aftermath.protests";
  }
  if (
    /^target a home faction ambassador\.?\s*the target'?s controller may apply \+?1 additional influence each turn for every location he controls that is loyal to his race\.?/i.test(
      body,
    )
  ) {
    return "aftermath.bread-and-circuses";
  }
  if (
    /^each player with a participant supporting character who led a fleet in the conflict must discard one of those characters\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.casualty-reports";
  }
  if (
    /^the target ambassador'?s faction must rotate an inner circle character when initiating a conflict\.?/i.test(
      body,
    )
  ) {
    return "aftermath.at-a-standstill";
  }
  if (
    /^target the initiator when he gained influence from the conflict\.?\s*rotate a media character you control\.?\s*the initiator gains \+?1 power\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.well-publicized";
  }
  if (
    /^target another player who has a non-major agenda in play,? and an unrest of 4 or higher\.?\s*discard the agenda and reduce the targets? unrest by 1\.?\s*\(discard this aftermath after play\.?\)\.?/i.test(
      body,
    )
  ) {
    return "aftermath.failed-goals";
  }
  if (
    /^no character in the target ambassador'?s faction may rotate to lead a fleet unless there is no ready character in the faction with more leadership\.?/i.test(
      body,
    )
  ) {
    return "aftermath.chain-of-command";
  }
  if (
    /^target a player who lost a fleet in the conflict\.?\s*his ambassador loses 1 point from an ability of your choice\.?/i.test(
      body,
    )
  ) {
    return "aftermath.news-of-defeat";
  }

  // Outcome words and unknown prose do not implement an effect. Require a reviewed mapping.
  return null;
}

function simpleCharacterBehavior(card: OwnerCardFace): string | null {
  if (card.id === "owner:30" && normalizeText(card.rulesText) === normalizeText("You may discard a card from your hand and rotate this character when you sponsor or promote a Minbari character. If you do so, your cost for that action is reduced by 2.")) return "character.acolyte";
  if (card.id === "owner:595" && normalizeText(card.rulesText) === normalizeText("Gordon may only be attacked by Psi Corps characters. Gordon gains +2 Diplomacy and +2 Psi while participating in a conflict that targets a non-Psi Corps teep.")) return "character.gordon";
  if (card.id === "owner:620" && normalizeText(card.rulesText) === normalizeText("Harriman Gray may use Psi to oppose a Military conflict that you could participate in. While doing so, he may be attacked using Leadership (or Psi).")) return "character.harriman-gray";

  if (card.id === "owner:251" && normalizeText(card.rulesText) === normalizeText("Must Replace Susan Ivanova.  Transfer all Aftermaths and Enhancements.  Rotate to give any Human character +1 Leadership for the rest of the turn.")) return "character.commander-ivanova";
  if (card.id === "owner:496" && normalizeText(card.rulesText) === normalizeText("Fashar cannot attack. When Fashar assists a Non-Aligned ambassador, the ambassador gains +2 Diplomacy instead of +1.")) return "character.fashar";
  if (card.id === "owner:964" && normalizeText(card.rulesText) === normalizeText("Na'Toth may replace Ko'Dath. Any fleet gains a Strife Mark while it is led by Na'Toth.")) return "character.natoth-strife";
  if (card.id === "owner:965" && normalizeText(card.rulesText) === normalizeText("Na'Toth may replace Ko'Dath.")) return "character.natoth";
  if (card.id === "owner:967" && normalizeText(card.rulesText) === normalizeText("Drakh Ambassador's Assistant. Rotate to place a Chaos Token on this character.")) return "character.naparishu";
  if (card.name === "Black Ops Consultant" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate Black Ops Consultant and target any character.  The target character may use Leadership as Intrigue for the rest of the turn."))) return "character.black-ops-consultant";
  if (card.name === "Elric" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Techno-mage.  Treat Elric as a Seeress.  Discard Elric if the Shadow War has started.  Discard Elric if you have any Shadow Marks or Vorlon Marks."))) return "character.elric";
  if (card.name === "Lieutenant Tewart" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Lieutenant Tewart becomes loyal to your race immediately after you sponsor him.  While leading a fleet, that fleet may participate in Diplomacy Conflicts using Military."))) return "character.lieutenant-tewart";
  if (card.name === "Michael Garibaldi" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Michael Garibaldi's Intrigue is doubled while he is opposing an Intrigue conflict or while he is attacked.  Michael Garibaldi may use his Intrigue as Diplomacy."))) return "character.michael-garibaldi";
  if (card.name === "Navigator Robertson" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Navigator Robertson becomes loyal to your race immediately after you sponsor her.  While leading a fleet, that fleet may participate in Leadership Conflicts using Military."))) return "character.navigator-robertson";
  if (card.name === "Marcus Cole" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("The Human and Minbari players may sponsor Marcus Cole as if he had a 7 cost.  While you control Marcus Cole the cost for you to sponsor any Ranger group is reduced by 2."))) return "character.marcus-cole";
  if (card.name === "Hyach Matriarch" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate this character and target a ready non-ambassador character whose highest ability is less than this character's Psi. Rotate the target character (for no effect)."))) return "character.hyach-matriarch";
  if (card.name === "Movekk" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate Movekk and target a Shadow Character or Shadow Fleet whose highest current ability is less than Movekk's current Psi. Rotate the target for no effect."))) return "character.movekk";
  if (card.name === "She'lah" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate She'lah and target another character. For the rest of the turn, the targeted character loses Diplomacy and Intrigue equal to Shelah's Diplomacy and Intrigue."))) return "character.shelah";
  if (card.name === "Delenn" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Delenn may sponsor Lennier without rotating and at -4 cost."))) return "character.delenn-lennier";
  if (card.name === "Lady Daggair" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("For each Wife of Londo in her faction (including herself), Lady Daggair gains +1 Diplomacy and +1 Intrigue. For each Wife of Londo in another faction, Lady Daggair loses 1 Diplomacy and 1 Intrigue."))) return "character.lady-daggair";
  if (card.name === "Londo Mollari" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Cannot gain Shadow Marks. Londo Mollari counts +1 Diplomacy for every 2 points of Babylon 5 influence."))) return "character.londo-diplomat";
  if (card.name === "Londo Mollari" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("If Londo gains a weapon enhancement, he gains a Strife Mark."))) return "character.londo-weapon";
  if (card.name === "Pierce Macabee" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Pierce Macabee's abilities are doubled during the Resolution Round while supporting a conflict initiated by a Nightwatch card."))) return "character.pierce-macabee";
  if (card.name === "\"Mr. Jones\"" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Multiple. Any ISA member may sponsor \"Mr. Jones\" at normal cost. \"Mr. Jones\" inflicts +2 damage and has +2 damage resistance during attacks using Psi."))) return "character.mr-jones";
  if (card.name === "Non-Aligned Fanatic" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Multiple. This character cannot be sponsored if there are not at least 2 Non-Aligned factions in the game. Non-Aligned Fanatic inflicts +2 damage whenever he attacks a Non-Aligned character."))) return "character.non-aligned-fanatic";
  if (card.name === "Mister Welles" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Mister Welles gains +1 Diplomacy and +1 Intrigue for each Human Nightwatch character in your Inner Circle. Mister Welles loses 3 Diplomacy for each character you control who is not Human."))) return "character.mister-welles";
  if (card.primaryType !== "Character" && card.primaryType !== "Location") return null;
  const body = stripIdentityPrefix(normalizeText(card.rulesText));
  if (body === stripIdentityPrefix(normalizeText("Rotate Doctor Lilian Hobbs and apply any amount of influence.  For each 3 influence applied, remove one point of severe damage from any character."))) return "character.lilian-hobbs";
  if (body === stripIdentityPrefix(normalizeText("For every 2 influence you apply, Miagi Hidoshi gains +1 Diplomacy for the rest of the turn, up to a maximum ability of 10 Diplomacy."))) return "character.miagi-hidoshi";
  if (body === stripIdentityPrefix(normalizeText("Rotate Dan Randall and apply 3 influence to force another player to apply 4 influence (for no effect)."))) return "character.dan-randall";
  if (body === stripIdentityPrefix(normalizeText("Rotate Ur'nammu and target a character. The target suffers 1 damage for each Lost Aftermath attached to him and 1 damage for each Doom Mark attached to him."))) return "character.urnammu";
  if (body === stripIdentityPrefix(normalizeText("Rotate and discard Kha'Ri Operative to negate one Intrigue conflict (it does not resolve)."))) return "character.na-mel";
  if (body === stripIdentityPrefix(normalizeText("You must draw 2 free cards (instead of 1) per turn while you control Bester.  Bester cannot become an Inner Circle character."))) return "character.bester-free-draw";
  if (body === stripIdentityPrefix(normalizeText("You may play character enhancements on Drigo at -2 influence cost."))) return "character.drigo";
  if (body === stripIdentityPrefix(normalizeText("Max Eilerson may sponsor enhancements as if he were a member of every race. Max Eilerson may have enhancements target him as if he were a member of every race."))) return "character.max-eilerson";
  if (body === stripIdentityPrefix(normalizeText("Events played by you that target Sandra Hiroshi are played at -3 influence cost (minimum cost 0)."))) return "character.sandra-hiroshi";
  if (body === stripIdentityPrefix(normalizeText("When attacking, Sara inflicts 2 extra damage for each teep in your faction that was neutralized this turn. Sara suffers 1 additional point of severe damage when she is neutralized."))) return "character.sara";
  if (body === stripIdentityPrefix(normalizeText("When attacking or being attacked, Draal applies his damage before his opponent."))) return "character.draal-first-strike";
  if (body === stripIdentityPrefix(normalizeText("When Chen Hikaru participates in a conflict, your ambassador suffers damage equal to Chen Hikaru's Doom Marks."))) return "character.chen-hikaru";
  if (body === stripIdentityPrefix(normalizeText("Andre Sabbat cannot be attacked by characters with Doom Marks. When Andre Sabbat attacks a character who has a Doom Mark, Andre Sabbat takes no damage."))) return "character.andre-sabbat";
  if (body === stripIdentityPrefix(normalizeText("Rotate Ta'Lon while one of your characters is the target of an Intrigue conflict.  That character gains +4 Intrigue."))) return "character.talon";
  if (body === stripIdentityPrefix(normalizeText("Rotate Renegade Telepath as an action to add his current Psi ability to the Psi of another teep you control."))) return "character.renegade-telepath";
  if (body === stripIdentityPrefix(normalizeText("Multiple.  Rotate this character to cause all Narn Agitators in play to gain +1 to each of their non-zero abilities for the rest of the turn."))) return "character.narn-agitator";
  if (body === stripIdentityPrefix(normalizeText("Rotate to give any other Gaim character +1 to each non-zero ability."))) return "character.gaim-merchant";
  if (body === stripIdentityPrefix(normalizeText("As an action, rotate Yabc Ftoba and apply 4 influence to search your deck for a Brakiri Ambassador and take it into your hand. Or rotate Yabc Ftoba as an action and apply 8 influence to search your deck for any Brakiri character or fleet and take it into your hand."))) return "character.yabc-ftoba";
  if (body === stripIdentityPrefix(normalizeText("As an action, rotate to search your deck for a card which states (in its effect text) that it requires Conspiracy Marks to play, and take it into your hand."))) return "character.special-agent-kendarr";
  if (body === stripIdentityPrefix(normalizeText("Rotate Catherine Sakai and apply 5 influence.  Go through your deck until you find the first location.  Put the location in your hand and shuffle your deck."))) return "character.catherine-sakai";
  if (body === stripIdentityPrefix(normalizeText("If Ambitious Captain is leading a damaged fleet, he cannot sustain his action."))) return "character.ambitious-captain";
  if (body === stripIdentityPrefix(normalizeText("Cannot have contingencies played on her. If you have 5 or less influence, gain +1 influence when you rotate Miziri Tal to build influence."))) return "character.miziri-tal";
  if (body === stripIdentityPrefix(normalizeText("Rotate Lord Valo and any other character you control to remove one mark from that character."))) return "character.lord-valo";
  if (body === stripIdentityPrefix(normalizeText("Rotate Katz and target an undamaged Minbari character. Until the end of this turn, that character ignores all effects of damage tokens on him."))) return "character.katz";
  if (body === stripIdentityPrefix(normalizeText("Rotate ISN Reporter and apply 7 influence to lower by 1 any unrest rating which increased since your last action this turn."))) return "character.isn-reporter";
  if (body === stripIdentityPrefix(normalizeText("The Centauri player loses 1 power for each 3 Shadow Marks in his faction while Urza Jaddo is in play."))) return "character.urza-jaddo";
  if (body === stripIdentityPrefix(normalizeText("All Centauri supporting characters are-1 Intrigue while this character is Ready."))) return "character.minister-virini";
  if (body === stripIdentityPrefix(normalizeText("Multiple.  Any Psi conflict you initiate begins with 1 automatic support."))) return "character.telepath-recruit";
  if (body === stripIdentityPrefix(normalizeText("Bester may not rotate to support a conflict you initiate unless another character has already participated."))) return "character.bester-prior-participant";
  if (body === stripIdentityPrefix(normalizeText("Human unrest grows by 1 when William Morgan Clark is sponsored.  William Morgan Clark cannot become an Inner Circle character."))) return "character.clark-unrest";
  if (body === stripIdentityPrefix(normalizeText("Rotate Jeffrey Sinclair to prevent the Minbari tension toward the Humans from increasing for the rest of the turn."))) return "character.jeffrey-sinclair";
  if (body === stripIdentityPrefix(normalizeText("You may discard Lennan to repair twice his Leadership in damage to a fleet he is leading."))) return "character.lennan";
  if (body === stripIdentityPrefix(normalizeText("Rotate Lyndisty to increase the damage on any Narn character who has been damaged but not neutralized this turn by 3."))) return "character.lyndisty";
  if (body === stripIdentityPrefix(normalizeText("All non-Pak'ma'ra characters in your Inner Circle lose 1 Diplomacy while Luhf/Syhf is in your Inner Circle."))) return "character.luhf-syhf";
  if (body === stripIdentityPrefix(normalizeText("You may sponsor cards as if two Non-Aligned factions were in the game."))) return "character.llort-bodyguard";
  if (body === stripIdentityPrefix(normalizeText("Sarah cannot attack.  The cost for the Human player to sponsor Sarah is reduced by an amount equal to Human unrest."))) return "character.sarah";
  if (body === stripIdentityPrefix(normalizeText("The cost to play Lyta Alexander is reduced by the number of Vorlon marks in your faction."))) return "character.lyta-vorlon-discount";
  if (body === stripIdentityPrefix(normalizeText("When Matthew Stoner is attacked using any ability other than Psi, he takes a maximum of 1 point of damage from the attack."))) return "character.matthew-stoner";
  if (body === stripIdentityPrefix(normalizeText("If Kalika Qwal'mizra is attacked, increase the unrest of the faction of the attacker by 1."))) return "character.kalika";
  if (body === stripIdentityPrefix(normalizeText("When Dhaliri is neutralized, he suffers 1 additional point of severe damage."))) return "character.dhaliri";
  if (body === stripIdentityPrefix(normalizeText("After every time Adira Tyree attacks or is attacked without being neutralized, she gains +1 Intrigue."))) return "character.adira-tyree";
  // Reviewed temporary-modifier / damage-removal wave: exact full printing text.
  if (body === stripIdentityPrefix(normalizeText("Multiple. Rotate Lorkans as an action and target a character you control: For the rest of this turn, the target inflicts +2 damage during attacks."))) return "character.lorkans";
  if (body === stripIdentityPrefix(normalizeText("Rotate Minbari Telepath to reduce a target character's abilities by 2 for the rest of the turn (minimum 0)."))) return "character.minbari-telepath";
  if (body === stripIdentityPrefix(normalizeText("As an action, rotate Robert Conner to remove 2 points of damage from a fleet or location you control."))) return "character.robert-conner";

  // Reviewed character-count wave, guarded by complete owner text.
  if (body === stripIdentityPrefix(normalizeText("This character has +1 Intrigue for every 2 Conspiracy Marks in the game.  Damage to this character does not reduce its abilities."))) return "character.agents-durkani-and-lyssa";
  if (body === stripIdentityPrefix(normalizeText("Grey Council Servitor gains +1 to his Diplomacy for each Grey Council Member in your Inner Circle."))) return "character.grey-council-servitor";
  if (body === stripIdentityPrefix(normalizeText("Damage to Julie Musante does not reduce her abilities, unless the damage is enough to neutralize her."))) return "character.julie-musante";
  if (body === stripIdentityPrefix(normalizeText("Kelsey cannot attack Human characters who do not have Psi."))) return "character.kelsey";
  if (body === stripIdentityPrefix(normalizeText("Zack Allan gains +1 Intrigue for each Inner Circle character you control who is Human."))) return "character.zack-allan";

  // Reviewed combat/ability wave: exact owner text, no partial matches.
  if (body === stripIdentityPrefix(normalizeText("Cynthia & Rosa's abilities are not reduced by damage, unless the damage is enough to neutralize this character."))) return "character.cynthia-and-rosa";
  if (body === stripIdentityPrefix(normalizeText("David many only participate in conflicts  initiated by you, or that target you or a card in your faction."))) return "character.david";
  if (body === stripIdentityPrefix(normalizeText("Underground Telepath may use half his Psi as Intrigue."))) return "character.underground-telepath";

  if (/^rotate( this (character|location))? to gain 1 influence\.?$/i.test(body)) return "character.rotate-gain-1";
  if (/^rotate( this (character|location))? to draw (a|1) cards?\.?$/i.test(body)) return "character.rotate-draw-1";
  if (/^rotate to draw (a|1) cards?\.?$/i.test(body)) return "character.rotate-draw-1";
  // "Rotate X to draw a card"
  if (/^rotate .{1,40} to draw (a|1) cards?\.?$/i.test(body)) return "character.rotate-draw-1";

  if (/^([\w'&.\/ -]+ )?cannot attack\.?$/i.test(body) && body.length <= 40) return "character.cannot-attack";
  if (
    /^([\w'&.\/ -]+ )?cannot attack\. ([\w'&.\/ -]+ )?cannot be attacked\.?$/i.test(body) &&
    body.length <= 90
  ) {
    return "character.cannot-attack-or-be-attacked";
  }

  const rotateBoost = body.match(
    /^rotate to give (a |target )?character \+?1 (diplomacy|intrigue|leadership) for (the rest of )?the turn\.?$/i,
  );
  if (rotateBoost) {
    const ability = rotateBoost[2]?.toLowerCase();
    if (ability === "diplomacy") return "character.rotate-boost-dip-1";
    if (ability === "intrigue") return "character.rotate-boost-int-1";
    if (ability === "leadership") return "character.rotate-boost-lead-1";
  }

  if (/^babylon 5 gains \+?1 influence when .{1,80} is sponsored\.?$/i.test(body) && !/\bby\b/i.test(body)) {
    return "character.on-sponsor-b5-1";
  }
  if (
    /^babylon 5 gains \+?1 influence when brakiri merchant is sponsored by a non-aligned faction\.?$/i.test(body)
  ) {
    return "character.on-sponsor-b5-1-if-na";
  }
  if (/^[a-z'&.\/ -]+ unrest grows by 1 when .{1,60} is sponsored\.?$/i.test(body) && !/\./.test(body.slice(0, -1))) {
    return "character.on-sponsor-unrest-1";
  }
  if (/^you may apply 1 additional influence each turn\.?$/i.test(body)) return "character.extra-apply-1";
  if (/^requires 4 conspiracy marks? to sponsor\.?$/i.test(body)) return "character.sponsor-conspiracy-4";
  if (
    /^if .{1,40} is injured but not neutralized, remove 1 damage token from (him|her|them|it) during each ready round\.?$/i.test(
      body,
    )
  ) {
    return "character.ready-heal-1";
  }
  if (
    /^vlur\/nhar gains \+?2 intrigue while opposing conflicts targeting a card in his faction, or targeting his faction as a whole\.?$/i.test(
      body,
    )
  ) {
    return "character.int-while-oppose-targeted-2";
  }
  if (/^tonia wallis gains \+?2 diplomacy while your faction is in a state of war\.?$/i.test(body)) {
    return "character.dip-while-at-war-2";
  }
  if (/^g'kar gains \+?2 intrigue while he is the target of an intrigue conflict\.?$/i.test(body)) {
    return "character.int-while-self-targeted-2";
  }
  if (/^rotate to alter the minbari tension toward any race by 1\.?$/i.test(body)) {
    return "character.tension-signed-1";
  }
  if (/^rotate to move tension rating of any player by 1\.?$/i.test(body)) {
    return "character.player-tension-signed-1";
  }
  if (
    /^([\w'&.\/ -]+ )?cannot become an inner circle character\.?$/i.test(body) &&
    body.length <= 80
  ) {
    return "character.cannot-promote";
  }
  if (
    /^([\w'&.\/ -]+ )?ignores the first 3 points of damage when attacked\.?$/i.test(body)
  ) {
    return "character.attack-resist-3";
  }
  if (
    /^any fleet .{1,40} is leading suffers 1 less damage than normal during each attack\.?$/i.test(body)
  ) {
    return "character.led-fleet-resist-1";
  }
  if (
    /^rotate .{1,40} and target a minbari character\.?\s*the target character rotates \(for no effect\)\.?$/i.test(
      body,
    )
  ) {
    return "character.rotate-minbari-target";
  }
  if (/^rotate to restore 1 point of your spent influence to your available influence\.?$/i.test(body)) {
    return "character.restore-applied-1";
  }
  if (
    /^emperor turhan cannot become an inner circle character\.?\s*rotate to alter any centauri tension by 1\.?$/i.test(
      body,
    )
  ) {
    return "character.cannot-promote-tension-signed-1";
  }
  if (
    /^harkar gains \+?1 leadership while leading a drazi non-aligned fleet\.?$/i.test(body)
  ) {
    return "character.lead-while-drazi-na-1";
  }
  if (
    /^warleader shakiri gains \+?1 leadership while leading the warleader'?s fleet\.?$/i.test(body)
  ) {
    return "character.lead-while-warleader-fleet-1";
  }
  if (
    /^general franklin gains \+?5 leadership while leading a fleet that is supporting a military conflict that targets a location\.?$/i.test(
      body,
    )
  ) {
    return "character.lead-while-fleet-support-mil-location-5";
  }
  if (
    /^while ready, you may cause a narn fleet that is attacked to suffer only half damage\.?\s*if this effect is applied rotate g'?sten\.?$/i.test(
      body,
    )
  ) {
    return "character.optional-half-narn-fleet";
  }
  if (
    /^when bruder attacks and neutralize[sd]? a neutral teep,? that teep is immediately removed from the game\.?$/i.test(
      body,
    )
  ) {
    return "character.bruder";
  }
  if (
    /^nightwatch\.?\s*rotate and discard this character to reverse a change in human unrest that occurred since your last action\.?$/i.test(
      body,
    )
  ) {
    return "character.nightwatch-reverse-human-unrest";
  }
  if (/^jane gains \+?2 diplomacy while participating in a media conflict\.?$/i.test(body)) {
    return "character.dip-while-media-part-2";
  }
  if (
    /^location'?s? military may only be used to oppose conflicts targeting your faction, or a card in your faction\.?$/i.test(
      body,
    )
  ) {
    return "location.oppose-controller-faction";
  }
  if (body === stripIdentityPrefix(normalizeText("Location's Military may only be used to oppose conflicts targeting this location. Rotate to draw a card. If neutralized, remove Balus from the game."))) return "location.balus";
  if (body === stripIdentityPrefix(normalizeText("Location's Military may only be used to oppose conflicts targeting this location. Rotate this location while your ambassador is supporting a conflict to give him +3 Intrigue for the rest of the turn."))) return "location.immolan-v";
  if (body === stripIdentityPrefix(normalizeText("Location's Military may only be used to oppose conflicts targeting this location. Rotate and target a Centauri character with a Leadership of 0. That character has a Leadership of 3 for the rest of the turn."))) return "location.centauri-beta-i";
  if (body === stripIdentityPrefix(normalizeText("Location's Military may only be used to oppose conflicts targeting this location. While this location is in play, you may sponsor enhancements at half cost (rounded up)."))) return "location.tolonius-vii";
  if (body === stripIdentityPrefix(normalizeText("Location's Military may only be used to oppose conflicts targeting this location. All Minbari fleets you control gain +1 Military while they are participating in a conflict targeting your faction, or while they are being attacked."))) return "location.border-world";
  if (/^location'?s? military may only be used to oppose conflicts targeting this location\.?\s*rotate this location and target one of your characters\.?\s*that character gains \+?2 diplomacy while this location remains rotated\.?$/i.test(body)) return "location.mars-colony";
  if (/^location'?s? military may only be used to oppose conflicts targeting this location\.?\s*you may sponsor characters at -1 influence cost\.?\s*this ability may be used by the controller,? even if this location is conquered\.?$/i.test(body)) return "location.melat";
  if (/^location'?s? military may only be used to oppose conflicts targeting this location\.?\s*while this location is in play,? reduce your cost to sponsor neutral characters and characters from any race whose ambassador is not in play by 2\.?$/i.test(body)) return "location.minbari-protectorate";
  if (/^location'?s? military may only be used to oppose conflicts targeting this location\.?\s*your cost to promote any character to your inner circle is reduced by 2 \(to a minimum cost of 0\)\.?$/i.test(body)) return "location.proxima-iii";
  if (["owner:219", "owner:427", "owner:906", "owner:973", "owner:1731"].includes(card.id) &&
      /^location'?s? military may only be used to oppose conflicts targeting this location\.?\s*whenever you gain influence from a conflict,? rotate this location to gain \+?1 additional influence\.?$/i.test(body)) {
    return "location.racial-homeworld";
  }
  if (
    /^location'?s? military may only be used to oppose conflicts targeting this location\.?\s*while you are in a state of free trade,? your influence rating is increased by an additional \+?1\.?\s*discard this location if it is ever captured\.?$/i.test(
      body,
    )
  ) {
    return "location.pakmara-spacelanes";
  }
    if (
      /^while genius loci is unneutralized and participating in a conflict,? all other characters and fleets immediately take 1 point of damage when they rotate to participate in that conflict \(before attacks resolve\)\.?\s*if genius loci is discarded from play,? he is removed from the game instead\.?$/i.test(
        body,
      )
    ) {
      return "character.genius-loci";
    }
    if (
      /^cannot be blanked\.?\s*as an action,? rotate and target another player whose discard pile contains a copy of hidden treasury,? short term goals,? or trade windfall\.?\s*remove that copy of the card from the game;? the target loses 3 influence\.?\s*while dureena nafeel is in play,? any player may,? as an action,? apply 10 influence or discard dureena nafeel from his hand to gain control of her for the rest of the turn\.?$/i.test(
        body,
      )
    ) {
      return "character.dureena-nafeel";
    }
    if (
      /^may be replaced by anna sheridan\.?\s*rotate doctor sheridan,? target a location in another player'?s discard pile,? and pay that location'?s printed cost to sponsor it to your supporting row\.?\s*rotate doctor sheridan and target a captured non-homeworld location you control\.?\s*you may use its effect text for the rest for this turn\.?$/i.test(
        body,
      )
    ) {
      return "character.doctor-sheridan";
    }
    if (
      /^any player can sponsor ulkesh kosh into the control of any faction with vorlon marks\.?\s*kosh naranek and ambassador kosh are removed from the game when ulkesh kosh is sponsored\.?\s*babylon 5 loses 4 influence when ulkesh kosh is sponsored\.?\s*vorlon marks cannot be purged while ulkesh kosh is in play\.?\s*ulkesh kosh is not discarded when neutralized\.?$/i.test(
        body,
      )
    ) {
      return "character.ulkesh-kosh";
    }
    if (
      /^requires 3 vorlon marks to play\.?\s*may replace lyta alexander\.?\s*lyta alexander is removed from the game \(and cannot reenter play\)\.?\s*any player may apply an even amount of influence\.?\s*lyta gains or loses \(that player'?s choice\) half that amount of psi for the rest of the turn\.?$/i.test(
        body,
      )
    ) {
      return "character.lyta-empowered";
    }

  return null;
}

function bucketsFor(card: OwnerCardFace): MechanismBucket[] {
  const text = normalizeText(card.rulesText);
  if (isVanillaBody(card)) return ["vanilla-body"];
  if (isIdentityOnlyEnhancement(card)) return ["identity-only"];
  if (!text) {
    if (card.primaryType === "Conflict") return ["conflict-declare"];
    if (card.primaryType === "Aftermath") return ["aftermath-targeting"];
    if (card.primaryType === "Contingency") return ["contingency"];
    if (card.primaryType === "Agenda") return ["agenda"];
    if (card.primaryType === "Event") return ["identity-only"];
    return ["complex-unclassified"];
  }

  const found = new Set<MechanismBucket>();
  for (const { bucket, re } of BUCKET_PATTERNS) {
    if (re.test(text)) found.add(bucket);
  }
  if (card.primaryType === "Conflict") found.add("conflict-declare");
  if (card.primaryType === "Aftermath") found.add("aftermath-targeting");
  if (card.primaryType === "Contingency") found.add("contingency");
  if (card.primaryType === "Agenda") found.add("agenda");
  if (found.size === 0) found.add("complex-unclassified");
  return [...found];
}

function decisionGatesFor(card: OwnerCardFace, buckets: MechanismBucket[]): string[] {
  const gates: string[] = [];
  // D01 is resolved — do not gate enablement on doubling language.
  for (const gate of DECISION_GATES) {
    if (gate.test(card, buckets) && !gates.includes(gate.id)) gates.push(gate.id);
  }
  return gates;
}

function assessPrimitive(
  card: OwnerCardFace,
  buckets: MechanismBucket[],
  gates: string[],
  behaviorId: string | null,
): PrimitiveCoverage {
  if (behaviorId) return "covered";
  if (buckets.includes("vanilla-body") || buckets.includes("identity-only")) return "covered";
  // Conflicts are covered only when a concrete behavior id matches — typed-but-unmatched
  // reward text must stay needs-review (no silent vanilla conflict enablement).
  if (buckets.includes("reversal") || buckets.includes("capture-control") || buckets.includes("outside-game")) {
    return "needs-new-primitive";
  }
  return "needs-review";
}

function suggestWave(
  card: OwnerCardFace,
  buckets: MechanismBucket[],
  coverage: PrimitiveCoverage,
  behaviorId: string | null,
): EnableWave {
  if (coverage === "needs-decision" && (buckets.includes("reversal") || buckets.includes("capture-control"))) {
    return "reversal-uncommon";
  }
  if (coverage === "needs-decision") return "blocked";
  if (buckets.includes("vanilla-body") || (buckets.includes("identity-only") && card.primaryType !== "Event")) {
    return "vanilla";
  }
  if (
    behaviorId === "event.call-vote" ||
    behaviorId === "event.found-isa" ||
    behaviorId === "event.join-isa" ||
    behaviorId === "event.civil-war" ||
    behaviorId === "event.end-civil-war" ||
    behaviorId === "event.shadow-war" ||
    behaviorId === "event.declare-war" ||
    behaviorId === "event.free-trade"
  ) {
    return "politics";
  }
  if (behaviorId?.startsWith("event.")) return "simple-events";
  if (behaviorId?.startsWith("aftermath.")) return "conflict-aftermath";
  if (
    behaviorId?.startsWith("character.") ||
    behaviorId?.startsWith("group.") ||
    behaviorId?.startsWith("fleet.")
  ) {
    return "activated";
  }
  if (behaviorId?.startsWith("enhancement.")) return "replace-attach";
  if (card.primaryType === "Conflict" && conflictTypeFrom(card)) return "conflict-aftermath";
  if (card.primaryType === "Aftermath" && coverage === "covered") return "conflict-aftermath";
  if (card.primaryType === "Contingency" && coverage === "covered") return "conflict-aftermath";
  if (buckets.includes("activated-rotate") && coverage === "covered") return "activated";
  if (buckets.includes("vote-isa-war-civil") || buckets.includes("psi-corps")) return "politics";
  if (buckets.includes("sponsorship-replace") || buckets.includes("enhancement-attach")) return "replace-attach";
  if (buckets.includes("reversal") || buckets.includes("capture-control") || buckets.includes("outside-game")) {
    return "reversal-uncommon";
  }
  return "blocked";
}

function simpleGroupBehavior(card: OwnerCardFace): string | null {
  if (card.id === "owner:680" && normalizeText(card.rulesText) === normalizeText("Rotate to draw the top 2 cards from your deck.  Then, place 3 cards from your hand at the bottom of your deck.")) return "group.imperial-telepaths";
  if (card.name === "Londo's Wives" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("A Wife of Londo may sponsor this group at -7 cost. For each Wife of Londo in play, any version of Londo Mollari in play loses 1 from each ability, and each Wife of Londo in play gains +1 to each non-zero ability."))) return "group.londos-wives";
  if (card.name === "Followers of G'Quan" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("While any character with Shadow Marks is supporting a conflict, all Narn characters opposing the conflict gain +1 to the ability they are using in that conflict.  Discard this group if you have any Shadow Marks in your faction."))) return "group.followers-of-gquan";
  if (card.name === "Espers" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Every Drakh character counts +1 Psi for each of his Shadow Marks.  Every character with the text Drakh Ambassador counts an additional +3 Psi. Every non-Drakh character you control who has a base Psi higher than zero suffers 4 points of damage during each Ready Round."))) return "group.espers";
  if (card.primaryType !== "Group") return null;
  const body = stripIdentityPrefix(normalizeText(card.rulesText));
  if (body === stripIdentityPrefix(normalizeText("All Senators gain +2 Diplomacy, +1 Intrigue, and +1 damage resistance while this group is in play."))) return "group.oversight-committee";
  if (body === stripIdentityPrefix(normalizeText("Rotate this group, apply 3 influence and target a Media card. Rotate the target (if ready) for no effect. In addition, its effect text is blanked for the rest of the turn."))) return "group.voice-of-the-resistance";
  if (body === stripIdentityPrefix(normalizeText("Your ambassador gains a Conspiracy Mark. Rotate and target a character with Conspiracy Marks. The target gains +1 Intrigue for each of his Conspiracy Marks. This bonus lasts until the end of this turn."))) return "group.star-chamber";
  if (body === stripIdentityPrefix(normalizeText("Rotate Lurkers to inflict 1 damage on any participant in an Intrigue conflict."))) return "group.lurkers";
  if (/^this group adds \+?3 opposition to any intrigue conflict which targets your faction or any cards in your faction\.?$/i.test(body)) return "group.loyal-guardsmen";
  if (/^while you are the target of a war conflict all of you characters gain \+?1 leadership\.?$/i.test(body)) return "group.motivated-leaders";
  if (/^increase your unrest by 1 when sponsored\.?\s*all your worker and warrior caste minbari are -1 to each ability\.?\s*all your religious caste minbari gain \+?1 diplomacy and \+?1 leadership\.?$/i.test(body)) return "group.religious-caste";
  if (/^increase your unrest by 1 when sponsored\.?\s*all your religious and worker caste minbari are -1 to each ability\.?\s*all your warrior caste minbari gain \+?1 intrigue and \+?1 leadership\.?$/i.test(body)) return "group.warrior-caste";
  if (/^increase minbari unrest by 1 when sponsored\.?\s*the cost for you to sponsor any minbari fleet or minbari character with leadership is reduced by 2\.?$/i.test(body)) return "group.wind-swords";
  if (/^when determining the cost to promote a nightwatch character to your inner circle,? ignore all other nightwatch characters in your inner circle\.?$/i.test(body)) return "group.nest-of-vipers";
  if (/^requires 1 vorlon mark to sponsor\.?\s*while this group is in play,? you gain \+?10 influence for initiative determination only\.?$/i.test(body)) return "group.rangers-surveillance";
  if (/^rotate this group and target a character who is not targeted by commercial telepaths\.?\s*that character gains a bonus to his diplomacy equal to half his psi,? rounded up,? while this group remains rotated\.?$/i.test(body)) return "group.commercial-telepaths";
  if (/^rotate this group and target a character who is not targeted by military telepaths\.?\s*that character gains a bonus to his leadership equal to half his psi,? rounded up,? while this group remains rotated\.?$/i.test(body)) return "group.military-telepaths";
  if (/^rotate this group and target a character who is not targeted by secret police\.?\s*this character gains a bonus to his intrigue equal to half his psi,? rounded up,? while this group remains rotated\.?$/i.test(body)) return "group.secret-police";
  if (/^your cost to sponsor any ranger card is reduced by 2\.?\s*rotate and target a ranger character\.?\s*the target character gains \+?2 to each of his abilities while this group remains rotated\.?$/i.test(body)) return "group.anlashok";
  if (body === stripIdentityPrefix(normalizeText("Rotate and target a Media character.  The target character gains +3 to all his non-zero abilities while this group remains rotated."))) return "group.network-support";
  if (body === stripIdentityPrefix(normalizeText("Rotate and apply 3 influence to search through your deck and take the top Contingency card you find into your hand. (Shuffle your deck afterwards.)"))) return "group.tacticians";
  if (
    /^rotate and target a character\. that character gains \+?2 diplomacy while this group remains rotated\.?$/i.test(
      body,
    )
  ) {
    return "group.rotate-boost-dip-2";
  }
  if (
    /^rotate and target a character\. that character gains \+?2 intrigue while this group remains rotated\.?$/i.test(
      body,
    )
  ) {
    return "group.rotate-boost-int-2";
  }
  if (
    /^rotate and target a character\. that character gains \+?2 leadership while this group is rotated\.?$/i.test(body)
  ) {
    return "group.rotate-boost-lead-2";
  }
  if (
    /^rotate and target one of your fleets\. that fleet takes half damage, rounded up, when attacked for the rest of the turn\.?$/i.test(
      body,
    )
  ) {
    return "group.half-damage-fleet-eot";
  }
  if (
    /^rotate this group and target a teep\. that character gains \+?2 psi while this group remains rotated\.?$/i.test(
      body,
    )
  ) {
    return "group.rotate-boost-psi-2";
  }
  if (
    /^all human characters with 2 or more intrigue gain \+?1 intrigue while this group is in play\.?$/i.test(
      body,
    )
  ) {
    return "group.human-int-aura-1";
  }
  if (
    /^rotate and target an intrigue conflict\. your characters participating in that conflict take half damage, rounded up,? when attacked\.?$/i.test(
      body,
    )
  ) {
    return "group.half-damage-chars-in-int-conflict";
  }
  if (
    /^rotate and target a diplomacy conflict\. your characters participating in that conflict take half damage, rounded up,? when attacked\.?$/i.test(
      body,
    )
  ) {
    return "group.half-damage-chars-in-dip-conflict";
  }
  if (
    /^rotate and target a character whose highest ability is 4 or less\.?\s*that character rotates for no effect\.?$/i.test(
      body,
    )
  ) {
    return "group.rotate-weak-character";
  }
  if (
    /^your cost to sponsor any character with leadership greater than 0 is reduced by 2\.?$/i.test(body)
  ) {
    return "group.war-college";
  }
  if (
    /^all characters you control who do not have a strife marks? suffer 1 less damage when attacked\.?$/i.test(
      body,
    )
  ) {
    return "group.monks-resist-1";
  }
  if (
    /^rotate this group to reverse a tension change which occurred since your last action\.?$/i.test(body)
  ) {
    return "group.isn-reverse-tension";
  }
  if (
    /^if another faction controls a group restricted to your race,? you may apply 5 influence and rotate moles to take control of the group for the rest of the turn\.?$/i.test(
      body,
    )
  ) {
    return "group.moles";
  }
  return null;
}

function simpleFleetBehavior(card: OwnerCardFace): string | null {
  if (card.id === "owner:248" && normalizeText(card.rulesText) === normalizeText("Multiple.  Chose one of the following three abilities when this fleet is sponsored: 1: When this fleet attacks or is attacked, before the attack is resolved, inflict one point of damage on the other fleet. 2: Characters gain +2 Leadership while leading this fleet. 3: This fleet applies +4 opposition during resolution if opposing a conflict targeting you.")) return "fleet.combined";
  if (card.id === "owner:1424" && normalizeText(card.rulesText) === normalizeText("Multiple. This fleet cannot attack or be attacked.  While this fleet is supporting or opposing a Military conflict, all your Non-Aligned fleets participating in the same conflict suffer 1 less damage during each attack.  This fleet's participation does not make a conflict contested.")) return "fleet.supply-convoy";

  if (card.name === "Drakh Raiders" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Multiple. Rotate this fleet and target another player's ready fleet with a lower Military than this fleet. Rotate the target for no effect and inflict 1 point of damage on it."))) return "fleet.drakh-raiders";
  if (card.name === "Flying Fortress" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("While this fleet is undamaged, your Drakh Fleets with printed Military of 5 or less may rotate as an action to repair 2 points of damage for free."))) return "fleet.flying-fortress";
  if (card.name === "Rag-Tag Fleet" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Multiple. For each 2 Non-Aligned species in your Inner Circle, reduce your cost to sponsor this fleet by 1."))) return "fleet.rag-tag";
  if (card.primaryType !== "Fleet") return null;
  const body = stripIdentityPrefix(normalizeText(card.rulesText));
  if (body === stripIdentityPrefix(normalizeText("When attacking or being attacked, Vree Scouts apply their damage before their opponent."))) return "fleet.vree-scouts";
  if (body === stripIdentityPrefix(normalizeText("This fleet inflicts +2 additional damage during attacks for each other fleet you control that was neutralized this turn."))) return "fleet.vengeance";
  if (body === stripIdentityPrefix(normalizeText("The Third Battle Fleet cannot be the first fleet to support or oppose any conflict."))) return "fleet.third-battle";
  if (body === stripIdentityPrefix(normalizeText("Psi Corps Fleet. Black Omega Fighters may participate in Intrigue conflicts using Military."))) return "fleet.black-omega-fighters";
  if (body === stripIdentityPrefix(normalizeText("This fleet suffers 1 less point of damage when attacking or being attacked. At the beginning of the Ready round, if this fleet is damaged it suffers 1 point of damage."))) return "fleet.brakiri-war";
  if (body === stripIdentityPrefix(normalizeText("When attacked, this fleet suffers additional damage equal to the combined Destiny Marks and Vorlon Marks attached to the attacking fleet's leader."))) return "fleet.main-battlefleet";
  // Reviewed temporary-modifier / damage-removal wave: exact full printing text.
  if (body === stripIdentityPrefix(normalizeText("Rotate this fleet and target any other fleet.  The target fleet inflicts +2 damage during attacks for the rest of the turn."))) return "fleet.command-ship";

  // Reviewed Security Fleet / Warlock wave: retain racial printing identities.
  if (body === stripIdentityPrefix(normalizeText("May only be sponsored if there are at least two Centauri factions in the game. This fleet may support or oppose Intrigue conflicts (using its Military)."))) return "fleet.security-centauri";
  if (body === stripIdentityPrefix(normalizeText("May only be sponsored if there are at least two Human factions in the game. Rotate this fleet to cause an Human character to suffer 1 point of damage."))) return "fleet.security-human";
  if (body === stripIdentityPrefix(normalizeText("May only be sponsored if there are at least two Minbari factions in the game. This fleet gains +2 Military if the Grey Council Fleet is in play."))) return "fleet.security-minbari";
  if (body === stripIdentityPrefix(normalizeText("May only be sponsored if there are at least two Narn factions in the game. This fleet may support or oppose Diplomacy conflicts (using its Military)."))) return "fleet.security-narn";
  if (body === stripIdentityPrefix(normalizeText("You must be an ISA member or have 3 Vorlon Marks to sponsor this fleet."))) return "fleet.warlock-destroyers";

  if (body === stripIdentityPrefix(normalizeText("Cannot attack. Rotate to enhance any other Centauri Fleet; while the Support Fleet is rotated, that fleet gains +2 Military. This fleet is neutralized if the fleet it is enhancing is neutralized."))) return "fleet.support-centauri";
  if (body === stripIdentityPrefix(normalizeText("Cannot support or attack. Rotate to enhance any other Human Fleet; while the Support Fleet is rotated, that fleet gains +2 Military. This fleet is neutralized if the fleet it is enhancing is neutralized."))) return "fleet.support-human";
  if (body === stripIdentityPrefix(normalizeText("Cannot support or attack. Rotate to enhance any other Minbari Fleet; while the Support Fleet is rotated, that fleet gains +2 Military. This fleet is neutralized if the fleet it is enhancing is neutralized."))) return "fleet.support-minbari";
  if (body === stripIdentityPrefix(normalizeText("Cannot support. Rotate to enhance any other Narn Fleet; while the Support Fleet is rotated, that fleet gains +2 Military. This fleet is neutralized if the fleet it is enhancing is neutralized."))) return "fleet.support-narn";
  if (body === stripIdentityPrefix(normalizeText("Reduce your cost to sponsor this fleet by 2 for each Drakh Ambassador you control. Remove 1 point of damage from this fleet during each Ready Round."))) return "fleet.drakh-armada";
  if (/^cannot attack\.?$/i.test(body)) return "fleet.cannot-attack";
  if (
    /^any player may sponsor this fleet at double normal influence cost\.?\s*this fleet ignores 2 points of damage from each attack\.?$/i.test(
      body,
    )
  ) {
    return "fleet.markab-any-double-resist-2";
  }
  if (
    /^any player may sponsor this fleet\.?\s*apply 2 influence when you rotate ipsha battleglobe\.?\s*the first player each turn to pay 2 influence to the ipsha battleglobe takes control of the fleet\.?\s*a player may apply this cost even if he already controls the fleet\.?$/i.test(
      body,
    )
  ) {
    return "fleet.ipsha-battleglobe";
  }
  if (
    /^cannot attack\. this fleet gains \+?3 military while supporting a military conflict\.?$/i.test(body)
  ) {
    return "fleet.cannot-attack-mil-support-3";
  }
  if (/^this fleet gains \+?3 military while opposing military conflicts\.?$/i.test(body)) {
    return "fleet.mil-while-oppose-mil-3";
  }
  if (
    /^this fleet gains \+?5 military while opposing conflicts which target a location\.?$/i.test(body)
  ) {
    return "fleet.mil-while-oppose-location-5";
  }
  if (
    /^this fleet gains \+?4 military while participating in a military conflict that targets you\.?$/i.test(
      body,
    )
  ) {
    return "fleet.mil-while-part-mil-targeted-4";
  }
  if (
    /^(psi corps fleet\.\s*)?black omega auxiliary gains \+?4 military while you are the target of a military conflict\.?$/i.test(
      body,
    )
  ) {
    return "fleet.mil-while-controller-targeted-mil-4";
  }
  if (/^halve all damage during attacks before applying it to this fleet\.?$/i.test(body)) {
    return "fleet.half-attack-damage";
  }
  if (/^remove 1 point of damage from this fleet each ready round\.?$/i.test(body)) {
    return "fleet.ready-heal-1";
  }
  if (/^can only participate in conflicts targeting you\.?$/i.test(body)) {
    return "fleet.home-defense";
  }
  if (/^can only participate in conflicts targeting you unless you are at war\.?$/i.test(body)) {
    return "fleet.home-defense-unless-war";
  }
  if (
    /^force omega has \+?1 damage resistance for each fleet enhancement that targets it\.?$/i.test(body)
  ) {
    return "fleet.resist-per-enhancement-1";
  }
  if (
    /^none of your minbari fleets except the warleader'?s fleet or the grey council fleet\s*may participate in any conflict while the warleader'?s fleet is ready\.?$/i.test(
      body,
    )
  ) {
    return "fleet.warleader-ready-lock";
  }
  if (
    /^you may only sponsor this fleet if you have a tension of 5 towards another race\.?$/i.test(body)
  ) {
    return "fleet.sponsor-tension-5";
  }
  return null;
}

function simpleEnhancementBehavior(card: OwnerCardFace): string | null {
  if (card.id === "owner:932" && normalizeText(card.rulesText) === normalizeText("Target any non-Homeworld fleet which can only participate in conflicts targeting you.  That restriction is lifted; the fleet can now participate in any conflict.")) return "enhancement.mobilize-reserves";

  if (card.id === "owner:104" && normalizeText(card.rulesText) === normalizeText("Limited. Target a non-ambassador Narn you control. The target gains the text \"Narn Home Faction Ambassador's Assistant.\" (boldface) The target cannot become your ambassador.")) return "enhancement.attache";
  if (card.id === "owner:467" && normalizeText(card.rulesText) === normalizeText("Limited. Target a Senator or General that you control. The target gains the text \"Human Home Faction Ambassador's Assistant.\" (boldface) The target cannot become your ambassador.")) return "enhancement.executive-aide";
  if (card.id === "owner:1181" && normalizeText(card.rulesText) === normalizeText("Limited. Target a non-ambassador Warrior Caste character you control. The target gains the text \"Minbari Home Faction Ambassador's Assistant.\" (boldface) The target cannot become your ambassador.")) return "enhancement.quartermaster";
  if (card.id === "owner:1255" && normalizeText(card.rulesText) === normalizeText("Limited. Target a non-ambassador Lord, Lady, or Minister you control. The target gains the text \"Centauri Home Faction Ambassador's Assistant.\" (boldface) The target cannot become your ambassador.")) return "enhancement.rising-star";
  if (card.name === "Organic Technology" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Rotate this enhancement and target a Drakh Fleet or Shadow Fleet you control to repair 2 points of damage from the target for every 5 points of base Military the target possesses."))) return "enhancement.organic-technology";
  if (card.name === "Paparazzi" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a Media character. The character gains +1 Intrigue and a Doom Mark. You may apply 1 additional influence each turn."))) return "enhancement.paparazzi";
  if (card.name === "Government Hostility" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("During resolution, apply the target faction's unrest as opposition to each conflict initiated by the faction.  Discard this enhancement if the target faction's unrest is at 1."))) return "enhancement.government-hostility";
  if (card.name === "Hacker" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("The target character gains +2 Intrigue while a card in your faction, or your faction as a whole, is the target of an Intrigue Conflict. The target character gains a Strife Mark while participating in a conflict using Intrigue."))) return "enhancement.hacker";
  if (card.name === "Ivory Towers" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Draw a card when you sponsor this enhancement. Any player with an Unrest of 3 or higher cannot rotate locations he controls."))) return "enhancement.ivory-towers";
  if (card.name === "Judgement by Success" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target one player.  Whenever that player wins a conflict, reduce his unrest by 1.  Whenever that player loses a conflict, increase his unrest by 1."))) return "enhancement.judgement-success";
  if (card.name === "Prejudice Grows" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("The target player's unrest increases by +1 whenever he sponsors a non-Neutral character loyal to a race other than his own."))) return "enhancement.prejudice-grows";
  if (card.name === "Egyptian God of Frustration" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target any non-ambassador card in play.  The targeted card cannot be targeted by events played by anyone besides the card's controller."))) return "enhancement.egyptian-god";
  if (card.name === "Exploitation" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target another race's location you control.  Treat target location as if you had originally sponsored it (you gain all benefits of the location's effect text)."))) return "enhancement.exploitation";
  if (card.name === "The Badge & The Gloves" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Psi Corps Enhancement. Target a Psi Corps character you control. The target gains a Conspiracy Mark. The target gains +1 damage resistance for each Psi Cop in your Inner Circle."))) return "enhancement.badge-gloves";
  if (card.name === "Triluminary" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target the Minbari ambassador.  The ambassador gains +2 Diplomacy while in possession of this item.  Minbari tension toward the Humans cannot rise above 4 while this item is in play.  Character gains a Destiny Mark and a Vorlon Mark."))) return "enhancement.triluminary";
  if (card.name === "Dwindling Resources" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a player who controls less than 3 locations. The target may not repair his fleets. Discard this enhancement if the target controls 3 or more locations loyal to his race."))) return "enhancement.dwindling-resources";
  if (card.primaryType !== "Enhancement") return null;
  const body = stripIdentityPrefix(normalizeText(card.rulesText));
  if (body === stripIdentityPrefix(normalizeText("The cost for each player to play cards that require Shadow Marks is increased by an amount equal to twice his unrest."))) return "enhancement.afraid-of-the-dark";
  if (body === stripIdentityPrefix(normalizeText("When purchasing additional cards during the Draw round, the cost for the target to purchase additional cards increases by +1 Influence for each 4 cards in his hand."))) return "enhancement.bureaucracy";
  if (body === stripIdentityPrefix(normalizeText("Draw a card when you sponsor this enhancement. The cost for each player to draw additional cards during the Draw Round is increased by an amount equal to 1 less than his Unrest."))) return "enhancement.domestic-concerns";
  if (body === stripIdentityPrefix(normalizeText("The cost to sponsor this enhancement is equal to the number of players in the game. Each player's power is reduced by an amount equal to 1 less than his Unrest."))) return "enhancement.guerillas";
  if (body === stripIdentityPrefix(normalizeText("The target player cannot check to see if he has fulfilled the requirements for victory (he cannot perform step 5 of the Draw round) unless he Won a conflict during the turn."))) return "enhancement.test-of-merit";
  if (body === stripIdentityPrefix(normalizeText("While target faction's unrest is at 5, the target cannot score a Standard Victory."))) return "enhancement.held-back";
  if (body === stripIdentityPrefix(normalizeText("While participating in a conflict, the target character cannot attack other characters loyal to his race."))) return "enhancement.ethnocentric";
  if (body === stripIdentityPrefix(normalizeText("Must be sponsored by a Techno-mage. Target a Techno-mage. The target cannot be attacked, except while participating in a Psi Conflict."))) return "enhancement.invisibility";
  if (body === stripIdentityPrefix(normalizeText("The cost for the controller of the target location to sponsor enhancements is reduced by 1 for each Research Station in his faction (to a minimum cost of 0)."))) return "enhancement.research-station";
  if (body === stripIdentityPrefix(normalizeText("Requires 3 Shadow Marks to sponsor. Target one of your locations. The target location gains a Shadow Mark (which applies to your faction total) and gains +10 Military."))) return "enhancement.shadow-base";
  if (body === stripIdentityPrefix(normalizeText("Must be sponsored by a seeress.  Target character gains a Destiny Mark and a Doom mark."))) return "enhancement.prophecy";
  if (body === stripIdentityPrefix(normalizeText("Requires 1 Shadow Mark.  Target faction cannot perform a build influence action if its influence is 9 or higher (rather than 10)."))) return "enhancement.bureaucratic-controls";
  if (body === stripIdentityPrefix(normalizeText("The target character gains +1 to his highest ability (you choose one of the tied abilities, if tied)."))) return "enhancement.spoo";
  if (body === stripIdentityPrefix(normalizeText("Limited.  Target character gains +2 Diplomacy and +1 Leadership while enhanced by this card.  Character gains a Destiny Mark."))) return "enhancement.book-of-gquan";
  if (body === stripIdentityPrefix(normalizeText("All fleets attacking or being attacked by the target fleet suffer 1 point of damage before the attack is resolved."))) return "enhancement.energy-mines";
  if (body === stripIdentityPrefix(normalizeText("Cannot be used with any other Weapon enhancement.  Character gains a Strife Mark.  In addition, character inflicts an additional +1 damage when attacking."))) return "enhancement.ppg-rifle";
  if (body === stripIdentityPrefix(normalizeText("The target fleet gains +1 Military.  As an action, the controller of the fleet may return this card to its owner's hand."))) return "enhancement.third-squadron";
  if (body === stripIdentityPrefix(normalizeText("If the target player is at war, his cost to sponsor fleets and any characters with Leadership 2 or higher is reduced by 1."))) return "enhancement.draft";
  if (body === stripIdentityPrefix(normalizeText("The cost for the target faction to sponsor groups loyal to his own race increases by his unrest."))) return "enhancement.growing-skepticism";
  if (body === stripIdentityPrefix(normalizeText("While the target's unrest is 3 or greater, the cost for him to sponsor any fleet increases by +1."))) return "enhancement.low-morale";
  if (body === stripIdentityPrefix(normalizeText("All neutral groups cost an additional amount of influence to sponsor equal to the sponsor's faction's number of Shadow and Vorlon Marks."))) return "enhancement.reluctant-allies";
  if (body === stripIdentityPrefix(normalizeText("While the target's unrest is 3 or greater, the cost for him to sponsor or promote any character increases by +1."))) return "enhancement.uncertain-followers";
  if (body === stripIdentityPrefix(normalizeText("If the target player is at war, his cost to sponsor fleets and any characters with Leadership 2 or higher is reduced by 1."))) return "enhancement.draft";
  if (body === stripIdentityPrefix(normalizeText("The cost for the target faction to sponsor groups loyal to his own race increases by his unrest."))) return "enhancement.growing-skepticism";
  if (body === stripIdentityPrefix(normalizeText("While the target's unrest is 3 or greater, the cost for him to sponsor any fleet increases by +1."))) return "enhancement.low-morale";
  if (body === stripIdentityPrefix(normalizeText("All neutral groups cost an additional amount of influence to sponsor equal to the sponsor's faction's number of Shadow and Vorlon Marks."))) return "enhancement.reluctant-allies";
  if (body === stripIdentityPrefix(normalizeText("While the target's unrest is 3 or greater, the cost for him to sponsor or promote any character increases by +1."))) return "enhancement.uncertain-followers";
  // Reviewed combat/ability wave: exact owner text, no partial matches.
  if (body === stripIdentityPrefix(normalizeText("The target character gains +1 Diplomacy.  For each 7 points of Babylon 5 influence, the target character gains an additional +1 Diplomacy."))) return "enhancement.diplomatic-channels";
  if (body === stripIdentityPrefix(normalizeText("Any character leading the target fleet is not neutralized if the fleet is neutralized."))) return "enhancement.life-pods";
  if (body === stripIdentityPrefix(normalizeText("The target character inflicts +1 damage for each Shadow Mark attached to that character"))) return "enhancement.merciless";

  if (/^target fleet gains \+?1 military\.?$/i.test(body)) return "enhancement.fleet-mil-1";
  if (/^unique\.?\s*babylon 5 gains \+?4 influence\.?$/i.test(body) || /^babylon 5 gains \+?4 influence\.?$/i.test(body)) {
    return "enhancement.b5-inf-4";
  }
  if (
    /^may not be used with any other weapon enhancement\.?\s*target character gains a strife marks?\.?$/i.test(body)
  ) {
    return "enhancement.weapon-strife";
  }
  if (
    /^target a character with psi greater than 3\.?\s*the target character gains a strife marks?\.?$/i.test(body)
  ) {
    return "enhancement.telekinesis-strife";
  }
  if (/^armor\.\s*reduce any damage target suffers in attacks by 1\.?$/i.test(body)) {
    return "enhancement.armor-1";
  }
  if (/^reduce any damage target suffers in attacks by 1\.?$/i.test(body)) {
    return "enhancement.refit-1";
  }
  if (
    /^target fleet suffers only half damage \(rounded up\) during all attacks as long as your faction has no doom marks\.?$/i.test(
      body,
    )
  ) {
    return "enhancement.stealth-half-no-doom";
  }
  if (
    /^all of your fleets gain \+?2 military while participating in a conflict targeting a location\.?$/i.test(body)
  ) {
    return "enhancement.fleets-mil-while-location-2";
  }
  if (
    /^target a ranger you control\.?\s*the target character gains \+?1 intrigue and \+?1 leadership\.?$/i.test(body)
  ) {
    return "enhancement.ranger-int-lead-1";
  }
  if (
    /^a non-narn character with a psi of 0 gains psi 3\.?\s*cannot be played on an ambassador\.?$/i.test(body)
  ) {
    return "enhancement.latent-telepath";
  }
  if (
    /^every time a faction loses control of a location loyal to its race,? its unrest increases by \+?1\.?\s*every time a faction \(re\)conquers a location loyal to its race,? its unrest is lowered by 1\.?$/i.test(
      body,
    )
  ) {
    return "enhancement.protecting-your-race";
  }
  if (
    /^target a non-ambassador character you control and a location you control\.?\s*the target character cannot lead fleets\.?\s*you may apply opposition equal to the location'?s military to any conflict that targets the character\.?\s*if the location is captured or discarded,? discard the character\.?$/i.test(
      body,
    )
  ) {
    return "enhancement.seat-of-power";
  }
  return null;
}

function proposedBehavior(card: OwnerCardFace, buckets: MechanismBucket[]): string | null {
  if(finalForeignActionsBindings.some(row=>row.id===card.id))return finalForeignActionsBehavior(card);
  if(finalTemporalBindings.some(row=>row.id===card.id))return finalTemporalBehavior(card);
  if(finalProtectionExchangeBindings.some(row=>row.id===card.id))return finalProtectionExchangeBehavior(card);
  if(monitoredDealBindings.some(row=>row.id===card.id))return monitoredDealBehavior(card);
  if(finalPaymentsCopyBindings.some(row=>row.id===card.id))return finalPaymentsCopyBehavior(card);
  if(remainingTacticsBindings.some(row=>row.id===card.id))return remainingTacticsBehavior(card);
  if(card.id==="owner:1589")return card.name==="Unexpected Activity" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Target another player. During the next Conflict round, if that player chooses not to initiate a conflict, you may play a conflict card for him which he must initiate. The selected conflict must be one the target player can validly initiate.") ? "event.unexpected-activity" : null;
  if(card.id==="owner:504")return card.name==="Feint" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Apply 3 influence per action you have already taken this turn. Cancel a target conflict you initiated; if you initiated with a conflict card, return the card to your hand. Reveal a conflict card in your hand. You must initiate the revealed conflict at your next opportunity. Your first participant in the revealed conflict gains +5 to all his abilities while supporting the conflict.") ? "event.feint" : null;
  if(card.id==="owner:1014")return card.name==="Not Alone" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("One of your characters attacks 2 legal targets simultaneously. He takes damage from both targets simultaneously as well.  Discard your character.") ? "event.not-alone" : null;
  if(card.id==="owner:397")return card.name==="Doomed Expedition" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Target a player who, since your last action, searched his deck and took one or more cards into his hand as the same action. He must discard the card(s) he took from his deck. If the card that enabled him to search his deck is still in play at the end of the turn, he must return it to his hand, unless the card is his ambassador.") ? "event.doomed-expedition" : null;
  if(card.id==="owner:56")return card.name==="Alien Takeover" && card.race===null && Object.keys(card.abilities).length===0 && Object.keys(card.marks).length===0 && normalizeText(card.subtype)===normalizeText("Leadership") && normalizeText(card.boldText)===normalizeText("Explorer.") && card.primaryType.toLowerCase()==="conflict" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique. You must have 10 influence to initiate this conflict. Target another faction. Intrigue may be used in this conflict. If successful by 10 or more, this card becomes an Aftermath on the target with the following text: Your characters cannot be promoted. Rotate this Aftermath to initiate a Leadership Conflict targeting another player in which Intrigue may be used. If successful, transfer this aftermath to that faction.") ? "conflict.alien-takeover" : null;
  if(card.id==="owner:71")return card.name==="Anarchy" && card.race===null && Object.keys(card.abilities).length===0 && Object.keys(card.marks).length===0 && normalizeText(card.subtype)===normalizeText("Diplomacy") && normalizeText(card.boldText)===normalizeText("") && card.primaryType.toLowerCase()==="conflict" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a Non-Aligned player. You may not target yourself. If successful, the target must choose another species ambassador in his Inner Circle to become his new faction ambassador. (Transfer to the new faction ambassador all aftermaths, contingencies, enhancements, and marks that can only be attached to an ambassador.) If the target cannot choose a new faction ambassador, he must instead demote all of his Inner Circle characters except his ambassador.") ? "conflict.anarchy" : null;
  if(card.id==="owner:262")return card.name==="Conflicting Loyalties" && card.race===null && Object.keys(card.abilities).length===0 && Object.keys(card.marks).length===0 && normalizeText(card.subtype)===normalizeText("") && normalizeText(card.boldText)===normalizeText("") && card.primaryType.toLowerCase()==="event" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Sponsor a limited character someone else has in play.  Both copies of the character become rotated supporting characters.  Whoever applies the most influence to promote the character on the next turn keeps the character, the other discards him (both discard if tied).  You must apply at least the amount you would normally require to promote the character.") ? "event.conflicting-loyalties" : null;
  if(card.id==="owner:337")return card.name==="Defense Treaty" && card.race===null && Object.keys(card.abilities).length===0 && Object.keys(card.marks).length===0 && normalizeText(card.subtype)===normalizeText("Diplomacy") && normalizeText(card.boldText)===normalizeText("") && card.primaryType.toLowerCase()==="conflict" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target another race. Apply your tension toward that race plus theirs toward your race as opposition. If successful, this card becomes a faction enhancement for each of you. You may each cause fleets of the other race to act as if they were under your control while you are the target of a Military conflict. If either player's tension reaches 5, discard this card.") ? "conflict.defense-treaty" : null;
  if(card.id==="owner:784")return card.name==="Learn Their Weakness" && card.race===null && Object.keys(card.abilities).length===0 && Object.keys(card.marks).length===0 && normalizeText(card.subtype)===normalizeText("Military and Psi") && normalizeText(card.boldText)===normalizeText("") && card.primaryType.toLowerCase()==="conflict" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("If successful, this conflict becomes a faction enhancement. Your characters with Psi may rotate to aid any fleet. That fleet gains damage resistance when in combat with Shadow Fleets equal to half the character's Psi. If a fleet your character is aiding is neutralized, that character is also neutralized.") ? "conflict.learn-their-weakness" : null;
  if(card.id==="owner:1159")return card.name==="Psychedelic Program" && card.race===null && Object.keys(card.abilities).length===0 && Object.keys(card.marks).length===0 && normalizeText(card.subtype)===normalizeText("Psi") && normalizeText(card.boldText)===normalizeText("") && card.primaryType.toLowerCase()==="conflict" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Requires 3 Conspiracy marks. Target a non-ambassador character in another faction. If successful, this conflict becomes an aftermath on the target. When the target of this aftermath rotates to support or oppose a conflict, this aftermath's owner may immediately purge a Conspiracy Mark.  If he does so, he chooses whether the target supports or opposes that conflict.") ? "conflict.psychedelic-program" : null;
  if(card.id==="owner:1414")return card.name==="Strike at the Heart" && card.race===null && Object.keys(card.abilities).length===0 && Object.keys(card.marks).length===0 && normalizeText(card.subtype)===normalizeText("Diplomacy") && normalizeText(card.boldText)===normalizeText("") && card.primaryType.toLowerCase()==="conflict" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Irrevocable.  Intrigue may be used in this conflict.  May only be initiated if the Shadow War is in progress and your ambassador must have 3 or more Destiny Marks.  Target the Shadows or the Vorlons.  If successful, your target loses 2 influence for each Destiny Mark in your faction, and you may now sponsor Lorien.  If unsuccessful, remove your ambassador from play; your ambassador's assistant becomes your new ambassador if in play; otherwise, you are eliminated from the game.") ? "conflict.strike-at-the-heart" : null;
  if(card.id==="owner:29"&&card.name==="Acknowledge Legitimacy"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Target a Centauri, Human, Minbari, or Narn character whose race has no vote in Babylon 5 votes. Characters of that race apply double Diplomacy during the resolution of this conflict. If successful, this Conflict becomes an Aftermath targeting that character that allows the target's controller to vote for the target's race in Babylon 5 votes. Each race may only be targeted by this aftermath once per game."))return "conflict.acknowledge-legitimacy";
  if(card.id==="owner:458"&&card.name==="Errand of Mercy"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("You must be an ISA member to initiate this conflict. Target a race with at least one faction in play that initiated a Military Conflict last turn. Any ability may be used in this conflict. If successful, increase all tensions toward the target race by 1, increase the target's Unrest by 1, and factions of the target race cannot sponsor any cards with Military or initiate Military Conflicts for a number of turns equal to that race's Unrest."))return "conflict.errand-of-mercy";
  if(card.id==="owner:1572"&&card.name==="Tyranny Enthroned"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Unique. Cannot be initiated during the Action Round. You must control the ISA President. Diplomacy, Intrigue, and Military may be used in this conflict. If successful, this card becomes a Global Aftermath with these effects: the ISA President card is (re)attached to your ambassador and cannot be removed; you cast all votes in ISA votes; no ISA member can rotate your fleets for any reason; your characters and fleets each gain +1 to all non-zero abilities; count +1 power for each member of the ISA."))return "conflict.tyranny-enthroned";
  if(card.id==="owner:82")return card.name==="Apocalypse Box" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Irrevocable. Limited. Target one of your characters. He gains a Doom Mark. During the ready round, rotate to reveal the top 5 cards in your deck. The target gains a number of Destiny, Doom, Conspiracy, and Strife Marks equal to those pictured on the revealed cards, but during the Draw Round he must purge the same number of Destiny, Conspiracy, and Strife Marks as he gained (or as many as possible of that type if he does not have enough). Return the revealed cards to the top of your deck in any order.") ? "enhancement.apocalypse-box" : null;
  if(card.id==="owner:1191"&&card.name==="Raid Shipping"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Babylon 5 loses 1 influence.  Target one race toward whom you have a tension of at least 3.  If successful, factions of the target race lose 1 influence.  There is an additional Intrigue conflict.  If you do not succeed at the Intrigue conflict, all players' tensions toward your race increase by 1."))return "conflict.raid-shipping";
  if(card.id==="owner:1366"&&card.name==="Sleeper Personality"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Initiates both an  Intrigue and a Psi conflict targeting one Inner Circle character who is not an ambassador. If both conflicts are successful, the target is demoted to a supporting character.  In addition, if you win the Psi conflict by 10 or more, the target becomes your supporting character until he is discarded."))return "conflict.sleeper-personality";
  if(card.id==="owner:1487"&&card.name==="The Great Machine"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Unique.  Initiates both a Diplomacy and Military conflict. Any player may be supported in these conflicts. If one player has the highest total for both conflicts, he gains +3 influence; otherwise; Babylon 5 gains +3 influence.  The first player to discard one ready Inner Circle character generates +5 Diplomacy support for his side."))return "conflict.the-great-machine";
  if(card.id==="owner:1719")return card.name==="You Three Are One" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target three of your characters. For the rest of this turn, each point of damage dealt to one of the characters may be applied to another of them instead. You choose when and how this happens. If any of the targets is neutralized, he is no longer targeted by this Event.") ? "event.you-three-are-one" : null;
  if(card.id==="owner:242")return card.name==="Collar Gun" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a non-ambassador character who was neutralized by one of your Corporate, Crusade, or Explorer characters during the conflict. The target of this aftermath cannot attack any card controlled by the player who played this aftermath, or participate in conflicts initiated by that player without that player's permission.") ? "aftermath.collar-gun" : null;
  if(copyEntryBindings.some(row=>row.id===card.id))return copyEntryBehavior(card);
  if(leadersWorldsBindings.some(row=>row.id===card.id))return leadersWorldsBehavior(card);
  if(combatSearchFiveBindings.some(row=>row.id===card.id))return combatSearchFiveBehavior(card);
  if(card.id==="owner:224" && card.name==="Change of Heart" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Sponsor a limited character of your race who is a supporting character in another faction. You must apply one and a half times the normal cost, with no cost reductions, to do so. Return all other copies of the character in play to their owners' hands."))return "event.change-of-heart";
  if(card.id==="owner:335" && card.name==="Defector Revealed" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Replace a Disaffected character you control with another character loyal to that race.  The new character must not be restricted against joining your Inner Circle.  Apply Influence equal to the difference between the Disaffected character and the replacing character"))return "event.defector-revealed";
  if(card.id==="owner:343" && card.name==="Delenn" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate an Inner Circle character and determine the influence cost to promote an eligible supporting character you control. Apply half of that influence immediately. On the following turn, apply the remaining half as an action to promote the character, if he is still eligible."))return "character.delenn-installments";
  if(card.id==="owner:1129" && card.name==="President Sheridan" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Must either: replace Sheridan Reborn; or replace John Sheridan if he has 9 or more Destiny Marks.  Transfer all attached cards and marks.  President Sheridan may use all game text of the character he replaces as if he was that character.  President Sheridan may sponsor any Centauri, Minbari, Narn or Non-Aligned card at normal cost, unless his race is at war with that race.  May not be attacked by any character with Vorlon or Shadow marks."))return "character.president-sheridan";
  if(card.id==="owner:1264" && card.name==="Rumor Mongers" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("Rotate this group and apply 1 influence to play a limited character card from your hand to this group as an enhancement.  Each such character card enhancing this group causes any copy of that character in play to lose 1 from each of his abilities."))return "group.rumor-mongers";

  if(card.id==="owner:75"&&card.name==="And So It Begins"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Unique. Target your ambassador. Reveal when another player gains influence, if you have less than 10 influence and all other players have at least 10 influence.  Search your deck and take any one version of your ambassador and any one version of your ambassador's assistant into your hand; they must be the same personalities as your current ambassador and ambassador's assistant.  Your ambassador and ambassador's assistant each gain a Destiny Mark. (Shuffle your deck afterwards)."))return "contingency.and-so-it-begins";
  if(card.id==="owner:1053"&&card.name==="Outfoxed"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Play on an Assistant to your Ambassador who has a printed cost of 4 or higher. Reveal when another player gains influence, or increases his influence rating, because of a Contingency, Event, or non-racial Agenda to cancel the influence gain or influence rating increase. The character on whom this card was played gains your choice of a Destiny Mark, Conspiracy Mark, or Strife Mark."))return "contingency.outfoxed";
  if(card.id==="owner:1733"&&card.name==="Zog!"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("You must have at least two Destiny Marks and no Shadow or Vorlon Marks to play or reveal this card. Reveal to cancel an event which requires a Shadow or Vorlon Mark. Or reveal at the resolution of a conflict targeting you to apply opposition to that conflict equal to the number of Destiny Marks in your faction. You may apply 5 influence when you reveal this card to return it to your hand."))return "contingency.zog";
  if(card.id==="owner:691"&&card.name==="Inevitable Destiny"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Target a conflict that was just resolved.  Go through your deck until you find the first aftermath playable on that conflict, then play it.  Shuffle your deck.  (Discard this aftermath after play.)"))return "aftermath.inevitable-destiny";
  if(card.id==="owner:1570"&&card.name==="Tunnel of Life & Death"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Play on a teep. Reveal when a character you control is discarded. For each 4 points of Psi that this teep has, you may transfer 1 aftermath or enhancement from the discarded character to this teep."))return "contingency.tunnel-life-death";
  if(card.id==="owner:233"&&card.name==="Chosen of God"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Choose a Non-Aligned species. Your characters and locations of that species have all their printed abilities doubled. You cannot control Centauri, Human, Minbari, or Narn cards. Whenever you gain influence from a conflict and all participants from your faction in that conflict are from the selected species, gain +1 additional influence."))return "agenda.chosen-of-god";
  if(card.id==="owner:547"&&card.name==="Forging Alliances"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("For each 5 Influence Babylon 5 has when sponsored, and each time Babylon 5 reaches a new multiple of 5 Influence, select one race. You may sponsor and promote characters of those races as if they were members of your race. If you use this effect, you cannot apply any other cost reduction. Count each selected race as 1 power."))return "agenda.forging-alliances";
  if(card.id==="owner:966"&&card.name==="Nanotech Plague"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Irrevocable. Requires 5 Shadow Marks. Apply 11 influence and target another player. Aftermaths cannot be played at resolution of this conflict. If successful: gain +2 influence, the target must neutralize one of his characters and one of his fleets (if possible), this conflict returns to your hand, and you may target the same player with it next turn, for free, with no requirements, as an additional conflict. If you win this conflict 5 times against the same player, he is eliminated from the game. If unsuccessful, remove this card from the game."))return "conflict.nanotech-plague";
  if(card.id==="owner:1537"&&card.name==="Time Jump"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Babylon 4 Conflict. Target a conflict in any player's discard pile that you could initiate next turn if it was in your hand. If successful, Time Jump becomes a Won Aftermath targeting your faction, and you may play the target conflict card during one of the next two turns (as if you had played it from your hand)."))return "conflict.time-jump";
  if(card.id==="owner:1328"&&card.name==="Shadow Cloud"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Limited.  Irrevocable.  Requires 1 Shadow Mark to initiate, and the Shadow War must be in effect.  Each turn, the Shadow Cloud targets the location with the lowest Military in the faction with the most Vorlon Marks, or (if none), in any faction with no Shadow Marks.  This conflict has automatic support equal to 75 plus Shadow influence.  If successful, remove the target location from the game, and this conflict is automatically reinitiated next turn (as an additional conflict).  If unsuccessful, the Shadows lose one quarter of their influence."))return "conflict.shadow-cloud";
  if(card.id==="owner:1530"&&card.name==="Thirdspace"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Unique. Irrevocable. Apply 10 influence when you first initiate Thirdspace. This conflict has 10 automatic support for each player in the game. If successful, this conflict re-initiates independently each turn until it loses. Each turn this conflict is successful, each player loses 1 influence and this card gains a token for each player still in the game. If, at any time, a faction has less influence than the number of tokens on Thirdspace, it is eliminated."))return "conflict.thirdspace";
  if(card.id==="owner:1636"&&card.name==="Vorlon Planet Killer"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Limited. Irrevocable. Requires 1 Vorlon Mark to initiate, and the Shadow War must be in effect.  Each turn, the Vorlon Planet Killer targets the location with the lowest Military in the faction with the most Shadow Marks, or (if none), in any faction with no Vorlon Marks.  This conflict has automatic support equal to 75 plus Vorlon influence.  If successful, remove the target location from the game, and this conflict is automatically reinitiated next turn (as an additional conflict).  If unsuccessful, the Vorlons lose one quarter of their influence."))return "conflict.vorlon-planet-killer";
  if(card.id==="owner:503"&&card.name==="Feast of Strife"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Requires 1 Shadow Mark to sponsor.  Rotate this agenda and apply 10 influence to cause any race with a tension of 5 toward another race to declare war against that race.  Each turn another player has 10 or more of his printed Military neutralized due to attacks, put 1 chaos token on this card.  Count the chaos tokens on this card as power.  Every player at war may initiated an additional war conflict each turn."))return "agenda.feast-of-strife";
  if(card.id==="owner:1037"&&card.name==="Onslaught"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Whenever you win a Military Conflict that targeted another player, rotate to search your deck for a fleet loyal to your race and put it in your hand. If you have at least 50 printed Military in ready fleets, you may rotate this agenda to initiate a Military Conflict. Other players' fleets which may only participate in conflicts targeting their controller may participate in this conflict. If you win this conflict by 20 or more, you win a Standard Victory this turn. If you lose this conflict, remove this agenda from the game."))return "agenda.onslaught";
  if(card.id==="owner:1050"&&card.name==="Our Own People First"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("You may sponsor this agenda without rotating an Inner Circle character. Your ambassador permanently gains the text \"Nightwatch.\" (boldface) Each turn you may initiate an additional Diplomacy Conflict or Intrigue Conflict targeting a character or fleet loyal to your race. If successful, the target permanently gains the text \"Nightwatch.\" (boldface)  You may apply 1 additional influence each turn for every Nightwatch character in your Inner Circle."))return "agenda.our-own-people-first";
  if(card.id==="owner:1283"&&card.name==="Search for a Home"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Cannot be blanked or discarded.  If you control no locations you conquered using Search for a Home, rotate this agenda, target a Homeworld in play, and discard Chaos Tokens equal to the Homeworld's printed Military.  You conquer the location, and while you control it, even if this agenda leaves play, each turn you may apply (X - 10) additional influence, where X is the location's printed Military at the time you conquered it.   If you control a Homeworld loyal to another race, and no other players control any locations, you score a Major Victory this turn."))return "agenda.search-for-a-home";
  if(card.id==="owner:1652"&&card.name==="War Crimes Trial"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Unique. Must be initiated by a Non-Aligned player. As your next action this turn, call a Babylon 5 vote. Each player who votes \"no\" must apply all his available influence for no effect. If the vote passes, double this conflict's support at resolution. If this conflict is successful, gain +1 influence."))return "conflict.war-crimes-trial";
  if(card.id==="owner:558"&&card.name==="Full Mobilization"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("The cost for you to sponsor, play or promote any card is increased by an amount equal to your unrest.  You may sponsor and promote cards without rotating an Inner Circle character.  Rotate this agenda whenever you gain influence from a conflict to gain +1 additional influence."))return "agenda.full-mobilization";
  if(card.id==="owner:1313"&&card.name==="Seeds of Destruction"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Increase your influence rating by +1 whenever it is another player's action and he gains a Doom Mark and/or his Unrest attempts to increase. Rotate this agenda and target a player whose Unrest increased since your last action to increase his Unrest by 1. Or rotate this agenda and target a character with 5 or more combined Doom, Shadow, and Vorlon Marks to neutralize that character. When you replace this agenda, you may return it to your hand instead of removing it from the game."))return "agenda.seeds-of-destruction";
  if(card.id==="owner:1316"&&card.name==="Seizing Advantage"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Pay 5 influence (in addition to other conflict requirements) to play a conflict card from another player's discard pile (as if it were from your hand).  Each time your faction neutralizes a character with an attack and the character is discarded that same turn, your neutralizing character gains a Doom Mark and your faction (permanently) gains +1 power."))return "agenda.seizing-advantage";
  if(card.id==="owner:1157"&&card.name==="Psionic Pacification"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("For each 5 points by which this conflict succeeds, reduce your unrest by 1.  For each Psi character who sustains after supporting this conflict, your race's maximum unrest drops by 1 (from 5) while the character sustains.  No more than one character can sustain for each 5 by which this conflict succeeded."))return "conflict.psionic-pacification";
  if(card.id==="owner:1418"&&card.name==="Subtle Influences"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Target another player.  Intrigue may be used in this conflict.  You and the target may each select one character during resolution whose Psi counts double.  For each 10 by which this conflict succeeds, you may raise or lower one of the target's tensions or unrest by 1.  Each rating may only be adjusted by 1."))return "conflict.subtle-influences";
  if(card.id==="owner:1446"&&card.name==="Taking Sides"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Target your ambassador and choose a race in a State of War toward whom you have a tension of 2 or less. Discard this aftermath if your tension towards that race is 4 or higher or your two races are in a State of War with each other. Each time a Military Conflict targets that race, you may raise your tension toward the initiator by 1; if this would raise your tension above 5, you may immediately declare war on him."))return "aftermath.taking-sides";
  if(card.id==="owner:1501"&&card.name==="The Path of Conquest"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("You must have at least 10 influence to sponsor this agenda.  If any effect would increase your tension toward another race beyond 5, your two races enter a state of war.  Your maximum unrest is lowered by 1 for each state of war your race is in.  If you force a faction to lose influence with a war conflict while that faction has 5 or less influence, that faction must unconditionally surrender to you."))return "agenda.path-of-conquest";
  if(card.id==="owner:1458"&&card.name==="Telepath Colony"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Limited. Every Neutral teep you control gains +1 Psi for each Neutral teep you control. Rotate this agenda to initiate a Diplomacy conflict targeting a location controlled by another player. If this conflict succeeds by at least the location's military, place a Refuge Token on the location. When the number of Refuge Tokens equals or exceeds one fifth of the location's military, place the location into your supporting row. (You may use its effect text.) Count each location you control that was sponsored by another player as +1 power."))return "agenda.telepath-colony";
  if(card.id==="owner:10"&&card.name==="A Final Statement"&&card.printedCost===3&&normalizeText(card.rulesText)===normalizeText("Rotate a technomage.  When this action round is supposed to end, you may take one final action.  The action round then ends."))return "event.a-final-statement";
  if(card.id==="owner:264"&&card.name==="Confusion in Chaos"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Requires 2 Shadow Marks to play.  The action round ends.  Apply any amount of influence when played.  When played, any player may apply more influence than you applied to continue the round."))return "event.confusion-in-chaos";
  if(card.id==="owner:1370"&&card.name==="Sneak Attack"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("Play at the same time as you rotate one of your fleets to support a conflict.  Apply influence equal to the cost of another player's fleet.  Rotate that fleet for no effect."))return "event.sneak-attack";
  if(card.id==="owner:819"&&card.name==="Londo Mollari"&&card.printedCost===null&&normalizeText(card.rulesText)===normalizeText("You begin the game with 7 influence, but no other cards in your starting hand. For the first 3 cards you draw this game, immediately gain +1 influence for each card with \"Won\" in the card type. The first time you draw a card that pictures a mark (or marks), Londo Mollari gains 1 mark(s) of that type; ignore Shadow and Vorlon Marks for this ability."))return "character.londo-mollari-gambler";
  if(card.id==="owner:563"&&card.name==="G'Kar Forsaken"&&card.printedCost===0&&normalizeText(card.rulesText)===normalizeText("Must replace G'Kar if he has a Shadow Mark, transferring all attached cards and marks. If he attacks and neutralizes a non-ambassador Shadow Character or a Neutral Character who has a Shadow Mark, that character immediately unneutralizes and becomes a supporting character for your faction. You may not control or play any other card with \"G'Quan\" in its title or effect text."))return "character.gkar-forsaken";
  if(card.id==="owner:576" && card.name==="Galen's Staff" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Target a Techno-mage character you control. The target gains a Strife Mark. The target may participate in Psi conflicts using Intrigue. As an action, remove this card from the game and neutralize its target to discard an aftermath or enhancement targeting you that required marks to play."))return "enhancement.galens-staff";
  if(card.id==="owner:1510" && card.name==="The Tech" && card.printedCost===2 && normalizeText(card.rulesText)===normalizeText("Irrevocable. Must be sponsored by a Techno-mage. Discard this card if you control no Techno-mages. Your Techno-mage characters and fleets have +1 damage resistance. As an action, rotate this card to take from your discard pile a contingency that must target a Techno-mage or an event that requires you to control a Techno-mage to play it. Place that card on the bottom of your deck or Crusade pile."))return "enhancement.the-tech";
  if(card.id==="owner:1678" && card.name==="We'll Take Over" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Irrevocable. Target your faction. Demote all of your non-ambassador, non-Techno-mage characters. Non-Techno-mage characters cannot join your Inner Circle by any means. Rotate to promote a Techno-mage character you control for free. When a Techno-mage character you control is attacked, you may immediately rotate this card and another Techno-mage character you control to reduce the damage inflicted by 5."))return "enhancement.well-take-over";
  if(card.id==="owner:1046" && card.name==="Organelle Transfer" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Target a Techno-mage. As an action, rotate the target and designate a neutralized supporting character you control. For the rest of this turn, the designated character may heal as if he was an Inner Circle character, and is not discarded during the Draw Round. Or, as an action, discard this card and designate an Inner Circle character you control; for the rest of this turn, the designated character heals as if he was your ambassador."))return "enhancement.organelle-transfer";
  if(card.id==="owner:1638" && card.name==="Vorlon Proxy" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Target your faction. You must have more Vorlon Marks than any other player.  Discard this card to cause the Vorlons to vote as you dictate for one Babylon 5 vote.  Discard this card if another faction has more Vorlon Marks than your faction."))return "enhancement.vorlon-proxy";
  if(card.id==="owner:78" && card.name==="Anna Sheridan" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Requires 3 Shadow Marks to sponsor.  Anna Sheridan can only lead Shadow fleets.  Rotate Anna Sheridan and target any Sheridan character.  While she remains rotated, treat all but one of the target character's Destiny Marks as Doom Marks."))return "character.anna-sheridan";
  if(card.id==="owner:849" && card.name==="Lyta Released" && card.printedCost===12 && normalizeText(card.rulesText)===normalizeText("Must replace Lyta Empowered, transferring all attached cards. While supporting a Psi Conflict, no other Neutral teeps supporting the same conflict can be attacked. Any aftermaths and enhancements targeting this character which increase her Psi apply double that bonus to her Psi."))return "character.lyta-released";
  if(card.id==="owner:1352" && card.name==="Sheridan Starkiller" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("May be replaced by John Sheridan, transferring all attached cards and marks. If a fleed led by Sheridan Starkiller is neutralized during an attack, the fleet that attacked or was attacked by it is automatically neutralized, but Sheridan Starkiller is not."))return "character.sheridan-starkiller";
  if(card.id==="owner:339" && card.name==="Defensive Tactics" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("If the character leads a fleet, he may choose to provide his fleet with damage resistance equal to his Leadership rather than the normal bonus to the fleet's Military."))return "enhancement.defensive-tactics";
  if(card.id==="owner:1183" && card.name==="Quick to Anger" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Whenever one of your Techno-mage characters or fleets is attacked, the attacker suffers an additional +2 damage during the attack and you may immediately rotate this enhancement and apply 5 influence to give the attacker a Doom Mark."))return "enhancement.quick-to-anger";
  if(card.id==="owner:726" && card.name==="Jacob Redway" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("As an action, rotate Jacob Redway and another Senator you control to target a Human Character you control, search your deck for any other version of the target, and take it into your hand."))return "character.jacob-redway";
  if(card.id==="owner:144" && card.name==="Blaylock" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Once per turn, immediately after a Techno-mage character you control rotates to perform an action other than participating in a conflict, you may immediately ready that character."))return "character.blaylock";
  if(card.id==="owner:305" && card.name==="Dagool" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("Rotate Dagool and target a character in your faction who is participating in a Diplomacy conflict you did not initiate.  If there is an active Diplomacy conflict you initiated, that character is no longer participating in the old conflict and is instead support (and participating in) your conflict."))return "character.dagool";
  if(card.id==="owner:1374" && card.name==="Soldier of Darkness" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Multiple. Cannot become an Inner Circle character. Discard 3 cards of your choice from your hand to enable Soldier of Darkness to attack any character or fleet using the target's highest ability."))return "character.soldier-of-darkness";
  if(card.id==="owner:398" && card.name==="Doomsday Weapon" && card.printedCost===12 && normalizeText(card.rulesText)===normalizeText("Irrevocable. Target a Neutral Character or Vorlon Character with a printed Psi of 15 or higher.  Rotate the target as an action to rotate all characters with a base Psi of zero for no effect, except for ambassadors, ambassadors' assistants, and those with Destiny Marks."))return "enhancement.doomsday-weapon";
  if(card.id==="owner:163" && card.name==="Brakir" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Each temporary influence bonus you gain lasts for one turn longer than usual."))return "location.brakir";
  if(card.id==="owner:487" && card.name==="Eye of the Storm" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Your influence rating is increased by +1 for every faction other than your own with an unrest of 4 or higher. While your unrest is 1, you may apply automatic opposition equal to your influence rating to any conflict targeting you. Your unrest may not be changed by events played by other players."))return "agenda.eye-of-the-storm";
  if(card.id==="owner:491" && card.name==="Facing Oblivion" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("All characters are -1 to all of their abilities for each Doom Mark they possess (for the rest of this turn). For the rest of this turn, any player may, as an action, apply influence equal to twice the number of Doom Marks in play to make this Event a Global Enhancement."))return "event.facing-oblivion";
  if(card.id==="owner:299" && card.name==="Cult of Personality" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target one of your participant Inner Circle characters who has a Destiny Mark. You may rotate this aftermath to sponsor a card as if the target was sponsoring it. If the target is neutralized, discard this aftermath."))return "aftermath.cult-of-personality";
  if(card.id==="owner:506" && card.name==="Fighter Base" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Target one of your locations.  This location is now a valid target for squadron fleet enhancements.  The location is then considered the \"fleet\" enhanced by the squadron.  Rotate this enhancement to transfer a squadron between a fleet you control and this location."))return "enhancement.fighter-base";
  if(card.id==="owner:653" && card.name==="Homunculus" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a Techno-mage you control.  Reveal when the target rotates to support a conflict. The target may not be attacked this turn and provides +3 support at resolution. If the conflict succeeds, you may shuffle this card back into your deck."))return "contingency.homunculus";
  if(card.id==="owner:844" && card.name==="Luxuries of Homeworld" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Target a supporting character.  The target may act as an Inner Circle character until he is neutralized.  Then, the character is not discarded and heals as an Inner Circle character, but once unneutralized, this enhancement must be discarded."))return "enhancement.luxuries-of-homeworld";
  if(card.id==="owner:916" && card.name==="Mindwalkers" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("As an action, any teep may rotate to target a Neutral or Shadow character that has Shadow Marks. The target's printed cost must be less than the rotating teep's Psi. While targeted, the character's effect text is blanked. This action may be sustained. Characters in the target's faction may attack the rotated teep using Psi."))return "enhancement.mindwalkers";
  if(card.id==="owner:947" && card.name==="Mr. Morden" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("May not be sponsored. Must replace Morden, transferring all aftermaths and enhancements. Mr. Morden gains +1 Intrigue for each Shadow Mark he has. Each turn, every player may spend an additional amount of influence equal to the number of Shadow Marks they have. This influence can only be spent to bring into play cards which require Shadow marks."))return "character.mr-morden";
  if(card.id==="owner:1533" && card.name==="Thomas" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("All Neutral teeps you control that have 8 or fewer printed Psi gain a Strife Mark (including Thomas). At the end of resolution, if any conflicts resolved this turn that did not have participation restrictions, and you did not attack this turn, discard Thomas and neutralize a number of your Inner Circle characters equal to the number of Strife Marks on Thomas (or all characters in your Inner Circle)."))return "character.thomas";
  if(card.id==="owner:1420" && card.name==="Subvert the Nexus" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate to initiate an Intrigue Conflict targeting a character with a Destiny Mark. If successful, transfer a Destiny Mark from the target to your ambassador. Count +1 to your influence rating for each 3 Destiny Marks in your faction. If you have at least 15 power, more power than any other player, and no other player has any Destiny Marks, you score a major Victory this turn."))return "agenda.subvert-nexus";
  if(card.id==="owner:1412" && card.name==="Strike Back!" && card.printedCost===2 && normalizeText(card.rulesText)===normalizeText("Requires 3 Conspiracy Marks. Target a conflict that was initiated by another player during this action round. Ready one of your characters who has not participated in this conflict for every 5 points of support the target currently has. The only action those characters may take during the rest of this turn is to oppose the target."))return "event.strike-back";
  if(card.id==="owner:1579" && card.name==="Under Our Protection" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Reveal and rotate the target when a fleet in another player's faction attacks a fleet in a third faction. Reduce the damage that each fleet inflicts upon the other by an amount equal to your fleet's Military. Increase your mutual tensions with the attacker by one and decrease your mutual tensions with the attacked faction's race by one."))return "contingency.under-protection";
  if(card.id==="owner:1595" && card.name==="Unity" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target an Inner Circle Character.  Reveal if your Unrest is 1, it is another player's action, and he is performing an action that will increase your Unrest. Cancel the increase to your Unrest. If the other player was playing an event that would raise your Unrest, increase his Unrest by 1. If this Contingency was underneath a Drakh or Gaim character, draw 2 cards. You may apply 11 influence as an action to return this card to your hand from your discard pile."))return "contingency.unity";
  if(card.id==="owner:1005" && card.name==="No One Returns" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Reveal when a fleet attacks the target location or supports a conflict targeting that location. The location takes no damage during the attack. If the target location has greater Military than the fleet, neutralize and discard the fleet and its leaders. If the leader is an ambassador, he is instead neutralized with 3 severe damage."))return "contingency.no-one-returns";
  if(card.id==="owner:1330" && card.name==="Shadow Implants" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Requires 3 Shadow Marks to sponsor.  Target a character you control.  The target character is now loyal to the Shadows.  The target character gains a Shadow Mark.  If the target character has Psi above 0, any Shadow fleet he leads is immune to effects generated by Psi abilities, and opposing fleets gain no benefit during attacks from Psi."))return "enhancement.shadow-implants";
  if(card.id==="owner:1688" && card.name==="Who's Your Little Pak'ma'ra?" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Target a Pak'ma'ra Character. The target gains a Destiny Mark, the effect text \"Media\" (boldface), and becomes loyal to the Centauri, Human, Minbari, and Narn while targeted by this enhancement. As an action, discard this enhancement and designate another player; that player cannot target you with conflicts next turn."))return "enhancement.whos-your-pak";
  if(card.id==="owner:574" && card.name==="Galen's Magic Rock" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a participant Techno-mage character you control. When it is your turn to declare a conflict during the conflict round, you may discard this card to search your deck or Crusade Pile for a conflict you could initiate and take it into your hand. You may then initiate it as normal with +10 automatic support."))return "aftermath.galens-magic-rock";
  if(card.id==="owner:888" && card.name==="Meddling With the Unknown" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Play on your ambassador or a Techno-mage character. Reveal during the Draw Round and target a player who, through a card he played this turn, will cause a round of play next turn to be skipped for all players. That player loses 2 influence and you may draw 4 cards. Each player may only be targeted with this card once per turn."))return "contingency.meddling-unknown";
  if(card.id==="owner:1361" && card.name==="Signs and Portents" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a character with a Vorlon Mark. Each player may reveal this card only once per game. Reveal when a card picturing a Shadow Mark is played. Search through your deck and take up to 3 cards, of different types, into your hand.  All of the cards you select must picture or require Vorlon Marks."))return "contingency.signs-portents";
  if(card.id==="owner:1465" && card.name==="Temporary Aid" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("If you have no Shadow Marks and no Vorlon Marks, then for the rest of the turn you may apply 1 influence per mark to ignore Shadow or Vorlon Mark restrictions on each card you play, up to a limit of the number of such marks on characters in play."))return "event.temporary-aid";
  if(card.id==="owner:1605" && card.name==="Unsung Hero" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Whenever the target character gains a mark, you may apply 10 Influence to cause the mark to instead be gained by any character of your choice."))return "enhancement.unsung-hero";
  if(card.id==="owner:275" && card.name==="Contest the Presidency" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Only an ISA member may initiate this conflict. Target the ISA President Enhancement. If successful, move the ISA President Enhancement to a legal target of your choice (take it from a discard pile if necessary), and the player who controlled the ISA President during the Conflict Round must skip the Ready Round next turn."))return "conflict.contest-presidency";
  if(card.id==="owner:878" && card.name==="Master Plan" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("If your ambassador does not have a Conspiracy Mark, discard this enhancement. As your first action, you may rotate a teep and predict (aloud) which of this turn's opposable conflicts will succeed and which will fail (you must make a prediction for each such conflict in play). For each correct prediction, you may apply 3 additional influence next turn. For each incorrect prediction, apply 3 influence for no effect during next turn's Ready Round."))return "enhancement.master-plan";
  if(card.id==="owner:925" && card.name==="Misdirection" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a character you control. As your first action, you may discard this aftermath and rotate 3 ready Inner Circle characters with Conspiracy Marks to change the target of a conflict to any other valid target."))return "aftermath.misdirection";
  if(card.id==="owner:1025" && card.name==="Nuclear Bluff" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Babylon 4 Conflict. Target a group. The first character you rotate to support this conflict must have Intrigue at least as high as half of the target's influence cost. If successful, rotate the group, and it cannot ready as long as the first character you rotated to support this conflict sustains his action. The target's effect text is blanked until it is ready. Also, if successful, this card becomes a Won Aftermath targeting your faction."))return "conflict.nuclear-bluff";
  if(card.id==="owner:1434" && card.name==="Surprising Allies" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Target a supporting character controlled by another player. As an action, any player may rotate a character with a Conspiracy Mark and/or a Destiny Mark to place a Covert Token on this enhancement. If the number of Covert Tokens on this card is higher than the target's printed cost (doubled if the target is not Neutral), place the target in the supporting row of the player who sponsored this card, then discard this enhancement."))return "enhancement.surprising-allies";
  if(card.id==="owner:302" && card.name==="Cyborg Reconstruction" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Irrevocable. Target a non-Unique supporting character you control. When you sponsor this card, you may reduce any one of the target's base abilities to raise another non-zero base ability by an equal amount. Each Ready Round, place a damage token on the character. This damage cannot be healed in any way. If the target is neutralized, remove him from the game. This enhancement cannot be targeted by events."))return "enhancement.cyborg-reconstruction";
  if(card.id==="owner:498" && card.name==="Fast Transport" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("If the target fleet has no leader, rotate this enhancement and target any rotated character who is not leading a fleet.  That character may now, as an action, lead this fleet in addition to his previous action.  He may do so without rotating."))return "enhancement.fast-transport";
  if(card.id==="owner:642" && card.name==="Higher Calling" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Count each 2 Destiny Marks your characters have as 1 power.  Your ambassador gains +4 to each of his abilities while participating in any conflict which can result in your faction gaining a Destiny Mark.  Shadow Marks and Vorlon Marks on all characters for all factions count double."))return "agenda.higher-calling";
  if(card.id==="owner:1339" && card.name==="Shadow War Fleet" && card.printedCost===13 && normalizeText(card.rulesText)===normalizeText("Any player with 6 or more Shadow marks may sponsor this fleet at normal cost if the Shadow War is in effect. This fleet has 4 damage resistance. May only be targeted by Shadow enhancements. May only be led by Shadow characters. You may only rotate this fleet to support a Military conflict requiring Shadow marks, to attack, or to repair.."))return "fleet.shadow-war-fleet";
  if(card.id==="owner:1347" && card.name==="Shambah III" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Whenever you must discard a Drazi fleet, character or location, you may apply influence equal to the card's influence cost to return the card to your hand instead."))return "location.shambah-iii";
  if(card.id==="owner:579" && card.name==="Gather Rebels" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Requires 2 Shadow Marks to play.  Your Ambassador gains a Shadow Mark.  Count each Disaffected character you control as 1 power. Disaffected characters in your Inner Circle may sponsor the First and Second Battle Fleets from their races at normal cost. Disaffected sponsoring bonuses also apply toward promoting for you."))return "agenda.gather-rebels";
  if(card.id==="owner:671" && card.name==="ISA President" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Irrevocable. Limited. Target the ambassador of an ISA member. The target gains +4 Diplomacy, +2 Intrigue, +2 Leadership, and the text ISA President. The target's controller gets an additional vote in ISA Votes. The target may participate in any conflict that targets or was initiated by an ISA member, regardless of restrictions on which race or faction may participate. Discard this card if you are not an ISA member."))return "enhancement.isa-president";
  if(card.id==="owner:889" && card.name==="Meddling with Others" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Your ambassador gains a Doom Mark.  Apply 5 influence to initiate one conflict against a target race: Intrigue: If successful, the target's unrest increases by 1. Diplomacy: If successful, factions of the target race lose 1 influence. Military: If successful, the cost for all players to sponsor fleets of that race increases by 1."))return "agenda.meddling-with-others";
  if(card.id==="owner:1342" && card.name==="Shadowwatch" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Must be sponsored by a Ranger character.  Whenever a character would gain a Shadow Mark, his controller must apply 3 influence or purge that mark.  Any Ranger character may, as an action, rotate to support this enhancement.  If no Ranger supports it during the turn, discard this enhancement at the end of the action round."))return "enhancement.shadowwatch";
  if(card.id==="owner:1440" && card.name==="Syria Planum" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("May only be sponsored by the Psi Corps faction. Location's Military may only be used to oppose conflicts targeting this location. You may rotate this card to apply opposition equal to this location's Military to a Military conflict that targets your faction or a card in your faction. (This does not cause Syria Planum to become a participant.) This location may be led (as if it were a fleet) using Psi or Leadership."))return "location.syria-planum";
  if(card.id==="owner:340" && card.name==="Defuse the Situation" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Play as your first action, as an additional conflict, and target an opposable Military Conflict you did not initiate. At the beginning of the Resolution Round, if this conflict has more support than opposition, and more support than the target conflict, the target conflict does not resolve. If Defuse the Situation succeeds by 20 or more, return it to your hand."))return "conflict.defuse-the-situation";
  if(card.id==="owner:349" && card.name==="Demonstrative Victory" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any player may be supported in this conflict.  Any player who generates a total of 10 or more below the highest generated total may not gain more than 1 influence per turn for the rest of the game. If any players suffer this effect, the conflict becomes a global aftermath affecting their factions. This effect is negated for any player if his homeworld is in play."))return "conflict.demonstrative-victory";
  if(card.id==="owner:355" && card.name==="Destroy Babylon 5" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("This conflict has automatic opposition at resolution equal to five times babylon 5's influence. If successful, permanently reduce Babylon 5 influence to zero, raise all tensions by 1, and remove all Babylon 5 Aftermaths, Enhancements, and Fleets from the game. For the rest of the game no Babylon 5 votes may be called and no tension may fall below 2."))return "conflict.destroy-babylon-five";
  if(card.id==="owner:855" && card.name==="Maintain the Peace" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You must have at least 20 Military in ready fleets to sponsor this agenda.  Rotate as an action to initiate a Military conflict targeting one other Military conflict.  If, at the beginning of resolution, this conflict has more support than its target conflict, neither conflict resolves.  Each turn no Military conflict resolves, place a peace token on this agenda.  Whenever a Military conflict resolves, remove all peace tokens.  Count each peace token as 1 power"))return "agenda.maintain-the-peace";
  if(card.id==="owner:927" && card.name==="Mistaken Identity" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Play on teep. Reveal at the start of the Resolution Round if this teep is the target of an Intrigue conflict. Change the target of the conflict to a mundane you control. You may not do this if the conflict is supported by a character with Intrigue higher than the Psi of this teep."))return "contingency.mistaken-identity";
  if(card.id==="owner:871" && card.name==="Martial Law" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Target your faction. Set your unrest to 5 when sponsored. You may rotate fleets to enforce martial lay.. While rotated (you may sustain), each 7 Military of fleets you rotate to enforce martial law lowers your unrest by 1."))return "enhancement.martial-law";
  if(card.id==="owner:877" && card.name==="Master Manipulation" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Target your ambassador. He gains a Conspiracy Mark. As an action, you may purge a Conspiracy Mark to rotate (for no effect) any character who has a Lost Aftermath. You may purge a Conspiracy Mark from any character you control to allow the character from whom the Mark was purged, or a fleet led by that character, to participate in a conflict that excludes your race or faction. (You must abide by all other restrictions in the conflict.)"))return "enhancement.master-manipulation";
  if(card.id==="owner:1043" && card.name==="Oqmrritkz" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Location's Military may only be used to oppose conflicts targeting this location. When sponsoring a card, you may apply any amount of damage on Oqmrritkz, up to its current Military. For each 2 damage you apply, reduce the Cost to sponsor that card by one."))return "location.oqmrritkz";
  if(card.id==="owner:1056" && card.name==="Overwhelmed" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Reveal when you initiate a conflict that targets another faction. Rotate one of the target faction's characters or fleets (of your choice) that could participate in the conflict. The target player may immediately negate this effect by rotating his Ambassador or Ambassador's Assistant."))return "contingency.overwhelmed";
  if(card.id==="owner:917" && card.name==="Mindwipe" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Psi may be used in this conflict. Target a non-Ambassador character with a Doom Mark. If successful, apply the target's influence cost. The character's owner must go through his deck until he finds the first character he could play with the same or lower cost. Replace the old character with the new, discarding all aftermaths and enhancements."))return "conflict.mindwipe";
  if(card.id==="owner:119" && card.name==="Balance" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("No player may apply more influence during this turn than the current influence rating of the least influential player."))return "event.balance";
  if(card.id==="owner:73" && card.name==="Ancient Enemies" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("The cost to target any card in a faction or that faction as a whole with a card requiring Shadow Marks is reduced by 1 for each 2 Vorlon Marks in the target's faction.  The cost to target any card in a faction or that faction as a whole with a card requiring Vorlon Marks is reduced by 1 for each 2 Shadow Marks in the target's faction."))return "enhancement.ancient-enemies";
  if(card.id==="owner:1198" && card.name==="Ranger Lennier" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Must replace your Lennier, transferring all attached cards and marks. If you win an Intrigue conflict that has no participation restrictions in which Ranger Lennier participated and was not neutralized, you may apply 6 influence after resolution to return the conflict to your hand. While Ranger Lennier is ready, he may take all damaged inflicted in an attack on any version of Delenn in her place. He then rotates."))return "character.ranger-lennier";
  if(card.id==="owner:596" && card.name==="Government Aid" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("Target your faction. You may only sponsor or make use of this enhancement if your unrest is at 2 or less. If a war conflict is initiated against you and you have no fleets in play, go through your deck until you find the first fleet of your race. Put this fleet into play at no cost then shuffle your deck.  Discard the fleet at the end of the turn."))return "enhancement.government-aid";
  if(card.id==="owner:1031" && card.name==="Observers" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Multiple.  Target another willing player when you play this group.  Each aftermath played on the target faction must be approved or discarded by you.  Any player may apply 5 influence when playing an aftermath to negate this effect for that aftermath."))return "group.observers";
  if(card.id==="owner:1065" && card.name==="Paralyzing Injury" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a neutralized participating character.  All marks attached to the target character are suppressed (treated as if they had been purged).  Discard this aftermath when the character becomes unneutralized."))return "aftermath.paralyzing-injury";
  if(card.id==="owner:346" && card.name==="Delenn the Legend" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Must replace any version of Delenn you control who has a printed Diplomacy of 8 or higher, transferring any attached cards and marks you choose. Whenever a mark is purged from Delenn the Legend, she may immediately gain a mark of that type. Rotate to remove a card attached to any version of John Sheridan."))return "character.delenn-the-legend";
  if(card.id==="owner:316" && card.name==="Death of Culture" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a player who gained power or influence from a conflict he initiated which had a restriction on which races or factions could participate. This aftermath raises the minimum Unrest for factions of the target's race by +1 and raises the cost by +2 for players of the target's race to sponsor characters of that race who have printed Diplomacy. The target may (permanently) blank this card's text by discarding 15 cards from his hand."))return "aftermath.death-of-culture";
  if(card.id==="owner:492" && card.name==="Factional Inertia" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("If any faction brings a new agenda into play (or reveals a hidden agenda) the faction gains a maximum benefit of +1 power from the agenda.  That agenda's power limit increases by +1 during each ready round."))return "enhancement.factional-inertia";
  if(card.id==="owner:627" && card.name==="Heavy Resistance" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("Call a Babylon 5 vote. If the vote passes, no player may count more than 19 power toward victory, though power may still be gained. If a player gains Influence from a conflict while at or above 19 power, he may ignore the effects of this card.  Discard this card if the Shadow War begins.  This card cannot be discarded by any other means."))return "enhancement.heavy-resistance";
  if(card.id==="owner:315" && card.name==="Death Incarnate" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("If you have less than 10 influence when you sponsor this card, gain +1 influence when you sponsor it. Target any version of Ivanova, Vir, Na'Toth, or Lennier. Only the target's controller may target him/her with events. As an action, rotate this enhancement and apply influence equal to the printed cost of the target to search your deck for a character that could replace the target and take it into your hand; no player may target you with Doomed Expedition as his next action."))return "enhancement.death-incarnate";
  if(card.id==="owner:1178" && card.name==="Quadrant 37" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Rotate and apply 10 influence. Search your deck from the top and find the first Narn fleet that could be sponsored (limited and not in play or multiple).  Put it into play. Shuffle your deck. If the fleet is not neutralized by the end of the turn, place it back in your deck and reshuffle."))return "location.quadrant-37";
  if(card.id==="owner:356" && card.name==="Destroy Them From Within" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a participant character you control. Rotate this aftermath and apply 5 influence as an action to search your deck or discard pile and take an Accident Event into your hand. When you do this, you may rotate the target of this aftermath to reduce the cost of this action by 3. You may discard this aftermath to search your deck or discard pile and take into your hand one event that lowers a target character's ability to 1. (Shuffle your deck/discard pile afterwards.)"))return "aftermath.destroy-them-from-within";
  if(card.id==="owner:255" && card.name==="Compensation" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target another player's Agenda or Major Agenda that is currently providing a power bonus to its controller. Any ability may be used in this conflict. If successful, call a Babylon 5 vote. If the vote passes, discard the target, and if the conflict succeeded by 15 or more, the target's controller may not bring a copy of the target into play for the rest of the game. If the vote passes, the target's controller gains +1 influence for every player who supported the conflict."))return "conflict.compensation";
  if(card.id==="owner:789" && card.name==="Legacy of Power" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target your faction.  Rotate as an action to either: search your deck and take the first Aftermath you find into your hand (shuffle your deck afterwards), or apply support to a target conflict equal to the number of Won Aftermaths on cards you control. For each character you control who has a Won Aftermath attached to him, you may apply 1 additional influence each turn. Each time you play an aftermath, you may restore 1 point of applied influence."))return "aftermath.legacy-of-power";
  if(card.id==="owner:1018" && card.name==="Not The One" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Apply 2 influence for each Zathras character you control. One at a time, in initiative order, each player may rotate a Zathras character he controls to rotate another character for no effect. Continue until all players pass consecutively (then resume the Action Round)."))return "event.not-the-one";
  if(card.id==="owner:640" && card.name==="High Level Connections" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Whenever the target faction's unrest increases, the player may immediately apply 7 influence to prevent the increase."))return "group.high-level-connections";
  if(card.id==="owner:1343" && card.name==="Shady Dealings" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Reveal when the conflict directly causes another player to lose influence or to discard, neutralize, damage, or demote a card he controls. Promote for free one of your characters who participated in the conflict."))return "contingency.shady-dealings";
  if(card.id==="owner:722" && card.name==="It Stops Here" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Each player may only play this aftermath once per game. Can only be played during resolution of a conflict initiated by a Conflict Card.  Target the initiator's ambassador, and place the Conflict Card under this card as an Aftermath Enhancement (even if the conflict would normally return to to initiator's hand). The target's controller cannot initiate a copy of any conflict that is an Aftermath Enhancement on this card."))return "aftermath.it-stops-here";
  if(card.id==="owner:874" && card.name==="Mass Carnage" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Unique. You may only play this aftermath on the last conflict to be resolved this turn. Target all characters and fleets, in all factions, that attacked this turn. In initiative order, each player must (if possible) choose and neutralize one target that has a Strife Mark. After all players have chosen, place one severe damage token on all neutralized targets. (Discard this aftermath after play.)"))return "aftermath.mass-carnage";
  if(card.id==="owner:263" && card.name==="Confrontation" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Reveal when a participant fleet is attacked.  No more fleets may support the conflict while any un-neutralized fleet is opposing it.  No more fleets may oppose the conflict while any unneutralized fleet is supporting it."))return "contingency.confrontation";
  if(card.id==="owner:1442" && card.name==="Tactical Error" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Play on a Military Conflict. Reveal when a fleet rotates to oppose the conflict. This conflict gains 5 more opposition. No more fleets may oppose this conflict. Damage resistance of, and all restrictions on attacks against, supporting fleets are ignored in this conflict."))return "contingency.tactical-error";
  if(card.id==="owner:1142" && card.name==="Protected" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a Techno-mage character or fleet. Reveal when the target is attacked to cancel the attack; the attacker remains rotated. Or reveal when the target, and only the target, is targeted by an event or aftermath to cancel that event or aftermath."))return "contingency.protected";
  if(card.id==="owner:669" && card.name==="Hyperspace Getaway" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Reveal when any fleet you control is attacked. The attack is canceled, although the attacking fleet remains rotated. You may ready the attacked fleet, in which case it is no longer participating in any conflicts. You may remove up to 3 points of damage from one fleet you control."))return "contingency.hyperspace-getaway";
  if(card.id==="owner:700" && card.name==="Intelligence Gathering" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Play on a character you control with 2 or greater Intrigue.  Reveal when the character is attacked.  You may apply up to 4 additional influence to each event you play for the rest of the turn."))return "contingency.intelligence-gathering";
  if(card.id==="owner:989" && card.name==="New Priorities" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Discard a ready supporting card you control.  Name a different card type, either Character, Fleet, Location or Group. Go through your deck until you find the first card of that type that you could immediately sponsor for the same or lower influence cost. Put the new card into play as a supporting card, then shuffle your deck."))return "event.new-priorities";
  if(card.id==="owner:1212" && card.name==="Recalled" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Apply Influence equal to the target fleet's Military.  Place a number of tokens on the target fleet equal to the controller's unrest. Place the fleet to the side, outside any faction. Remove one token from the fleet each Ready round.  Discard this card and return the fleet to the owner's control when there are no more tokens on it."))return "enhancement.recalled";
  if(card.id==="owner:1137" && card.name==="Prohibited Area" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Requires 3 or more ISA members, and you must be an ISA member.  Target a location. If successful, this card becomes an aftermath on the target which blanks all of its effect text and removes the location from the control of any faction. Any player may initiate a Military Conflict targeting the location which, if successful, discards this aftermath."))return "conflict.prohibited-area";
  if(card.id==="owner:1262" && card.name==="Round Table" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("You must be an ISA member to play this Event. Target two non-ambassador Inner Circle characters, one controlled by you and one controlled by another ISA member. If that other member agrees, exchange the characters (you each take the target controlled by the other player and place it in your Inner Circle)."))return "event.round-table";
  if(card.id==="owner:1545" && card.name==="Toast to Victory" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target two players who gained influence from the conflict. Each player must, if possible, select one unneutralized supporting participant character, controlled by the other player, who is not prohibited from becoming an Inner Circle character. The selected characters are immediately promoted for free."))return "aftermath.toast-to-victory";
  if(card.id==="owner:829" && card.name==="Lorien" && card.printedCost===12 && normalizeText(card.rulesText)===normalizeText("May only be sponsored if permitted by another card.  Lose 1 influence for each Vorlon or Shadow Mark you purge.  During each Ready Round, purge all of your Shadow and Vorlon Marks.  Lorien may only participate in conflicts which already have a participant with Shadow Marks or a participant with Vorlon Marks.  Lorien cannot be enhanced."))return "character.lorien";
  if(card.id==="owner:1689" && card.name==="Why Are You Here?" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique. Rotate Lorien to sponsor this card, for free, even if he is a supporting character. Target your ambassador. The target gains +5 to each ability and 5 points of damage resistance. Rotate this enhancement to search your deck and take into your hand Beyond the Rim, Force Them Back, or any card with \"First One\" in the title. Shuffle your deck afterwards."))return "enhancement.why-are-you-here";
  if(card.id==="owner:1486" && card.name==="The First One" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Irrevocable. To play this aftermath you must have a number of Destiny Marks at least equal to the combined number of Destiny Marks controlled by all other players; minimum of 2. You may sponsor Lorien, and when promoting Lorien, you may reduce your cost to promote him to zero by simultaneously demoting another non-ambassador Inner Circle character, but not the character who rotated to promote Lorien."))return "aftermath.the-first-one";
  if(card.id==="owner:764" && card.name==="Kulan" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("If you have at least 10 influence, you may play Kulan directly from your hand immediately after winning a Crusade conflict (as if he was an aftermath). As an action, rotate to take a fleet with a printed Military of 4 or less from another player's discard pile and place it in your faction with Kulan leading it. Discard the fleet immediately if Kulan is no longer leading it."))return "character.kulan";
  if(card.id==="owner:602" && card.name==="Grey Council Fleet" && card.printedCost===13 && normalizeText(card.rulesText)===normalizeText("You may only initiate Military conflicts that target a player with whom you are at war.  This fleet may be promoted to your Inner Circle. If this fleet is then neutralized, treat it as an Inner Circle character until unneutralized and is not discarded.  (The fleet is not otherwise treated as an Inner Circle character.)"))return "fleet.grey-council";
  if(card.id==="owner:583" && card.name==="General Ivanova" && card.printedCost===12 && normalizeText(card.rulesText)===normalizeText("Must replace Captain Ivanova; transfer all attached cards and marks. Whenever you win a war conflict, or when a conflict initiated by another player that targets you is lost, gain +1 influence and reduce your Unrest by 1.  This character cannot be attacked by Humans, Drakh, or Rangers. As an action, rotate to search your deck until you find the first Human or Babylon 5 Fleet you could sponsor; you may then apply influence equal to its printed cost to put it into play."))return "character.general-ivanova";
  if(card.id==="owner:1120" && card.name==="Power Supreme" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Other players may ignore your power when checking for victory. Each time you win a conflict that has no participation restrictions, place a Power Token on this card and a Chaos Token on each Drakh Ambassador you control. Count +1 power for each Power Token on this card. If you have at least 15 power and at least double that of each other player, you score a Major Victory this turn. As an action, discard any number of Chaos Tokens to remove an equal amount of damage or severe damage from any card you control."))return "agenda.power-supreme";
  if(card.id==="owner:1470" && card.name==="Terror Tactics" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate this Agenda and target a conflict. Double the printed ability of your opposing participants at resolution of the target conflict.  Whenever you lose influence, you lose an additional influence. If another player loses influence from a conflict you initiated that targeted him, that player must also transfer 1 influence to you. You may not discard or replace this agenda while you are the target of a conflict."))return "agenda.terror-tactics";
  if(card.id==="owner:1049" && card.name==="Our Last, Best Hope" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("When this card is sponsored, call a Babylon 5 vote. If it passes, Babylon 5 gains +2 influence and no player may count power based on Babylon 5's influence. If it fails, discard this enhancement and you lose 1 influence. Any player may rotate his ambassador as an action to call a Babylon 5 vote. If it passes, Babylon 5 loses 2 influence and this enhancement is discarded. If it fails, the player who called the vote loses 1 influence."))return "enhancement.our-last-best-hope";
  if(card.id==="owner:1397" && card.name==="Steal Babylon 4" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate this agenda to search through your deck and take the first Babylon 4 Conflict you find into your hand. (Shuffle your deck afterwards.) If another player is claiming victory, each Won Aftermath targeting your faction as a whole that has \"Babylon 4\" in its effect text reduces the amount of power you need to win by 1."))return "agenda.steal-babylon4";
  if(card.id==="owner:571" && card.name==="Galen" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Once per turn, as an action, you may place a card from your hand underneath Galen. When attacked (before the attack is resolved), or at resolution of a conflict, you may discard all of these cards to give Galen +2 to one ability of your choice for every card thus discarded. This bonus lasts for the rest of this turn."))return "character.galen";
  if(card.id==="owner:572" && card.name==="Galen" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Once per turn, as an action, you may place a card from your hand underneath Galen. When attacked (before the attack is resolved), or at resolution of a conflict, you may discard all of these cards to give Galen +2 to one ability of your choice for every card thus discarded. This bonus lasts for the rest of this turn."))return "character.galen";
  if(card.id==="owner:575" && card.name==="Galen's Ship" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Must be sponsored by a Techno-mage. Galen may sponsor this card for zero cost and may lead it using Diplomacy. Cannot be attacked or targeted by events without your permission. The first time this card is sponsored by the player who controls Galen, Galen gains one mark of your choice."))return "fleet.galens-ship";
  if(card.id==="owner:470" && card.name==="Exodus" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Must be sponsored by a Techno-mage. A Techno-mage may lead this fleet using Diplomacy. Exodus cannot be attacked, or targeted by aftermaths, conflicts, enhancements, or events without your permission. Exodus has +1 Military for each Techno-mage character you control."))return "fleet.exodus";
  if(card.id==="owner:407" && card.name==="Drakh Mothership" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Multiple. Rotate this fleet, target a Drakh Fleet you control, and discard a number of Chaos Tokens equal to the target's cost minus this fleet's Military. For the rest of this turn, the target may participate in any conflict in which Military may be used, regardless of restrictions on which race or faction may participate."))return "fleet.drakh-mothership";
  if(card.id==="owner:815" && card.name==="Lobbyists" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Whichever player offers this group the most influence during the turn may increase or decrease any single tension level by 1 during resolution."))return "group.lobbyists";
  if(card.id==="owner:438" && card.name==="Elizabeth Lochley" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Discard this character if your ambassador is any version of Sinclair, Sheridan, or Ivanova. Gains +3 Leadership while leading a fleet with a Squadron Enhancement. As an action, discard a Squadron Enhancement from your hand to give a target Human Fleet +1 Military for the rest of this turn. Rotate Elizabeth Lochley and apply influence equal to the cost of any Squadron Enhancement in your discard pile to return it to your hand."))return "character.elizabeth-lochley-crusade";
  if(card.id==="owner:850" && card.name==="M. Garibaldi, CEO" && card.printedCost===12 && normalizeText(card.rulesText)===normalizeText("May replace any other version of Garibaldi, transferring any attached cards and marks you choose. Rotate to search your deck for Lise Hampton, or any Human Character which can replace another character, and take that card into your hand. Immediately promote (for free) M. Garibaldi, CEO if you have versions of any 3 of these characters in your Inner Circle: Ivanova, Franklin, Lise Hampton, Zack Allan, Marcus Cole. Discard this character if you control a Psi Cop or William Morgan Clark."))return "character.garibaldi-ceo";
  if(card.id==="owner:763" && card.name==="Kosh Naranek" && card.printedCost===2 && normalizeText(card.rulesText)===normalizeText("Any player may, as an action, apply any amount of influence.  For each 3 influence so applied, his ambassador gains a Vorlon Mark.  At the end of the turn, his ambassador must purge one Vorlon Mark for each mark gained."))return "group.kosh-naranek";
  if(card.id==="owner:1506" && card.name==="The Regent" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Remove Minister Verano from the game. Cannot enter play if a Centauri Emperor is in play. While The Regent is in play, no Centauri Emperor can be sponsored. Any Drakh character may sponsor The Regent at normal cost. Rotate The Regent to place a number of Chaos Tokens on him equal to the number of States of Free Trade in play."))return "character.the-regent";
  if(card.id==="owner:153" && card.name==="Blow the Jump Gate" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a location in another faction. If successful, this conflict becomes a Lost Aftermath on the target which blanks the location's game text. As an action, the target's controller may rotate an Inner Circle character and apply 1 influence to place a Repair Token on this Aftermath. Discard this Aftermath when the number of Repair Tokens exceeds the location's base Military."))return "conflict.blow-the-jump-gate";
  if(card.id==="owner:580" && card.name==="Gear Up for War" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("Target your faction.  Place a mobilization token on this card when it is sponsored.  As an action, apply 7 influence to add a mobilization token to this card.  At the end of the turn, you must apply 1 influence for each token on the card or remove 1 token.  All fleets you control gain +1 Military for each 2 mobilization tokens on this card."))return "enhancement.gear-up-for-war";
  if(card.id==="owner:715" && card.name==="Irrelevant" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Requires 4 Vorlon Marks to sponsor. Characters with no Shadow, Vorlon, or Destiny Marks whose highest ability is less than half of Vorlon Influence may not participate in conflicts you initiate unless their controller applies 3 influence when they rotate."))return "enhancement.irrelevant";
  if(card.id==="owner:1145" && card.name==="Prove Your Worth" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("While this card is in play, players may only gain Influence from conflicts. Any player may apply 5 influence as an action to maintain this card. If no player does so, discard this card at the end of the current turn. Any player may initiate a conflict with an ability of his choice, with 10 initial opposition. If the conflict succeeds, discard this enhancement."))return "enhancement.prove-your-worth";
  if(card.id==="owner:1114" && card.name==="Portrait of the Past" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("You must have no cards in your Crusade Pile to play this event. Choose the bold-face term specified in your \"A Crusade...\" enhancement (Corporate, Crusade, Explorer, or Legacy). Take all cards of that type from your discard pile, shuffle them, and place them under your \"A Crusade...\" enhancement as your new Crusade Pile."))return "event.portrait-of-the-past";
  if(card.id==="owner:879" && card.name==="Master of All" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Your ambassador gains +2 to all of his non-zero abilities.  After this agenda enters play, you must initiate and win a Diplomacy conflict, an Intrigue conflict, a Military conflict, and a Psi conflict.  These must all be conflicts in which all races can participate.  You may then initiate a conflict in which all abilities may be used.  If successful, you score a Major Victory that turn."))return "agenda.master-of-all";
  if(card.id==="owner:179" && card.name==="Bureaucratic Infighting" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate a character you control, loyal to your race, who has a Diplomacy of 5 or more. The unrest of each other faction of your race increases by 1 at the end of the action round unless that faction, as an action, rotates a character of your race with more Diplomacy than the character you rotated."))return "event.bureaucratic-infighting";
  if(card.id==="owner:1451" && card.name==="Taunts and Games" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a card another player sponsored since your last action. Apply the same amount of influence the player applied. Return the target card to its owner's hand. The owner cannot sponsor any copy of that card for the rest of the turn."))return "event.taunts-and-games";
  if(card.id==="owner:862" && card.name==="Manifest Destiny" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Any conflict you initiate which targets a location has +10 support applied to it during resolution.  Count each each location you control, loyal to a race other than your own, as 1 power.  If you have a tension of 4 or 5 toward another race, you may play Declaration of War targeting that race. Tensions between your two races then become 5."))return "agenda.manifest-destiny";
  if(card.id==="owner:938" && card.name==="Monopoly" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Limited. Cannot be initiated if any player is targeted by Monopoly. If successful, draw 4 cards, and this card becomes a Faction Enhancement targeting you with the following text: Other players may not initiate Trade Pacts unless they target your race. Whenever another player plays Trade Windfall, you gain +2 influence. Each turn you may apply additional influence equal to the number of States of Free Trade in play."))return "conflict.monopoly";
  if(card.id==="owner:172" && card.name==="Broken Allegiance" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("As your first action, rotate your ambassador and target a character of your race or a neutral character controlled by another player.  The character's owner must apply the character's cost in influence or discard the character."))return "event.broken-allegiance";
  if(card.id==="owner:464" && card.name==="Everything Has a Price" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate an Inner Circle Corporate character you control and target a supporting (row) Neutral Character or Neutral Fleet.  Apply influence equal to the printed cost of the target. The target is discarded. You may not target Legacy cards, Lorien, Techno-mages, Rangers, or characters with 2 or more Shadow or Vorlon marks with this event."))return "event.everything-has-a-price";
  if(card.id==="owner:1273" && card.name==="Sanctity of The Mind" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Target a Psi conflict. Any player may apply 1 influence as an action to allow an Inner Circle character he controls to oppose the target conflict, using any ability. Each player may use this event's effect repeatedly, for the rest of this turn (as long as he has sufficient influence)."))return "event.sanctity-of-the-mind";
  if(card.id==="owner:1280" && card.name==="Schism" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Target any number of supporting characters controlled by another player. The number of targets cannot exceed their controller's current unrest minus his starting unrest. You may not target characters with attached cards or who have gained boldface text. Shuffle the targets back into their owner's deck."))return "event.schism";
  if(card.id==="owner:1698" && card.name==="With Us or Against Us" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Apply 2 influence to draw a card. Or target a faction in which more than half of the characters are Nightwatch. During the draw round, the target must discard all characters and fleets he controls that are not loyal to his race."))return "event.with-us-or-against-us";
  if(card.id==="owner:717" && card.name==="Isabelle" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("Discard Isabelle if you have any Shadow Marks. If you control at least 2 characters loyal to a race other than your own who have printed costs of 5 or higher, you may rotate Isabelle as an action to draw a card. As an action, you may discard Isabelle from play to search your deck or Crusade Pile and take Galen and/or Galen's Ship into your hand."))return "character.isabelle";
  if(card.id==="owner:856" && card.name==="Major Krantz" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("If any Babylon 4 conflicts are in play, Major Krantz's controller must rotate him to oppose one of them as his first action, if possible. Rotate Major Krantz and target a Zathras character to return the target to his owner's hand or to inflict 1 point of damage on the target. Discard any Zathras cards that are in Major Krantz's faction."))return "character.major-krantz";
  if(card.id==="owner:857" && card.name==="Major Lianna Kemmer" && card.printedCost===8 && normalizeText(card.rulesText)===normalizeText("While you are the target of a conflict in which Military may be used, you may discard Major Lianna Kemmer from play to allow one of your Human Locations to oppose the conflict using its Military. (This causes the Location to become a participant.)"))return "character.major-lianna-kemmer";
  if(card.id==="owner:1163" && card.name==="Psychopath" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("Multiple. This character becomes loyal to your race when you sponsor him. While Psychopath is a Nightwatch character, he gains +2 Intrigue. While he is a Nightwatch character, you may rotate him and target a character that was neutralized this turn. Choose either for the target to receive 2 extra severe damage, or for the target's controller to apply an amount of influence equal to the target's printed cost (for no effect)."))return "character.psychopath";
  if(card.id==="owner:1552" && card.name==="Trace Miller" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("As an action, you may rotate a fleet you control to allow Trace Miller to participate in a conflict this turn using any one of his abilities, no matter which would normally be appropriate. If Trace Miller is leading a fleet loyal to your race with a printed Military of 3 or less, that fleet cannot be attacked."))return "character.trace-miller";
  if(card.id==="owner:271" && card.name==="Consumed by Shadows" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("The target faction must have 5 or more Shadow Marks, and must have a lower Influence rating than the Shadows. The target must discard all fleets, locations and one non-Ambassador character with the most possible Shadow Marks. The faction loses 3 Influence and the Shadows gain +1 Influence.  The player may purge all his Shadow Marks.  (Discard this aftermath after play.)"))return "aftermath.consumed-by-shadows";
  if(card.id==="owner:718" && card.name==="Isabelle's Quest" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target your faction immediately after winning the Well of Forever conflict, if you have Galen and Isabelle in your Inner Circle. As an action, rotate this aftermath and neutralize a non-Techno-mage character you control to give that character the text Techno-mage."))return "aftermath.isabelles-quest";
  if(card.id==="owner:1512" && card.name==="The Trap Is Sprung" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Play during the resolution of a Military Conflict that targets you.  The initiator's participants do not ready during the next Ready Round.  Next turn, any of your fleets may rotate to attack the initiator's participant fleets; his fleets may attack your attacking fleets in return. (Discard this aftermath after play.)"))return "aftermath.the-trap-is-sprung";
  if(card.id==="owner:1596" && card.name==="Universal Enemy" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("The winner of the conflict must have gained 3 or more influence this turn (from any combination of sources). Target a participant fleet or character, and note the ability that he used in the conflict. Any fleet or character may attack the target using that ability, even if the target is not participating in a conflict."))return "aftermath.universal-enemy";
  if(card.id==="owner:81" && card.name==="Anti-Telepath Virus" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("There must be 7 Shadow Marks in play to initiate this conflict. If successful, neutralize all teeps in play, and this card becomes a Global Aftermath that causes all players to pay double cost to sponsor teeps, cumulative with other doubling. Any player may initiate a Diplomacy conflict which, if successful, discards this aftermath."))return "conflict.anti-telepath-virus";
  if(card.id==="owner:149" && card.name==="Blockade" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target one player with whom you have a tension of 4 or 5.  If successful, reduce the influence rating of all factions of the target race to the level at which they began the turn  (to a minimum of 10).  Those factions cannot gain any more influence this turn, and this conflict is returned to you hand."))return "conflict.blockade";
  if(card.id==="owner:488" && card.name==="Eyes and Ears" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("All Ranger characters gain +2 to their highest ability (or to all tied abilities). Apply 6 influence to initiate an Intrigue conflict.  Unneutralized participants with Shadow Marks who oppose this conflict apply +2 additional opposition.  If successful, gain +1 power."))return "agenda.eyes-and-ears";
  if(card.id==="owner:538" && card.name==="Force Them Back" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("If the Shadow War is in effect, initiate a Diplomacy Conflict or a Military Conflict targeting either the Shadows or the Vorlons. If successful, the target loses 1 influence for each faction that had a participant support the conflict. If, during resolution, both the Shadows and Vorlons have less than 20 influence, the Shadow War is no longer in effect until either has 20 or more influence again. (This is not the same as the Shadow War having \"ended\".)"))return "conflict.force-them-back";
  if(card.id==="owner:816" && card.name==="Local Supremacy" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Lose 1 influence to increase your tension toward another faction of your race by 1, or to increase the unrest of any faction of your race by 1. For each player of your race who unconditionally surrenders to you, gain +5 power."))return "agenda.local-supremacy";
  if(card.id==="owner:1051" && card.name==="Out of My Sky" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Apply 10 influence during the conflict round (only) and target another player who has less than 10 influence. Diplomacy may be used in this conflict. Only you and the target may attack in this conflict. If successful, gain +1 influence, and if you have at least 60 support, the target is eliminated from the game."))return "conflict.out-of-my-sky";
  if(card.id==="owner:975" && card.name==="Natchok Var" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Your Unrest must be 1 to sponsor this character. You cannot play any card that could increase your Unrest. As an action, rotate to search your deck for the first event you find that can increase a character's ability (or abilities) and place it in your hand."))return "character.natchok-var";
  if(card.id==="owner:183" && card.name==="Buy Favor" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target another faction.  If successful, transfer one influence from the target faction to any other faction besides your own.  If the recipient of the influence participates in the next conflict you initiate that does not target him, he may only support in that conflict."))return "conflict.buy-favor";
  if(card.id==="owner:666" && card.name==="Hunting the Blips" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate this agenda to initiate an additional Psi Conflict targeting a Neutral teep controlled by another player. Diplomacy may be used to oppose this conflict. If you succeed by 5 or more, discard the target, and you gain +1 power if the target began the turn with Psi 10 or higher."))return "agenda.hunting-the-blips";
  if(card.id==="owner:692" && card.name==="Infiltrate and Exploit" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Apply 5 influence to initiate an Intrigue conflict.  Choose one of the following goals, which will occur if successful: Gain +1 influence; Your target loses 1 influence; Choose a target ability, your ambassador will gain a permanent bonus (which can accumulate) of +1 to that ability."))return "agenda.infiltrate-and-exploit";
  if(card.id==="owner:1184" && card.name==="Rabble Rousers" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Target a race when you play this card.  Rotate this group to allow a character of your race to do extra damage in an attack against a member of the target race.  The extra damage is equal to your race's tension toward the target race."))return "group.rabble-rousers";
  if(card.id==="owner:1392" && card.name==="Starfire Wheel" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Non-Minbari characters may participate in this conflict with Intrigue, but not with Diplomacy. Target a non-ambassador Minbari Inner Circle Character you control. Reduce your Unrest by 1. If successful, raise all of the target's abilities to a level equal to his highest printed ability. If unsuccessful, remove the target from the game."))return "conflict.starfire-wheel";
  if(card.id==="owner:359" && card.name==="Develop Relationship" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target another player's supporting character, after that character supports one of your conflicts. That character gains +1 to all his abilities, but if he ever attacks your characters or opposes one of your conflicts, discard him."))return "aftermath.develop-relationship";
  if(card.id==="owner:521" && card.name==="Fixed in Their Ways" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("Requires 1 Vorlon Mark to play. Target yourself.  Each turn in which you must discard a fleet to a card which required Shadow Marks to bring into play, your ambassador gains 1 Vorlon Mark.  Your ambassador gains 1 Vorlon Mark when you sponsor this enhancement."))return "enhancement.fixed-in-their-ways";
  if(card.id==="owner:1221" && card.name==="Refusal to Yield" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target your faction. Each turn you win a conflict initiated by a conflict card (including this turn) you may, if you choose, discard one of your non-Ambassador Inner Circle characters. If you do so, no player can check for victory that turn, and the Shadow War cannot start on the next turn."))return "aftermath.refusal-to-yield";
  if(card.id==="owner:1231" && card.name==="Reparations" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target another player who initiated a conflict that targeted your faction or a card in your faction. When the target gains 2 or more influence during the resolution round, you may discard this aftermath to cause him to immediately transfer 1 influence to you."))return "aftermath.reparations";
  if(card.id==="owner:1245" && card.name==="Retributive Strike" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Apply 4 influence to allow your Techno-mage characters to participate in Military Conflicts this turn using any ability.  Or target a Techno-mage character you control and a fleet and apply any amount of influence; both targets take 1 point of damage for each influence you applied."))return "event.retributive-strike";
  if(card.id==="owner:958" && card.name==="N'Grath" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("N'Grath will support or oppose one conflict as dictated by whoever offers him the most influence during the turn.  N'Grath cannot become an Inner Circle character."))return "character.ngrath";
  if(card.id==="owner:1233" && card.name==="Reprisal" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a group that targeted or affected a participant in the conflict, or that applied support or opposition to the conflict.  Return the group to its owner's hand.  The group cannot be sponsored on the next turn. (Discard this aftermath after play.)"))return "aftermath.reprisal";
  if(card.id==="owner:182" && card.name==="But We're Your Allies" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("You must be an ISA member to initiate this conflict. Target a non-ISA player. Participants controlled by non-ISA members have their abilities halved while participating in this conflict, including during the Action Round. If successful, the target loses 1 influence, you gain +1 influence, and no ISA members except you can gain influence next turn."))return "conflict.but-were-your-allies";
  if(card.id==="owner:476" && card.name==="Expelled" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target an ISA member (even yourself). Intrigue may be used in this conflict. This conflict automatically fails unless it receives support during the Action Round from at least one participant controlled by an ISA member other than the initiator. If successful: the target is no longer an ISA member; increase the tension of all ISA members' races towards the target's race by 2; and this card becomes an Aftermath on the target's ambassador which prevents him from re-joining the ISA."))return "conflict.expelled";
  if(card.id==="owner:1013" && card.name==="Non-Aligned Support" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("There must be no Non-Aligned player and you must have a Destiny Mark to initiate this conflict.  If successful, end the effect of any previous Non-Aligned Support conflict, and the League of Non-Aligned Worlds will vote as you dictate for any Babylon 5 vote if the result of the vote is a tie."))return "conflict.non-aligned-support";
  if(card.id==="owner:716" && card.name==="Is That the Whole Truth?" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target another player, and designate a third player as your partner in this conflict. If successful, the target loses 1 influence, and your partner must then choose either that you and he each gain +1 influence,  or that you lose 1 influence. No additional influence may be gained from this conflict by any means (e.g., Aftermaths, Locations, Contingencies, etc.)."))return "conflict.is-that-the-whole-truth";
  if(card.id==="owner:1099" && card.name==="Plague" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique. Target one of the Non-Aligned species.  No player's ambassador species can be targeted.  If successful, remove all cards of that species from the game.  None can ever (re)enter play."))return "conflict.plague";
  if(card.id==="owner:1038" && card.name==="Open Aggression" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("To initiate this conflict you must have tension of 3 or higher towards all other races in play and have at least 15 printed military in fleets. All fleets gain a Strife Mark while participating in this conflict. If successful, you gain +1 influence, all other players lose 1 influence, and this conflict returns to your hand."))return "conflict.open-aggression";
  if(card.id==="owner:1040" && card.name==="Opportunism" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Limited. This conflict may be initiated during the Conflict Round or as your first action, but not at any other time. Diplomacy may be used in this conflict. This conflict must resolve last during the Resolution Round. If successful, all other players who gained Influence from conflicts this turn must transfer 1 Influence to you.  You cannot gain additional influence from this conflict by any means."))return "conflict.opportunism";
  if(card.id==="owner:875" && card.name==="Mass Drivers" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("The target fleet gains a +10 Military while supporting a conflict targeting a location or while attacking a location.  Each time this bonus is applied, all other players' tensions toward the controller of the fleet increase by 1, and Babylon 5 loses 1 influence."))return "enhancement.mass-drivers";
  if(card.id==="owner:1338" && card.name==="Shadow Tech Upgrade" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target a fleet you control.  The Shadows must have more influence than the fleet has Military.  Purge a Shadow Mark.  Apply influence equal to twice the fleet's influence cost.  The fleet gains Military equal to its printed Military and one point of damage resistance."))return "enhancement.shadow-tech-upgrade";
  if(card.id==="owner:668" && card.name==="Hyach Patriarch" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("If Hyach Patriarch is unneutralized and a conflict participant, examine each participant fleet after the conflict is resolved but before aftermaths may be played. Neutralize each fleet that is not Non-Aligned that would be neutralized if its leader(s) were not present."))return "character.hyach-patriarch";
  if(card.id==="owner:737" && card.name==="Jonathan Harris" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Unique. Whenever Jonathan Harris rotates to participate in a conflict, flip a coin. If the result is heads, Jonathan Harris gains +3 Psi and a Strife Mark for the rest of this turn.  If Jonathan Harris attacks and neutralizes a teep, that teep suffers 2 extra severe damage."))return "character.jonathan-harris";
  if(card.id==="owner:743" && card.name==="Juphar Trkider" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("May not start in play. Must replace Vizak. The player who controlled Vizak may draw a card when Juphar Trkider replaces Vizak. If Juphar Trkider is a faction's ambassador, every Drazi character in that faction may act as the Non-Aligned Ambassador's Assistant for Juphar Trkider only."))return "character.juphar-trkider";
  if(card.id==="owner:749" && card.name==="Kevin Sprach" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("This character cannot be in your starting hand.  You must rotate all of your Inner Circle characters to sponsor Kevin Sprach, but do not have to apply influence to sponsor him. Kevin Sprach cannot enter play by any other means. All characters in your Inner Circle gain +1 Diplomacy."))return "character.kevin-sprach";
  if(card.id==="owner:1448" && card.name==="Talia Winters" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("This card may be sponsored as if it were not a Psi Corps character. Any player with Conspiracy Marks may sponsor Talia Winters into another Human faction that has fewer Conspiracy Marks. Talia Winters cannot attack."))return "character.talia-winters";
  if(card.id==="owner:1691" && card.name==="William Edgars" && card.printedCost===11 && normalizeText(card.rulesText)===normalizeText("Rotate to apply 4 extra influence to bid on a mercenary or to reduce the cost of the next enhancement you sponsor this turn by 4. May attack participant teeps using Intrigue. If he does so, neutralize any teeps in your faction at the end of the resolution round."))return "character.william-edgars";
  if(card.id==="owner:105" && card.name==="Attack Babylon 5" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("This conflict is opposed by Babylon 5's Influence. Babylon 5 loses 1 Influence for each fleet that is neutralized while opposing this conflict.  If successful, Babylon 5 loses 1 Influence, plus an additional influence for each 3 Shadow Marks in the initiator's faction, and you gain +1 Influence."))return "conflict.attack-babylon-five";
  if(card.id==="owner:589" && card.name==="Giant Fusion Bomb" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Babylon 4 Conflict. Apply Shadow influence as automatic opposition. If successful, Babylon 5 must transfer 1 influence to you, and this card becomes a Won Aftermath targeting your faction. If unsuccessful, your participant fleet with the highest Military is neutralized and its leader is discarded (unless he is your ambassador)."))return "conflict.giant-fusion-bomb";
  if(card.id==="owner:893" && card.name==="Medical Database" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("May not be initiated if the Medical Database Enhancement is in play. If successful, this card becomes a Global Enhancement which gives each character controlled by an ISA member +1 damage resistance for every 2 players who are ISA members. If successful, reduce the tensions of every race that has an ISA member towards every other race with an ISA member by 1."))return "conflict.medical-database";
  if(card.id==="owner:289" && card.name==="Coup de Grace" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Apply 10 influence to initiate this conflict.  All abilities may be used in this conflict.  Target a player with whom you are at war, who has 5 Influence or less.  If successful, the target must unconditionally surrender to you."))return "conflict.coup-de-grace";
  if(card.id==="owner:1297" && card.name==="Secret and Arrogant" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("When initiated, immediately rotate the ambassador of each ISA member for no effect. Each participant in this conflict controlled by an ISA member has all his abilities reduced by 2 while participating, including during the Action Round. If successful, each ISA member loses 2 influence. For every 15 you win by, the ISA ambassadors remain rotated for an extra turn."))return "conflict.secret-and-arrogant";
  if(card.id==="owner:434" && card.name==="Elections" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Only characters loyal to your race may participate in this conflict. Any faction of your race may be supported. All factions of your race must transfer 1 influence to the faction with the most support for each 10 by which that faction's support exceeds the support of the next lower faction."))return "conflict.elections";
  if(card.id==="owner:705" && card.name==="Internecine Struggle" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Only members of your race can participate in this conflict. Each faction of your race can be supported. Each faction gains +1 influence for each other faction of your race with a lower total, and loses 1 influence for each faction with a higher total. In addition, the faction(s) with the most neutralized participants loses 1 influence."))return "conflict.internecine-struggle";
  if(card.id==="owner:481" && card.name==="Explore Vorlon Space" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Any player may be supported in this conflict. At resolution, subtract 15 from each player's support for every point of Vorlon influence. Each non-Drakh player with 3 or more Shadow Marks loses 1 influence. Each player with support greater than zero gains +1 influence. Whichever player has the single most support greater than zero gains an additional +2 influence, each of his Inner Circle characters with Leadership gains a Destiny Mark, and this conflict becomes Unique."))return "conflict.explore-vorlon-space";
  if(card.id==="owner:678" && card.name==="Immortality Serum" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Unique.  Any player may be supported in this conflict. Whichever player has the most support gains +2 influence and all players' tensions toward that player increase by 1. Any player may use Military to support. If this is done, Babylon 5 loses 2 influence, and all players' tensions toward the player who first used Military increase by 1."))return "conflict.immortality-serum";
  if(card.id==="owner:794" && card.name==="Let Them Fight" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Target two or more factions with mutual tensions of 4 or more.  Any target may be supported.  Military may be used in this conflict.  Your faction cannot participate.  Whichever faction generates the single most support gains +1 influence.  The others lose 1 influence.  If any characters or fleets are neutralized in the conflict, you gain +1 influence."))return "conflict.let-them-fight";
  if(card.id==="owner:382" && card.name==="Disillusioned Garibaldi" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("May replace Michael Garibaldi, or any Human version of Garibaldi whose combined Doom Marks and attached Lost Aftermaths exceed his Diplomacy; transfer all attached cards. While attacking a character who has Conspiracy Marks, Disillusioned Garibaldi has +1 damage resistance and inflicts +1 damage for each of the target's Conspiracy Marks."))return "character.disillusioned-garibaldi";
  if(card.id==="owner:439" && card.name==="Elizabeth Lochley" && card.printedCost===10 && normalizeText(card.rulesText)===normalizeText("When your ambassador sponsors Elizabeth Lochley, immediately promote her for free. While leading a Babylon 5 Fleet, Elizabeth Lochley gains Leadership equal to Babylon 5's Influence. Elizabeth Lochley gains the text Human Ambassador's Assistant while neither Susan Ivanova nor Commander Ivanova is in play."))return "character.elizabeth-lochley";
  if(card.id==="owner:811" && card.name==="Lise Hampton Edgars" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("Must replace Lise Hampton, transferring all attached cards and marks. Lise Hampton Edgars may not attack. Rotate to apply 2 extra influence to bid on a mercenary or to reduce the cost of the next enhancement you sponsor this turn by 2. Cards that require Conspiracy Marks require 2 additional Conspiracy Marks to play when they target you or a card in your faction."))return "character.lise-hampton-edgars";
  if(card.id==="owner:810" && card.name==="Lise Hampton Edgars Garibaldi" && card.printedCost===9 && normalizeText(card.rulesText)===normalizeText("Must replace Lise Hampton Edgars, transferring all attached cards and marks. All Mercenary cards in your faction lose their boldface \"Mercenary\" text. Other players may not target you with cards that require Conspiracy Marks."))return "character.lise-hampton-edgars-garibaldi";
  if(card.id==="owner:1708" && card.name==="Wushmeshkeshlep Fo" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("After a character attacks Wushmeshkeshlep Fo, you may purge a mark of your choice, except a Doom Mark, from the attacker. If Wushmeshkeshlep Fo supports a conflict and is not neutralized, you may draw an additional card during the Draw Round."))return "character.wushmeshkeshlep-fo";
  if(card.id==="owner:689" && card.name==="Independence" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Target a racial location. If the controller has 4 or 5 unrest, the controller can no longer use the effect text on the location. The controller may initiate a Military conflict targeting this enhancement, which is automatically opposed by the location's Military. If the conflict is successful, discard this enhancement."))return "enhancement.independence";
  if(card.id==="owner:757" && card.name==="Knowledge, Then Action" && card.printedCost===11 && normalizeText(card.rulesText)===normalizeText("Target a character with Psi.  The character's controller may, as an action, discard this enhancement and rotate the character to take two actions immediately."))return "enhancement.knowledge-then-action";
  if(card.id==="owner:860" && card.name==="Man for All Seasons" && card.printedCost===12 && normalizeText(card.rulesText)===normalizeText("All opposable conflicts initiated by other players gain automatic opposition equal to the number of Destiny Marks in your faction. You may rotate this enhancement and target any number of conflicts to negate this effect for those conflicts."))return "enhancement.man-for-all-seasons";
  if(card.id==="owner:1126" && card.name==="Preeminence" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("May not be played until the Shadow War has begun. Target your agenda. It becomes a Major Agenda.  When you check for victory, if you have more Influence than the Shadows, more Influence than the Vorlons and more Influence than each other player, you win."))return "enhancement.preeminence";
  if(card.id==="owner:1180" && card.name==="Quarantine" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Only 3 copies of this card may be in play at any time. Target a supporting character or fleet with a printed cost. The target cannot attack or participate in conflicts while targeted by this card. As an action, the target's controller may apply 13 influence minus the target's printed cost (if any) to move this card to any other legal target."))return "enhancement.quarantine";
  if(card.id==="owner:632" && card.name==="Heroic Aid" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a neutralized fleet you control with no leader. Rotate a character you control whose Leadership is greater than the severe damage on the fleet. That character is now leading the fleet. Unneutralize the fleet, removing all severe damage tokens. The fleet has normal damage equal to its printed Military plus the number of removed tokens."))return "event.heroic-aid";
  if(card.id==="owner:1015" && card.name==="Not Dead Yet" && card.printedCost===5 && normalizeText(card.rulesText)===normalizeText("Ready one of your characters who rotated to sponsor or promote a card this turn.  Or purge a Destiny, Conspiracy, Shadow, or Vorlon mark to discard one aftermath of your choice targeting a character you control.  After playing this event you may purge three Marks, except Doom or Strife Marks, to return it to your hand."))return "event.not-dead-yet";
  if(card.id==="owner:1033" && card.name==="Offer a Position" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a ready character you control and purge a number of Conspiracy Marks equal to one third (rounded up) of the target's influence cost to promote him to your Inner Circle for free. Reduce this number of marks by 1 if the target has \"Nightwatch\" (boldface) in its game text. You may apply 5 influence when you play this event to have it return to your hand at the end of the turn."))return "event.offer-a-position";
  if(card.id==="owner:1246" && card.name==="Return to Ideals" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("If you have no agenda in play, rotate your ambassador and apply 10 influence to select an agenda from your discard pile and immediately sponsor it.  If you have a Major Agenda in play, apply 10 influence and rotate your ambassador to select a Major Agenda from your discard pile and replace your current agenda."))return "event.return-to-ideals";
  if(card.id==="owner:1563" && card.name==="Triple-cross" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Target a character who is opposing a conflict you initiated and purge a number of Conspiracy Marks equal to one third of the opposition the target is applying. The target is now supporting the conflict. You may apply 5 influence when you play this event to have it return to your hand at the end of the turn."))return "event.triple-cross";
  if(card.id==="owner:168" && card.name==="Breaching Pod" && card.printedCost===2 && normalizeText(card.rulesText)===normalizeText("Target an opponent's character that is leading a fleet. Rotate a character you control to attack the target using Leadership."))return "event.breaching-pod";
  if(card.id==="owner:648" && card.name==="Holo-Dragon" && card.printedCost===4 && normalizeText(card.rulesText)===normalizeText("You must rotate a Techno-mage character you control to play this card. For each Techno-mage character or fleet you control, you may rotate one character controlled by the target faction. You cannot rotate any of his Inner Circle characters unless all of his supporting characters have been rotated."))return "event.holo-dragon";
  if(card.id==="owner:655" && card.name==="Hostile Reaction" && card.printedCost===1 && normalizeText(card.rulesText)===normalizeText("Target one of your participant characters. Your character attacks another participant in the same conflict. (Apply damage normally.) Your character is still a participant, but is no longer supporting or opposing the conflict."))return "event.hostile-reaction";
  if(card.id==="owner:776" && card.name==="Lashing Out" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("Rotate one of your characters to cause that character to attack any other character, even if the other character is not participating in a conflict.  Your character attacks using whichever of the target's abilities is highest. Any other character may attack your character in return."))return "event.lashing-out";
  if(card.id==="owner:1196" && card.name==="Rampage" && card.printedCost===3 && normalizeText(card.rulesText)===normalizeText("Target one of your characters or fleets that attacked this turn.  The target attacks any other participant in the same conflict."))return "event.rampage";
  const priority = deckPriorityBehavior(card); if(priority)return priority;
  if(card.id==="owner:327" && card.printedCost===0 && card.name==="Deep Scan" && normalizeText(card.rulesText)===normalizeText("Target another player.  If you succeed by at least 10 examine the target player's hand.  For each 10 by which this conflict succeeds, put 1 card of your choice from that player's hand on the bottom of his draw pile."))return "conflict.deep-scan";
  if(card.id==="owner:482" && card.printedCost===0 && card.name==="Exposed" && normalizeText(card.rulesText)===normalizeText("Target another player. Diplomacy and Intrigue may be used to oppose this conflict.  If successful, the target must win a conflict in the next two turns, or his agenda is discarded (including a Major Agenda)."))return "conflict.exposed";
  if(card.id==="owner:1006" && card.printedCost===0 && card.name==="No Surprises" && normalizeText(card.rulesText)===normalizeText("Intrigue may be used to oppose this conflict. Target a faction with at least one Contingency Card in play. If successful, review their Contingency Cards. You may discard one of these Contingency Cards for each 10 by which you won the conflict."))return "conflict.no-surprises";
  if(card.id==="owner:1103" && card.printedCost===0 && card.name==="Plans Revealed" && normalizeText(card.rulesText)===normalizeText("Target a hidden agenda.  If successful, guess the title of the agenda. Reveal the agenda, if it is still hidden.  If you guessed the title correctly, discard the agenda (even if it is a Major Agenda)."))return "conflict.plans-revealed";
  if(card.id==="owner:1395" && card.printedCost===0 && card.name==="Statement of Position" && normalizeText(card.rulesText)===normalizeText("Target an agenda.  If successful, the owner of the agenda must discard it, or this conflict becomes an aftermath targeting that agenda, which prevents the agenda from being discarded or replaced by anything besides a Major Agenda."))return "conflict.statement-of-position";
  if(card.id==="owner:520" && card.printedCost===0 && card.name==="First United Fleet" && normalizeText(card.rulesText)===normalizeText("Any player with no Shadow or Vorlon Marks may discard fleets he controls, loyal to at least two different races or species, with a combined Military of at least 15 to sponsor this fleet for free.  While this fleet is an unneutralized conflict participant, Shadow and Vorlon fleets cannot support or oppose the conflict."))return "fleet.first-united-fleet";
  if(card.id==="owner:1291" && card.printedCost===0 && card.name==="Second United Fleet" && normalizeText(card.rulesText)===normalizeText("Any player with no Shadow or no Vorlon Marks may discard fleets he controls, loyal to at least two different races or species, with a combined Military of at least 15 to sponsor this fleet for free. Your Ambassador may use Diplomacy as Leadership while leading this fleet."))return "fleet.second-united-fleet";
  if(card.id==="owner:1529" && card.printedCost===0 && card.name==="Third United Fleet" && normalizeText(card.rulesText)===normalizeText("Any player with no Shadow or Vorlon Marks may discard fleets he controls, loyal to at least two different races or species, with a combined Military of at least 15 to sponsor this fleet for free. This fleet inflicts additional damage during attacks equal to the number of Shadow and Vorlon Marks in the other fleet's faction."))return "fleet.third-united-fleet";
  if(card.id==="owner:6" && card.printedCost===0 && card.name==="A Crusade... " && normalizeText(card.rulesText)===normalizeText("...for a legacy. Irrevocable. Cannot be targeted. Play this card at the same time as your starting ambassador; it is not considered to be a card in your starting hand. Take any number of Legacy (boldface) cards from your deck and place them, in random order, under this card as your Crusade Pile. After using this effect, you must have at least 20 cards in the Crusade Pile and at least 70 cards left in your deck. Rotate this enhancement as an action to draw the top card from your Crusade Pile."))return "enhancement.a-crusade-legacy";
  if(card.id==="owner:7" && card.printedCost===0 && card.name==="A Crusade...  " && normalizeText(card.rulesText)===normalizeText("...for knowledge. Irrevocable. Cannot be targeted. Play this card at the same time as your starting ambassador; it is not considered to be a card in your starting hand. Take any number of Explorer (boldface) cards from your deck and place them, in random order, under this card as your Crusade Pile. After using this effect, you must have at least 20 cards in the Crusade Pile and at least 70 cards left in your deck. Rotate this enhancement as an action to draw the top card from your Crusade Pile."))return "enhancement.a-crusade-explorer";
  if(card.id==="owner:8" && card.printedCost===0 && card.name==="A Crusade...   " && normalizeText(card.rulesText)===normalizeText("...for profit. Irrevocable. Cannot be targeted. Play this card at the same time as your starting ambassador; it is not considered to be a card in your starting hand. Take any number of Corporate (boldface) cards from your deck and place them, in random order, under this card as your Crusade Pile. After using this effect, you must have at least 20 cards in the Crusade Pile and at least 70 left in your deck. Rotate this enhancement to take the topmost card from your Crusade Pile into your hand."))return "enhancement.a-crusade-corporate";
  if(card.id==="owner:280" && card.name==="Coordinated Fire" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate two of your fleets who can participate in the same conflict.  Both fleets attack a participant fleet of your choice, but the attacked fleet only damages one of your two fleets (his choice) in return."))return "event.coordinated-fire";
  if(card.id==="owner:406" && card.name==="Drakh Entire" && card.printedCost===7 && normalizeText(card.rulesText)===normalizeText("Every non-ambassador Drakh with the text Drakh Ambassador gains the text Drakh Ambassador's Assistant. Rotate this group to demote one Drakh character you control and promote another Drakh character you control. If the Drakh you are promoting has a higher printed cost than the Drakh you demoted, you must discard a number of Chaos Tokens equal to the difference. Or rotate and target a Drakh Character to give him +2 to all abilities while this group is rotated."))return "group.drakh-entire";
  if(card.id==="owner:864" && card.name==="Manish'tushu" && card.printedCost===6 && normalizeText(card.rulesText)===normalizeText("While ready, whenever one of your characters is attacked, you may immediately rotate Manish'tushu to attack the attacking character using the same ability. After resolving Manish'tushu's attack, proceed with the original attack unless the original attacker has been neutralized."))return "character.manishtushu";
  if(card.id==="owner:1445" && card.name==="Taking Credit" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Initiate this conflict as your first action.  Select one other conflict as the target.  This conflict must resolve before any conflict initiated during the Conflict round.  If successful, any influence gains awarded by the target conflict are awarded to you instead of to the usual player faction."))return "conflict.taking-credit";
  if(card.id==="owner:1508" && card.name==="The Secret Masters" && card.printedCost===null && normalizeText(card.rulesText)===normalizeText("Rotate to initiate a conflict targeting a non-ambassador character in another player's faction. Intrigue and Psi may be used to support this conflict. Any ability may be used to oppose this conflict if the target has a printed value higher than zero for that ability. If successful, place a Pawn token on the target, and for the rest of the game you may, as an action, rotate the target for no effect or to attack any legal target. If you have at least 15 power and have a Pawn token on at least half the non-ambassador characters in each other faction, you score a Major Victory this turn."))return "agenda.the-secret-masters";
  if(card.id==="owner:1702" && card.name==="Work of the Wicked" && card.printedCost===0 && normalizeText(card.rulesText)===normalizeText("Can only be initiated by a Drakh faction. Choose from one to five abilities which may be used in this conflict. When a Drakh Character or Drakh Fleet you control rotates to participate during the Action Round, it immediately gains a Chaos Token. If successful, return this conflict to your hand."))return "conflict.work-of-the-wicked";
  if(card.id==="owner:54" && card.name==="Alfred Bester" && card.printedCost===12 && normalizeText(card.rulesText)===normalizeText("May not be sponsored. You may replace Bester with Alfred Bester if you have 5 Conspiracy Marks. Transfer all enhancements, contingencies, aftermaths, and marks. Rotate Alfred Bester instead of initiating any conflicts during the Conflict Round to search through your deck and initiate the first conflict you find. If that conflict cannot be viably initiated, discard it and you initiate no conflicts this turn. Shuffle your deck afterwards."))return "character.alfred-bester";
  if(card.id==="owner:125" && card.name==="Be Seeing You" && normalizeText(card.rulesText)===normalizeText("Target a participant character you control. The target gains a Conspiracy Mark. You may discard this aftermath at the beginning of the resolution of an opposable conflict that was won by an amount less than or equal to the highest ability currently supporting the conflict to cause the winner to gain no influence (from the conflict)."))return "aftermath.be-seeing-you";
  if(card.id==="owner:445" && card.name==="Empathy" && normalizeText(card.rulesText)===normalizeText("Target a non-ambassador character.  If successful, this conflict becomes an aftermath on the target with 1 Empathy Counter for every 10 points by which you won.  As an action, you may remove an Empathy Counter to rotate the character for no effect. If there are no Empathy Counters on this card, discard it."))return "conflict.empathy";
  if(card.id==="owner:587" && card.name==="Gestalt" && normalizeText(card.rulesText)===normalizeText("Limited. Target a conflict. For the rest of the turn, all unneutralized non-Psi Corps teeps opposing the conflict are members of the Gestalt. Whenever a member of the Gestalt is attacked, reduce the amount of damage inflicted by the attacker by 1 for each member of the Gestalt. You may then distribute the damage however you wish among the members of the Gestalt."))return "event.gestalt";
  if(card.id==="owner:1149" && card.name==="Psi Attack" && normalizeText(card.rulesText)===normalizeText("Target another player's non-ambassador character.  The first character you rotate to support this conflict must have a Psi rating of 5 or higher.  If successful, the target character is rotated if ready.  You may sustain with your initial character.  If you do so, the target cannot ready while you sustain."))return "conflict.psi-attack";
  if(card.id==="owner:982" && card.name==="Neroon" && card.printedCost===0 && normalizeText(card.boldText)==="Starting Minbari Home Faction Ambassador. Grey Council Member. Warrior Caste." && !normalizeText(card.rulesText))return "character.neroon-home-ambassador";
  if(card.id==="owner:826" && card.name==="Lord Refa" && normalizeText(card.boldText)==="Starting Centauri Home Faction Ambassador." && !normalizeText(card.rulesText))return "character.refa-home-ambassador";
  if(card.id==="owner:745" && card.name==="Kalain" && normalizeText(card.rulesText)===normalizeText("The fleet Kalain is leading may rotate to attack a Human fleet. Human fleets may attack Kalain's fleet in , and Human - Minbari tension grows by 1. Kalain may not lead the Homeworld fleet, Picket fleet, or Colonial fleet. Discard if his fleet is neutralized."))return "character.kalain";
  if(card.id==="owner:1253" && card.name==="Rise of the Republic" && normalizeText(card.rulesText)===normalizeText("All your fleets gain +1 Military.  Your highest tension value counts as power.  Once per turn you may apply 15 Diplomacy to increase any of your tension values by 1."))return "agenda.rise-of-the-republic";
  if(card.id==="owner:1386" && card.name==="Sponsor Rebels" && normalizeText(card.rulesText)===normalizeText("Target one location.  Apply the location's Military divided by 5 as opposition.  If successful, the location is neutralized, and takes severe damage equal to the amount by which the conflict succeeds. The location heals as an Inner Circle character until unneutralized. If you fail, your ambassador gains 2 Doom Marks."))return "conflict.sponsor-rebels";
  if(card.id==="owner:312" && card.name==="Dark Talia" && normalizeText(card.rulesText)===normalizeText("Requires 3 Conspiracy Marks to bring into play. May replace Talia Winters. Remove Talia Winters from the game (she may not re-enter play). While attacking characters in any faction that ever controlled Talia Winters, Dark Talia's Strife Marks count double."))return "character.dark-talia";
  if(card.id==="owner:1007" && card.name==="Nobody Can Stop Us" && normalizeText(card.rulesText)===normalizeText("Psi Corps Agenda. All your Psi Corps characters and Psi Corps fleets gain a Strife Mark. Each time you win a Psi Conflict, place a token on this agenda. As an action, you may remove 3 tokens from this agenda to gain +1 influence."))return "agenda.nobody-can-stop-us";
  if(card.id==="owner:1480" && card.name==="The Corps Is Mother" && normalizeText(card.rulesText)===normalizeText("Psi Corps Agenda. You may sponsor this agenda without rotating an Inner Circle character. If you have less than 10 influence, you may rotate this agenda to gain +1 influence when you sponsor a Psi Corps card."))return "agenda.the-corps-is-mother";
  if(card.id==="owner:1534" && card.name==="Thought Police" && normalizeText(card.rulesText)===normalizeText("When determining your cost to promote a character, ignore all Psi Cops already in your Inner Circle. Whenever another player loses an opposable conflict (that he initiated), and your faction supplied at least half of the total opposition during resolution, gain +1 power (permanently)."))return "agenda.thought-police";
  if(card.id==="owner:161" && card.name==="Border Raid" && normalizeText(card.rulesText)===normalizeText("Target another faction.  Only the following cards can participate in this conflict: One fleet from you and your target, and leaders for those fleets.  If this conflict is uncontested, the target loses 1 influence.  If you win by 5 or more, gain +1 influence.  Tensions between your races increase by 1."))return "conflict.border-raid";
  if(card.id==="owner:267" && card.name==="Conscription" && normalizeText(card.rulesText)===normalizeText("Lose 1 power. Increase your unrest by 1. Go through your deck and find the first card of your race that you could sponsor. Sponsor that card for free. Shuffle your deck."))return "event.conscription";
  if(card.id==="owner:1654" && card.name==="War Footing" && normalizeText(card.rulesText)===normalizeText("You may have two copies of any of your race's Limited fleets in play at the same time. (If this agenda leaves play or is blanked, you must return any extra copies of the limited fleets to your hand). Gain +1 influence for each war conflict you win by 10 or more."))return "agenda.war-footing";
  if(card.id==="owner:962" && card.name==="Na'Kal" && normalizeText(card.rulesText)===normalizeText("While ready, you may choose to withdraw a Narn fleet that is being attacked from a conflict. If this is done, the fleet inflicts and receives no damage. The fleet is no longer participating in the conflict.  Rotate Na'Kal when this effect is used."))return "character.nakal";
  if(card.id==="owner:609" && card.name==="Guarded Resource" && normalizeText(card.rulesText)===normalizeText("Reveal when an effect occurs which would discard the enhancement.  Do not discard the enhancement."))return "contingency.guarded-resource";
  if(card.id==="owner:287" && card.name==="Councilor Na'Far" && normalizeText(card.rulesText)===normalizeText("Replace Na'Far if he is your ambassador and each race being played has a tension toward you of 3 or less. Transfer all attached cards and marks. Councilor Na'Far gains +1 damage resistance for every player whose race has a tension toward you of 2 or less. Count +1 power for each race being played with whom you have mutual tensions of 1. All characters you control are loyal to the Narn race (ignore their other racial loyalties). You may not count power from race-specific agendas."))return "character.councilor-nafar";
  if(card.id==="owner:557" && card.name==="Fulcrum of Power" && normalizeText(card.rulesText)===normalizeText("Your cost to sponsor Neutral and Non-Aligned characters is reduced by 1.  You may apply additional influence each turn equal to the number of different Non-Aligned species in your Inner Circle.  Each time there is a Babylon 5 vote and the Non-Aligned vote breaks a tie, gain +1 power."))return "agenda.fulcrum-of-power";
  if(card.id==="owner:1077" && card.name==="Peaceful Unification" && normalizeText(card.rulesText)===normalizeText("Your ambassador gains +3 Diplomacy while opposing conflicts targeting your faction. Neutral characters you control gain +1 to their highest ability. Count each race that has a tension toward you of 1 as 1 power, and count each state of alliance you are in as 1 power."))return "agenda.peaceful-unification";
  if(card.id==="owner:1550" && card.name==="Total War" && normalizeText(card.rulesText)===normalizeText("Your ambassador loses 2 Diplomacy and gains a Doom Mark, but gains +2 Leadership while you are at war.  If a war conflict you initiate is contested but successful, you gain +1 influence and your target loses 1 influence.  While opposing your conflicts or attacking your fleets, all other players' fleets gain +1 Military."))return "agenda.total-war";
  if(card.id==="owner:1613" && card.name==="Va'Kal" && normalizeText(card.rulesText)===normalizeText("Whenever Kha'Ri Officer's Diplomacy increases as a result of an Aftermath, he gains an equal permanent increase to his Intrigue."))return "character.vakal";
  if(card.id==="owner:1692" && card.name==="William Morgan Clark" && normalizeText(card.rulesText)===normalizeText("Your faction's unrest begins at 2. You cannot play Presidential Coup unless you have at least 4 Inner Circle characters."))return "character.clark-home-ambassador";
  if(card.id==="owner:64" && card.name==="Alliance" && normalizeText(card.rulesText)===normalizeText("Target another race with whom you have a mutual tension of 1 and no Alliance.   If successful, there is a state of Alliance between your two races.  You each gain +1 influence for each 5 influence your ally has. If your two races ever go to war, the state of Alliance ends and you each lose 1 influence for each 5 influence your ally has."))return "conflict.alliance";
  if(card.id==="owner:735" && card.name==="John Sheridan" && normalizeText(card.rulesText)===normalizeText("John Sheridan may replace Jeffrey Sinclair.  Whenever John Sheridan gains a mark of a type he does not have, he gains an additional mark of that type.  Rotate John Sheridan as an action and play a conflict card.  You must apply 3 influence (in addition to any other requirements) for each prior action you have had this turn to initiate this additional conflict."))return "character.john-sheridan";
  if(card.id==="owner:362" && card.name==="Diplomatic Advantage" && normalizeText(card.rulesText)===normalizeText("Play on your ambassador. You must have won the conflict by 10 or more strength.  You may draw 2 free cards instead of 1 during the draw round."))return "aftermath.diplomatic-advantage";
  if(card.id==="owner:1088" && card.name==="Personal Protection" && normalizeText(card.rulesText)===normalizeText("Target a character you control and choose a character for him to protect.  If ready and not neutralized, target character takes damage in place of the protected character when the protected character is attacked during a Diplomacy conflict."))return "enhancement.personal-protection";
  if(card.id==="owner:1473" && card.name==="Test Their Mettle" && normalizeText(card.rulesText)===normalizeText("Target a faction of another race.  Characters of your two races apply double Diplomacy during resolution.  Your target may choose (at initiation) to allow Military to support or oppose this conflict. If successful, gain +1 influence, and if you win by 5 or more your target loses 1 influence.  If it fails, exchange recipients of these effects."))return "conflict.test-their-mettle";
  if(card.id==="owner:1553" && card.name==="Trade Pact" && normalizeText(card.rulesText)===normalizeText("Target another race with whom you have a mutual tension of 3 or less and no Free Trade state.  Characters of your two races apply double Diplomacy during resolution.  If successful, there exists a state of Free Trade between your two races.  While this state is in effect, factions of your two races each have +1 influence rating."))return "conflict.trade-pact";
  if(card.id==="owner:986" && card.printedCost===0 && card.name==="Neutrality Treaty" && normalizeText(card.rulesText)===normalizeText("Target another race with whom you have no state of Neutrality.  Characters of your two races gain double Diplomacy during resolution.  If successful, there is a state of Neutrality between your two races.  Characters and fleets of your races cannot attack each other.  Either of you may cancel the state of Neutrality during the draw round."))return "conflict.neutrality-treaty";
  if(card.id==="owner:1008" && card.printedCost===0 && card.name==="Non-Aggression Pact" && normalizeText(card.rulesText)===normalizeText("Target 2 races with mutual tensions of 2 or less not in a state of Non-Aggression.  If successful, Babylon 5 gains +1 influence.  Factions of the two races cannot target each other with military conflicts, and fleets of the two races cannot attack each other.  The Non-Aggression state ends if either race's tension toward the other is at 4 or more."))return "conflict.non-aggression-pact";
  if(card.id==="owner:1034" && card.printedCost===0 && card.name==="Officer Exchange" && normalizeText(card.rulesText)===normalizeText("Target another faction with whom you have mutual tensions of 2 or less.  If successful, you gain +1 influence, and your two factions enter a state of Officer Exchange.  This state allows characters of your two factions, with permission, to lead the other faction's fleets.  This state ends if either faction's tension toward the other reaches 5."))return "conflict.officer-exchange";
  if(card.id==="owner:336" && card.printedCost===null && card.name==="Defend the Races" && normalizeText(card.rulesText)===normalizeText("You cannot have any Shadow or Vorlon Marks and you must have at least 3 Destiny Marks to sponsor this agenda. Count Babylon 5's influence minus the average of Shadow and Vorlon influence as power. Each turn you may lose 2 influence to increase Babylon 5's influence by +1. Your faction cannot gain Shadow or Vorlon Marks."))return "agenda.defend-the-races";
  if(card.id==="owner:542" && card.printedCost===null && card.name==="Forced Evolution" && normalizeText(card.rulesText)===normalizeText("Requires 5 Shadow marks. Count the Shadow's influence minus the Vorlon's influence as power. You may transfer 1 influence per turn to the Shadows. Rotate agenda and apply target fleet's influence cost to neutralize 1 fleet with Military less than Shadow influence; purge 1 Shadow Mark from your faction."))return "agenda.forced-evolution";
  if(card.id==="owner:1044" && card.printedCost===null && card.name==="Order Above All" && normalizeText(card.rulesText)===normalizeText("Requires 5 Vorlon Marks. Count the Vorlon's influence minus the Shadow's influence as power. You may transfer 1 influence per turn to the Vorlons. Rotate and purge Vorlon Mark from your faction to cancel one war conflict or one conflict card. Any combination of players may apply influence equal to Vorlon influence to negate this effect."))return "agenda.order-above-all";
  if(card.id==="owner:1105" && card.printedCost===null && card.name==="Playing Both Sides" && normalizeText(card.rulesText)===normalizeText("You cannot have any Shadow or Vorlon Marks when you sponsor this agenda. Your ambassador gains both a Shadow and a Vorlon Mark. These Marks cannot be purged. You cannot gain any more marks of either type. Count the lower of Shadow or Vorlon influence minus half the higher as power. You may transfer 1 influence per turn to either the Shadows or Vorlons."))return "agenda.playing-both-sides";
  if(card.id==="owner:4" && card.printedCost===1 && card.name==="A Call For Help" && normalizeText(card.rulesText)===normalizeText("Target the player who has the single fewest characters in his Inner Circle. You may immediately rotate one of those characters to support or oppose a conflict however you wish, regardless of restrictions on which race or faction may participate in that conflict."))return "event.a-call-for-help";
  if(card.id==="owner:637" && card.printedCost===5 && card.name==="Hidden Pressures" && normalizeText(card.rulesText)===normalizeText("Target a supporting character who rotated to support or oppose a conflict. Rotate a character you control whose highest ability is greater than the highest ability of the target character. You now decide how the target character supports or opposes the conflict."))return "event.hidden-pressures";
  if(card.id==="owner:1185" && card.printedCost===1 && card.name==="Racial Command" && normalizeText(card.rulesText)===normalizeText("For the rest of the turn, any player may apply 5 influence as an action and rotate any supporting character of their race to cause that character to support or oppose a conflict (as if they controlled the character)."))return "event.racial-command";
  if(card.id==="owner:1514" && card.printedCost===0 && card.name==="The Upper Hand" && normalizeText(card.rulesText)===normalizeText("Target a character in another faction.  If successful, this card becomes an enhancement on the target character.  You may discard this enhancement (as an action) while the character is ready to cause the character to support or oppose a conflict as if he were your character."))return "conflict.the-upper-hand";
  if(card.id==="owner:1375" && card.printedCost===null && card.name==="Solo Flight" && normalizeText(card.rulesText)===normalizeText("Rotate a character you control to apply opposition to a conflict equal to his Diplomacy, Intrigue, Leadership.  or half his Psi.  When you play this event you may discard a card from your hand to return this event to your hand."))return "event.solo-flight";
  if(card.id==="owner:80" && card.printedCost===null && card.name==="Anti-Psi Training" && normalizeText(card.rulesText)===normalizeText("Apply influence equal to the number of players in the game. Target a Psi Conflict. For the rest of this turn, any character may rotate as an action to apply +2 opposition to the target, even if he has no Psi. (This does not cause him to become a participant.)"))return "event.anti-psi-training";
  if(card.id==="owner:166" && card.printedCost===6 && card.name==="Brakiri Priest" && normalizeText(card.rulesText)===normalizeText("Rotate Brakiri Priest and discard a Non-Aligned Character card from your hand to apply support or opposition to any conflict in play. The amount of extra support or opposition is equal to the discarded character card's (printed) rating in any one ability you choose which that character could have used in the conflict if he were in play. You may not use this ability if any version of that character is in play."))return "character.brakiri-priest";
  if(card.id==="owner:107" && card.printedCost===0 && card.name==="Attack Outpost" && normalizeText(card.rulesText)===normalizeText("Target another faction's non-homeworld location.  You must have a tension toward that faction of 3 or more.  Tensions between your two factions increase by 1.  If either tension was already 5, you enter a state of War.  If successful, discard the target location."))return "conflict.attack-outpost";
  if(card.id==="owner:1030" && card.printedCost===7 && card.name==="Observation Post" && normalizeText(card.rulesText)===normalizeText("This location's Military opposes each conflict targeting this location.  Any player with 2 Vorlon Marks may sponsor this location at normal cost.  The location does not join any player's faction, it is under the control of the Vorlons and, if conquered, is discarded.  All Vorlon Fleets in play gain a Strife Mark"))return "location.observation-post";
  if(card.id==="owner:1360" && card.printedCost===8 && card.name==="Sigma 957" && normalizeText(card.rulesText)===normalizeText("This location's Military opposes each conflict targeting this location.  Any player may sponsor this location at normal cost.  The location does not join any player's faction, and, if conquered, is discarded.  The Shadows require +5 influence more than usual to begin the Shadow War.  The Vorlons require +5 Influence more than usual to begin the Shadow War."))return "location.sigma-957";
  if(card.id==="owner:1641" && card.printedCost===6 && card.name==="Vorlon Space" && normalizeText(card.rulesText)===normalizeText("Unless specifically permitted, no effect can target Vorlon Space.  Any player with 3 Vorlon Marks may sponsor this location at normal cost.  The location does not join any player's faction, it is under the control of the Vorlons.  Rotate Vorlon Space to cause the Vorlons to gain +1 Influence when a card is played which provides or requires Vorlon Marks."))return "location.vorlon-space";
  if(card.id==="owner:1732" && card.printedCost===10 && card.name==="Z'ha'dum Awakened" && normalizeText(card.rulesText)===normalizeText("Unless specifically permitted, no effect can target Z'ha'dum Awakened.  If any player has Sleeping Z'ha'dum in play, he must discard his entire hand.  Discard Sleeping Z'ha'dum;  it cannot ever (re)enter play.  This location may be sponsored by any player for 10 Influence if there are at least 2 Shadow Marks in play.  This location is not part of any player's faction, it is under the control of the Shadows.  The Shadows gain +1 Influence each Ready round.  Any player can purge a Shadow Mark to return one Shadow Ship in his discard pile to his hand."))return "location.zhadum-awakened";
  if(card.id==="owner:1367" && card.printedCost===5 && card.name==="Sleeping Z'ha'dum" && normalizeText(card.rulesText)===normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Your ambassador gains a Doom Mark.  Any player may rotate Sleeping Z'ha'dum to cause the Shadows to gain +1 influence whenever a card is played which provides or requires Shadow Marks."))return "location.sleeping-zhadum";
  if(card.id==="owner:260" && card.printedCost===0 && card.name==="Condemn Deportations" && normalizeText(card.rulesText)===normalizeText("Target another race. If this conflict is successful, the tensions of all races toward the target race increase by 1. If any race was already at 5 tension toward the target race when this tension increase occurred, each faction of the target race loses 1 influence."))return "conflict.condemn-deportations";
  if(card.id==="owner:1170" && card.printedCost===0 && card.name==="Punitive Sanctions" && normalizeText(card.rulesText)===normalizeText("Target a player with whom you have a tension of 3 or more. If successful, all fleets and locations controlled by the target take 1 damage, plus 1 additional damage for each State of Free Trade the target is in. If successful by 5 or more, the target loses 1 influence."))return "conflict.punitive-sanctions";
  if(card.id==="owner:256" && card.printedCost===5 && card.name==="Competing Interests" && normalizeText(card.rulesText)===normalizeText("Rotate all of your characters with Vorlon marks.  You cannot play any other cards requiring Vorlon marks this turn.  All players must purge a number of Vorlon marks equal to half the number of Vorlon marks you have (round up)."))return "event.competing-interests";
  if(card.id==="owner:261" && card.printedCost===5 && card.name==="Conflicting Desires" && normalizeText(card.rulesText)===normalizeText("Rotate all your characters with Shadow Marks.  You cannot play any other cards requiring Shadow Marks this turn.  All players must purge a number of Shadow Marks equal to half the number of Shadow Marks you have (rounded up)."))return "event.conflicting-desires";
  if(card.id==="owner:108" && card.printedCost===0 && card.name==="Attack the Shadows" && normalizeText(card.rulesText)===normalizeText("You may not initiate this conflict if you have any Shadow Marks. target a player with Shadow Marks. Any ability may be used in this conflict. If successful, the target must transfer 1 influence to you and purge 2 Shadow Marks (or 1 Shadow Mark if that is all he has), and this conflict returns to your hand. If unsuccessful, you lose 1 power and 1 influence, and the Shadows gain 1 influence."))return "conflict.attack-the-shadows";
  if(card.id==="owner:1242" && card.printedCost===0 && card.name==="Resist the Vorlons" && normalizeText(card.rulesText)===normalizeText("You may not initiate this conflict if you have any Vorlon Marks.  Target a player with Vorlon Marks. Any ability may be used in this conflict. If successful, the target must transfer 1 influence to you and purge 2 Vorlon Marks (or 1 Vorlon Mark if that is all he has), and this conflict returns to your hand. If unsuccessful, you lose 1 power and 1 influence, and the Vorlons gain 1 influence."))return "conflict.resist-the-vorlons";
  if(card.id==="owner:3" && card.name==="A Brighter Future" && normalizeText(card.rulesText)===normalizeText("If this conflict succeeds by 10 or more, this card becomes a Babylon 5 enhancement. While it is in play, Babylon 5 gains +1 influence each turn there is no war. If the conflict succeeds by 20 or more, Babylon 5 gains an additional +1 influence each turn no one initiates a Military conflict."))return "conflict.a-brighter-future";
  if(card.id==="owner:387" && card.name==="Divide and Conquer" && normalizeText(card.rulesText)===normalizeText("Target another player. Diplomacy may be used to oppose this conflict. If successful, for every 5 you win by, you may apply 1 extra influence next turn, and the target must apply 1 influence for no effect during next turn's Ready Round."))return "conflict.divide-and-conquer";
  if(card.id==="owner:463" && card.name==="Evacuation" && normalizeText(card.rulesText)===normalizeText("Babylon 4 Conflict. Target a fleet. If successful, return the fleet to its owner's hand. The owner may not sponsor a copy of that fleet next turn. Also, if successful, this card becomes a Won Aftermath targeting your faction."))return "conflict.evacuation";
  if(card.id==="owner:515" && card.name==="First Contact Protocols" && normalizeText(card.rulesText)===normalizeText("Each player may only initiate this conflict once per game. Target another player.  If successful, the target must transfer one influence to you, and all conflicts initiated by the target player next turn gain +10 automatic support."))return "conflict.first-contact-protocols";
  if(card.id==="owner:551" && card.name==="Free the Souls" && normalizeText(card.rulesText)===normalizeText("If this conflict is successful, discard every Soul Hunter in play.  If you win by 5 or more, your ambassador gains a Destiny Mark and this card becomes aftermath. While it is in play no player may sponsor a Soul Hunter."))return "conflict.free-the-souls";
  if(card.id==="owner:377" && card.name==="Disarray" && normalizeText(card.rulesText)===normalizeText("Any agenda in the target ambassador's faction is blanked and any marks provided by that agenda are ignored.  The faction cannot sponsor, discard or replace their agenda.  Discard this aftermath at the end of the next turn."))return "aftermath.disarray";
  if(card.id==="owner:897" && card.name==="Merchandising B5" && normalizeText(card.rulesText)===normalizeText("Babylon 5 cannot lose any more influence this turn.  The next card you play is reduced in cost by 2 influence (to a minimum of 0)."))return "event.merchandising-b5";
  if(card.id==="owner:1468" && card.name==="Tenuous Control" && normalizeText(card.rulesText)===normalizeText("Target an enhancement that targets a card in another player's faction or that targets that faction as a whole. The enhancement's owner must either blank the enhancement for the rest of the turn, or discard it at the end of the turn."))return "event.tenuous-control";
  if(card.id==="owner:1518" && card.name==="Their Own Destiny" && normalizeText(card.rulesText)===normalizeText("If Babylon 5's influence is greater than Shadow Influence, no cards requiring Shadow Marks may be played for the rest of the turn.  If Babylon 5's influence is greater than Vorlon Influence, no cards requiring Vorlon Marks may be played for the rest of the turn."))return "event.their-own-destiny";
  if(card.id==="owner:1635" && card.name==="Vorlon Order" && normalizeText(card.rulesText)===normalizeText("Requires 7 Vorlon Marks to sponsor.  When sponsored, name an event that does not require Shadow Marks to play.  That event cannot be played while this enhancement remains in play."))return "enhancement.vorlon-order";
  if(card.id==="owner:455" && card.name==="Entil'zha Delenn" && normalizeText(card.rulesText)===normalizeText("Must replace Delenn Transformed, transferring all enhancements, contingencies, marks, and any aftermaths that you choose. Rotate to search your deck and take into your hand the first card you find with \"Ranger\" (boldface) in its effect text. Shuffle your deck afterwards. You may sponsor Ranger cards at -4 cost."))return "character.entilzha-delenn";
  if(card.id==="owner:456" && card.name==="Entil'zha" && normalizeText(card.rulesText)===normalizeText("Requires 3 Vorlon Marks to sponsor.  You may sponsor Entil'zha only after Sheridan has replaced Sinclair.  You may sponsor Human and Minbari characters at -2 cost, and Ranger cards at -4 cost."))return "character.entilzha";
  if(card.id==="owner:940" && card.name==="Morden" && normalizeText(card.rulesText)===normalizeText("Requires 3 Shadow Marks to sponsor.  Morden gains +1 Intrigue for each Shadow Mark he has.  Rotate Morden to reduce the cost of any card providing or requiring Shadow Marks by the number of Shadow Marks he has (minimum cost 0)."))return "character.morden";
  if(card.id==="owner:1271" && card.name==="Samuel Drake" && normalizeText(card.rulesText)===normalizeText("Any Drakh character may sponsor Samuel Drake at normal cost. Whenever an ISA member sponsors a fleet, place a Chaos Token on Samuel Drake, or 2 Chaos Tokens if it is a Babylon 5 Fleet. Samuel Drake may sponsor Babylon 5 fleets at -4 cost; reduce this discount by one (to a minimum of zero) for each Chaos Token on Samuel Drake."))return "character.samuel-drake";
  if(card.id==="owner:1331" && card.name==="Shadow Medallion" && normalizeText(card.rulesText)===normalizeText("Requires 2 Shadow Marks to play.  Reduce your cost to play any card which requires Shadow Marks by 1. You may discard this enhancement to go through your deck and select a card which requires Shadow Marks.  Place that card in your hand then shuffle your deck."))return "enhancement.shadow-medallion";
  if(card.id==="owner:725" && card.name==="Ja'Doc" && normalizeText(card.rulesText)===normalizeText("While ready, you may negate any event being played.  Discard Ja'Doc when this effect is used."))return "character.jadoc";
  if(card.id==="owner:863" && card.name==="Manipulate the Masters" && normalizeText(card.rulesText)===normalizeText("Play on your ambassador. Reveal when an event requiring Shadow or Vorlon Marks is played. You may negate the event if you have at least two more Conspiracy Marks than the number of Marks required to play the event."))return "contingency.manipulate-masters";
  if(card.id==="owner:1320" && card.name==="Senator Young" && normalizeText(card.rulesText)===normalizeText("If anyone plays an event which requires Shadow Marks that targets your faction, you may purge a Shadow Mark from Senator Young to negate the event."))return "character.senator-young";
  if(card.id==="owner:1349" && card.name==="Sharrukin" && normalizeText(card.rulesText)===normalizeText("Discard Sharrukin to negate an event as it is being played. If Sharrukin is not ready when you do this, you must also either lose 2 influence or apply an amount of influence equal to the influence applied by the event's player."))return "character.sharrukin";
  if(card.id==="owner:1591" && card.name==="Unfounded Rumors" && normalizeText(card.rulesText)===normalizeText("Play on your ambassador. Reveal when a card in your faction or your faction as a whole is targeted by an aftermath. The aftermath is negated. No copy of that aftermath can target your faction for the rest of this turn."))return "contingency.unfounded-rumors";
  if(card.id==="owner:486" && card.name==="Eye for an Eye" && normalizeText(card.rulesText)===normalizeText("For the rest of the turn, each time a character or fleet you control is attacked and neutralized, apply 2 damage to an Inner Circle character of your choice who is loyal to the same race as the attacker."))return "event.eye-for-eye";
  if(card.id==="owner:600" && card.name==="Gravity Well" && normalizeText(card.rulesText)===normalizeText("Target a Military Conflict. For the rest of the turn, whenever any player rotates a fleet to participate in the target conflict, each fleet already participating first suffers 1 damage."))return "event.gravity-well";
  if(card.id==="owner:918" && card.name==="Mines" && normalizeText(card.rulesText)===normalizeText("If a war conflict is initiated against you, every fleet from any other race that participates in the conflict suffers 1 damage.  Damage is inflicted when the fleet rotates, before it attacks, supports or opposes the conflict."))return "enhancement.mines";
  if(card.id==="owner:1378" && card.name==="Sortie" && normalizeText(card.rulesText)===normalizeText("Target any location.  The target location may rotate to apply opposition equal to 1/5th of its Military rating to one Military conflict of your choice which targets a card in the location's faction, or its faction as a whole."))return "event.sortie";
  if(card.id==="owner:1601" && card.name==="Unpopular Intervention" && normalizeText(card.rulesText)===normalizeText("At the beginning of the Resolution round, increase by 1 the unrest of each player who participated in a war conflict not initiated by or targeting that player."))return "event.unpopular-intervention";
  if(card.id==="owner:49" && card.name==="Aiding the Shadows" && normalizeText(card.rulesText)===normalizeText("Requires 1 Shadow Mark to play.  Apply any amount of influence. For each 2 Influence you apply, the Shadows gain +1 Influence until the end of the turn.  This bonus does not count toward starting the Shadow War or any victory condition."))return "event.aiding-shadows";
  if(card.id==="owner:50" && card.name==="Aiding the Vorlons" && normalizeText(card.rulesText)===normalizeText("Requires 1 Vorlon Mark to play.  Apply any amount of influence. For each 2 Influence you apply, the Vorlons gain +1 Influence until the end of the turn.  This bonus does not count toward starting the Shadow War or any victory condition."))return "event.aiding-vorlons";
  if(card.id==="owner:480" && card.name==="Exploration" && normalizeText(card.rulesText)===normalizeText("Unique.  Discard one of your ready fleets.  Apply influence equal to the fleet's printed Military.  You gain +1 influence for every 5 printed Military ability of the fleet you discarded."))return "event.exploration";
  if(card.id==="owner:644" && card.name==="Hire Raiders" && normalizeText(card.rulesText)===normalizeText("Rotate one of your characters with Intrigue.  For each influence you apply, up to a maximum of the character's Intrigue, do 1 point of damage to a target fleet.  Your character gains a Doom Mark."))return "event.hire-raiders";
  if(card.id==="owner:1054" && card.name==="Over the Brink" && normalizeText(card.rulesText)===normalizeText("Apply any amount of influence.  For each 4 Influence you apply, the Shadows and Vorlons gain +1 Influence, if the total influence gained will start the Shadow War."))return "event.over-brink";
  if(card.id==="owner:1484" && card.name==="The Family Zathras" && normalizeText(card.rulesText)===normalizeText("Must be sponsored by a Zathras character. Each Zathras Character in play has +1 to each of his non-zero abilities for each Zathras Character in play, not including himself. Rotate to take all Zathras cards in your discard pile and place them in your hand.  When you replace a Zathras character you control and do not return him to your hand, place him in your discard pile instead."))return "group.the-family-zathras";
  if(card.id==="owner:1721" && card.name==="Zathras Who Was" && normalizeText(card.rulesText)===normalizeText("Up to 12 Zathras cards may be in play at a time. May replace any Zathras you control. A replaced Zathras may return to play. If you replace a Zathras, you may apply 3 influence to put the Zathras being replaced back in your hand. When Zathras Who Was enters play, you may transfer a Destiny Mark to him from another character you control. Rotate Zathras Who Was, apply 3 influence, and target another player. That player draws no free cards this turn."))return "character.zathras-who-was";
  if(card.id==="owner:1726" && card.name==="Za'thras" && normalizeText(card.rulesText)===normalizeText("Up to 12 Zathras cards may be in play at a time.  May replace any Zathras you control.  A Replaced Zathras may return to play.  If you Replace a Zathras, you may apply 3 Influence to put the Zathras being replaced back in your hand.  Rotate this character and target a player.  That player's next card played this turn costs 1 more Influence than usual."))return "character.za-thras";
  if(card.id==="owner:1727" && card.name==="Zathras" && normalizeText(card.rulesText)===normalizeText("Up to 12 Zathras cards may be in play at a time. May replace any Zathras you control. A replaced Zathras may return to play. If you replace a Zathras, you may apply 3 influence to put the Zathras being replaced back in your hand. Rotate Zathras to target an enhancement that has had its text blanked. While Zathras remains rotated, the enhancement's text is restored."))return "character.zathras-restorer";
  if(card.id==="owner:1729" && card.name==="Zathras'" && normalizeText(card.rulesText)===normalizeText("Up to 12 Zathras cards may be in play at a time.  May replace any Zathras you control.  A Replaced Zathras may return to play.  If you Replace a Zathras, you may apply 3 Influence to put the Zathras being replaced back in your hand.  Rotate this character and target one player.  If that player gains any Influence during the rest of the Action round, you gain the Influence instead."))return "character.zathras-interceptor";

  if (card.id === "owner:45" && normalizeText(card.rulesText) === normalizeText("Next turn, you may sponsor locations without rotating a character and at -2 cost, and all other players may sponsor locations at -1 cost")) return "event.age-of-exploration";
  if (card.id === "owner:259" && normalizeText(card.rulesText) === normalizeText("You may initiate a second conflict during next turn's conflict round.  This second conflict must be from a conflict card.")) return "event.concentrated-effort";
  if (card.id === "owner:948" && normalizeText(card.rulesText) === normalizeText("The faction with the single most Strife Marks may apply 4 extra influence next turn to sponsor characters.")) return "event.mu-tai-exhibition";
  if (card.id === "owner:1207" && normalizeText(card.rulesText) === normalizeText("All players must apply influence equal to their Doom Marks at the end of the next Ready round. All players may apply additional influence equal to their Destiny Marks during the next turn.")) return "event.reap-the-whirlwind";
  if (card.id === "owner:1210" && normalizeText(card.rulesText) === normalizeText("Target a player.  The cost for you to buy additional cards during the next draw round is reduced by 1 until you have as many cards in your hand as the target player.")) return "event.rebuilding-effort";
  if (card.id === "owner:549" && normalizeText(card.rulesText) === normalizeText("If there are any conflicts in play which can raise tension that Frederick Lantz can oppose, Frederick Lantz must oppose one.  You cannot pass until he has done so.")) return "character.frederick-lantz";
  if (card.id === "owner:835" && normalizeText(card.rulesText) === normalizeText("Rotate and discard Lou Welch to negate a Diplomacy or Intrigue conflict which could lower Babylon 5's influence. (The conflict does not resolve.)")) return "character.lou-welch";
  if (card.id === "owner:935" && normalizeText(card.rulesText) === normalizeText("The target faction can initiate an additional conflict from a conflict card each turn.  Discard this enhancement when the faction loses a conflict.")) return "enhancement.momentum";
  if (card.id === "owner:1076" && normalizeText(card.rulesText) === normalizeText("Any player who initiates a War conflict must apply 5 Influence unless his Influence rating is higher than Babylon 5's Influence.")) return "enhancement.peaceful-solutions";
  if (card.id === "owner:150" && normalizeText(card.rulesText) === normalizeText("Target a participant character, and choose a player whose character opposed the conflict.  The target participant character gains a Strife Mark when attacking characters controlled by that player.")) return "aftermath.blood-oath";
  if (card.id === "owner:1104" && normalizeText(card.rulesText) === normalizeText("Target a conflict. All characters gain a Strife Mark while participating in the conflict.")) return "event.play-for-keeps";
  if (card.id === "owner:1362" && normalizeText(card.rulesText) === normalizeText("You may rotate a Nightwatch character and target a Multiple Nightwatch character you control to cause the target to gain a Strife Mark for the rest of this turn.")) return "enhancement.silent-majority";
  if (card.id === "owner:1519" && normalizeText(card.rulesText) === normalizeText("All Narn characters in play gain a Strife Mark while Thenta Makur is in play.")) return "group.thenta-makur";
  if (card.id === "owner:1617" && normalizeText(card.rulesText) === normalizeText("Target one of your characters.  Play only after another player has neutralized one of your supporting characters in an attack.  Your target character gains a Strife Mark whenever attacking the neutralized character's attacker.")) return "aftermath.vendetta";
  if (card.id === "owner:126" && normalizeText(card.rulesText) === normalizeText("All characters and fleets sponsored during the rest of the turn have their abilities halved for the rest of this turn.")) return "event.behind-the-curve";
  if (card.id === "owner:238" && normalizeText(card.rulesText) === normalizeText("For the rest of the turn, every character who rotates suffers 1 damage for each Doom Mark attached to that character.")) return "event.cloud-of-doom";
  if (card.id === "owner:931" && normalizeText(card.rulesText) === normalizeText("Any character who attacks a character of his own race this turn does additional damage equal to the target's unrest.")) return "event.mob-violence";
  if (card.id === "owner:1123" && normalizeText(card.rulesText) === normalizeText("Any severe damage inflicted by your fleets this turn is also applied to the leader of the neutralized fleet(s).")) return "event.precise-targeting";
  if (card.id === "owner:1500" && normalizeText(card.rulesText) === normalizeText("Target a player.  The cost for that player to sponsor any card or play events increases by an amount equal to his unrest for the rest of the turn.")) return "event.the-opposition-rises";
  if (card.id === "owner:148" && normalizeText(card.rulesText) === normalizeText("Target a teep who is using Psi to participate in a conflict. For the rest of the turn, reduce all of the target's abilities by an amount equal to the Psi of a teep you control.")) return "event.block";
  if (card.id === "owner:494" && normalizeText(card.rulesText) === normalizeText("Requires 1 Shadow Mark to play. Rotate a character you control with Intrigue greater than 0. Rotate any fleet with less Military than your character's Intrigue for no effect.")) return "event.falsified-orders";
  if (card.id === "owner:1060" && normalizeText(card.rulesText) === normalizeText("For the rest of the turn, you may rotate any teep (who you control) as an action to rotate any target character (for no effect) whose highest ability is lower than the teep's Psi.")) return "event.pain";
  if (card.id === "owner:1161" && normalizeText(card.rulesText) === normalizeText("Target a mundane.  For the rest of the turn you may, as an action, rotate a teep you control to put one point of damage on the target.")) return "event.psychic-projection";
  if (card.id === "owner:1457" && normalizeText(card.rulesText) === normalizeText("Target a character with Psi above 0.  The target may rotate to rotate (for no effect) any character whose Psi is less than the enhanced character's Psi, but greater than 0.")) return "enhancement.telepath-block";
  if (card.id === "owner:24" && normalizeText(card.rulesText) === normalizeText("Rotate to look at the bottom 10 cards on any deck. (Return in same order.) You may apply influence equal to half Abbut's Intrigue to use his Intrigue as Psi for the rest of the turn.")) return "character.abbut";
  if (card.id === "owner:1113" && normalizeText(card.rulesText) === normalizeText("For each seeress you rotate while playing this event, you may examine one player's hand.")) return "event.portents";
  if (card.id === "owner:1151" && normalizeText(card.rulesText) === normalizeText("Rotate this group to look at the top two cards of your deck.  Or, rotate this group to initiate an additional Psi conflict with another player.  If successful, look at the top four cards of his deck.  In either case you may place one card you have seen at the bottom of that deck.")) return "group.psi-corps-intelligence-original";
  if (card.id === "owner:1152" && normalizeText(card.rulesText) === normalizeText("Psi Corps Group. This group may be sponsored as if it were not a Psi Corps card. If your ambassador is a Psi Cop, you may sponsor this group for half cost. Rotate this group to look at the top two cards of your deck. Or, rotate this group (during the Conflict Round) to initiate an additional Psi Conflict with another target player. If successful, look at the top four cards of his deck. In either case, you may place one card you have seen at the bottom of that deck.")) return "group.psi-corps-intelligence";
  if (card.id === "owner:1199" && normalizeText(card.rulesText) === normalizeText("Rotate, apply 5 influence and target another player. Turn over the top card of his deck.  If the card is a character which could be sponsored, put it into play for the target player as a supporting character. If not, discard the card.")) return "group.ranger-operations";
  if (card.id === "owner:598" && normalizeText(card.rulesText) === normalizeText("Choose a race for this group to affect when its first played.  Rotate and apply influence equal to the cost of a target group of that race.  Treat that group as if it had no effect text for the rest of the turn.")) return "group.government-opposition";
  if (card.id === "owner:631" && normalizeText(card.rulesText) === normalizeText("Rotate this group and the Grey Council Fleet to give all Minbari characters who are not members of the Grey Council +1 Diplomacy and +1 Leadership for the rest of the turn.")) return "group.heralds-of-the-grey";
  if (card.id === "owner:694" && normalizeText(card.rulesText) === normalizeText("If a conflict can increase Centauri influence, rotate this group to provide +5 Diplomacy or +3 Intrigue in support of the conflict.")) return "group.influential-lords";
  if (card.id === "owner:1000" && normalizeText(card.rulesText) === normalizeText("As an action, alter your tension toward any one race by 2.  When you do so, increase your unrest by 1.")) return "group.nightwatch-enforcers";
  if (card.id === "owner:1267" && normalizeText(card.rulesText) === normalizeText("Multiple. Each player may only sponsor one copy of this Group. Rotate this group to apply opposition to a target conflict equal to three times the initiator's Unrest.")) return "group.saboteurs";
  if (card.id === "owner:1694" && normalizeText(card.rulesText) === normalizeText("Each time another player sponsors a fleet or character loyal to his race, place a Chaos token on this card.")) return "enhancement.win-win-schemes";
  if (card.id === "owner:16" && normalizeText(card.rulesText) === normalizeText("Rotate this agenda to provide +5 support to any Diplomacy conflict that will give you influence.  Count each 10 Diplomacy you have from ready characters you control as +1 power.")) return "agenda.a-rising-power";
  if (card.id === "owner:42" && normalizeText(card.rulesText) === normalizeText("If the Shadow War has begun and you have no Shadow or Vorlon Marks, you may initiate a Military conflict targeting either the Shadows or the Vorlons. If successful, you gain +1 influence and your target loses 1 influence. Your fleets inflict +3 damage when attacking Shadow and Vorlon fleets.")) return "agenda.against-the-first-ones";
  if (card.id === "owner:62" && normalizeText(card.rulesText) === normalizeText("Multiple. Any ISA member may sponsor this fleet at normal cost if at least 3 other Babylon 5 fleets are in play. Alliance Superfleet has +3 Military for each ISA member (including you). Discard this fleet if Babylon 5 influence is lower than 6 or if you are not an ISA member. You may initiate Military Conflicts in violation of the Interstellar Alliance card's restrictions, but Babylon 5 loses 1 influence each time you do so.")) return "fleet.alliance-superfleet";
  if (card.id === "owner:63" && normalizeText(card.rulesText) === normalizeText("You may transfer 1 influence per turn to Babylon 5.  If Babylon 5 reaches 20 influence before the Shadow War begins, count Babylon 5's influence as power.")) return "agenda.alliance-of-races";
  if (card.id === "owner:114" && normalizeText(card.rulesText) === normalizeText("Any player may sponsor this fleet at normal cost.  Babylon 5 fighters gain +3 Military while supporting a conflict that can increase Babylon 5's influence or opposing a conflict that can lower Babylon 5's influence.  Any player may rotate this fleet to support any conflict of any ability type which will lower tensions.")) return "fleet.babylon-five-fighters";
  if (card.id === "owner:61" && normalizeText(card.rulesText) === normalizeText("Any ISA member may sponsor this fleet at normal cost. If this fleet's controller is not an ISA member, he must immediately place it in the supporting row of an ISA member if possible; otherwise discard it. This fleet has 3 points of damage resistance. While led by a character with a Destiny Mark, this fleet gains +3 Military.")) return "fleet.alliance-fleet";
  if (card.id === "owner:708" && normalizeText(card.rulesText) === normalizeText("Any player may sponsor this fleet at normal cost if the Shadow War has begun and if The White Star has ever entered play.  This fleet has 1 damage resistance.  If a military conflict is in play that targets a location, this fleet must rotate to oppose one.  This fleet cannot support or attack in any conflict that would cause a faction to lose influence.")) return "fleet.intervention-force";
  if (card.id === "owner:1516" && normalizeText(card.rulesText) === normalizeText("Any player with 2 Vorlon Marks may sponsor this fleet at normal cost.  This fleet cannot be enhanced.  This fleet ignores the first point of damage suffered in an attack. Rotate to add this fleet's Military to another fleet you control. This fleet is neutralized if the fleet it is enhancing is neutralized.")) return "fleet.the-white-star";
  if (card.id === "owner:1624" && normalizeText(card.rulesText) === normalizeText("Any ISA member may sponsor this fleet at normal cost. Victory has +3 damage resistance during attacks involving a Drakh, Shadow, or Vorlon Fleet. As an action, the ambassador of an ISA faction may rotate to remove up to 5 damage from Victory. Victory applies +7 opposition at resolution if opposing a conflict that requires Vorlon or Shadow Marks, or that can only be initiated by a Drakh faction.")) return "fleet.victory";
  if (card.id === "owner:1685" && normalizeText(card.rulesText) === normalizeText("Any player may sponsor this fleet at normal cost if the Shadow War has begun and if The White Star has ever entered play.  This fleet has 2 damage resistance.  While attacking a Shadow or Vorlon fleet, this fleet gains a Strife Mark and ignores the target's damage resistance and Strife Marks.  If the Shadow War is in effect, this fleet cannot rotate to support conflicts.")) return "fleet.white-star-fleet";
  if (card.id === "owner:321" && normalizeText(card.rulesText) === normalizeText("Irrevocable. The following cards have their effect text blanked when played or controlled by an ISA member: Chosen of God, Defense in Depth, Full Mobilization, Seizing Advantage, Show the Colors, War Footing, all Agendas which require or picture Shadow Marks or Vorlon Marks, and all race-specific Agendas with the word \"count\" in their effect text.")) return "enhancement.declaration-of-principles";
  if (card.id === "owner:550" && normalizeText(card.rulesText) === normalizeText("Requires a State of Free Trade between two ISA members. If successful, this card becomes a Global Aftermath targeting all ISA members. While this Aftermath is in play, suppress all States of Free Trade involving an ISA member, and all ISA members have their influence rating increased by +2.")) return "conflict.isa-free-trade";
  if (card.id === "owner:1505" && normalizeText(card.rulesText) === normalizeText("Irrevocable while the ISA has 3 or more members. Must be sponsored by an ISA member. Any ISA member may sponsor Babylon 5 fleets at normal cost, ignoring all other sponsoring requirements. If a Babylon 5 Fleet is controlled by a non-ISA member, he must immediately transfer control of it to an ISA member if possible. All Babylon 5 Fleets and all cards with the boldface text Ranger gain the boldface text ISA even if not in play.")) return "enhancement.the-rangers";
  if (card.id === "owner:1597" && normalizeText(card.rulesText) === normalizeText("If successful, this conflict becomes a Global Aftermath targeting all ISA members. This aftermath applies +1 automatic opposition for each unneutralized fleet controlled by an ISA member to any conflict in which Military may be used and that could force an ISA member to lose influence. (Determine and apply the opposition at resolution.)")) return "conflict.universal-policeman";
  if (card.id === "owner:1670" && normalizeText(card.rulesText) === normalizeText("Apply influence equal to the number of ISA members when you sponsor this card. Any Faction Enhancement that could be played on any current ISA member, except those that must target their sponsor or a specific race, may be sponsored directly to this card at normal cost.  Faction Enhancements attached to this card target all ISA members, as if a copy of the enhancement was played on each of them. If this causes the same card to target a faction twice (a normal Faction Enhancement and one attached to this card), ignore the normal Faction Enhancement.")) return "enhancement.we-are-one";
  if (card.id === "owner:508" && normalizeText(card.rulesText) === normalizeText("You must have no agenda in play. Rotate your ambassador. Search through your deck and select one agenda you could sponsor. Sponsor that agenda for free. While that agenda remains in play, you may only count influence as power.")) return "event.find-focus";
  if (card.id === "owner:529" && normalizeText(card.rulesText) === normalizeText("The conflict must have failed by 25 or more. Target the initiator's agenda. The target provides no power. If the target is replaced, this aftermath transfers to the new agenda, which is now this card's target.")) return "aftermath.foiled-scheme";
  if (card.id === "owner:1543" && normalizeText(card.rulesText) === normalizeText("Target player may only count Influence as power. All other sources of power are ignored while this enhancement is in play.  The target may discard this enhancement by applying Influence equal to 5 times his unrest.")) return "enhancement.to-stand-alone";
  if (card.id === "owner:1643" && normalizeText(card.rulesText) === normalizeText("You must have at least 20 power to sponsor this agenda.  If all factions in the game have at least 1 Vorlon Mark and your faction has more influence than any other faction, you score a Major Victory this turn.")) return "agenda.vorlon-universe";
  if (card.id === "owner:1669" && normalizeText(card.rulesText) === normalizeText("All players may only count influence as power. (All other sources of power are ignored.) Any player may initiate a conflict of any type which, if successful, discards this card. Events cannot target this enhancement.")) return "enhancement.we-are-not-impressed";
  if (card.id === "owner:91" && normalizeText(card.rulesText) === normalizeText("If the top card on your discard pile is a character, enhancement, group or fleet you may purge a Destiny Mark as an action to put that card into your hand.  Your ambassador gains a Destiny mark each time you initiate and win a conflict.  Count each character you control with a Destiny Mark as 1 power.")) return "agenda.as-it-was-meant-to-be";
  if (card.id === "owner:452" && normalizeText(card.rulesText) === normalizeText("You cannot sponsor this agenda if your faction has any Vorlon Marks.  All your Inner Circle characters gain +1 Leadership.  You may rotate your ambassador to declare war against any race toward whom your tension is 5.  Rotate this agenda and apply 7 influence as an action to return the top card in your discard pile to your hand if it is a Military conflict with no participation restrictions.")) return "agenda.empire-builder";
  if (card.id === "owner:941" && normalizeText(card.rulesText) === normalizeText("Requires 4 Conspiracy Marks to sponsor. Rotate this fleet and reduce its printed military by 1 to place the top card in your discard pile into your hand if it is a Black Omega fleet. Rotate this fleet and discard 5 cards from your hand to increase this fleet's printed Military by +1.")) return "fleet.mother-ship-alpha";
  if (card.id === "owner:1344" && normalizeText(card.rulesText) === normalizeText("Must replace Alyt Neroon, transferring all attached cards and marks. You may sponsor Minbari Fleets and Warrior Caste Characters at -1 cost, or -2 cost while Shai Alyt Neroon is leading a fleet, or -4 cost while he is leading the Warleader's Fleet or Grey Council Fleet. Purge a non-Doom mark from Shai Alyt Neroon to return the top fleet in your discard pile to your hand.")) return "character.shai-alyt-neroon";
  if (card.id === "owner:1716" && normalizeText(card.rulesText) === normalizeText("Target a player. Ignore that player's power when you check for victory this turn. If this is the top card in your discard pile, you may lose 2 influence to take it into your hand. This event is Irrevocable while targeting a Drakh player.")) return "event.you-have-no-power-here";
  if (card.id === "owner:154" && normalizeText(card.rulesText) === normalizeText("Any player may sponsor Blue Narn as if he was a Neutral Character. Rotate Blue Narn to place the top card in another player's discard pile on the bottom of his deck. Instead of doing this as an action, you may do it at the end of the Ready Round, but you must apply 7 influence to do so.")) return "character.blue-narn";
  if (card.id === "owner:573" && normalizeText(card.rulesText) === normalizeText("Limited. Target a Techno-mage. As an action, rotate this enhancement to place the bottom card in your discard pile on the bottom of your deck.")) return "enhancement.galens-crystal-ball";
  if (card.id === "owner:799" && normalizeText(card.rulesText) === normalizeText("Discard Lhim/Dram to play an event that is on top of any other player's discard pile as if you were playing it from your hand.")) return "character.lhim-dram";
  if (card.id === "owner:1259" && normalizeText(card.rulesText) === normalizeText("Cannot be sponsored by the Minbari faction. Rotate to cause the top character in another player's discard pile to become a supporting character for you for the rest of the turn.  At the end of the turn, return him to the same discard pile. If the character is Limited, no other copy of that character may be in play.")) return "character.rogue-soul-hunter";
  if (card.id === "owner:1379" && normalizeText(card.rulesText) === normalizeText("Cannot be sponsored by the Minbari faction. Rotate to cause the top character in another player's discard pile to become a supporting character for you for the rest of the turn.  At the end of the turn, return him to the same discard pile. If the character is Limited, no other copy of that character may be in play.")) return "character.soul-hunter";
  if (card.id === "owner:298" && normalizeText(card.rulesText) === normalizeText("Rotate this enhancement and apply influence.  For each 3 influence you apply, add +1 support or opposition to one Diplomacy conflict.")) return "enhancement.crystal-cities";
  if (card.id === "owner:332" && normalizeText(card.rulesText) === normalizeText("Rotate Deeron and apply 5 influence to go through your deck and take the first character enhancement you find into your hand. Shuffle your deck afterwards. You may sponsor Character Enhancements targeting Deeron at -3 cost.")) return "character.deeron";
  if (card.id === "owner:545" && normalizeText(card.rulesText) === normalizeText("Any Drakh player may sponsor Forell at normal cost.  Rotate Forell to place one Chaos Token on him for every 6 points of Minbari influence in the game.")) return "character.forell";
  if (card.id === "owner:765" && normalizeText(card.rulesText) === normalizeText("Apply 5 influence and target another player who gained influence from an event this turn. The target loses 1 influence and you gain +1 influence. You may only target each player with this effect once per turn.")) return "character.kullenbrak";
  if (card.id === "owner:981" && normalizeText(card.rulesText) === normalizeText("Rotate Nejokk, apply 3 influence, and target a conflict initiated by a faction with three or more Conspiracy Marks. Apply opposition to the target equal to the initiating faction's number of Conspiracy Marks.")) return "character.nejokk";
  if (card.id === "owner:85" && normalizeText(card.rulesText) === normalizeText("This character may act as an Ambassador's Assistant for your ambassador if your ambassador is Corporate. This character gains +2 to all abilities while participating in an Explorer conflict.")) return "character.archaeologist-d-taylor";
  if (card.id === "owner:197" && normalizeText(card.rulesText) === normalizeText("Rotate Captain Pierce and declare a target Human character.  That character is not neutralized if the fleet he is leading is neutralized.")) return "character.captain-pierce";
  if (card.id === "owner:567" && normalizeText(card.rulesText) === normalizeText("G'Neb cannot participate in any conflict which already has a participant fleet led by a Narn character.  Once G'Neb is participating in a conflict, no more Narn leaders can participate.")) return "character.gneb";
  if (card.id === "owner:568" && normalizeText(card.rulesText) === normalizeText("Rotate G'Obel and target a conflict that targets you: Leadership may now be used to oppose the conflict. G'Obel counts +1 Diplomacy for each Member of the Kha'Ri who is an Inner Circle character.")) return "character.gobel";
  if (card.id === "owner:469" && normalizeText(card.rulesText) === normalizeText("Target a character you control.  The character is no longer participating in any conflict in any fashion.  Rotate the character if he is not already rotated")) return "event.exhaustion";
  if (card.id === "owner:702" && normalizeText(card.rulesText) === normalizeText("While any faction's unrest is 4 or higher, that faction may not participate further in any conflict in which that faction has 3 or more participants.")) return "enhancement.internal-disruptions";
  if (card.id === "owner:901" && normalizeText(card.rulesText) === normalizeText("Rotate Milashi Voktal and target a character who is opposing a Diplomacy conflict you initiated. The target applies no opposition during resolution.")) return "character.milashi-voktal";
  if (card.id === "owner:980" && normalizeText(card.rulesText) === normalizeText("Target a Diplomacy conflict. Beginning with your next action, Diplomacy may not be used to support or oppose the target conflict.")) return "event.negotiation-deadline";
  if (card.id === "owner:1029" && normalizeText(card.rulesText) === normalizeText("Rotate a teep with Psi of 5 or higher and target a character who is the target of a conflict. The target cannot participate further in that conflict.")) return "event.obey";
  if (card.id === "owner:94" && normalizeText(card.rulesText) === normalizeText("Cannot be used with any other Weapon enhancement.  Target character inflicts +1 damage when attacking. Also, when the character attacks or is attacked, he inflicts +1 point of damage on his opponent before combat is resolved.")) return "enhancement.assassination-device";
  if (card.id === "owner:736" && normalizeText(card.rulesText) === normalizeText("Target a Neutral or Human character with Psi greater than 0.  The target character is now a Human Psi Corps character.")) return "enhancement.join-the-corps";
  if (card.id === "owner:926" && normalizeText(card.rulesText) === normalizeText("Miss Constance cannot support a conflict targeting the Psi Corps faction or a Psi Corps card. Miss Constance cannot oppose a conflict initiated by the Psi Corps faction.")) return "character.miss-constance";
  if (card.id === "owner:1459" && normalizeText(card.rulesText) === normalizeText("Multiple.  When attacking or being attacked by a teep, Telepath Hunter may use his Intrigue as Psi.")) return "character.telepath-hunter";
  if (card.id === "owner:1483" && normalizeText(card.rulesText) === normalizeText("Unique.  The character's controller gains +1 influence while the character is enhanced by The Eye.  Character gains a Destiny Mark.")) return "enhancement.the-eye";
  if (card.id === "owner:1150" && normalizeText(card.rulesText) === normalizeText("Target a character you control with a Psi greater than 0.  The target character may use half his Psi skill, rounded up, as if it were Intrigue to oppose an Intrigue conflict targeting any of your characters.")) return "enhancement.psi-bodyguard";
  if (card.id === "owner:140" && normalizeText(card.rulesText) === normalizeText("Psi Corps Enhancement. While this enhancement is ready, the target gains +1 Military.  Rotate this enhancement to give the target 2 points of Damage Resistance. (This action may not be sustained.)")) return "enhancement.black-omega-squadron";
  if (card.id === "owner:519" && normalizeText(card.rulesText) === normalizeText("While this enhancement is ready, the target gains +1 Military.  Rotate this squadron to apply 1 damage to a fleet participating in the same conflict as the fleet this card enhances.")) return "enhancement.first-squadron";
  if (card.id === "owner:1232" && normalizeText(card.rulesText) === normalizeText("Target a fleet you control. You may target Excalibur or Victory at -12 cost. Cannot become a faction enhancement. If the target rotated to attack this turn, you may rotate this enhancement as an action to ready the fleet; it is no longer a conflict participant.")) return "enhancement.repeating-lasers";
  if (card.id === "owner:1290" && normalizeText(card.rulesText) === normalizeText("While this enhancement is ready, the target gains +1 Military.  Rotate this squadron to apply 3 damage to a location targeted by the conflict in which the fleet this card enhances is participating.")) return "enhancement.second-squadron";
  if (card.id === "owner:1494" && normalizeText(card.rulesText) === normalizeText("Limited. You may only control one Flagship at a time. You may move this enhancement to any other valid fleet you control during the Ready round.  You may apply 5 influence as an action to ready the target fleet.  The effect of its action is not canceled.  If it participated in a conflict, it cannot participate in the same conflict again.")) return "enhancement.the-katai";
  if (card.id === "owner:43" && normalizeText(card.rulesText) === normalizeText("Limited. You may only control one Flagship at a time. You may move this enhancement to any other valid fleet you control during the Ready round. Two leaders may lead the target fleet at the same time.")) return "enhancement.agamemnon";
  if (card.id === "owner:53" && normalizeText(card.rulesText) === normalizeText("Limited. You may only control one Flagship at a time. You may move this enhancement to any other valid fleet you control at the end of the Ready round. If a fleet attacks the target, and the target fleet's leader has a higher Leadership than the attacker's leader, the target applies its damage before the attacker.")) return "enhancement.alexander";
  if (card.id === "owner:129" && normalizeText(card.rulesText) === normalizeText("Limited. You may only control one flagship at a time. May only target a Psi Corps fleet. You may move this enhancement to any other valid Psi Corps fleet you control at the end of the Ready Round. Any teep may lead the target fleet, even if his Leadership is zero. That teep gains a bonus to his Leadership equal to half his Psi.")) return "enhancement.besters-black-omega";
  if (card.id === "owner:444" && normalizeText(card.rulesText) === normalizeText("Limited. You may only control one Flagship at a time. You may move this enhancement to any other valid fleet you control during the Ready round. The target fleet repairs at no influence cost.")) return "enhancement.emfeeli";
  if (card.id === "owner:1132" && normalizeText(card.rulesText) === normalizeText("Limited.  You may only control one Flagship at a time. You may move this enhancement to any other valid fleet you control during the Ready round. The target fleet gains +2 Military.")) return "enhancement.pride-of-the-khari";
  if (card.id === "owner:593" && normalizeText(card.rulesText) === normalizeText("Rotate a location you control to ready a fleet you control. The effect of the fleet's action is not canceled. It may not participate in the same conflict more than once this turn.")) return "event.good-to-go";
  if (card.id === "owner:656" && normalizeText(card.rulesText) === normalizeText("Ready an Inner Circle character who has rotated.  The effect of his action is not canceled.  If the character participated in a conflict, they cannot participate in that same conflict.")) return "event.hour-of-the-wolf";
  if (card.id === "owner:701" && normalizeText(card.rulesText) === normalizeText("Target another player's rotated character. Apply influence equal to the character's highest ability. Ready the target character. Cancel any ongoing effects of his last action. The character cannot repeat the cancelled action this turn.")) return "event.interference";
  if (card.id === "owner:1299" && normalizeText(card.rulesText) === normalizeText("Location's Military may only be used to oppose conflicts targeting this location. Rotate and pay half the influence cost of a target group you control to ready the group.  Any ongoing effects of the group's previous action are canceled.")) return "location.sector-90";
  if (card.id === "owner:1346" && normalizeText(card.rulesText) === normalizeText("Rotate Shal and apply 5 influence to ready an Inner Circle character.  The effect of that character's action is not canceled.  If the Character participated in a conflict, he cannot participate in that same conflict.")) return "character.shal-mayan";
  if (isVanillaBody(card) || isIdentityOnlyEnhancement(card)) return null;
  if (card.name === "Conquered Holding" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Location's Military may only be used to oppose conflicts targeting this location. Rotate this location to reduce the cost of the next card you sponsor by 1. If this location is conquered, the conquering player can make use of this cost reduction ability as well."))) return "location.conquered-holding";
  const eventBehavior = simpleEventBehavior(card);
  if (eventBehavior) return eventBehavior;
  if (card.id === "owner:34" && normalizeText(card.rulesText) === normalizeText("Requires 4 Conspiracy Marks to sponsor. Administrator Drake gains +4 Diplomacy while opposing a Diplomacy conflict which targets your faction. Rotate Administrator Drake to reduce the cost of the next Psi Corps character you sponsor this turn by 2.")) return "character.administrator-drake";
  if (card.id === "owner:428" && normalizeText(card.rulesText) === normalizeText("Multiple. You may sponsor this group without rotating an Inner Circle character. You may rotate this group to sponsor an enhancement (as if this group were an Inner Circle character).")) return "group.efficiency-engineers";
  if (card.id === "owner:582" && normalizeText(card.rulesText) === normalizeText("Rotate General Hague as an action to add a construction token to this card.  Each time you sponsor a fleet, remove all construction tokens from General Hague.  Each token removed reduces the cost for your to sponsor that fleet by 2 (to a minimum cost of 0).")) return "character.general-hague";
  if (card.id === "owner:1177" && normalizeText(card.rulesText) === normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Rotate Quadrant 14 as an action to add a construction token to this card.  Each time you sponsor a fleet, remove all construction tokens from Quadrant 14.  Each token removed reduces the cost for you to sponsor that fleet by 2 (to a minimum cost of 0).")) return "location.quadrant-14";
  if (card.id === "owner:1190" && normalizeText(card.rulesText) === normalizeText("Location's Military may only be used to oppose conflicts targeting this location.  Rotate this Ragesh III as an action to add a construction token to this card.  Each time you sponsor a card, remove all construction tokens from Ragesh III.  Each token removes reduces the cost for you to sponsor that card by 1 (to a minimum of 0).")) return "location.ragesh-iii";
  const aftermathBehavior = simpleAftermathBehavior(card);
  if (aftermathBehavior) return aftermathBehavior;
  const characterBehavior = simpleCharacterBehavior(card);
  if (characterBehavior) return characterBehavior;
  const groupBehavior = simpleGroupBehavior(card);
  if (groupBehavior) return groupBehavior;
  const fleetBehavior = simpleFleetBehavior(card);
  if (fleetBehavior) return fleetBehavior;
  const enhancementBehavior = simpleEnhancementBehavior(card);
  if (enhancementBehavior) return enhancementBehavior;
  if (card.primaryType === "Conflict") {
    if (card.name === "Affirmation of Power" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("If successful, you and Babylon 5 each gain 1 influence.  If the conflict succeeds by 10 or more, you and Babylon 5 each gains an additional influence.  If the conflict fails, you and Babylon 5 each lose 1 influence."))) return "conflict.affirmation-of-power";
    if (card.name === "Extermination" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a character.  Add +1 support to this conflict for each of your Shadow Marks and the target's Doom Marks.  If successful, neutralize the target character, and add severe damage equal to your Shadow Marks and the target's Doom Marks."))) return "conflict.extermination";
    if (card.name === "Fate Calls" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a character you control.  If successful, that character gains a Destiny mark.  If unsuccessful, that character gains a Doom Mark.  For each 10 by which this conflict succeeds or fails, the character gains an additional mark of the appropriate type."))) return "conflict.fate-calls";
    if (card.name === "Sabotage" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a fleet controlled by another player.  The fleet's Military during resolution is added as opposition to this conflict.  If successful, the fleet takes damage equal to the amount by which you succeeded."))) return "conflict.sabotage";
    if (card.name === "Unpopular Goals" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target a faction with a Major Agenda. If successful, the target loses 1 influence, and all other factions of the target's race gain +1 influence. In addition, if this conflict succeeds by 10 or more, you gain +1 influence."))) return "conflict.unpopular-goals";
    if (card.name === "Establish Base" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("If any fleet attacks occur this conflict, Babylon 5 loses 2 influence.  If successful, this conflict becomes a faction enhancement for you. While in play, your fleets gain +1 Military, and gain additional +1 Military while you are the target of a Military conflict."))) return "conflict.establish-base";
    if (card.name === "Vorlon Protection" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Requires 5 Vorlon Marks to initiate.  If successful, this conflict becomes a faction enhancement.  This adds military to each of your locations equal to half the Vorlon's Influence."))) return "conflict.vorlon-protection";
    if (card.name === "Technological Espionage" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Target one race.  If successful, this card becomes a faction enhancement for you.  This enhancement causes each of your races to inflict +1 damage when attacking or being attacked by fleets of the target race.  You may have one Technological Espionage enhancement for each race.  In addition, if you win by 10 or more, gain +1 influence."))) return "conflict.technological-espionage";
    if (card.name === "Black Market" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Your ambassador gains a Doom Mark. If successful, this card becomes a faction enhancement which reduces the cost for you to bring out any card by 1 for each Inner Circle character you rotate when playing the card."))) return "conflict.black-market";
    if (card.name === "Court the Rebellious" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("If you win the conflict by 5 or more, this conflict becomes a faction enhancement for you which, when you sponsor a character loyal to a race beside your own, reduces the character's cost by his race's unrest."))) return "conflict.court-the-rebellious";
    if (card.name === "Information Control" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Requires 2 Conspiracy Marks. If successful, this card becomes a Faction Enhancement for you that reduces your cost to sponsor Media cards by 2 and prevents Media characters from participating in conflicts you initiate without your permission."))) return "conflict.information-control";
    if (card.name === "Vorlon Dreams" && stripIdentityPrefix(normalizeText(card.rulesText)) === stripIdentityPrefix(normalizeText("Requires 4 Vorlon Marks to initiate. If successful, this card becomes a faction enhancement for you. Once per turn, this enhancement allows you to purge a Vorlon Mark to reduce your cost to sponsor or promote characters of other races by an amount equal to your remaining Vorlon Marks."))) return "conflict.vorlon-dreams";
    const type = conflictTypeFrom(card);
    const body = stripIdentityPrefix(normalizeText(card.rulesText));
    if (!type) {
      /* fall through */
    } else if (!body || IDENTITY_ONLY.test(body)) {
      if (type === "diplomacy") return "conflict.diplomacy";
      if (type === "military") return "conflict.military";
      if (type === "intrigue") return "conflict.resolve-first";
      if (type === "psi") return "conflict.psi";
      if (type === "leadership") return "conflict.leadership";
    } else if (/^if (this conflict is )?successful,? (you )?gain \+?1 influence\.?$/i.test(body)) {
      if (type === "diplomacy") return "conflict.dip-win-inf-1";
      if (type === "military") return "conflict.mil-win-inf-1";
      if (type === "intrigue" || type === "psi" || type === "leadership") return "conflict.dip-win-inf-1";
    } else if (
      /^if successful,? babylon 5 gains \+?1 influence and this conflict gets returned to your hand\.?$/i.test(body)
    ) {
      return "conflict.crusade";
    } else if (
      /^if successful,? babylon 5 loses 1 influence and this conflict is returned to your hand\.?$/i.test(body)
    ) {
      return "conflict.undermine-trust";
    } else if (
      /^if successful,? all other players must discard all media cards they control\.?$/i.test(body)
    ) {
      return "conflict.suppress-the-media";
    } else if (
      /^target a player\.?\s*if successful,? the target loses 1 influence for each 2 conspiracy and\/or doom marks? in his faction\.?/i.test(
        body,
      )
    ) {
      return "conflict.informant";
    } else if (
      /^target another faction\.?\s*apply the target'?s doom marks? as support to this conflict\.?\s*if successful,? the target loses 2 influence\.?/i.test(
        body,
      )
    ) {
      return "conflict.ill-fated-reverses";
    } else if (
      /^target one race\.?\s*if successful,? the target race'?s unrest grows by 1\.?\s*the unrest grows by an additional \+?1 for each 4 shadow marks? in your faction\.?/i.test(
        body,
      )
    ) {
      return "conflict.sowing-unrest";
    } else if (
      /^target another faction\.?\s*if successful,? your tensions toward each other are halved\.?/i.test(body)
    ) {
      return "conflict.strange-bedfellows";
    } else if (
      /^if successful,? reduce your unrest by 1 and force another player to discard one supporting character of your race\.?/i.test(
        body,
      )
    ) {
      return "conflict.purge-the-disloyal";
    } else if (
      /^target another player\.?\s*if successful,? the target gains \+?1 power,? you gain \+?1 influence,? and all other players lose 1 power\.?/i.test(
        body,
      )
    ) {
      return "conflict.collaboration";
    } else if (
      /^target a player who has an unrest of 3 or more\.?\s*if successful the target must discard one group of your choice\.?/i.test(
        body,
      )
    ) {
      return "conflict.loss-of-support";
    } else if (
      /^any faction may be supported in this conflict\.?\s*the faction with the most support gains \+?1 influence\.?/i.test(
        body,
      )
    ) {
      return "conflict.wargames";
    } else if (
      /^if successful,? there is no action round next turn\.?\s*if you succeed by 5 or more,? you gain \+?1 influence\.?/i.test(
        body,
      )
    ) {
      return "conflict.impasse";
    } else if (
      /^if successful,? no player may sustain with any cards until the end of the next turn\.?\s*if you succeed by 5 or more,? you gain \+?1 influence\.?/i.test(
        body,
      )
    ) {
      return "conflict.disruption";
    } else if (
      /^target another player with an unrest of 3 or greater\.?\s*if successful,? the target player must shuffle his hand back into his deck,? then he must draw 4 cards\.?/i.test(
        body,
      )
    ) {
      return "conflict.removed-from-power";
    } else if (
      /^requires 2 shadow marks? to initiate\.?\s*any player may be supported in this conflict\.?\s*all players besides the single player with the highest total lose 2 influence\.?/i.test(
        body,
      )
    ) {
      return "conflict.seeds-of-anarchy";
    } else if (
      /^intrigue may be used to oppose this conflict\.?\s*if you win by 30 or more,? gain 1 influence\.?\s*if you win by 60 or more,? you may also return this conflict to your hand\.?/i.test(
        body,
      )
    ) {
      return "conflict.mind-games";
    } else if (
      /^if this conflict succeeds by 5 or more,? events cannot be played next turn\.?\s*if this conflict succeeds by 10 or more,? characters cannot be sponsored next turn\.?/i.test(
        body,
      )
    ) {
      return "conflict.maintain-control";
    } else if (
      /^if successful babylon 5 gains \+?1 influence\.?\s*for each 10 points by which this conflict succeeds characters and fleets cannot attack for 1 turn\.?/i.test(
        body,
      )
    ) {
      return "conflict.parliament-of-dreams";
    } else if (
      /^target a player\.?\s*if successful,? the target loses 1 influence and no player except you may initiate conflicts next turn\.?\s*if you win by 10 or more,? gain \+?1 influence\.?/i.test(
        body,
      )
    ) {
      return "conflict.shine-in-the-night";
    } else if (/^if successful,? babylon 5 gains \+?1 influence\.?$/i.test(body)) {
      if (type === "diplomacy") return "conflict.dip-b5-1";
      if (type === "military") return "conflict.mil-b5-1";
      if (type === "intrigue") return "conflict.int-b5-1";
      if (type === "psi") return "conflict.psi-b5-1";
      if (type === "leadership") return "conflict.lead-b5-1";
    } else if (/^if successful,? gain \+?1 power\. if unsuccessful,? lose 2 influence\.?$/i.test(body)) {
      return "conflict.lead-win-power-1";
    } else if (
      /^if successful,? all discarded cards are removed from the game \(the discard piles are now empty\)\.?$/i.test(
        body,
      )
    ) {
      return "conflict.leaving-the-past";
    } else if (
      /^target a fleet of your race controlled by another faction\.?\s*that faction must have an unrest of 4 or 5\.?\s*if this conflict succeeds by more than the fleet'?s military,? you gain control of the fleet\.?\s*when you do so,? the fleet suffers damage equal to its leader'?s leadership\.?$/i.test(
        body,
      )
    ) {
      return "conflict.mutiny";
    } else if (
      /^requires three shadow marks to play\.?\s*target a location controlled by a player of another race\.?\s*shadows support the conflict with strength equal to shadow influence\.?\s*if successful,? you may discard the location,? or you may rotate one fleet to start a war against the location'?s owner and you capture the location\.?$/i.test(
        body,
      )
    ) {
      return "conflict.shadow-assault";
    } else if (
      /^you must control a techno-mage to initiate this conflict\.?\s*your ambassador gains a doom marks?\.?\s*target a location controlled by another player\.?\s*at resolution,? this conflict gains additional opposition equal to the target'?s printed military\.?\s*all non-techno-mages take 3 points of damage when they become participants in this conflict \(before attacks are resolved\)\.?\s*if successful,? gain \+?1 power and the location is removed from the game\.?$/i.test(
        body,
      )
    ) {
      return "conflict.death-of-a-planet";
    } else if (
      /^the combined influence of all isa members must be at least twice combined shadow and vorlon influence to initiate this conflict\.?\s*military may be used in this conflict\.?\s*if successful,? kosh naranek and all shadow and vorlon locations and characters are removed from the game,? including ambassador kosh,? vorlon space,? and z'?ha'?dum awakened,? but not lyta empowered\.?\s*discard all shadow and vorlon fleets\.?\s*purge all shadow and vorlon marks\.?\s*the shadow war is over\.?\s*shadow and vorlon influence drops to zero and cannot increase\.?$/i.test(
        body,
      )
    ) {
      return "conflict.we-say-its-over";
    } else if (
      /^lorien must be in play and you must have 3 destiny marks to initiate\.?\s*this conflict has automatic opposition equal to the higher of shadow or vorlon influence\.?\s*if successful,? ambassador kosh and all other kosh cards,? lorien and all shadow and vorlon fleets and locations are removed from the game,? and such cards cannot ever \(re\)enter play\.?\s*any player may discard any cards they control which require shadow or vorlon marks\.?\s*purge all shadow and vorlon marks\.?\s*the shadow war is over\.?\s*shadow and vorlon influence drops to zero and cannot increase\.?\s*gain \+?3 influence\.?$/i.test(
        body,
      )
    ) {
      return "conflict.beyond-the-rim";
    } else if (
      /^target a supporting character who has no vorlon marks?\.?\s*apply opposition to this conflict equal to four times the number of vorlon marks in the target'?s faction\.?\s*if successful,? this card becomes an enhancement on the target character which allows any player to purge a shadow marks? \(as an action\) to take control of the character for the rest of the turn\.?$/i.test(
        body,
      )
    ) {
      return "conflict.shadow-symbiont";
    } else if (
      /^this conflict cannot be initiated if any version of jeffrey sinclair is in play or if the entil'?zha character has ever entered play\.?\s*if successful,? take a copy of jeffrey sinclair from outside the game and place him in your supporting row\.?\s*as a future action,? you may replace him with entil'?zha for no cost,? transferring all attached marks\.?\s*if successful,? your mutual tensions with the humans drop by 1\.?$/i.test(
        body,
      )
    ) {
      return "conflict.honored-position";
    } else if (
      /^to initiate this conflict,? ranger one must be in play,? and you must reveal a \"?ranger one\"? \(boldface\) character in your hand whom you could play if the existing ranger one was removed from the game\.?\s*only rangers may participate in this conflict\.?\s*if successful,? the existing ranger one loses his ranger one text \(even if it is boldfaced\),? and you may immediately play your ranger one card for free\.?\s*if unsuccessful,? you must discard the ranger one character that you revealed\.?$/i.test(
        body,
      )
    ) {
      return "conflict.densha";
    } else if (
      /^if successful,? each player who did not provide opposition to this conflict may place his hand back in his deck,? remove up to 10 cards from his deck,? add up to 10 cards to his deck from outside the game,? and select a new hand of 5 cards of his choice\.?/i.test(
        body,
      )
    ) {
      return "conflict.babylon-4";
    } else if (
      /^target another faction of your race\.?\s*if successful,? lower your unrest by 1 and increase the target'?s unrest by 1\.?$/i.test(
        body,
      )
    ) {
      return "conflict.divert-blame";
    } else if (
      /^you may not initiate this conflict if you have any shadow marks?\.?\s*target a player with shadow marks?\.?\s*if successful,? he must transfer 1 influence to you and purge 1 shadow marks?\.?$/i.test(
        body,
      )
    ) {
      return "conflict.attack-the-underlings";
    } else if (
      /^you may not initiate this conflict if you have any vorlon marks?\.?\s*target a player with vorlon marks?\.?\s*if successful,? he must transfer 1 influence to you and purge 1 vorlon marks?\.?$/i.test(
        body,
      )
    ) {
      return "conflict.resist-control";
    } else if (
      /^target one character\.?\s*if you win the conflict,? that character suffers damage equal to the amount by which you won the conflict\.?\s*if you fail,? your ambassador gains a doom marks?\.?$/i.test(
        body,
      )
    ) {
      return "conflict.kidnapping";
    } else if (
      /^your ambassador gains a doom marks?\.?\s*target another player'?s supporting character\.?\s*if you succeed by 5 or more,? discard the target character\.?\s*if you succeed by 10 or more,? gain \+?1 influence\.?$/i.test(
        body,
      )
    ) {
      return "conflict.attacking-pawns";
    } else if (
      /^target another player'?s supporting character\.?\s*for each 5 strength by which this conflict succeeds,? babylon 5 loses 1 influence\.?\s*if you succeed by 10 or more,? discard target supporting character\.?$/i.test(
        body,
      )
    ) {
      return "conflict.hate-crime";
    } else if (
      /^requires 3 shadow marks? to initiate\.?\s*if successful,? gain \+?1 influence and all other factions lose 1 influence\.?\s*the shadows gain \+?1 influence for each 10 by which this conflict is successful\.?$/i.test(
        body,
      )
    ) {
      return "conflict.on-all-fronts";
    } else if (
      /^target another faction that has conspiracy marks?\.?\s*if successful,? each character in that faction gains a number of doom marks? equal to that character'?s number of conspiracy marks?\.?$/i.test(
        body,
      )
    ) {
      return "conflict.doomed-conspiracy";
    } else if (
      /^target a location loyal to your race that is controlled by another faction of your race\.?\s*apply damage to the location equal to the amount by which this conflict succeeds\.?$/i.test(
        body,
      )
    ) {
      return "conflict.terrorist-strike";
    } else if (
      /^only fleets loyal to your race can participate in this conflict\.?\s*when you initiate this conflict,? set your unrest at 5\.?\s*for each 20 by which this conflict succeeds,? lower your unrest by 1\.?$/i.test(
        body,
      )
    ) {
      return "conflict.with-an-iron-fist";
    } else if (
      /^target another player'?s non-major agenda that could be discarded\.?\s*if you win by 5 or more,? return that agenda to its controller'?s deck\.?\s*reshuffle that deck\.?$/i.test(
        body,
      )
    ) {
      return "conflict.forget-something";
    } else if (
      /^target an agenda\.?\s*the agenda is blanked for the rest of the turn\.?\s*this effect is extended by 1 turn for each 5 by which this conflict is successful\.?$/i.test(
        body,
      )
    ) {
      return "conflict.diplomatic-intrusion";
    } else if (
      /^if you do not support with at least one character with psi above 0,? this conflict fails\.?\s*psi may be used as intrigue in this conflict\.?\s*if successful,? reveal all hidden agendas besides your own\.?$/i.test(
        body,
      )
    ) {
      return "conflict.psi-interrogation";
    } else if (
      /^target one character not in play in another player'?s discard pile\.?\s*if you succeed by at least that character'?s influence cost,? bring the target into play as a supporting character for you\.?$/i.test(
        body,
      )
    ) {
      return "conflict.witness-protection";
    } else if (
      /^target one card\.?\s*if successful,? this conflict becomes an enhancement on the target card\.?\s*while enhanced by this card,? treat the card as if its effect text were blank\.?$/i.test(
        body,
      )
    ) {
      return "conflict.forced-impairment";
    } else if (
      /^if successful,? this card becomes a faction enhancement for you which reduces all damage your characters suffer when attacked during an intrigue conflict by 2\.?$/i.test(
        body,
      )
    ) {
      return "conflict.supplement-security";
    }
  }
  if (card.primaryType === "Agenda") {
    const body = stripIdentityPrefix(normalizeText(card.rulesText));
    if (card.name === "Never Again" && body === stripIdentityPrefix(normalizeText("All of your fleets gain +2 Military while you are the target of a Military conflict.  Count each ready fleet you have with an unmodified Military greater than 4 as 1 power."))) return "agenda.never-again";
    if (card.name === "Leading the Races" && body === stripIdentityPrefix(normalizeText("For each Destiny Mark your ambassador has, the cost for you to sponsor any character is reduced by 1.  Count each racial type (including Neutral characters and Non-Aligned) represented by a character in your Inner Circle as 1 power."))) return "agenda.leading-the-races";
    if (card.name === "Build Infrastructure" && body === stripIdentityPrefix(normalizeText("You may sponsor this agenda without rotating any characters.  You may sponsor and promote characters without rotating an Inner Circle character."))) return "agenda.build-infrastructure";
    if (card.name === "Managed Growth" && body === stripIdentityPrefix(normalizeText("You may sponsor this agenda without rotating any characters.  Rotate this agenda to put a card from your hand on the bottom of your deck, then draw a new card."))) return "agenda.managed-growth";
    if (card.name === "Military Buildup" && body === stripIdentityPrefix(normalizeText("You may sponsor this agenda without rotating any characters.  If you have no fleets in your faction, your cost to sponsor a fleet is reduced by 4."))) return "agenda.military-buildup";
    if (card.name === "Muster Support" && body === stripIdentityPrefix(normalizeText("You may sponsor this agenda without rotating any characters.  If you have 4 or fewer characters in your faction, your cost to sponsor or promote each character is reduced by 2."))) return "agenda.muster-support";
    if (card.name === "Support of the Mighty" && body === stripIdentityPrefix(normalizeText("Your cost to sponsor any character with an ability of 6 or higher is reduced by 2.  Count each of your ready characters with an ability of 6 or more as 1 power."))) return "agenda.support-of-the-mighty";
    if (body === stripIdentityPrefix(normalizeText("Each character you control gains +1 Diplomacy.  Count every 4 points of Babylon 5's influence as 1 power."))) return "agenda.hope-of-peace";
    if (
      /^your ambassador gains \+?2 leadership\.?\s*gain \+?2 influence for each location you capture\.?\s*lose 2 influence if a location you control is captured\.?\s*you may use captured locations as if they were your own\.?$/i.test(
        body,
      )
    ) {
      return "agenda.imperialism";
    }
  }
  if (buckets.includes("contingency") && card.primaryType === "Contingency") {
    const body = stripIdentityPrefix(normalizeText(card.rulesText));
    if (!body || IDENTITY_ONLY.test(body) || /^optional\.?$/i.test(body)) return "contingency.a";
    // Reviewed R1 attack contingencies; exact text guards prevent partial enablement.
    if (body === stripIdentityPrefix(normalizeText("Play on a teep. Reveal when this teep is attacked. No damage is applied (to either participant). (The attacker remains rotated.)"))) return "contingency.danger-sense";
    if (body === stripIdentityPrefix(normalizeText("Reveal when the fleet is attacked.  The attacking fleet only inflicts damage equal to its printed Military minus its damage."))) return "contingency.entrap";
    if (body === stripIdentityPrefix(normalizeText("Reveal when the character attacks if he is not the target of a Weapon enhancement.  The character inflicts +2 additional damage on his target."))) return "contingency.improvised-weapon";
    if (body === stripIdentityPrefix(normalizeText("Play on teep. Reveal when this teep is attacked using an ability other than Psi. The attacker gains a Doom Mark.  The attacker also takes extra damage equal to half this teep's Psi."))) return "contingency.telepathic-revenge";
    if (body === stripIdentityPrefix(normalizeText("Reveal when one of your characters is attacked by a character whose race has a tension toward your race of 2 or less. Neither character suffers damage from the attack."))) return "contingency.why-are-you-hitting-me";
    if (body === stripIdentityPrefix(normalizeText("Reveal when the target is attacked. The attacker's controller must discard 1 card from his hand for every Destiny Mark attached to the target (or his entire hand, whichever is less)."))) return "contingency.how-dare-you";
    if (body === stripIdentityPrefix(normalizeText("Play on a non-neutral character. Reveal when a supporting character loyal to the same race as the target character attacks this character. Discard the attacking character after the attack is resolved."))) return "contingency.judgement";
    if (body === stripIdentityPrefix(normalizeText("If a character you control supported another player's conflict this turn, reveal when the target of this contingency attacks one of the initiator's characters in the same conflict. Your attacker takes half damage during the attack, and gains your choice of either a Conspiracy Mark, Strife Mark, or Destiny Mark."))) return "contingency.double-cross";

    if (
      /^reveal after the character is attacked and neutralized\.?\s*the character gains a strife marks?\.?$/i.test(body)
    ) {
      return "contingency.hard-lessons";
    }
    if (
      /^reveal when the character neutralize[sd]? (his|its|their) target in an attack\.?\s*the attacked character suffers 2 additional severe damage\.?$/i.test(
        body,
      )
    ) {
      return "contingency.vicious-blow";
    }
    if (
      /^reveal after the character is attacked during a conflict\.?\s*your other characters participating in the same conflict cannot be attacked\.?$/i.test(
        body,
      )
    ) {
      return "contingency.front-man";
    }
    if (
      /^reveal after the fleet is attacked during a conflict\.?\s*your other fleets participating in the same conflict cannot be attacked\.?$/i.test(
        body,
      )
    ) {
      return "contingency.picket-duty";
    }
    if (
      /^reveal when this character is attacked and neutralized,? and (his|its|their) attacker is not neutralized\.?\s*neutralize the attacker\.?$/i.test(
        body,
      )
    ) {
      return "contingency.revenge-is-sweet";
    }
    if (
      /^play on your ambassador\.?\s*reveal when a faction with a doom marks? attempts to retrieve a card from their discard pile\.?\s*the card being retrieved is removed from the game\.?$/i.test(
        body,
      )
    ) {
      return "contingency.lost-opportunities";
    }
  }
  return null;
}

// These reviewed printings moved a leading trait from EffectsText to BoldText.
// Reconstruct only the matcher input: keep the corrected display/rules fields intact,
// and retain the existing full-text behavior guards rather than matching by name alone.
const SPLIT_TRAIT_PRINTINGS: Readonly<Record<number, readonly [string, string, string?]>> = {
  138: ["Black Omega Fighters", "Psi Corps Fleet."],
  140: ["Black Omega Squadron", "Psi Corps Enhancement."],
  156: ["Body Armor", "Armor."],
  437: ["Elite Black Omega", "Psi Corps Fleet."],
  441: ["Elric", "Techno-mage.", "Technomage."],
  967: ["Napar'ishu", "Drakh Ambassador's Assistant."],
  1007: ["Nobody Can Stop Us", "Psi Corps Agenda."],
  1152: ["Psi Corps Intelligence", "Psi Corps Group."],
  1235: ["Reprogramming Team", "Psi Corps Group."],
  1454: ["Techno-mage", "Techno-mage."],
  1461: ["Telepath Recruiters", "Psi Corps Group."],
  1476: ["The Badge & The Gloves", "Psi Corps Enhancement."],
  1480: ["The Corps Is Mother", "Psi Corps Agenda."],
  1481: ["The Corps is Father", "Psi Corps Enhancement."],
};

function behaviorMatchingFace(card: OwnerCardFace): OwnerCardFace {
  const entry = SPLIT_TRAIT_PRINTINGS[card.printingId];
  if (!entry || card.id !== `owner:${card.printingId}` || card.name !== entry[0]) return card;
  const [, prefix, printedPrefix = prefix] = entry;
  if (normalizeText(card.boldText) !== printedPrefix || normalizeText(card.rulesText).startsWith(prefix)) return card;
  return { ...card, rulesText: `${prefix} ${card.rulesText}` };
}

export function triageCard(card: OwnerCardFace, overlayPrintingIds: ReadonlySet<number>): TriageEntry {
  const matchingCard = behaviorMatchingFace(card);
  const buckets = bucketsFor(matchingCard);
  const proposedBehaviorId = proposedBehavior(matchingCard, buckets);
  const decisionGates = decisionGatesFor(matchingCard, buckets);
  const primitiveCoverage = assessPrimitive(matchingCard, buckets, decisionGates, proposedBehaviorId);
  const suggestedWave = suggestWave(matchingCard, buckets, primitiveCoverage, proposedBehaviorId);
  return {
    printingId: card.printingId,
    id: card.id,
    name: card.name,
    primaryType: card.primaryType,
    subtype: card.subtype,
    race: card.race,
    edition: card.edition,
    buckets,
    primitiveCoverage,
    decisionGates,
    suggestedWave,
    proposedBehaviorId,
    overlayLinked: overlayPrintingIds.has(card.printingId),
    notes:
      primitiveCoverage === "covered"
        ? "Heuristic match to existing primitives; still requires enablement review."
        : primitiveCoverage === "needs-decision"
          ? `Gated by ${decisionGates.join(", ") || "decision"}.`
          : primitiveCoverage === "needs-new-primitive"
            ? "Needs engine primitive before enablement."
            : "Needs manual behavior worksheet.",
  };
}

export function buildTriageReport(
  cards: readonly OwnerCardFace[],
  overlayPrintingIds: ReadonlySet<number>,
): TriageReport {
  const entries = cards.map((card) => triageCard(card, overlayPrintingIds));
  const bucketCounts: Record<string, number> = {};
  const waveCounts: Record<string, number> = {};
  const primitiveCounts: Record<string, number> = {};
  const decisionGateCounts: Record<string, number> = {};
  for (const entry of entries) {
    waveCounts[entry.suggestedWave] = (waveCounts[entry.suggestedWave] ?? 0) + 1;
    primitiveCounts[entry.primitiveCoverage] = (primitiveCounts[entry.primitiveCoverage] ?? 0) + 1;
    for (const bucket of entry.buckets) bucketCounts[bucket] = (bucketCounts[bucket] ?? 0) + 1;
    for (const gate of entry.decisionGates) decisionGateCounts[gate] = (decisionGateCounts[gate] ?? 0) + 1;
  }
  const missingPrimitiveBuckets = [...new Set(
    entries.filter((e) => e.primitiveCoverage === "needs-new-primitive").flatMap((e) => e.buckets),
  )].sort();
  return {
    generatedAt: new Date().toISOString(),
    ownerCards: cards.length,
    bucketCounts,
    waveCounts,
    primitiveCounts,
    decisionGateCounts,
    missingPrimitiveBuckets,
    entries,
  };
}
