import {MonitoredDealUI} from "./monitored-deal-ui";
import { availableFactionDecks, TUTORIAL_PARTS } from "@b5/protocol";
import { requestLobbyFaction } from "./lobby-faction-picker";
import { requireAccount, accountRequest } from "./account-ui";
import { manageAdministration } from "./admin-ui";
import { manageDecks } from "./admin-decks";
import { ACTION_MENU, TARGETS_BACK, turnActionPrompt, type ActionObservation } from "./turn-action-prompt";
import { choiceIsSelected, choiceSubmission } from "./choice-selection";
import { bindTouchTaps } from "./touch-tap";
import { CONFLICT_DETAILS_PREFIX, conflictDetailsCard, conflictInspectionCard, conflictParticipationChoices } from "./conflict-briefing";
import { Application, Container } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { buildCardInspector, type CardInspectorHandle } from "./card-inspector";
import { hitPreviewGate, renderPreviewGate } from "./table-preview/preview-gate";
import { CatalogScreen } from "./catalog-screen";
import { commandMenuAllowed, loadCommandMenu, saveCommandMenu } from "./command-menu";
import { HomeScreen } from "./home-screen";
import { LobbyScreen } from "./lobby-screen";
import { playerResources, resourceDescription } from "./player-resources";
import { partnerOf } from "./race-teams";
import { requestRoomCode } from "./room-code-dialog";
import { activityLabel, invitable, invitePlayer, pollPresence, type PresenceView } from "./presence";
import { gameMenu } from "./game-menu";
import { openRulebook } from "./rulebook-reader";
import { MechanicLabScreen, type LabStartRequest } from "./mechanic-lab-screen";
import { MatchSession } from "./match-session";
import { MatchMusic, MatchMusicCue, MUSIC_LEVEL_NAMES, type MusicLevel } from "./match-music";
import { MoveSubtitles } from "./move-subtitles";
import { matchResult } from "./match-result";
import { MatchResultOverlay } from "./match-result-overlay";
import { matchCardFace } from "./public-card-face";
import { cardAttachments } from "./card-attachments";
import { legalCardActions, cardTargetOption, groupedCardActions, cardActionTargets } from "./card-actions";
import { publicDiscardPile } from "./discard-pile";
import type { ChoiceOption, SeatObservation } from "@b5/rules-api";
import { TableScreen } from "./table-screen";
import { graphicsLabel, loadTableGraphics, nextTableGraphics, saveTableGraphics } from "./table-graphics";
import { hasNewsStrip, loadPanelPlaces, loadTableTheme, nextTableTheme, panelPlacesLabel, savePanelPlaces, saveTableTheme, tableThemeSpec } from "./table-theme";
import { getCardStyle, nextCardStyle, setCardStyle } from "./card-style";
import { cardSizeLabel, getCardSize, nextCardSize, setCardSize } from "./card-size";
import { matchHeaderHeight, MultiplayerHud } from "./multiplayer-hud";
import { usesChatSheet } from "./table-chat-layout";
import { TableChat, type TableChatView } from "./table-chat";
import { createLiveMatchView } from "./table-preview/live-match-view";
import { handoffDirection } from "./table-preview/opponent-handoff";
import type { TablePreviewScreen } from "./table-preview/table-preview-screen";
import { PracticeSetupScreen } from "./practice-setup-screen";
import { TutorialPanel } from "./tutorial-panel";
import { TutorialHighlight, unionTargets, type TutorialTarget } from "./tutorial-highlight";
import { ReplayScreen } from "./replay-screen";
import { takeResumeAfterUpdate } from "./client-version";
import type { ComputerPlayerSummary, PracticeDeckSummary } from "@b5/protocol";

/** Home is showing the tutorial's part picker. */
let tutorialMenu = false;
/** The "Table look" section of settings is open, with a preview of the table beside it. */
let lookSection = false;
let lookTable: TablePreviewScreen | null = null;
let lookKey = "";
let lookToken = 0;
type AppMode = "settings" | "home" | "practice" | "catalog" | "lab" | "lobby" | "table" | "preview" | "replay";

interface PreviewScreen {
  resize(width: number, height: number): void;
  activate(): void;
  dispose(): void;
  handleKey(event: KeyboardEvent): void;
  focusAction(id: string | null): void;
  getActions(): { id: string; label: string; disabled: boolean }[];
  getStatusText(): string;
  perform(id: string): void;
}

const liveMatchView = createLiveMatchView();
const canvasEl = document.querySelector<HTMLCanvasElement>("#table");
const previewCanvasEl = document.querySelector<HTMLCanvasElement>("#table-preview");
const a11yEl = document.querySelector<HTMLDivElement>("#a11y");
if (!canvasEl || !previewCanvasEl || !a11yEl) throw new Error("Missing canvas.");
const canvas = canvasEl;
const previewCanvas = previewCanvasEl;
const a11y = a11yEl;
const monitoredUI=new MonitoredDealUI(a11y,intent=>session?.submitMonitoredDeal(intent)??false);

const app = new Application();
await app.init({ canvas, background: "#102018", antialias: true, autoDensity: true, resolution: window.devicePixelRatio || 1 });
app.ticker.stop();
app.stage.sortableChildren = true;

const account = await requireAccount();
const catalog = (await fetch("/catalog").then((response) => response.json())) as OwnerCardFace[];
const abilityRanges = (await fetch("/catalog/ranges").then((response) => response.json())) as import("./catalog-filters").CatalogFilterOptions["abilityRanges"];

const stage = new Container();
app.stage.addChild(stage);
const overlay = new Container();
overlay.zIndex = 1000;
app.stage.addChild(overlay);

let mode: AppMode = "home";
let preview: PreviewScreen | null = null;
let previewToken = 0;
let previewGateMessage = "";
let previewGateRetry = false;
let previewGateHits: import("./layout").HitBox[] = [];
let previewGateRoot: Container | null = null;
let statusMessage = "";
/** Other signed-in players and invitations to their tables, polled every 10 s. */
let presence: PresenceView = { users: [], invites: [] };
let inspector: CardInspectorHandle | null = null;
let inspectorToken = 0;
let bridgeField: HTMLTextAreaElement | null = null;
let inspectFace: OwnerCardFace | null = null;

const home = new HomeScreen();
const matchMusic = new MatchMusic();
let musicEnabled = account.musicEnabled;
let musicSave = Promise.resolve();
let musicRevision = 0;
const musicSaveError = "Could not save match music to your account. Please try again.";
let musicLevel: MusicLevel | null = null;
/** The level being listened to in settings; it plays even with match music off. */
let musicPreview: MusicLevel | null = null;
function syncMusic(): void { matchMusic.setLevel(musicPreview ?? (musicEnabled ? musicLevel : null)); }
const musicCue = new MatchMusicCue(level => { musicLevel = level; syncMusic(); }, started => matchMusic.setShadowWar(started));
const unlockMusic = () => { if (musicEnabled) matchMusic.unlock(); };
function toggleMatchMusic(): void {
  const enabled = !musicEnabled, revision = ++musicRevision;
  musicEnabled = enabled;
  if (statusMessage === musicSaveError) statusMessage = "";
  unlockMusic();
  syncMusic();
  // Apply immediately, but send rapid toggles in order so the last choice persists.
  musicSave = musicSave.then(async () => {
    try {
      await accountRequest("preferences/music", { musicEnabled: enabled });
      account.musicEnabled = enabled;
    } catch {
      if (revision !== musicRevision) return;
      musicEnabled = account.musicEnabled;
      syncMusic();
      statusMessage = musicSaveError;
      void refresh();
    }
  });
}
window.addEventListener("pointerup", unlockMusic, true);
window.addEventListener("keydown", unlockMusic, true);
const syncMusicFocus = () => matchMusic.setForeground(!document.hidden && document.hasFocus());
window.addEventListener("blur", () => matchMusic.setForeground(false));
window.addEventListener("focus", syncMusicFocus);
document.addEventListener("visibilitychange", syncMusicFocus);
syncMusicFocus();
const practiceSetup = new PracticeSetupScreen({ onBack: () => void setMode("home"), onStart: (player, computer, version) => void startSelectedPractice(player, computer, version), onChange: () => void refresh(), onRender: () => { if (mode === "practice") paint(); }, onInspect: face => void openInspector(face), onChoose: side => void choosePracticeDeck(side) });
const lobby = new LobbyScreen(account.role === "admin");
let joinCodePending = false;
let lobbyDeckPickerPending = false;
/** A player who joined by code chooses a deck once the table is known. */
let chooseDeckOnJoin = false;
let table: TableScreen | null = null;
let session: MatchSession | null = null;
const tutorialPanel = new TutorialPanel({ advance: () => session?.advanceTutorial(), inspect: inspectMatchCard, exit: leaveMatch, rulebook: () => showRulebook(), obstacles: tutorialObstacles });
const tutorialHighlight = new TutorialHighlight();
const subtitles = new MoveSubtitles(catalog, () => session?.playback.togglePause(),
  () => session?.playback.next(), card => void openInspector(matchCardFace(card, catalog)), () => session?.playback.jumpToLive());
const resultOverlay = new MatchResultOverlay(() => {
  void refresh().then(() => a11y.querySelector<HTMLButtonElement>("button")?.focus());
}, leaveMatch);
let graphics = loadTableGraphics();
let tableTheme = loadTableTheme();
let commandMenu = loadCommandMenu();
let liveTable: TablePreviewScreen | null = null;
let liveLoading = false;
let liveAbort: AbortController | null = null;
let liveGeneration = 0;
let liveRefresh = 0;
let graphicsFallback = false;
let opponentSeat: string | undefined;
/** Settings: whether each match starts with the board following the active player. Picking a seat stops following for that match only. */
// New key: the old one was also set to "off" just by picking a seat.
const FOLLOW_KEY = "b5.settings.followActive.v1";
let followSetting = (() => { try { return localStorage.getItem(FOLLOW_KEY) !== "off"; } catch { return true; } })();
let followActive = followSetting;
let displayedActor: string | undefined;
let opponentMatchId: string | null=null;
function rememberOpponent(seat:string){opponentSeat=seat;const id=session?.lobby?.matchId;if(id)localStorage.setItem(`b5.opponent:${id}`,seat);}
const multiplayerHud = new MultiplayerHud(catalog, seat => { rememberOpponent(seat);followActive=false;void refresh(); }, () => {followActive=!followActive;void refresh();}, inspectMatchCard, leaveMatch);
multiplayerHud.setTheme(tableThemeSpec(tableTheme));
const replayScreen = new ReplayScreen(catalog, previewCanvas, a11y, () => graphics, setPreviewVisible, paint,
  () => void setMode("home"), (card, cards) => inspectRecordedCard(card, cards ?? []));

function inspectRecordedCard(card: import("@b5/rules-api").PublicCard, cards: readonly import("@b5/rules-api").PublicCard[]): void {
  void openInspector(matchCardFace(card, catalog), cardAttachments(cards, card.viewRef).map(link => ({
    label: link.label, invoke: () => inspectRecordedCard(link.card, cards),
  })));
}
async function openReplays(): Promise<void> {
  await setMode("replay");
  await replayScreen.activate();
}

