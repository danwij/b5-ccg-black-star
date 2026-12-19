// Test bench for the table themes and card styles: the real live table, fed a sample match twice so "since your last turn" has something to show.
// Open /table-design-preview.html?theme=Console&cards=Steel (names as in settings; add &header=1 to put the real match header above it,
// and &chat=open or &chat=unread to show the chat panel, or its bubble with unread messages and someone talking).
// &chat=quiet shows the bubble with nothing waiting.
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { CARD_STYLES, setCardStyle } from "../card-style";
import { TABLE_THEMES, savePanelPlaces, saveTableTheme, tableThemeSpec } from "../table-theme";
import { MultiplayerHud, matchHeaderHeight } from "../multiplayer-hud";
import { TableChat } from "../table-chat";
import { liveMatchView } from "./live-match-view";
import { TablePreviewScreen } from "./table-preview-screen";

const query = new URLSearchParams(location.search);
const theme = TABLE_THEMES.find(name => name === query.get("theme")) ?? "Original";
saveTableTheme(theme);
// &lists=right puts the lists on the right and the status panel on the left; &news=top runs the news strip along the top.
savePanelPlaces(theme, { lists: query.get("lists") === "right" ? "right" : "left", news: query.get("news") === "top" ? "top" : "bottom" });
setCardStyle(CARD_STYLES.find(style => style === query.get("cards")) ?? "Original");
const canvas = document.querySelector<HTMLCanvasElement>("#review")!;
Object.assign(document.body.style, { margin: "0", overflow: "hidden", background: "#05070b" });
Object.assign(canvas.style, { width: "100vw", height: "100vh", display: "block" });

const catalog: OwnerCardFace[] = await fetch("/review/catalog").then(response => response.json());
const withArt = (type: string, race?: string) => catalog.filter(card => card.primaryType === type && card.imageFile && (!race || card.race === race));
const makeCard = (face: OwnerCardFace, index: number, zone: PublicCard["zone"], seat = "you", extra: Partial<PublicCard> = {}): PublicCard => ({
  viewRef: `review-${index}`, definitionId: face.id, name: face.name, primaryType: face.primaryType.toLowerCase() as PublicCard["primaryType"],
  race: face.race, ownerSeat: seat, controllerSeat: seat, zone, hidden: false, rotated: zone !== "hand" && index % 5 === 1, // only cards in play can be rotated
  neutralized: false, normalDamage: 0, severeDamage: 0, marks: face.marks, abilities: face.abilities, printedCost: face.printedCost, ...extra,
});
const humans = withArt("Character", "Human"), narn = withArt("Character", "Narn");
const raid = catalog.find(card => card.name === "Border Raid" && card.imageFile) ?? withArt("Conflict")[0]!;
const otherConflicts = withArt("Conflict").filter(card => card !== raid).slice(1, 5); // [0] may be the conflict in the hand
const cards = [...humans.slice(0, 8).map((face, i) => makeCard(face, i, "support", "you", i === 3 ? { normalDamage: 1 } : {})),
  ...withArt("Fleet").slice(0, 2).map((face, i) => makeCard(face, 20 + i, "support")),
  ...withArt("Location").slice(0, 1).map((face, i) => makeCard(face, 40 + i, "support")),
  ...humans.slice(13, 17).map((face, i) => makeCard(face, 50 + i, "innerCircle")),
  ...narn.slice(0, 6).map((face, i) => makeCard(face, 60 + i, "support", "other")),
  makeCard(raid, 70, "support", "other"), makeCard(otherConflicts[0]!, 71, "support", "you"),
  makeCard(otherConflicts[1]!, 72, "support", "seat-2"), makeCard(otherConflicts[2]!, 73, "support", "seat-3"), makeCard(otherConflicts[3]!, 74, "support", "other")];
const handFaces = [...humans.slice(25, 27), ...withArt("Event").slice(0, 1), ...withArt("Conflict").slice(0, 1)];
const hand = handFaces.map((face, i) => makeCard(face, 80 + i, "hand"));
const seats = [["you", "Earth Alliance", "Human", 1], ["other", "Narn Regime", "Narn", 4], ["seat-2", "Centauri Republic", "Centauri", 3], ["seat-3", "Minbari Federation", "Minbari", 2]] as const;
const factions = seats.map(([seatId, displayName, race, unrest], i) => ({ seatId, factionId: `faction-${i}`, displayName, race, unrest,
  influenceRating: 8, availableInfluence: 5, appliedInfluence: 3, temporaryInfluence: 0, power: 10 + i, innerCircle: 4,
  ambassadorViewRef: i === 0 ? "review-50" : null }));
