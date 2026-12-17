import type { CardType } from "@b5/rules-api";
import { TUTORIAL_PARTS, type TutorialArea } from "@b5/protocol";

const OPENING_TYPES: CardType[] = ["character", "agenda", "event"];
export const TUTORIAL_TYPES: CardType[] = ["fleet", "group", "location", "enhancement", "contingency", "conflict", "aftermath"];
// R1 v1.3b (10 March 2000), pp. 4–8, 10–15, 15–22. These are teaching
// summaries; effective printed text and the original-profile engine govern play.
export type Reading = { id: string; title: string; body: string; area?: TutorialArea; printing?: number; cardRef?: string };
const explanations: Record<CardType, string> = {
  character: "Characters use their abilities in conflicts and attacks. Your ambassador starts in the Inner Circle. Other characters enter play as supporting characters.",
  fleet: "Fleets use Military in conflicts. They are supporting cards and cannot join the Inner Circle. Picket Fleet can only participate in conflicts targeting you.",
  group: "Groups have the effect printed on them. They are supporting cards and cannot join the Inner Circle.",
  location: "Locations give the benefits printed on them. Their Military can only oppose conflicts targeting them. They are supporting cards.",
  enhancement: "Enhancements change a card, a faction or the whole game. An Inner Circle character rotates to sponsor one. It stays in play as long as its target does.",
  agenda: "An agenda is your faction's goal. It can give you new ways to gain influence or power. You may have only one in play.",
  event: "Play events in the Action round. The effect is immediate. Not Meant to Be reverses an event played since your last action. Keep it for now.",
  contingency: "Play a contingency face down under a card you control. When its trigger happens, you may reveal it and apply its effect.",
  conflict: "Declare conflicts in the Conflict round, normally one per turn. The conflict's type decides which ability counts. You win if support is higher than opposition.",
  aftermath: "Play an aftermath after a conflict resolves. The card says which result it needs, such as Won or Lost. Many stay on the card they are played on.",
};
const drawnExamples: Record<string, string> = {
  "Diplomatic Corps": "This is a group. Rotate it to give a character 2 more Diplomacy while the group stays rotated.",
  Earth: "This is a location. Its Military can only oppose conflicts targeting it. When you gain influence from a conflict, rotate Earth to gain 1 more.",
  "Something in the Air": "This is an enhancement. Play it on your ambassador and choose another player. When one of you sponsors a character, fleet or location, the other may restore 1 influence.",
  "Danger Sense": "This is a contingency. Play it face down on a teep, a character with Psi. Reveal it when that character is attacked. Neither participant takes damage.",
  "Affirmation of Power": "This is a conflict. If you win, you and Babylon 5 each gain 1 influence, or 2 if you win by ten or more. If you lose, you each lose 1.",
  "Diplomatic Advantage": "This is an aftermath. Play it on your ambassador after you win a Diplomacy conflict by ten or more. You may then draw 2 free cards in the Draw round instead of 1.",
};
const quickStart: Reading[] = [
  { id: "opening", title: "Your opening cards", area: "hand", body: "You play Earth Alliance. Your starting hand has four cards. Your ambassador, Sinclair, is already in play. The other three are in your hand." },
  { id: "ambassador", title: "Meet Sinclair", area: "innerCircle", printing: 731, body: "Sinclair is your ambassador. He leads your faction and starts in the Inner Circle. Inner Circle characters can sponsor cards and build influence." },
  { id: "actions", title: "Use a card action", area: "hand", printing: 16, body: "Open the highlighted card to read it. Choose Continue when you are ready to sponsor it." },
];
// Preserve the original 19 intro positions for saved tutorials, with updated copy.
const legacyIntro: Reading[] = [
  ...quickStart,
  { id: "agenda", title: "Your agenda", printing: 16, body: explanations.agenda },
  { id: "event", title: "Your event", printing: 1016, body: explanations.event },
  { id: "budget", title: "Your influence budget", area: "resources", body: "Your influence budget pays for cards and actions. Paying does not lower your influence rating. Each turn, your budget refills to your rating." },
  { id: "hand", area: "hand", title: "Your hand", body: "Only you can see your hand. Select a card to read it." },
  { id: "innerCircle", area: "innerCircle", title: "Inner Circle", body: "Your ambassador and promoted characters are here. They can sponsor cards, promote characters and build influence." },
  { id: "support", area: "support", title: "Support area", body: "Your supporting characters, fleets, groups and locations are here." },
  { id: "agenda-area", area: "agenda", title: "Agenda area", body: "Your agenda goes next to your ambassador." },
  { id: "aftermath", area: "aftermath", title: "Lasting aftermaths", body: "Aftermaths that stay in play appear here or with the card they were played on." },
  { id: "deck", area: "deck", title: "Draw deck", body: "You draw one free card each Draw round. If you must draw and your deck is empty, discard an Inner Circle character instead. You cannot discard your ambassador. If you have no one else, you lose." },
  { id: "discard", area: "discard", title: "Discard pile", body: "Discarded cards are face up. Any player may look at them." },
  { id: "conflicts", area: "conflicts", title: "Shared conflicts", body: "Conflicts and their participants appear here. Select one to see its support and opposition." },
  { id: "shared", area: "sharedInfluence", title: "Shared influence", body: "Babylon 5, the Shadows and the Vorlons each have an influence rating. They are not players." },
  { id: "politics", area: "tensions", title: "Tension", body: "Tension shows how hostile one race is toward another, from 1 to 5. Read from the row toward the column. Unrest belongs to each faction, also from 1 to 5." },
  { id: "opponent", area: "opponent", title: "Opponent's side", body: "The opponent arrives later. You can inspect their cards in play, but not their hand." },
  { id: "resources", area: "resources", title: "Faction resources", body: "This shows your influence, power and unrest." },
  { id: "controls", area: "controls", title: "Table controls", body: "Make your choices in the action prompt. Use Game menu to leave, concede or read the rulebook." },
];
const contextualLessons: Record<string, Reading[]> = {
  "sponsor-fleet": [
    { id: "rotation", title: "Rotated cards", area: "innerCircle", body: "Sinclair rotated to sponsor your agenda. A rotated card cannot rotate again this turn. Your cards become ready at the start of the next turn." },
    { id: "spending", title: "Your influence budget", area: "resources", body: "Your influence budget pays for cards and actions. The table shows it as \"Influence left\". Each turn, it refills to your influence rating, now 4. Picket Fleet costs 3: your budget drops to 1, but your rating stays at 4. \"Apply influence\" on a card means pay from your budget." },
    { id: "opening-event", title: "Keep your event for later", printing: 1016, body: explanations.event },
  ],
  develop: [
    { id: "fleet-in-support", title: "Supporting cards", area: "support", body: "Picket Fleet is now a supporting card. It can only participate in conflicts targeting you." },
    { id: "build-goal", title: "Grow toward ten influence", area: "resources", body: "Try to reach an influence rating of ten early. A higher rating gives you a bigger influence budget each turn." },
  ],
  declare: [
    { id: "opponent-arrives", title: "Meet the Narn opponent", area: "opponent", body: "The Narn will not oppose your first conflict. In other games, opponents can." },
    { id: "conflict-area", title: "Find the shared conflict area", area: "conflicts", body: "Conflicts appear here. Select one to see its support and opposition." },
  ],
  resolve: [
    { id: "live-strength", title: "Check the conflict strength", area: "conflicts", body: "Sinclair supports the conflict. Select the conflict to see its support and opposition. Both can change until it resolves." },
  ],
  victory: [
    { id: "reward", title: "Your conflict reward", area: "resources", body: "Affirmation of Power raised your influence rating above ten. You cannot build past ten, but conflicts and cards can raise it further." },
    { id: "power", title: "What power is for", area: "resources", body: "You need power to win. Each point of influence rating counts as one power. Some cards add more. Power is not influence: you cannot spend it." },
    { id: "victory-check", title: "Standard victory", area: "resources", body: "You win at the end of Draw if you have more power than every opponent and either you have at least 20 power or Babylon 5 has at least 20 influence." },
    { id: "special-victory", title: "Major victory", body: "If the Shadows or the Vorlons reach 20 influence, the Shadow War begins. No one can then win a standard victory. You need a major victory: at least 20 power and at least 10 more than every other player, or the goal on your Major Agenda. A Major Agenda also stops you from winning a standard victory." },
  ],
};
// Each later part opens with one reading: a recap when playing straight through, an introduction when started from the menu.
const partIntros = [
  "",
  "You sponsored an agenda and a fleet. Next, build influence, then sponsor and promote Susan.",
  "You have an influence rating of ten and two Inner Circle characters. Next, declare and win a conflict.",
  "You won your first conflict. Next, the Narn oppose you, and Sinclair attacks.",
];
const partStages: string[][] = [
  ["intro", "sponsor-agenda", "sponsor-fleet"], ["develop", "recruit", "promote"], ["declare", "support", "resolve"], ["combat", "victory", "complete"]];
/** The lesson texts and stage table, exported for the Rust server's tutorial (tools/server-data/export.ts). */
export const TUTORIAL_TEXT = { explanations, drawnExamples, quickStart, legacyIntro, contextualLessons, partIntros, partStages, parts: TUTORIAL_PARTS, types: TUTORIAL_TYPES, openingTypes: OPENING_TYPES };