let lookPlaced = false;
function disposeLook(): void {
  lookToken++; lookKey = "";
  lookTable?.dispose(); lookTable = null;
  if (!lookPlaced) return; // the canvas is the live table's too: undo only what the preview did to it
  lookPlaced = false;
  previewCanvas.classList.remove("active");
  for (const property of ["left", "width", "transform", "transform-origin", "pointer-events"]) previewCanvas.style.removeProperty(property);
  // Top and height belong to the match header, which sets them only when its own height changes: put its values back.
  const header = document.documentElement.style.getPropertyValue("--b5-table-header") || "0px";
  previewCanvas.style.top = header; previewCanvas.style.height = `calc(100dvh - ${header})`;
}

/**
 * Keeps the preview in the "Table look" section showing the table as the player has set it up: the real table, fed a sample match.
 * It is drawn at the window's own size and scaled down, so it lays itself out as the player's table will; it takes no input.
 * The table reads its look when it is built, so a change of look builds it again.
 */
function syncLook(width: number, height: number): void {
  const area = home.previewArea, scale = Math.min(area.w / width, area.h / height);
  if (mode !== "settings" || !lookSection || graphics === "2d" || graphicsFallback || area.h < 160 || scale <= 0) { if (lookTable || lookKey) disposeLook(); return; }
  lookPlaced = true;
  Object.assign(previewCanvas.style, { left: `${area.x + (area.w - width * scale) / 2}px`, top: `${area.y + (area.h - height * scale) / 2}px`, width: `${width}px`, height: `${height}px`,
    transform: `scale(${scale})`, transformOrigin: "0 0", pointerEvents: "none" });
  const key = JSON.stringify([tableTheme, loadPanelPlaces(tableTheme), getCardStyle(), getCardSize(), graphics]);
  if (key === lookKey) { lookTable?.resize(width, height); return; }
  lookTable?.dispose(); lookTable = null; lookKey = key;
  previewCanvas.classList.remove("active");
  const token = ++lookToken, quality = graphics;
  void (async () => {
    try {
      const [{ TablePreviewScreen }, { sampleMatch }] = await Promise.all([import("./table-preview/table-preview-screen"), import("./table-preview/sample-match")]);
      const { before, now } = sampleMatch(catalog);
      // As in a match, the header above the table shows the turn and your own numbers, so the table leaves them out.
      const sampleView = createLiveMatchView(); // its own, so a sample match never mixes with a real one's remembered view
      const view = (observation: SeatObservation) => ({ ...sampleView(observation, catalog, "", quality, null, "other", () => {}, () => {}), matchHeaderVisible: true });
      const screen = await TablePreviewScreen.createLive(previewCanvas, { onExit() {}, onAccessibility() {}, onContextLost: () => { if (token === lookToken) disposeLook(); } }, view(before), quality);
      if (token !== lookToken) { screen.dispose(); return; }
      lookTable = screen; screen.activate();
      await screen.updateLive(view(now));
      if (token === lookToken) previewCanvas.classList.add("active");
    } catch { if (token === lookToken) disposeLook(); } // No preview; the settings still work.
  })();
}

function disposeLiveTable(): void {
  liveGeneration++;
  liveRefresh++;
  liveAbort?.abort(); liveAbort = null;
  liveTable?.dispose(); liveTable = null; liveLoading = false;
  clearPreviewGate();
  setPreviewVisible(false);
}

function changeGraphics(): void {
  graphics = nextTableGraphics(graphics);
  saveTableGraphics(graphics);
  graphicsFallback = false;
  disposeLiveTable();
  void refresh();
}

function useLightweightTable(): void {
  graphics = "2d"; saveTableGraphics(graphics); graphicsFallback = false;
  disposeLiveTable(); void refresh();
}

function showLiveLoading(): void {
  clearPreviewGate();
  const gate = renderPreviewGate(app.screen.width, app.screen.height, "Loading...", false, "Match table", "Use lightweight 2D");
  previewGateRoot = gate.root; previewGateHits = gate.hits; stage.addChild(gate.root);
  a11y.replaceChildren();
  const fallback = document.createElement("button"); fallback.textContent = "Use lightweight 2D";
  fallback.addEventListener("click", useLightweightTable); a11y.append(fallback);
  paint();
}

let boardTargetChoice: { version: number; seat: string; decisionId?: string; source: string; options: ChoiceOption[]; prompt: string } | null = null;

let actionMenu: { session: MatchSession | null; key: string; group: string } | undefined;
function chooseMatchAction(id: string): void {
  if (id.startsWith(ACTION_MENU)) {
    const observation = tableObservation();
    const prompt = observation && turnActionPrompt(observation);
    if (prompt?.actionPhase && prompt.actions.some(action => action.id === id)) {
      const group = id.slice(ACTION_MENU.length);
      const previous = actionMenu?.group;
      const trigger = document.activeElement instanceof HTMLElement ? document.activeElement.dataset : undefined;
      const restoreFocus = trigger?.actionId === id || trigger?.liveAction === "legal:" + id;
      actionMenu = {session, key:prompt.key, group};
      void refresh().then(() => {
        if (!restoreFocus || a11y.inert || inspectFace || actionMenu?.key !== prompt.key) return;
        const next = CSS.escape(ACTION_MENU + (group ? "" : previous ?? ""));
        a11y.querySelector<HTMLButtonElement>(`[data-action-id="${next}"],[data-live-action="legal:${next}"]`)?.focus({preventScroll:true});
      });
    }
    return;
  }
  if (id.startsWith(CONFLICT_DETAILS_PREFIX)) {
    const observation = tableObservation();
    if (!observation || !boardTargetChoice?.options.some(option => option.id === id)) return;
    const card = conflictDetailsCard(observation, id.slice(CONFLICT_DETAILS_PREFIX.length));
    if (card) void openInspector(matchCardFace(card, catalog));
    return;
  }
  if (id === TARGETS_BACK) {
    const source = boardTargetChoice?.source;
    boardTargetChoice = null;
    if (source) inspectMatchCard(source);
    else void refresh();
    return;
  }
  boardTargetChoice = null;
  void session?.chooseLegalAction(id);
}
function tableObservation(): ActionObservation | undefined {
  const projected = session?.choiceObservation() ?? undefined;
  const key = projected && JSON.stringify([projected.recipient, projected.pending?.decisionId ?? projected.version]);
  if (actionMenu && (session !== actionMenu.session || key !== actionMenu.key)) actionMenu = undefined;
  const observation = projected && actionMenu?.group ? {...projected, actionMenuGroup:actionMenu.group} : projected;
  if (!observation || !boardTargetChoice || !observation.pending?.decision) return observation;
  if (boardTargetChoice.version !== observation.version) { boardTargetChoice = null; return observation; }
  const back = {id: TARGETS_BACK, label: "Back to actions", explanation: "Return without committing"};
  const legalActions = boardTargetChoice.options.flatMap((option): SeatObservation["legalActions"] => {
    if (option.id.startsWith(CONFLICT_DETAILS_PREFIX)) {
      return [{ id: option.id, label: option.label, explanation: "Inspect without committing" }];
    }
    const action = observation.legalActions.find(entry => entry.id === option.id);
    return action ? [{ ...action, label: option.label }] : [];
  });
  return { ...observation, legalActions: [...legalActions, back],
    pending: { ...observation.pending, decisionId: `targets:${observation.pending.decisionId}:${boardTargetChoice.options[0]?.id}`, publicPrompt: boardTargetChoice.prompt,
      decision: { ...observation.pending.decision, kind: "target", prompt: boardTargetChoice.prompt, options: [...boardTargetChoice.options, back] } } };
}

function inspectMatchCard(viewRef: string): void {
  const observation = tableObservation();
  const questionSource = observation?.pending?.youAreChooser ? observation.pending.decision?.sourceCard : undefined;
  const card = observation && (conflictInspectionCard(observation, viewRef) ?? (questionSource?.viewRef === viewRef ? questionSource : undefined));
  if (!observation || !card || card.hidden) return;
  const invoke = (action: SeatObservation["legalActions"][number]) => {
    const current = session?.choiceObservation();
    closeInspector(false);
    boardTargetChoice = null;
    if (current?.version === observation.version && current.legalActions.some(entry => entry.id === action.id))
      void session?.chooseLegalAction(action.id);
    else void refresh();
  };
  const face = matchCardFace(card, catalog, observation.factions.find(seat => seat.seatId === card.controllerSeat)?.race ?? null);
  const actions = groupedCardActions(observation, viewRef).map(group => ({ label: group.label, invoke: () => {
    const current = session?.choiceObservation();
    if (current?.version !== observation.version) { closeInspector(); return; }
    const participation = conflictParticipationChoices(observation, viewRef, group.actions);
    const teachingAttack = session?.tutorial?.waitingForAction && session.tutorial.cardRef === viewRef &&
      group.actions[0]?.id.startsWith(`attack:${viewRef}:`);
    if (!participation.length && !teachingAttack && group.actions.length === 1) { invoke(group.actions[0]!); return; }
    const options = participation.length ? participation : cardActionTargets(observation, viewRef, group.actions);
    if (options.length) {
      closeInspector(false);
      boardTargetChoice = {version: observation.version, seat: observation.recipient, decisionId: observation.pending?.decisionId, source: viewRef, options, prompt: `${group.label}: choose a target.`};
      void refresh(); return;
    }
    // Keep original labels here: attack variants and prices must remain distinguishable.
    void openInspector(face, [
      {label: "Back to actions", invoke: () => inspectMatchCard(viewRef)},
      ...group.actions.map(action => ({label: action.label, invoke: () => invoke(action)})),
    ]);
  } }));
  if (!actions.length && liveTable?.getActions().some(action => action.id === `select:${viewRef}`)) actions.unshift({ label: "Choose a legal destination on the board", invoke: () => {
    closeInspector(false); liveTable?.perform(`select:${viewRef}`);
  } });
  actions.unshift(...cardAttachments(observation.cards, viewRef).map(link => ({
    label: link.label, invoke: () => inspectMatchCard(link.card.viewRef),
  })));
  void openInspector(face, actions);
}

function interactMatchCard(viewRef: string): void {
  const observation = tableObservation();
  const target = observation && cardTargetOption(observation, viewRef);
  if (target) { boardTargetChoice = null; void session?.chooseLegalAction(target); }
  else inspectMatchCard(viewRef);
}

