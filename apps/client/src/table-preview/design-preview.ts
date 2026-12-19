// Test bench for the table themes and card styles: the real live table, fed a sample match twice so "since your last turn" has something to show.
// Open /table-design-preview.html?theme=Console&cards=Steel (names as in settings; add &header=1 to put the real match header above it,
// and &chat=open or &chat=unread to show the chat panel, or its bubble with unread messages and someone talking).
// &chat=quiet shows the bubble with nothing waiting.
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { SeatObservation } from "@b5/rules-api";
import { CARD_STYLES, setCardStyle } from "../card-style";
import { TABLE_THEMES, savePanelPlaces, saveTableTheme, tableThemeSpec } from "../table-theme";
import { MultiplayerHud, matchHeaderHeight } from "../multiplayer-hud";
import { TableChat } from "../table-chat";
import { liveMatchView } from "./live-match-view";
import { sampleMatch } from "./sample-match";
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
const { before, now } = sampleMatch(catalog);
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
