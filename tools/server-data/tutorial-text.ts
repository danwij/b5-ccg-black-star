import type { CardType } from "@b5/rules-api";
import { TUTORIAL_PARTS, type TutorialArea } from "@b5/protocol";

const OPENING_TYPES: CardType[] = ["character", "agenda", "event"];
export const TUTORIAL_TYPES: CardType[] = ["fleet", "group", "location", "enhancement", "contingency", "conflict", "aftermath"];
// R1 v1.3b (10 March 2000), pp. 4–8, 10–15, 15–22. These are teaching
// summaries; effective printed text and the original-profile engine govern play.
export type Reading = { id: string; title: string; body: string; area?: TutorialArea; printing?: number; cardRef?: string };
const explanations: Record<CardType, string> = {
  character: "Characters supply abilities for actions and conflicts. Your ambassador starts in the Inner Circle; recruited characters enter support.",
  fleet: "Fleets supply Military strength. Picket Fleet can participate only in conflicts targeting you. Check each fleet's restrictions before committing it.",
  group: "Groups represent organizations. Their text describes their abilities and restrictions. They are not characters and cannot build influence as Inner Circle characters do.",
  location: "Locations represent places you control. Read their benefits and restrictions. Some can be targeted by Military conflicts.",
  enhancement: "Enhancements give lasting effects to an eligible card or faction. Check the target and cost before playing one.",
  agenda: "An agenda guides your strategy and may supply abilities or power. Normally you have one in play.",
  event: "Events produce effects and normally go to discard afterward. Not Meant to Be can reverse an eligible event; save it for the right opportunity.",
  contingency: "Play a contingency face down on an eligible host. Reveal it when its printed trigger allows. Its response is optional unless the text says otherwise.",
  conflict: "Declare conflicts in the Conflict round, normally one per faction each turn. The conflict's type tells you which ability matters. Read its reward before declaring it.",
  aftermath: "Play an aftermath during the opportunity after a conflict resolves. Its text specifies the required outcome, participants and targets. Some remain in play or attach to cards.",
};
const drawnExamples: Record<string, string> = {
  "Diplomatic Corps": "A group can help another card take an action. Rotate Diplomatic Corps to give a character 2 more Diplomacy while the group stays rotated. That could change the strength of a diplomatic conflict.",
  Earth: "This location can use its Military to defend itself. It also rewards your strategy: when you gain influence from a conflict, you can rotate Earth for another point if you have it in play.",
  "Something in the Air": "This enhancement links your ambassador to another player. Read its text to see who can restore influence when the other sponsors a card, and which change in tension discards the enhancement.",
  "Danger Sense": "Place this contingency face down on a teep, a character with Psi. If that character is attacked, you can reveal it to prevent damage to both participants. The attacker stays rotated.",
  "Affirmation of Power": "Declare this card in the Conflict round, then commit support in the Action round. A win gives you and Babylon 5 influence. Look for the extra reward if support beats opposition by ten.",
  "Diplomatic Advantage": "Keep this aftermath for Affirmation of Power. If you win your diplomatic conflict by ten or more, you can play it on Sinclair and take an extra free card during Draw.",
};
const quickStart: Reading[] = [
  { id: "opening", title: "Your opening cards", area: "hand", body: "You lead Earth Alliance. Build up your faction, then win a diplomatic conflict to gain influence. Your deck supplies four starting cards. Sinclair is already on the table and the other three are in your hand." },
  { id: "ambassador", title: "Meet Sinclair", area: "innerCircle", printing: 731, body: "Sinclair is your ambassador and first Inner Circle character. Select him to inspect his abilities. Inner Circle characters can sponsor cards and build influence." },
  { id: "actions", title: "Use a card action", area: "hand", printing: 16, body: "Your first action will put A Rising Power into play. Open the highlighted card to read its ability. Choose Continue when you're ready to sponsor it. Later, this agenda can add strength to your conflict." },
];
// Preserve the original 19 intro positions for saved tutorials, with updated copy.
const legacyIntro: Reading[] = [
  ...quickStart,
  { id: "agenda", title: "Your agenda", printing: 16, body: explanations.agenda },
  { id: "event", title: "Your event", printing: 1016, body: explanations.event },
  { id: "budget", title: "Your spending budget", area: "resources", body: "Available influence pays costs. Applying it moves it to applied influence without lowering your rating. Ready restores your budget." },
  { id: "hand", area: "hand", title: "Your hand", body: "Only you can see these cards. Select one to inspect it. You do not have to play every card immediately." },
  { id: "innerCircle", area: "innerCircle", title: "Inner Circle", body: "Your ambassador and promoted characters live here. Ready Inner Circle characters can sponsor cards and build influence." },
  { id: "support", area: "support", title: "Support area", body: "Recruited characters, fleets, groups and locations develop your faction here. Select a stack to inspect its cards." },
  { id: "agenda-area", area: "agenda", title: "Agenda area", body: "Your agenda stays beside your ambassador. Sponsor A Rising Power from your hand to place it here." },
  { id: "aftermath", area: "aftermath", title: "Lasting aftermaths", body: "Aftermaths that remain in play appear here or attach to their specified host. Their text determines where they stay." },
  { id: "deck", area: "deck", title: "Draw deck", body: "Take a mandatory free draw each Draw round. An empty deck requires discarding a non-ambassador Inner Circle character instead; without one, you lose. Discards do not automatically reshuffle." },
  { id: "discard", area: "discard", title: "Discard pile", body: "Select a nonempty discard pile to browse its public contents. Used events and discarded cards usually end up here." },
  { id: "conflicts", area: "conflicts", title: "Shared conflicts", body: "Active conflicts and their participants appear in the center. Select a conflict to inspect its current strength and outcome details." },
  { id: "shared", area: "sharedInfluence", title: "Shared influence", body: "Babylon 5, Vorlon and Shadow influence belong to the table. These are separate from your faction's rating and spending budget." },
  { id: "politics", area: "tensions", title: "Tension", body: "Read tension from the row toward the column. Same-race faction tensions appear in expanded faction politics. Unrest belongs to each faction and appears on its player tile." },
  { id: "opponent", area: "opponent", title: "Opponent's side", body: "The opponent arrives later. You may inspect public cards on their side; their hand stays hidden." },
  { id: "resources", area: "resources", title: "Faction resources", body: "Your player display shows influence, power and unrest. Each faction has its own values, even when two factions share a race." },
  { id: "controls", area: "controls", title: "Table controls", body: "Use the action prompt for pending decisions. In Game menu, leave to resume later or concede a solo game to take a loss immediately." },
];
const contextualLessons: Record<string, Reading[]> = {
  "sponsor-fleet": [
    { id: "rotation", title: "Rotation spends a card's action", area: "innerCircle", body: "Sinclair rotated to sponsor your agenda, even though it cost 0 influence. A rotated card cannot simply act again. Ready restores eligible cards at the start of the next turn." },
    { id: "spending", title: "Rating and spending are separate", area: "resources", body: "Your rating is 4. Available influence is the budget you can spend. Applying influence pays costs without lowering your rating; Ready restores that budget." },
    { id: "opening-event", title: "Keep your event for later", printing: 1016, body: explanations.event },
  ],
  develop: [
    { id: "fleet-in-support", title: "Your fleet is in support", area: "support", body: "Picket Fleet is now in support. Its restriction allows participation only in conflicts targeting you. Select it whenever you want to reread that restriction." },
    { id: "build-goal", title: "Grow toward ten influence", area: "resources", body: "Reaching ten influence is often a useful early goal: it gives you more budget each turn. Develop useful cards along the way. Earlier conflicts can still be worthwhile." },
  ],
  declare: [
    { id: "opponent-arrives", title: "Meet the Narn opponent", area: "opponent", body: "The Narn will let your first conflict through. In ordinary games, opponents can oppose you, play events and negotiate. Their hands remain hidden." },
    { id: "conflict-area", title: "Find the shared conflict area", area: "conflicts", body: "Declared conflicts appear in the center of the table. Select one to inspect its participants, support, opposition and printed result." },
  ],
  resolve: [
    { id: "live-strength", title: "Check the conflict strength", area: "conflicts", body: "Sinclair is committed. Inspect the conflict to see support and opposition, with each card's role and contribution. These totals can change before resolution." },
  ],
  victory: [
    { id: "reward", title: "Your conflict reward", area: "resources", body: "Affirmation of Power raised your rating above ten. Building stops at ten; conflict rewards and card effects can go beyond it. Other conflicts have different rewards." },
    { id: "power", title: "Influence contributes to power", area: "resources", body: "Each point of influence rating contributes one base power. Agendas and other cards may add power. Available and temporary spending influence are not extra power." },
    { id: "victory-check", title: "Standard victory", area: "resources", body: "Your influence rating counts toward power, and cards can add more. At the end of Draw, lead every opponent in power and either reach 20 power yourself or have Babylon 5 reach 20 influence." },
    { id: "special-victory", title: "Special victory conditions", body: "A revealed Major Agenda uses its own victory requirements. The Shadow War prevents standard victory. Reaching ten influence is an economy milestone, not a victory." },
  ],
};
// Each later part opens with one reading: a recap when playing straight through, an introduction when started from the menu.
const partIntros = [
  "",
  "You sponsored an agenda and a fleet. Next, build influence, then recruit and promote Susan so two characters can build. New card types arrive as you draw.",
  "Your faction has ten influence and two Inner Circle characters. Next, declare Affirmation of Power, commit support and collect its reward.",
  "You won an unopposed conflict. Next, the Narn oppose your second conflict, and Sinclair attacks their character.",
];
const partStages: string[][] = [
  ["intro", "sponsor-agenda", "sponsor-fleet"], ["develop", "recruit", "promote"], ["declare", "support", "resolve"], ["combat", "victory", "complete"]];
/** The lesson texts and stage table, exported for the Rust server's tutorial (tools/server-data/export.ts). */
export const TUTORIAL_TEXT = { explanations, drawnExamples, quickStart, legacyIntro, contextualLessons, partIntros, partStages, parts: TUTORIAL_PARTS, types: TUTORIAL_TYPES, openingTypes: OPENING_TYPES };