function handleLobbyConfiguration(id:string):boolean {
 if(id==='human-deck'){
  const l=session?.lobby,own=l?.seats.find(s=>s.seatId===l.you);if(!l||!own)return true;
  void changeLobbyDeck(own.seatId);return true;
 }
 if(id.startsWith("profile:")||id.startsWith("deck:")){
  const l=session?.lobby,seat=l?.seats.find(s=>s.seatId===id.split(":")[1]);if(!l||!seat)return true;
  if(id.startsWith("profile:")){const choices=l.computerPlayers??[],next=choices[(choices.findIndex(p=>p.id===seat.computerPlayerId)+1)%choices.length];if(next)session?.configureLobby({updateComputerSeat:seat.seatId,computerPlayerId:next.id});}
  else void changeLobbyDeck(seat.seatId);
  return true;
 }
 if(id==="start"){session?.startLobby();return true;}
 if(id.startsWith("capacity:")){session?.configureLobby({capacity:Number(id.slice(9))});return true;}
 if(id==="mode:free"){session?.configureLobby({raceTeams:null});return true;}
 if(id.startsWith("race:")){const [,power,lead]=id.split(":");session?.configureLobby({raceTeams:{power:Number(power),lead:Number(lead)}});return true;}
 if(id==="fill"){session?.configureLobby({fillComputers:true});return true;}
 if(id==="add-computer"){void addLobbyComputer();return true;}
 if(id.startsWith("invite:")){void sendInvite(id.slice(7));return true;}
 if(id.startsWith("computer:")){session?.configureLobby({addComputerRace:id.slice(9)});return true;}
 if(id.startsWith("remove:")){session?.configureLobby({removeComputerSeat:id.slice(7)});return true;}
 return false;
}
function performLiveAction(id: string): void {
  if (id === "graphics") changeGraphics();
  else if (id === "leave") leaveMatch();
  else if (id === "cancel-target") chooseMatchAction(TARGETS_BACK);
  else if (id.startsWith("legal:")) chooseMatchAction(id.slice(6));
  else if (id.startsWith("inspect:")) inspectMatchCard(id.slice(8));
  else if (id.startsWith("lab:")) session?.setLabSeat(id.slice(4));
  else if (id.startsWith("opponent:")) { rememberOpponent(id.slice(9)); followActive=false;void refresh(); }
}

function syncLiveA11y(): void {
  if (!liveTable || inspectFace || mode !== "table") return;
  tutorialPanel.rememberFocus();
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.liveAction : undefined;
  a11y.replaceChildren();
  const status = document.createElement("div"); status.textContent = liveTable.getStatusText(); a11y.append(status);
  const choice = tableObservation();
  for (const action of liveTable.getActions()) {
    const button = document.createElement("button");
    button.textContent = action.label; button.disabled = action.disabled; button.dataset.liveAction = action.id;
    if (choice?.pending?.decision?.borderRaidTargets && action.id.startsWith("legal:local:selection:toggle:"))
      button.setAttribute("aria-pressed", String(choiceIsSelected(choice, action.id.slice("legal:".length))));
    button.addEventListener("click", () => liveTable?.perform(action.id));
    button.addEventListener("focus", () => liveTable?.focusAction(action.id));
    a11y.append(button);
    if (focused === action.id) button.focus({ preventScroll: true });
  }
  tutorialPanel.syncAccessibility(a11y);
}
let socialPaintQueued = false;
let pendingChatReturnLabel: string | undefined;

const tableChat = new TableChat({
  send: (channel, text) => session?.sendChat(channel, text) ?? null,
  joinCall: () => { session?.joinCall(); paintSocial(); },
  leaveCall: () => { session?.leaveCall(); paintSocial(); },
  toggleMic: () => { session?.toggleMicMute(); paintSocial(); },
  toggleSound: () => { session?.toggleSoundMute(); paintSocial(); },
  // The seat details step aside for an open chat, as they did when chat opened from the bar.
  changed: () => { if (tableChat.isOpen) multiplayerHud.collapse(); paintSocial(); },
  returnToDecision: () => {
    const first = a11y.querySelector<HTMLButtonElement>('[data-live-action="turn-prompt:show"], [data-action-id="turn-prompt:show"]')
      ?? a11y.querySelector<HTMLButtonElement>('[data-live-action^="legal:"]:not(:disabled), [data-decision-option]:not(:disabled)');
    if (!first) return;
    // Give the decision context keyboard focus without previewing or choosing a card.
    const heading = document.createElement("h2");
    const observation = tableObservation();
    const prompt = observation && turnActionPrompt(observation);
    heading.textContent = prompt?.sponsorSheet ?? prompt?.label ?? "Your decision";
    heading.tabIndex = -1;
    first.before(heading);
    heading.addEventListener("blur", () => heading.remove(), {once:true});
    heading.focus({preventScroll:true});
  },
});
tableChat.setTheme(tableThemeSpec(tableTheme));

/** Chat and call state for this seat, or null where there is nobody to talk to. */
function socialView(): TableChatView | null {
  const current = session, lobby = current?.lobby, observation = current?.observation;
  if (mode !== "table" || !current || !lobby?.matchId || !observation || !current.socialEnabled()) return null;
  return {
    matchId: lobby.matchId, you: observation.recipient,
    returnLabel: pendingChatReturnLabel,
    players: lobby.seats.map(seat => ({ seatId: seat.seatId, displayName: seat.displayName, human: seat.controller === "human" })),
    partner: partnerOf(observation),
    messages: current.chatMessages,
    call: {
      joined: current.inCall(), micMuted: current.isMicMuted(), micBlocked: current.micBlocked(), soundMuted: current.isSoundMuted(),
      seats: current.callSeats, speaking: current.speakingSeats, muted: current.mutedSeats,
    },
  };
}

/** Repaint the chat panel and the bar's chat and call buttons without rebuilding the table. */
function paintSocial(redrawBar = true): void {
  const view = socialView();
  tableChat.update(view, matchHeaderHeight(window.innerWidth));
  const sheet = Boolean(view && tableChat.isOpen && !inspectFace && usesChatSheet(window.visualViewport?.width ?? window.innerWidth));
  const sideChat = Boolean(view && tableChat.isOpen && !inspectFace && !sheet);
  const sheetChanged = canvas.inert !== sheet;
  canvas.inert = sheet; previewCanvas.inert = sheet; a11y.inert = sheet;
  liveTable?.setChatSheetOpen(sheet,sideChat); table?.setChatSheetOpen(sheet,sideChat);
  if (sheetChanged && !sheet) syncLiveA11y();
  multiplayerHud.setSocial(view ? {
    chatOpen: tableChat.isOpen, inCall: view.call.joined, micMuted: view.call.micMuted, micBlocked: view.call.micBlocked,
    callSeats: view.call.seats, speakingSeats: view.call.speaking, mutedSeats: view.call.muted, focus: tableChat.barFocus,
    onCall: () => { if (session?.inCall()) session.toggleMicMute(); else session?.joinCall(); paintSocial(); },
  } : null, redrawBar);
}

const catalogScreen = new CatalogScreen(app, a11y, catalog, abilityRanges, {
  onLeave: () => void setMode("home"),
  onRender: () => app.render(),
}, account.role === "admin");
catalogScreen.attachOverlay(app.stage);
const labScreen = new MechanicLabScreen(app, a11y, catalog, {
  onLeave: () => void setMode("home"),
  onStart: (request) => void startLab(request),
  onRender: () => paint(),
});

function paint(): void {
  syncTutorialHighlight();
  syncTutorialPanel();
  app.render();
}

function currentTutorial() {
  const lesson = mode === "table" ? session?.tutorial : undefined;
  if (!lesson?.waitingForAction || !boardTargetChoice || boardTargetChoice.source !== lesson.cardRef) return lesson;
  const attack = boardTargetChoice.options.find(option => option.id.startsWith("attack:"));
  if (attack) return { ...lesson, area: "opponent" as const, cardRef: undefined, title: "Choose the attack target",
    body: "Sinclair will attack the character you select.",
    instruction: "Select Narn Aide.", action: "Choose the target" };
  return { ...lesson, area: "conflicts" as const, cardRef: undefined, title: "Choose the conflict",
    body: "Your character will support the conflict you select.",
    instruction: "Select Affirmation of Power to confirm your support.", action: "Choose the conflict" };
}

function syncTutorialPanel(): void {
  tutorialPanel.show(currentTutorial(), session?.tutorialBusy, !inspectFace);
  tutorialPanel.syncAccessibility(a11y);
}

function syncTutorialHighlight(): void {
  const lesson = !inspectFace ? currentTutorial() : undefined;
  const area = lesson?.area, choice = lesson && !lesson.cardRef ? boardTargetChoice?.options.find(option => option.targetRefs?.length) : undefined;
  const ref = lesson?.cardRef ?? choice?.targetRefs?.[0];
  liveTable?.prepareTutorialArea(area);
  if (!area && !ref) { tutorialHighlight.show([]); return; }
  const bounds = (liveTable ? previewCanvas : canvas).getBoundingClientRect();
  const scaleX = liveTable ? 1 : bounds.width / app.screen.width;
  const scaleY = liveTable ? 1 : bounds.height / app.screen.height;
  const cardRect = ref && (liveTable ? liveTable.getTutorialCardRect(ref) : table?.hits.find(hit => hit.id === `card:${ref}`));
  const headerTarget = area && !cardRect && multiplayerHud.tutorialTarget(area, Boolean(liveTable));
  if (headerTarget) { tutorialHighlight.show([headerTarget], true); return; }
  const targets: TutorialTarget[] = cardRect ? [{ ...cardRect, label: choice ? choice.id.startsWith("attack:") ? "Attack target" : "Choose this conflict" : lesson?.waitingForAction ? "Use this card" : "Inspect this card" }]
    : area ? areaTargets(area, liveTable?.getTutorialAreaRects(area) ?? table?.getTutorialAreaRects(area, app.screen.width) ?? []) : [];
  tutorialHighlight.show(targets.map(rect => ({...rect,x:bounds.left+rect.x*scaleX,y:bounds.top+rect.y*scaleY,w:rect.w*scaleX,h:rect.h*scaleY,
    corners:rect.corners?.map(point => ({x:bounds.left+point.x*scaleX,y:bounds.top+point.y*scaleY}))})), false, bounds.top);
}

/** Cards are outlined one by one; only the opponent's whole side is a single region. */
function areaTargets(area: string, rects: TutorialTarget[]) {
  return area === "opponent" ? unionTargets(rects) : rects;
}

// The top bar draws above the guide; never place the guide underneath it.
const tutorialHeader = (top: number) => ({ x: 0, y: 0, w: window.innerWidth, h: top });