const globals = { babylon5Influence: 5, shadowInfluence: 3, vorlonInfluence: 2 };
// Every player can have a conflict ongoing, and sometimes an extra one: the table lays their cards side by side in the middle of the board.
// Each lists what every card on the board adds (a merged line shows the sum of the cards it merges); `away` is what cards off this view add.
type Parts = readonly (readonly [string, number])[];
const sum = (parts: Parts) => parts.reduce((total, [, amount]) => total + amount, 0);
const CONFLICTS: { ref: string; face: OwnerCardFace; seat: string; target?: string; support: Parts; oppose: Parts; attack?: Parts; hits?: readonly (readonly [string, string, number])[]; away?: readonly [number, number] }[] = [
  { ref: "review-70", face: raid, seat: "other", target: "Earth Alliance", support: [["review-60", 2], ["review-61", 2]], oppose: [["review-52", 1], ["review-53", 1]] },
  { ref: "review-71", face: otherConflicts[0]!, seat: "you", support: [["review-50", 2], ["review-4", 1]], oppose: [["review-63", 2]] },
  { ref: "review-72", face: otherConflicts[1]!, seat: "seat-2", support: [["review-51", 1]], oppose: [["review-62", 1]], away: [2, 1] },
  { ref: "review-73", face: otherConflicts[2]!, seat: "seat-3", support: [], oppose: [["review-20", 1]], away: [3, 0] },
  { ref: "review-74", face: otherConflicts[3]!, seat: "other", support: [["review-65", 2]], oppose: [], attack: [["review-64", 1]], hits: [["review-64", "review-3", 1]], away: [0, 1] }, // Narn's extra conflict, in which one of their cards has attacked one of yours
];
const side = (role: "support" | "oppose" | "attack", parts: Parts = []) => parts.map(([viewRef, amount]) => ({ viewRef, role, amount, sideSeat: null, kind: "commitment" as const }));
const conflicts = CONFLICTS.map((entry, index) => {
  const support = sum(entry.support) + (entry.away?.[0] ?? 0), opposition = sum(entry.oppose) + (entry.away?.[1] ?? 0);
  return { id: `conflict-${index + 1}`, initiatorSeat: entry.seat, type: "military", faceDown: false, name: entry.face.name, status: "declared", resolveFirst: false, support, opposition,
    briefing: { targetLabel: entry.target, standing: { concealed: false, support, opposition }, participants: [...side("support", entry.support), ...side("oppose", entry.oppose), ...side("attack", entry.attack)],
      attacks: entry.hits?.map(([attackerRef, targetRef, damage]) => ({ attackerRef, targetRef, damage })) },
    cardViewRef: entry.ref, appliedStrength: [], sides: {}, won: null, rewardThresholdMet: null, contested: null };
});
const base = { recipient: "you", version: 1, turn: 4, phase: "action", substep: "action", initiative: ["you", "other"], hand,
  deckCounts: { you: 30, other: 30 }, discardCounts: {}, opponentHandCounts: { other: 4 }, globals, legalActions: [], log: [] };
// The table as you left it, then as it is now that the others have acted and it is your action again.
const before = { ...base, activeSeat: "other", pending: null, cards: cards.filter(card => card.viewRef !== "review-70").map(card => ({ ...card, normalDamage: 0 })),
  factions: factions.map(faction => faction.seatId === "seat-3" ? { ...faction, influenceRating: 7 } : faction),
  conflicts: conflicts.slice(1), tensions: [{ from: "Centauri", to: "Narn", value: 3 }] } as unknown as SeatObservation;
const now = { ...base, activeSeat: "you", cards, factions, conflicts, tensions: [{ from: "Centauri", to: "Narn", value: 4 }],
  pending: { decisionId: "bench", chooserSeat: "you", youAreChooser: true, publicPrompt: "Earth Alliance is choosing an action.",
    decision: { id: "bench", kind: "action", prompt: "Choose an action.", optional: true, min: 0, max: 1, options: [], chooserSeat: "you" } } } as unknown as SeatObservation;

if (query.has("header")) {
  // The header finds the table by this id and makes room for itself above it.
  canvas.id = "table-preview"; Object.assign(canvas.style, { position: "absolute", left: "0" });
  const header = new MultiplayerHud(catalog, () => {}, () => {}, () => {}, () => {});
  header.setTheme(tableThemeSpec(theme));
  if (query.has("chat")) {
    const mode = query.get("chat"), open = mode === "open", seats = new Set(["you", "other"]), talking = new Set(mode === "quiet" ? [] : ["other"]);
    const say = (messageId: string, fromSeatId: string, channel: "all" | { dm: string }, text: string) => ({ messageId, matchId: "bench", fromSeatId, channel, text, sentAt: 0 });
    const chat = new TableChat({ send: () => null, joinCall() {}, leaveCall() {}, toggleMic() {}, toggleSound() {}, changed() {} });
    chat.setTheme(tableThemeSpec(theme));
    const table = (messages: ReturnType<typeof say>[]) => chat.update({ matchId: "bench", you: "you", players: [{ seatId: "you", displayName: "Captain Sheridan", human: true }, { seatId: "other", displayName: "G'Kar", human: true }],
      messages, call: { joined: true, micMuted: false, micBlocked: false, soundMuted: false, seats, speaking: talking, muted: new Map() } }, matchHeaderHeight(window.innerWidth));
    // The first batch is history; what arrives after it while the chat is closed counts as unread.
    const history = [say("1", "other", "all", "Border Raid is nothing personal, Captain."), say("2", "you", "all", "It never is. I will oppose it.")];
    table(history);
    chat.toggle(open);
    table(mode === "quiet" ? history : [...history, say("3", "other", { dm: "you" }, "Support me against the Centauri and I withdraw."), say("4", "other", "all", "Well, Captain?")]);
    header.setSocial({ chatOpen: open, inCall: true, micMuted: false, micBlocked: false, callSeats: seats, speakingSeats: talking, mutedSeats: new Map(), focus: null, onCall() {} }, false);
  }
  header.show(now, "other", true, false);
}
const view = (observation: SeatObservation) => ({ ...liveMatchView(observation, catalog, "", "full", null, "other", () => {}, () => {}), matchHeaderVisible: query.has("header"), showCommandMenu: query.has("menu") });
const screen = await TablePreviewScreen.createLive(canvas, { onExit() {}, onAccessibility() {}, onContextLost() {} }, view(before), "full");
screen.activate();
await screen.updateLive(view(now));
window.addEventListener("resize", () => screen.resize(canvas.clientWidth, canvas.clientHeight));
Object.assign(window, { __bench: { screen, before, now } });
document.title = "ready";