function tutorialObstacles(): import("./tutorial-panel-layout").TutorialObstacles {
  if (liveTable) {
    const bounds = previewCanvas.getBoundingClientRect();
    return { cards: [...liveTable.getCardScreenRects().map(rect => ({ ...rect, x: rect.x + bounds.left, y: rect.y + bounds.top })), ...tutorialHighlight.getRects()],
      controls: liveTable.getControlScreenRects().map(rect => ({ ...rect, x: rect.x + bounds.left, y: rect.y + bounds.top })),
      reserved: [tutorialHeader(bounds.top), ...(bounds.width < 900 ? liveTable.getControlScreenRects().map(rect => ({ ...rect, x: rect.x + bounds.left, y: rect.y + bounds.top })) : [])] };
  }
  if (table) {
    const bounds = canvas.getBoundingClientRect();
    const transform = (rect: { x: number; y: number; w: number; h: number }) => ({
      x: bounds.left + rect.x * bounds.width / app.screen.width, y: bounds.top + rect.y * bounds.height / app.screen.height,
      w: rect.w * bounds.width / app.screen.width, h: rect.h * bounds.height / app.screen.height,
    });
    return { cards: [...table.getCardRects().map(transform), ...tutorialHighlight.getRects()], controls: table.hits.filter(hit => hit.kind === "action" || hit.kind === "menu").map(transform), reserved: [tutorialHeader(bounds.top), ...table.getResourceRects().map(transform)] };
  }
  return { cards: [] };
}

function clearInspectorBridge(): void {
  bridgeField?.remove();
  bridgeField = null;
}

/** Cards a deck dialog handed to the inspector, and how to give the dialog back. */
let dialogInspection: { cards: readonly OwnerCardFace[]; last: OwnerCardFace; done: (last: OwnerCardFace) => void } | null = null;
function closeInspector(refreshTable = true, replacing = false): void {
  const dialog = replacing ? null : dialogInspection;
  if (dialog) dialogInspection = null;
  inspectorToken += 1;
  inspector?.dispose();
  inspector = null;
  inspectFace = null;
  subtitles.setObscured(false);
  resultOverlay.setObscured(false);
  tableChat.setObscured(false);
  multiplayerHud.setNoticeObscured(false);
  clearInspectorBridge();
  overlay.removeChildren();
  if (mode === "table" && liveTable) { setPreviewVisible(true); syncLiveA11y(); }
  paint();
  if (refreshTable && (mode === "table" || mode === "practice" || mode === "replay")) void refresh();
  if (dialog) { dialog.done(dialog.last); void refresh(); }
}

/** Inspects a card from a deck dialog; resolves with the last card shown once the player closes the inspector. */
function inspectFromDialog(face: OwnerCardFace, cards: readonly OwnerCardFace[]): Promise<OwnerCardFace> {
  return new Promise(resolve => {
    dialogInspection = { cards, last: face, done: resolve };
    void openInspector(face).catch(() => closeInspector(false));
  });
}

/** Previous/next through the practice deck browser or the deck dialog that opened the inspector. */
function inspectorNavigation(card: OwnerCardFace) {
  if (mode === "practice") { const navigation = practiceSetup.inspectorNavigation(card); if (navigation) return navigation; }
  const cards = dialogInspection?.cards ?? [], index = cards.indexOf(card);
  if (index < 0 || cards.length < 2) return undefined;
  const move = (direction: number) => {
    const next = cards[(index + direction + cards.length) % cards.length]!;
    if (dialogInspection) dialogInspection.last = next;
    void openInspector(next);
  };
  return { label: `${index + 1} / ${cards.length}`, previous: () => move(-1), next: () => move(1) };
}

let inspectorActions: Array<{ label: string; invoke: () => void }> = [];
async function openInspector(card: OwnerCardFace, actions: typeof inspectorActions = []): Promise<void> {
  const focusedNavigation = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.inspectorNavigation : undefined;
  closeInspector(false, true);
  if (mode === "replay") { replayScreen.pause(); setPreviewVisible(false); }
  if (liveTable) setPreviewVisible(false);
  inspectFace = card;
  subtitles.setObscured(true);
  resultOverlay.setObscured(true);
  tableChat.setObscured(true);
  multiplayerHud.setNoticeObscured(true);
  inspectorActions = actions;
  const navigation = inspectorNavigation(card);
  const token = ++inspectorToken;
  const handle = await buildCardInspector(
    card,
    app.screen.width,
    app.screen.height,
    () => closeInspector(),
    () => paint(),
    { actions, navigation },
  );
  if (token !== inspectorToken) {
    handle.dispose();
    return;
  }
  inspector = handle;
  overlay.addChild(handle.root);
  bridgeField = document.createElement("textarea");
  bridgeField.readOnly = true;
  bridgeField.value = handle.plainText;
  bridgeField.setAttribute("aria-label", `Card text for ${card.name}`);
  bridgeField.style.position = "absolute";
  bridgeField.style.opacity = "0";
  bridgeField.style.pointerEvents = "none";
  bridgeField.style.width = "1px";
  bridgeField.style.height = "1px";
  document.body.appendChild(bridgeField);
  a11y.replaceChildren();
  const closeBtn = document.createElement("button");
  closeBtn.textContent = `Close inspector for ${card.name}`;
  closeBtn.addEventListener("click", () => closeInspector());
  a11y.append(closeBtn, bridgeField);
  if (navigation) {
    for (const [label, invoke] of [["Previous card", navigation.previous], ["Next card", navigation.next]] as const) {
      const button = document.createElement("button"); button.textContent = label;
      button.dataset.inspectorNavigation = label;
      button.addEventListener("click", invoke); a11y.append(button);
      if (focusedNavigation === label) button.focus({ preventScroll: true });
    }
  }
  for (const [index, action] of actions.entries()) {
    const button = document.createElement("button"); button.textContent = action.label;
    button.addEventListener("focus", () => handle.focusAction?.(index));
    button.addEventListener("click", action.invoke); a11y.append(button);
  }
  paint();
}

function disposeSession(): void {
  chooseDeckOnJoin = false;
  musicCue.stop();
  gameMenuAbort?.abort();
  rulebookAbort?.abort();
  monitoredUI.update(undefined);
  resultOverlay.show(null);
  disposeLiveTable();
  graphicsFallback = false; opponentSeat = undefined;
  session?.dispose();
  session = null;
  table?.dispose();
  table = null;
  paintSocial();
}

function queueSocialPaint(): void {
  if (socialPaintQueued || mode !== "table") return;
  socialPaintQueued = true;
  requestAnimationFrame(() => {
    socialPaintQueued = false;
    paintSocial();
  });
}

let rulebookAbort: AbortController | null = null;
function showRulebook(): void {
  if (rulebookAbort) return;
  const open = rulebookAbort = new AbortController();
  void openRulebook(a11y, open.signal).catch(error => {
    console.error("The rulebook could not be opened.", error);
    statusMessage = "The rulebook could not be opened. Try again.";
    void refresh();
  }).finally(() => { rulebookAbort = null; });
}

let gameMenuAbort: AbortController | null = null;
/** The settings were opened from a running game: Back returns to its table, and the game goes on meanwhile. */
let settingsFromMatch = false;
function leaveSettings(): void { home.page = 0; void setMode(settingsFromMatch && session?.observation ? "table" : "home"); }
function leaveMatch(): void {
  liveMatchView.clear();
  if (gameMenuAbort) return;
  if (session?.observation && session.observation.status !== "finished") {
    const current = session;
    const menu = new AbortController();
    gameMenuAbort = menu;
    void gameMenu(a11y, current.canFinishGame(), menu.signal, musicEnabled, matchMusic.score).then(choice => {
      gameMenuAbort = null;
      if (session !== current) return;
      if (choice === "music") toggleMatchMusic();
      if (choice === "score") matchMusic.nextScore();
      if (choice === "settings") { settingsFromMatch = true; home.page = 0; void setMode("settings"); }
      if (choice === "rulebook") showRulebook();
      if (choice === "concede") current.finishGame();
      else if (choice === "leave") leaveSavedMatch();
    });
    return;
  }
  leaveSavedMatch();
}

function leaveSavedMatch(message?: string): void {
  // Leaving disconnects the browser; the server keeps the seat and match.
  // Keep its credentials so the home screen can offer reconnect.
  disposeSession();
  if (inspectFace) closeInspector(false);
  statusMessage = message ?? (sessionStorage.getItem("b5.session.matchId")
    ? "Table left. Use Reconnect to match to return." : "");
  void setMode("home");
}

function ensureTable(): TableScreen {
  if (table) return table;
  table = new TableScreen({
    matchHeaderVisible: true,
    onViewChange: () => void refresh(),
    onLeave: () => leaveMatch(),
    onAction: (actionId) => {
      chooseMatchAction(actionId);
    },
    onInspect: interactMatchCard,
    onInspectSource: inspectMatchCard,
    onRender: () => paint(),
    onGraphics: () => changeGraphics(),
    onLabSeat: (seatId) => {
      session?.setLabSeat(seatId);
    },
  });
  return table;
}

function setPreviewVisible(active: boolean): void {
  previewCanvas.classList.toggle("active", active);
  canvas.classList.toggle("preview-hidden", active);
  previewCanvas.setAttribute("aria-hidden", active ? "false" : "true");
}

function clearPreviewGate(): void {
  if (!previewGateRoot) return;
  previewGateRoot.destroy({ children: true });
  previewGateRoot = null;
  previewGateHits = [];
}

function showPreviewGate(message: string, showRetry: boolean): void {
  previewGateMessage = message;
  previewGateRetry = showRetry;
  clearPreviewGate();
  stage.removeChildren();
  const gate = renderPreviewGate(app.screen.width, app.screen.height, message, showRetry);
  previewGateRoot = gate.root;
  previewGateHits = gate.hits;
  stage.addChild(gate.root);
  a11y.replaceChildren();
  if (showRetry) {
    const retry = document.createElement("button");
    retry.textContent = "Retry";
    retry.addEventListener("click", () => void openPreview());
    a11y.append(retry);
  }
  const back = document.createElement("button");
  back.textContent = "Back";
  back.addEventListener("click", () => void closePreview());
  a11y.append(back);
  paint();
}

function focusPreviewMenu(): void {
  const button = [...a11y.querySelectorAll("button")].find((entry) => entry.textContent === "3D Table Preview");
  if (button instanceof HTMLButtonElement) button.focus();
}

function syncPreviewA11y(): void {
  if (!preview || mode !== "preview") return;
  const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset.previewAction : undefined;
  a11y.replaceChildren();
  const status = document.createElement("div");
  status.textContent = preview.getStatusText();
  a11y.append(status);
  for (const action of preview.getActions()) {
    const button = document.createElement("button");
    button.dataset.previewAction = action.id;
    button.textContent = action.label;
    button.disabled = action.disabled;
    button.addEventListener("click", () => preview?.perform(action.id));
    button.addEventListener("focus", () => preview?.focusAction(action.id));
    a11y.append(button);
    if (focused === action.id) button.focus({ preventScroll: true });
  }
}

async function closePreview(): Promise<void> {
  await setMode("home");
  focusPreviewMenu();
}

async function openPreview(): Promise<void> {
  const token = ++previewToken;
  preview?.dispose();
  preview = null;
  mode = "preview";
  setPreviewVisible(false);
  showPreviewGate("Loading...", false);
  try {
    const { createTablePreview } = await import("./table-preview/table-preview-screen");
    if (token !== previewToken) return;
    const screen = await createTablePreview(previewCanvas, catalog, {
      showCommandMenu: commandMenuAllowed(account.role, commandMenu),
      onExit: () => {
        void closePreview();
      },
      onAccessibility: () => syncPreviewA11y(),
      onContextLost: () => {
        if (token !== previewToken) return;
        preview?.dispose();
        preview = null;
        setPreviewVisible(false);
        showPreviewGate("The 3D preview lost its graphics context. Retry or go back.", true);
      },
    });
    if (token !== previewToken) {
      screen.dispose();
      return;
    }
    preview = screen;
    setPreviewVisible(true);
    screen.activate();
    syncPreviewA11y();
  } catch (error) {
    if (token !== previewToken) return;
    preview?.dispose();
    preview = null;
    setPreviewVisible(false);
    const message = error instanceof Error ? error.message : "The 3D preview could not start.";
    showPreviewGate(`${message} Retry or go back.`, true);
  }
}

async function refresh(): Promise<void> {
  // Voice is the table call in the player bar; the deals dock carries deals only.
  monitoredUI.update(mode==="table"?session?.observation??undefined:undefined,undefined,session?.lobby?.matchId??undefined);
  if(String(mode)!=="table"){multiplayerHud.hide();paintSocial(false);}
  tutorialPanel.rememberFocus();
  if (mode === "preview" && preview) return;
  if (inspectFace) {
    paint();
    return;
  }
  if (mode === "preview") {
    showPreviewGate(previewGateMessage || "Loading...", previewGateRetry);
    return;
  }
  stage.removeChildren();
  const width = app.screen.width;
  const height = app.screen.height;

  if (mode === "replay") {
    catalogScreen.deactivate(); labScreen.deactivate();
  if (String(mode)!=="table") multiplayerHud.hide();
    stage.addChild(replayScreen.root);
    await replayScreen.show(width, height); return;
  }

  if (mode === "home" || mode === "settings") {
    catalogScreen.deactivate();
    const canReconnect = Boolean(sessionStorage.getItem("b5.session.token") && sessionStorage.getItem("b5.session.matchId"));
    const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement.dataset.homeAction : undefined;
    home.show(width, height, statusMessage, canReconnect, graphicsLabel(graphics), account.role, mode === "settings", commandMenu, musicEnabled, tutorialMenu && mode === "home" ? TUTORIAL_PARTS : undefined, tableTheme, getCardStyle(),
      panelPlacesLabel(tableTheme, loadPanelPlaces(tableTheme)), hasNewsStrip(tableTheme) ? loadPanelPlaces(tableTheme).news : undefined, lookSection, cardSizeLabel(getCardSize()), matchMusic.score, musicPreview === null ? "Off" : MUSIC_LEVEL_NAMES[musicPreview], presence, followSetting);
    stage.addChild(home.root);
    syncLook(width, height);
    a11y.replaceChildren();
    for (const hit of home.hits) {
      const button = document.createElement("button"); button.textContent = hit.label ?? "";
      button.dataset.homeAction = hit.id;
      if (hit.id === "menu:music") button.setAttribute("aria-pressed", String(musicEnabled));
      button.addEventListener("focus", () => { home.focus(hit.id); paint(); });
      button.addEventListener("blur", () => { home.focus(); paint(); });
      button.addEventListener("click", () => performHome(hit.id.replace("menu:", "")));
      a11y.append(button);
      if (focused === hit.id) button.focus({ preventScroll: true });
    }
    if (mode === "home" && !tutorialMenu) {
      const players = document.createElement("p");
      players.textContent = `Players online: ${presence.users.map(activityLabel).join("; ") || "no one else"}.`;
      a11y.append(players);
    }
    paint();
    return;
  }

  if (mode === "practice") {
    const focused = practiceSetup.focusedAction() || (document.activeElement instanceof HTMLElement ? document.activeElement.dataset.practiceAction : undefined);
    practiceSetup.show(width, height, statusMessage, catalog);
    stage.addChild(practiceSetup.root);
    a11y.replaceChildren();
    const description = document.createElement("div"); description.textContent = practiceSetup.selectionDescription(); a11y.append(description);
    for (const action of practiceSetup.getActions()) {
      const button = document.createElement("button"); button.textContent = action.label; button.disabled = action.disabled;
      button.dataset.practiceAction = action.id;
      button.setAttribute("aria-label", action.id.startsWith("player:") ? `Your deck: ${action.label}` : action.id.startsWith("computer:") ? `Computer deck: ${action.label}` : action.label);
      button.addEventListener("click", () => practiceSetup.perform(action.id));
      button.addEventListener("focus", () => { if (focused !== action.id) practiceSetup.focus(action.id); });
      a11y.append(button);
      if (focused === action.id) button.focus({ preventScroll: true });
    }
    paint(); return;
  }

  if (mode === "catalog") {
    labScreen.deactivate();
  if (String(mode)!=="table") multiplayerHud.hide();
    catalogScreen.activate();
    stage.addChild(catalogScreen.root);
    await catalogScreen.show();
    return;
  }

  if (mode === "lab") {
    catalogScreen.deactivate();
    labScreen.activate();
    stage.addChild(labScreen.root);
    await labScreen.show(width, height, statusMessage);
    return;
  }

  catalogScreen.deactivate();
  labScreen.deactivate();
  if (String(mode)!=="table") multiplayerHud.hide();

  if (mode === "lobby") {
    lobby.show(width, height, session?.lobby ?? null, session?.observation ?? null, statusMessage, invitable(presence));
    stage.addChild(lobby.root);
    a11y.replaceChildren();
    const description = document.createElement("p"); description.textContent = lobby.getStatusText(); a11y.append(description);
    for (const action of lobby.getActions()) {
      const button = document.createElement("button"); button.textContent = action.label; button.disabled=action.disabled;
      if(action.id.startsWith("capacity:"))button.setAttribute("aria-pressed",String(action.selected));
      button.addEventListener("focus",()=>{if(lobby.revealAction(action.id))paint();});
      button.addEventListener("click", () => {
        if (handleLobbyConfiguration(action.id)) return;
        if (action.id === "ready") void session?.prepareSeat();
        else if (action.id === "opening") void session?.selectOpeningFromHand();
        else leaveMatch();
      });
      a11y.append(button);
    }
    paint();
    return;
  }

  if (mode === "table" && session?.observation) {
    const choiceObservation = tableObservation()!;
    const matchId=session.lobby?.matchId??null;
    if(matchId!==opponentMatchId){opponentMatchId=matchId;opponentSeat=matchId?localStorage.getItem(`b5.opponent:${matchId}`)??undefined:undefined;}
    const shownOpponent=opponentSeat;
    let followed=false;
    if(followActive && !inspectFace && !boardTargetChoice && !choiceObservation.pending?.youAreChooser) {
      const actor=displayedActor ?? choiceObservation.activeSeat;
      if(actor && actor!==choiceObservation.recipient && choiceObservation.factions.some(s=>s.seatId===actor)) {opponentSeat=actor;followed=true;}
    }
    opponentSeat=choiceObservation.factions.find(s=>s.seatId===opponentSeat && s.seatId!==choiceObservation.recipient)?.seatId ?? choiceObservation.factions.find(s=>s.seatId!==choiceObservation.recipient)?.seatId;
    const pending = choiceObservation.pending?.youAreChooser && choiceObservation.pending.decision;
    pendingChatReturnLabel = pending && !choiceSubmission(choiceObservation)
      ? pending.kind === "sponsor-pick" ? "Return to sponsor choice" : pending.kind === "action" ? "Return to your action" : "Return to decision"
      : undefined;
    paintSocial(false);
    multiplayerHud.show(choiceObservation, opponentSeat, followActive, Boolean(inspectFace || boardTargetChoice || choiceObservation.pending?.youAreChooser));
    if (graphics !== "2d" && !graphicsFallback) {
      const view = liveMatchView(choiceObservation, catalog, statusMessage, graphics,
      session.lobby?.lab ? { note: session.lobby.labNote ?? "Mechanic lab", seats: session.lobby.seats.map(seat => ({ seatId: seat.seatId, label: seat.displayName })), activeSeatId: choiceObservation.recipient } : null,
      opponentSeat, performLiveAction, inspectMatchCard);
      // Keep the card the tutorial points at visible; the prompt stays one click away.
      if (view.turnPrompt && session.tutorial?.waitingForAction && session.tutorial.cardRef) view.turnPrompt = { ...view.turnPrompt, startCollapsed: true };
      // Only a switch made by following gets the handoff; one the player picked themself is instant.
      const arriving=followed && shownOpponent && opponentSeat!==shownOpponent ? choiceObservation.factions.find(s=>s.seatId===opponentSeat) : undefined;
      if(arriving && shownOpponent) view.handoff={direction:handoffDirection(choiceObservation.factions.map(s=>s.seatId),shownOpponent,arriving.seatId),name:arriving.displayName,race:arriving.race};
      view.matchHeaderVisible = true;
      view.showCommandMenu = commandMenuAllowed(account.role, commandMenu);
      if (boardTargetChoice && app.screen.width < 900) view.actions.unshift({ id: "cancel-target", label: "Cancel target selection", disabled: false });
      const generation = liveGeneration;
      const update = ++liveRefresh;
      try {
        if (!liveTable) {
          showLiveLoading();
          if (liveLoading) return;
          liveLoading = true;
          liveAbort = new AbortController();
          const signal = liveAbort.signal;
          const { TablePreviewScreen } = await import("./table-preview/table-preview-screen");
          if (generation !== liveGeneration) return;
          const screen = await TablePreviewScreen.createLive(previewCanvas, {
            onExit: leaveMatch, onAccessibility: syncLiveA11y,
            onFrame: () => { if (mode === "table" && session?.tutorial && !inspectFace) { syncTutorialHighlight(); tutorialPanel.reposition(); } },
            onContextLost: () => { disposeLiveTable(); graphicsFallback = true; statusMessage = "3D graphics unavailable. Using lightweight 2D for this session."; void refresh(); },
          }, view, graphics, signal);
          if (generation !== liveGeneration || mode !== "table") { screen.dispose(); return; }
          liveTable = screen; liveLoading = false;
          screen.setChatSheetOpen(previewCanvas.inert, tableChat.isOpen && !previewCanvas.inert && !inspectFace);
          clearPreviewGate();
          table?.dispose(); table = null;
          setPreviewVisible(true); screen.activate();
          // A match update may have arrived while graphics loaded.
          if (update !== liveRefresh) { void refresh(); return; }
        } else await liveTable.updateLive(view);
        if (generation !== liveGeneration || update !== liveRefresh) return;
        const submission = choiceSubmission(choiceObservation);
        if (submission) paintChoiceSubmission(choiceObservation, submission.optionIds);
        setPreviewVisible(!inspectFace); syncLiveA11y(); paint();
      } catch {
        if (generation !== liveGeneration) return;
        disposeLiveTable(); graphicsFallback = true;
        statusMessage = "3D graphics unavailable. Using lightweight 2D for this session.";
        void refresh();
      }
      return;
    }
    const focusedAction = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.actionId : undefined;
    const screen = ensureTable();
    screen.setChatSheetOpen(canvas.inert, tableChat.isOpen && !canvas.inert && !inspectFace);
    stage.addChild(screen.root);
    await screen.show(width, height, choiceObservation, statusMessage, catalog, session.lobby?.lab ? {
      note: session.lobby.labNote || "Mechanic lab",
      seats: session.lobby.seats.map((seat) => ({ seatId: seat.seatId, label: seat.displayName })),
      activeSeatId: session.lobby.you ?? session.observation.recipient,
    } : null, Boolean(!boardTargetChoice && session.tutorial?.waitingForAction && session.tutorial.cardRef), opponentSeat);
    // Card art can finish loading after the player opens the inspector.
    if (inspectFace || mode !== "table" || screen !== table) return;
    a11y.replaceChildren();
    const resources = document.createElement("p");resources.textContent=playerResources(session.observation).map(resourceDescription).join("\n");a11y.append(resources);
    if (screen.isTurnPromptVisible()) {
      const prompt = turnActionPrompt(choiceObservation), source = prompt?.source;
      for (const item of prompt?.actions.filter(action => action.id.startsWith(ACTION_MENU)) ?? []) {
        const button = document.createElement("button"); button.dataset.actionId = item.id;
        button.textContent = [item.label,item.detail].filter(Boolean).join(". ");
        button.onclick = () => chooseMatchAction(item.id); a11y.append(button);
        if (focusedAction === item.id) button.focus();
      }
      if ((prompt?.borderRaid || prompt?.actionPhase) && prompt.question) {
        const summary = document.createElement("p"); summary.textContent = prompt.question; a11y.append(summary);
      }
      if (source) {
        const inspect = document.createElement("button"); inspect.textContent = `Inspect ${source.name}`;
        inspect.dataset.actionId = "turn-prompt:inspect";
        inspect.addEventListener("click", () => screen.inspectPromptSource()); a11y.append(inspect);
        if (focusedAction === inspect.dataset.actionId) inspect.focus();
      }
      const hide = document.createElement("button"); hide.textContent = "Hide decision prompt";
      hide.addEventListener("click", () => screen.hideTurnPrompt()); a11y.append(hide);
    } else if (turnActionPrompt(choiceObservation)) {
      const prompt = turnActionPrompt(choiceObservation);
      const show = document.createElement("button"); show.textContent = prompt?.sponsorSheet ? `${prompt.sponsorSheet}. List eligible sponsors` : prompt?.foldedQuestion ?? prompt?.label ?? "Decision pending";
      show.dataset.actionId = "turn-prompt:show";
      show.addEventListener("click", () => screen.showTurnPrompt()); a11y.append(show);
    }
    const leave = document.createElement("button");
    leave.textContent = "Game menu";
    leave.addEventListener("click", () => leaveMatch());
    a11y.append(leave);
    const graphicsButton = document.createElement("button"); graphicsButton.textContent = `Graphics: ${graphicsLabel(graphics)}`;
    graphicsButton.addEventListener("click", changeGraphics); a11y.append(graphicsButton);
    if (session.lobby?.lab) {
      for (const seat of session.lobby.seats) {
        const view = document.createElement("button");
        view.textContent = session.lobby.you === seat.seatId ? `Viewing ${seat.displayName}` : `View ${seat.displayName}`;
        view.addEventListener("click", () => session?.setLabSeat(seat.seatId));
        a11y.append(view);
      }
    }
    for (const control of screen.getHandControls()) {
      const button = document.createElement("button");button.textContent=control.label;button.dataset.actionId=control.id;
      button.addEventListener("click",()=>screen.changeHandPage(control.id));a11y.append(button);
      if(focusedAction===control.id)button.focus();
    }
    for (const control of screen.getConflictControls()) {
      const button = document.createElement("button");
      button.textContent = control.label; button.dataset.actionId = control.id;
      button.addEventListener("click", () => screen.changeConflictPage(control.id));
      a11y.append(button);
      if (focusedAction === control.id) button.focus();
    }
    for (const faction of choiceObservation.factions) {
      const pile = publicDiscardPile(choiceObservation, faction.seatId);
      const open = document.createElement("button");
      open.dataset.actionId = `discard-open:${faction.seatId}`;
      open.textContent = faction.seatId === choiceObservation.recipient ? `Examine your discard (${pile.count})` : `Examine ${faction.displayName}'s discard (${pile.count})`;
      open.addEventListener("click", () => screen.openDiscard(faction.seatId));
      a11y.append(open);
      if (focusedAction === open.dataset.actionId || focusedAction === `discard-close:${faction.seatId}` && screen.discardBrowserSeat() !== faction.seatId) open.focus();
      if (screen.discardBrowserSeat() === faction.seatId) {
        for (const card of pile.cards) {
          const inspect = document.createElement("button");
          inspect.dataset.actionId = `discard-inspect:${card.viewRef}`;
          inspect.textContent = `Inspect discarded ${card.name ?? "card"}`;
          inspect.addEventListener("click", () => inspectMatchCard(card.viewRef));
          a11y.append(inspect);
          if (focusedAction === inspect.dataset.actionId) inspect.focus();
        }
        const close = document.createElement("button");
        close.dataset.actionId = `discard-close:${faction.seatId}`;
        close.textContent = "Close discard pile";
        close.addEventListener("click", () => screen.closeDiscard());
        a11y.append(close);
        if (focusedAction === close.dataset.actionId) close.focus();
      }
    }
    const inspectionRefs = choiceObservation.pending?.youAreChooser ? choiceObservation.pending.decision?.inspectionCardRefs : undefined;
    for (const card of [...session.observation.cards.filter(card => !card.hidden && (inspectionRefs ? inspectionRefs.includes(card.viewRef) : card.zone === "hand" || card.zone === "deck")), ...(session.observation.pending?.decision?.kind === "hand-discard" ? session.observation.hand : [])]) {
      const inspect = document.createElement("button"); inspect.textContent = "Inspect " + card.name;
      inspect.addEventListener("click", () => inspectMatchCard(card.viewRef));
      a11y.append(inspect);
    }
    for (const action of choiceObservation.legalActions) {
      // Tutorial gameplay belongs on the highlighted card and its normal inspector.
      if (!boardTargetChoice && session.tutorial?.waitingForAction && session.tutorial.cardRef &&
        legalCardActions(choiceObservation, session.tutorial.cardRef).some(entry => entry.id === action.id)) continue;
      const button = document.createElement("button");
      button.dataset.actionId = action.id;
      button.dataset.decisionOption = "";
      button.textContent = action.label;
      if (action.id.startsWith("local:selection:toggle:")) {
        const selected = String(choiceIsSelected(choiceObservation, action.id));
        if (choiceObservation.pending?.decision?.kind === "sustain") {
          button.setAttribute("role", "checkbox");
          button.setAttribute("aria-checked", selected);
        } else button.setAttribute("aria-pressed", selected);
      }
      button.addEventListener("click", () => chooseMatchAction(action.id));
      a11y.append(button);
      if (focusedAction === action.id) button.focus();
    }
    paint();
  }
}

async function setMode(next: AppMode): Promise<void> {
  if (mode === "table" && next !== "table") musicCue.stop();
  if (mode === "replay" && next !== "replay") replayScreen.deactivate();
  if (next === "table") practiceSetup.busy = false;
  if (mode === "practice" && next !== "practice") practiceSetup.clearHover();
  if (mode === "table" && next !== "table") disposeLiveTable();
  if (mode === "catalog" && next !== "catalog") catalogScreen.deactivate();
  if (mode === "lab" && next !== "lab") labScreen.deactivate();
  if (String(mode)!=="table") multiplayerHud.hide();
  if (mode === "preview" && next !== "preview") {
    previewToken += 1;
    preview?.dispose();
    preview = null;
    clearPreviewGate();
    setPreviewVisible(false);
    const size = readViewportSize();
    app.renderer.resize(size.width, size.height);
  }
  mode = next;
  if (next !== "settings") { settingsFromMatch = false; lookSection = false; disposeLook(); musicPreview = null; syncMusic(); }
  if(next!=="table"){
    multiplayerHud.hide();
    const size=readViewportSize();app.renderer.resize(size.width,size.height);
  }
  if (next !== "table") subtitles.show(null);
  if (next !== "table") resultOverlay.show(null);
  await refresh();
}

/** Paint only local intent; retain the acknowledged card positions until authority advances. */
function paintChoiceSubmission(observation: SeatObservation, optionIds: readonly string[]): boolean {
  const submission = choiceSubmission(observation), authority = session?.observation;
  if (!submission || !authority || mode !== "table" || inspectFace) return false;
  const refs = new Set([...authority.cards, ...authority.hand].filter(card => {
    const option = cardTargetOption(authority, card.viewRef);
    return option !== null && option !== undefined && optionIds.includes(option);
  }).map(card => card.viewRef));
  boardTargetChoice = null;
  if (liveTable) liveTable.showChoiceSubmission(submission.prompt, refs);
  else if (table) table.showChoiceSubmission(submission.prompt, refs);
  else return false;
  const receipt = a11y.querySelector("[data-choice-submission]") ?? document.createElement("span");
  receipt.setAttribute("data-choice-submission", "");receipt.setAttribute("role", "status");receipt.setAttribute("aria-live", "polite");
  receipt.textContent = submission.prompt;if (!receipt.parentElement) a11y.prepend(receipt);
  if (session?.tutorial) syncTutorialPanel();
  return true;
}

function bindSessionListeners(): MatchSession {
  followActive = followSetting;
  return new MatchSession({
    onChoiceSubmitted: paintChoiceSubmission,
    onReconnectRequired: leaveSavedMatch,
    onReconnectUnavailable: () => {
      statusMessage = "Your previous match has finished. Start a new match.";
      disposeSession();
      void setMode("home");
    },
    onMoveCue: cue => {displayedActor=cue?.actorSeatId;subtitles.show(cue);},
    onStatus: (status) => {
      statusMessage = status;
      void refresh();
    },
    onError: (message) => {
      if (mode === "practice") practiceSetup.busy = false;
      statusMessage = message;monitoredUI.setError(message);
      void refresh();
    },
    onLobby: () => {
      if(session?.lobby?.status==="open" && (!session.observation || session.observation.status==="setup"))void setMode("lobby").then(()=>{
        const lobby=session?.lobby;
        if(!chooseDeckOnJoin||!lobby?.you)return;
        chooseDeckOnJoin=false;
        if(!lobby.matchId)void changeLobbyDeck(lobby.you);
      });
      void session?.advancePracticeSetup();
      void refresh();
    },
    onObservation: (observation) => {
      musicCue.update(observation);
      const choice = session?.choiceObservation(), submission = choice && choiceSubmission(choice);
      if (choice && submission && paintChoiceSubmission(choice, submission.optionIds)) return;
      if (boardTargetChoice && (boardTargetChoice.version !== observation.version || boardTargetChoice.seat !== observation.recipient ||
          boardTargetChoice.decisionId !== observation.pending?.decisionId)) boardTargetChoice = null;
      // Read-only inspection remains open while public updates arrive.
      resultOverlay.show(matchResult(observation));
      if (settingsFromMatch && mode === "settings" && observation.status !== "finished") return; // the table is rebuilt from the latest state on Back
      if (observation.status !== "setup") {
        void setMode("table");
        return;
      }
      void session?.advancePracticeSetup();
      void refresh();
    },
    onChatMessage: () => queueSocialPaint(),
    onChatHistory: () => { tableChat.historyLoaded(); queueSocialPaint(); },
    // A refused message is shown beside the message box, with the text put back.
    onChatError: (message, clientMsgId) => tableChat.rejected(message, clientMsgId),
    onVoiceSpeaking: () => queueSocialPaint(),
    onVoiceMute: () => queueSocialPaint(),
    onVoiceStatus: () => queueSocialPaint(),
  });
}

function performHome(action: string): void {
  if (!home.hits.some(hit => hit.id === `menu:${action}`)) return;
  if (action === "settings") { home.page = 0; void setMode("settings"); return; }
  if (action === "look" && mode === "settings") { home.page = 0; lookSection = true; void refresh(); return; }
  if (action === "back" && lookSection) { home.page = 0; lookSection = false; void refresh(); return; }
  if (action === "back" && mode === "settings") { leaveSettings(); return; }
  if (action === "back") { home.page = 0; tutorialMenu = false; void setMode("home"); return; }
  if (action === "tutorial") { home.page = 0; tutorialMenu = true; void refresh(); return; }
  if (action.startsWith("part")) { tutorialMenu = false; void startTutorial(Number(action.slice(4))); return; }
  if (action === "music" && mode === "settings") { toggleMatchMusic(); void refresh(); return; }
  if (action === "score" && mode === "settings") { matchMusic.nextScore(); void refresh(); return; }
  if (action === "listen" && mode === "settings") {
    musicPreview = musicPreview === null ? 0 : musicPreview === 2 ? null : musicPreview + 1 as MusicLevel;
    matchMusic.unlock(); syncMusic(); void refresh(); return;
  }
  if (action === "follow" && mode === "settings") {
    followSetting = !followSetting; followActive = followSetting;
    try { localStorage.setItem(FOLLOW_KEY, followSetting ? "on" : "off"); } catch { /* Keep it for this visit. */ }
    void refresh(); return;
  }
  if (action === "commands" && mode === "settings" && account.role === "admin") {
    commandMenu = !commandMenu; saveCommandMenu(commandMenu); void refresh(); return;
  }
  // The table reads both when it is built, so a table already on screen is rebuilt.
  if (action === "theme" && mode === "settings") {
    tableTheme = nextTableTheme(tableTheme); saveTableTheme(tableTheme); multiplayerHud.setTheme(tableThemeSpec(tableTheme)); tableChat.setTheme(tableThemeSpec(tableTheme));
    disposeLiveTable(); void refresh(); return;
  }
  if ((action === "panels" || action === "news") && mode === "settings") {
    const places = loadPanelPlaces(tableTheme);
    savePanelPlaces(tableTheme, action === "panels" ? { ...places, lists: places.lists === "left" ? "right" : "left" } : { ...places, news: places.news === "bottom" ? "top" : "bottom" });
    disposeLiveTable(); void refresh(); return;
  }
  if (action === "cards" && mode === "settings") { setCardStyle(nextCardStyle(getCardStyle())); disposeLiveTable(); void refresh(); return; }
  if (action === "size" && mode === "settings") { setCardSize(nextCardSize(getCardSize())); disposeLiveTable(); void refresh(); return; }
  if (action === "more") { home.page++; void refresh(); return; }
  if (action.startsWith("invite:")) { void startJoin(action.slice(7)); return; }
    if (action === "rulebook") showRulebook();
    if (action === "practice") void startPractice();
    if (action === "host") void startHost();
    if (action === "join") void startJoin();
    if (action === "reconnect") void startReconnect();
    if (action === "catalog") void setMode("catalog");
    if (action === "lab") void setMode("lab");
    if (action === "preview") void openPreview();
    if (action === "replay") void openReplays();
    if (action === "graphics") changeGraphics();
    if (action === "users") void manageAdministration(a11y, () => manageDecks(a11y, catalog)).then(() => refresh());
    if (action === "logout") void accountRequest("logout", {}).then(() => {
      disposeSession();
      for (const key of ["b5.session.token", "b5.session.matchId", "b5.session.displayName"]) sessionStorage.removeItem(key);
      location.reload();
    });
}

async function startLab(request: LabStartRequest): Promise<void> {
  disposeSession();
  statusMessage = "Opening mechanic lab…";
  session = bindSessionListeners();
  try {
    await session.startLab({ type: "createLab", ...request });
  } catch (error) {
    statusMessage = error instanceof Error ? error.message : "Could not open the mechanic lab.";
    disposeSession();
    await setMode("lab");
  }
}

async function startPractice(): Promise<void> {
  statusMessage = "";
  await setMode("practice");
  try {
    const [response, players] = await Promise.all([fetch("/practice/decks"), fetch("/practice/players")]);
    if (!response.ok || !players.ok) throw new Error("Could not load practice decks and opponents. Go back and try again.");
    practiceSetup.setPlayers(await players.json() as ComputerPlayerSummary[]);
    practiceSetup.setDecks(await response.json() as PracticeDeckSummary[]);
  } catch (error) { statusMessage = error instanceof Error ? error.message : "Could not load decks."; }
  if (mode === "practice") await refresh();
}

async function choosePracticeDeck(side: number): Promise<void> {
  if (lobbyDeckPickerPending) return;
  lobbyDeckPickerPending = true;
  const opponent = practiceSetup.contextualDeck(1 - side);
  try {
    const selected = await chooseLobbyFaction(undefined, () => mode === "practice", {
      title: side === 0 ? "Choose your deck" : "Choose the computer deck",
      selected: practiceSetup.contextualDeck(side)?.id,
      unavailable: deck => deck.race === opponent?.race ? `${deck.race} is already selected for the other practice seat.` : undefined,
    });
    if (selected && mode === "practice") practiceSetup.selectDeck(side, selected.id);
  } finally { lobbyDeckPickerPending = false; if (mode === "practice") await refresh(); }
}

async function startTutorial(part: number): Promise<void> {
  disposeSession();
  statusMessage = "Opening guided tutorial…";
  session = bindSessionListeners();
  try { await session.startTutorial(part); }
  catch (error) {
    statusMessage = error instanceof Error ? error.message : "Could not start tutorial.";
    disposeSession(); await setMode("home");
  }
}

async function startSelectedPractice(playerDeckId: string, computerDeckId: string, computerPlayerId?: string): Promise<void> {
  if (practiceSetup.busy) return;
  disposeSession();
  practiceSetup.busy = true;
  statusMessage = "Opening practice session…";
  await refresh();
  session = bindSessionListeners();
  try {
    await session.startPractice(playerDeckId, computerDeckId, "Player", computerPlayerId);
  } catch (error) {
    practiceSetup.busy = false;
    statusMessage = error instanceof Error ? error.message : "Could not start practice.";
    disposeSession();
    await setMode("practice");
  }
}

async function addLobbyComputer():Promise<void> {
  if(lobbyDeckPickerPending)return;
  const owner=session,original=owner?.lobby;if(!owner||!original||original.matchId||original.hostSeatId!==original.you)return;
  const isCurrent=()=>session===owner&&mode==="lobby"&&owner.lobby?.lobbyId===original.lobbyId&&!owner.lobby.matchId&&owner.lobby.status==="open"&&owner.lobby.seats.length<(owner.lobby.capacity??2);
  if(!isCurrent())return;
  lobbyDeckPickerPending=true;
  try {
    const choices=new Set(availableFactionDecks(original).map(deck=>deck.id));
    const selected=await chooseLobbyFaction(choices,isCurrent);
    if(selected&&isCurrent())owner.configureLobby({addComputerDeckId:selected.id});
  } finally {lobbyDeckPickerPending=false;}
}

async function changeLobbyDeck(seatId: string): Promise<void> {
  if (lobbyDeckPickerPending) return;
  const owner = session, original = owner?.lobby, seat = original?.seats.find(entry => entry.seatId === seatId);
  if (!owner || !original || !seat || original.matchId || original.status !== "open") return;
  const isCurrent = () => session === owner && mode === "lobby" && owner.lobby?.lobbyId === original.lobbyId &&
    owner.lobby.status === "open" && !owner.lobby.matchId && owner.lobby.seats.some(entry =>
      entry.seatId === seatId && entry.controller === seat.controller && entry.race === seat.race);
  const choices = new Set(availableFactionDecks(original,seatId).map(deck => deck.id));
  if (!choices.size) return;
  lobbyDeckPickerPending = true;
  try {
    const deck = await chooseLobbyFaction(choices, isCurrent, {
      title: seat.controller === "computer" ? `Choose the deck for ${seat.displayName}` : "Choose your deck",
      selected: seat.computerDeckId ?? seat.humanDeckId,
      race: original.raceTeams ? seat.race : undefined,
    });
    if (!deck || !isCurrent()) return;
    owner.configureLobby(seat.controller === "computer"
      ? {updateComputerSeat: seatId, computerDeckId: deck.id}
      : {humanDeckId: deck.id});
  } finally { lobbyDeckPickerPending = false; }
}

async function chooseLobbyFaction(allowedDeckIds?: ReadonlySet<string>, isCurrent = () => true,
  options?: Parameters<typeof requestLobbyFaction>[3]) {
  try {
    const response = await fetch("/practice/decks");
    if (!response.ok) throw new Error("Could not load factions. Please try again.");
    const decks = await response.json() as PracticeDeckSummary[];
    if (!isCurrent()) return null;
    if (!allowedDeckIds && mode === "practice") practiceSetup.setDecks(decks);
    return await requestLobbyFaction(a11y, decks, catalog, {
      ...options, inspect: inspectFromDialog,
      unavailable: deck => options?.unavailable?.(deck) ?? (allowedDeckIds && !allowedDeckIds.has(deck.id)
        ? "This faction or deck is unavailable for this table seat." : undefined),
    });
  } catch (error) {
    if (!isCurrent()) return null;
    statusMessage = error instanceof Error ? error.message : "Could not load factions.";
    await refresh();
    return null;
  }
}

async function startHost(): Promise<void> {
  const faction=await chooseLobbyFaction();if(!faction)return;
  disposeSession();
  statusMessage = "Hosting private table…";
  await setMode("lobby");
  session = bindSessionListeners();
  try {
    await session.hostPrivate("Player", faction.race, faction.id);
  } catch (error) {
    statusMessage = error instanceof Error ? error.message : "Could not host table.";
    disposeSession();
    await setMode("home");
  }
}

/** Joins with a typed code, or with the code of an invitation. */
async function startJoin(invited?: string): Promise<void> {
  if (joinCodePending) return;
  joinCodePending = true;
  let code: string | null;
  try { code = invited ?? await requestRoomCode(a11y); } finally { joinCodePending = false; }
  if (!code) return;
  disposeSession();
  chooseDeckOnJoin = true;
  statusMessage = "Joining private table…";
  await setMode("lobby");
  session = bindSessionListeners();
  try {
    await session.joinPrivate(code, "Guest");
  } catch (error) {
    statusMessage = error instanceof Error ? error.message : "Could not join table.";
    disposeSession();
    await setMode("home");
  }
}

async function sendInvite(name: string): Promise<void> {
  const refusal = await invitePlayer(name);
  statusMessage = refusal ?? `Invited ${name}. They can join from their main menu for the next two minutes.`;
  if (mode === "lobby") await refresh();
}

async function syncPresence(): Promise<void> {
  if (document.hidden) return;
  const next = await pollPresence();
  if (!next || JSON.stringify(next) === JSON.stringify(presence)) return;
  presence = next;
  if (mode === "home" || mode === "lobby") await refresh();
}

async function startReconnect(): Promise<void> {
  disposeSession();
  statusMessage = "Reconnecting…";
  await setMode("lobby");
  session = bindSessionListeners();
  try {
    const ok = await session.reconnect();
    if (!ok) throw new Error("No saved match to reconnect.");
  } catch (error) {
    statusMessage = error instanceof Error ? error.message : "Reconnect failed.";
    disposeSession();
    await setMode("home");
  }
}

function pointerToLocal(event: PointerEvent): { x: number; y: number } {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * app.screen.width,
    y: ((event.clientY - bounds.top) / bounds.height) * app.screen.height,
  };
}

function activateCanvasPointer(event: PointerEvent): void {
  if (inspectFace) return;
  const point = pointerToLocal(event);
  if (mode === "replay") {
    replayScreen.pointer(point.x, point.y);
    if (replayScreen.sliderDragging()) canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (mode === "practice") { practiceSetup.hit(point.x, point.y); return; }
  if (mode === "catalog") {
    catalogScreen.handlePointerDown(point, event, canvas);
    return;
  }
  if (mode === "lab") {
    labScreen.handlePointer(point.x, point.y);
    return;
  }
  if (mode === "home" || mode === "settings") {
    const action = home.hit(point.x, point.y);
    if (action) performHome(action);
    return;
  }
  if (mode === "preview") {
    if (preview) return;
    const gateAction = hitPreviewGate(previewGateHits, point.x, point.y);
    if (gateAction === "back") void closePreview();
    if (gateAction === "retry") void openPreview();
    return;
  }
  if (mode === "lobby") {
    const action = lobby.hit(point.x, point.y);
    if(action && handleLobbyConfiguration(action)) return;
    if (action === "ready") void session?.prepareSeat();
    if (action === "opening") void session?.selectOpeningFromHand();
    if (action === "home") leaveMatch();
    return;
  }
  if (mode === "table" && liveLoading) {
    if (hitPreviewGate(previewGateHits, point.x, point.y) === "back") useLightweightTable();
    return;
  }
  if (mode === "table") table?.handlePointer(point.x, point.y);
}

const canvasTouch = bindTouchTaps(canvas, {
  enabled: event => {
    if (inspectFace || mode === "catalog" || mode === "preview" && preview !== null || mode === "table" && liveTable !== null) return false;
    const point = pointerToLocal(event);
    return mode !== "replay" || replayScreen.touchEnabled(point.x,point.y);
  },
  target: event => {
    const { x, y } = pointerToLocal(event);
    const id = (mode === "home" || mode === "settings") ? home.hit(x, y) : mode === "lobby" ? lobby.hit(x, y)
      : mode === "practice" ? practiceSetup.touchTarget(x, y) : mode === "lab" ? labScreen.touchTarget(x, y)
      : mode === "replay" ? replayScreen.touchTarget(x,y)
      : mode === "preview" || mode === "table" && liveLoading ? hitPreviewGate(previewGateHits, x, y)
      : mode === "table" ? table?.touchTarget(x, y) : null;
    return id ? `${mode}:${session?.choiceObservation()?.version ?? ""}:${id}` : null;
  },
  activate: activateCanvasPointer,
  scroll: (delta, event) => {
    if (mode === "lobby") { const point = pointerToLocal(event); if (lobby.scrollAt(point.x, point.y, delta)) paint(); }
    if (mode === "replay") { const point = pointerToLocal(event); replayScreen.scrollAt(point.x,point.y,delta); }
  },
});
canvas.addEventListener("pointerdown", activateCanvasPointer);

canvas.addEventListener("pointermove", (event) => {
  if (inspectFace) return;
  if (mode === "replay") { const point = pointerToLocal(event); replayScreen.pointerMove(point.x, point.y); }
  if ((mode === "home" || mode === "settings") && event.pointerType !== "touch") {
    const point = pointerToLocal(event); if (home.hover(point.x, point.y)) paint();
  }
  if (mode === "practice"&& event.pointerType !== "touch") {
    const point = pointerToLocal(event); practiceSetup.hover(point.x, point.y);
  }
  if (mode === "catalog") catalogScreen.handlePointerMove(pointerToLocal(event), event);
});

canvas.addEventListener("pointerup", (event) => {
  if (mode === "replay") replayScreen.pointerUp();
  if (mode === "catalog") catalogScreen.handlePointerUp(pointerToLocal(event), event);
  try {
    canvas.releasePointerCapture(event.pointerId);
  } catch {
    /* already released */
  }
});

canvas.addEventListener("pointerleave", () => practiceSetup.clearHover());
canvas.addEventListener("pointercancel", (event) => {
  if (mode === "replay") replayScreen.pointerUp();
  practiceSetup.clearHover();
  if (mode === "catalog") catalogScreen.cancelPointer(event.pointerId);
});

canvas.addEventListener("lostpointercapture", (event) => {
  if (mode === "replay") replayScreen.pointerUp();
  if (mode === "catalog") catalogScreen.cancelPointer(event.pointerId);
});

canvas.addEventListener(
  "wheel",
  (event) => {
    if (inspector) return;
    if (mode === "catalog") catalogScreen.handleWheel(pointerToLocal(event as unknown as PointerEvent), event);
    if (mode === "replay") {
      const point = pointerToLocal(event as unknown as PointerEvent);
      if (replayScreen.scrollAt(point.x,point.y,event.deltaY)) event.preventDefault();
    }
    if (mode === "lobby") {
      const point = pointerToLocal(event as unknown as PointerEvent);
      if (lobby.scrollAt(point.x, point.y, event.deltaY)) { event.preventDefault(); paint(); }
    }
  },
  { passive: false },
);

window.addEventListener("keydown", (event) => {
  if(monitoredUI.modalOpen)return;
  if (mode === "table" && !inspectFace && tableChat.isOpen &&
      (canvas.inert || event.target instanceof HTMLElement && event.target.closest("[data-chat-key]"))) {
    if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); tableChat.toggle(false); }
    return;
  }
  if (inspectFace && !event.isComposing &&
    !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLElement && event.target.isContentEditable) &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    const navigation = inspectorNavigation(inspectFace);
    if (navigation) { event.preventDefault(); if (event.key === "ArrowLeft") navigation.previous(); else navigation.next(); return; }
  }
  if (mode === "replay" && !inspectFace) replayScreen.key(event);
  if (mode === "table" && event.key === "Escape" && boardTargetChoice && !inspectFace) {
    event.preventDefault(); chooseMatchAction(TARGETS_BACK); return;
  }
  // Escape closes or cancels what is open first; with nothing open it brings up the game menu, which Escape also closes.
  if (mode === "table" && liveTable && !inspectFace && event.key === "Escape" && !event.isComposing && !liveTable.escapeCancels()
      && session?.observation && session.observation.status !== "finished") {
    event.preventDefault(); leaveMatch(); return;
  }
  if (mode === "table" && liveTable && !inspectFace) liveTable.handleKey(event);
  if (mode === "table" && !liveTable && !inspectFace) table?.handleKey(event);
  if (mode === "practice" && event.key === "Escape" && !inspectFace) { practiceSetup.clearHover(); practiceSetup.closeDeck(); }
  if (event.key === "Escape" && inspectFace) {
    event.preventDefault();
    closeInspector();
    return;
  }
  if (mode === "preview") {
    if (preview) preview.handleKey(event);
    else if (event.key === "Escape") void closePreview();
    return;
  }
  if (mode === "settings" && event.key === "Escape") leaveSettings();
  if (mode === "catalog") catalogScreen.handleKey(event);
  if (mode === "lab") labScreen.handleKey(event);
});

function readViewportSize(): { width: number; height: number } {
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return { width: Math.max(1, Math.round(vv.width)), height: Math.max(1, Math.round(vv.height) - (mode === "table" ? multiplayerHud.height : 0)) };
  }
  return {
    width: Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || 1)),
    height: Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || 1) - (mode === "table" ? multiplayerHud.height : 0)),
  };
}

let viewportSyncQueued = false;
let lastViewportW = 0;
let lastViewportH = 0;
let viewportSyncGeneration = 0;
let pendingViewportForce = false;

async function applyViewportSync(force = false): Promise<void> {
  canvasTouch.cancel();
  const { width, height } = readViewportSize();
  const sizeChanged = force || width !== lastViewportW || height !== lastViewportH;
  const screenChanged = Math.round(app.screen.width) !== width || Math.round(app.screen.height) !== height;
  if (!sizeChanged && !screenChanged) return;
  lastViewportW = width;
  lastViewportH = height;
  const token = ++viewportSyncGeneration;
  if (mode === "preview" && preview) {
    preview.resize(width, height);
    return;
  }
  app.renderer.resize(width, height);
  liveTable?.resize(width, height);
  if (inspector && inspectFace) {
    await openInspector(inspectFace, inspectorActions);
    return;
  }
  if (mode === "catalog") await catalogScreen.onViewportChanged();
  else await refresh();
  if (token !== viewportSyncGeneration) return;
  paint();
}

function queueViewportSync(force = false): void {
  pendingViewportForce = pendingViewportForce || force;
  if (viewportSyncQueued) return;
  viewportSyncQueued = true;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      viewportSyncQueued = false;
      const forced = pendingViewportForce;
      pendingViewportForce = false;
      void applyViewportSync(forced);
    });
  });
}

window.addEventListener("resize", () => queueViewportSync());
window.addEventListener("orientationchange", () => {
  queueViewportSync(true);
  window.setTimeout(() => queueViewportSync(true), 50);
  window.setTimeout(() => queueViewportSync(true), 250);
});
window.visualViewport?.addEventListener("resize", () => queueViewportSync());
const viewportObserver = new ResizeObserver(() => queueViewportSync());
viewportObserver.observe(document.documentElement);
viewportObserver.observe(canvas);

await applyViewportSync(true);
await setMode("home");
void syncPresence();
window.setInterval(() => void syncPresence(), 10_000);
// Reloaded onto a new client build mid-match (client-version.ts): return to the table.
if (takeResumeAfterUpdate()) void startReconnect();
