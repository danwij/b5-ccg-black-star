import { Application, Container } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { buildCardInspector, type CardInspectorHandle } from "./card-inspector";
import { CatalogScreen } from "./catalog-screen";
import { HomeScreen } from "./home-screen";
import { LobbyScreen } from "./lobby-screen";
import { MechanicLabScreen, type LabStartRequest } from "./mechanic-lab-screen";
import { MatchSession } from "./match-session";
import { ownerFaceFromPublic } from "./public-card-face";
import type { ChatChannelId } from "./table-layout";
import { TableScreen } from "./table-screen";

type AppMode = "home" | "catalog" | "lab" | "lobby" | "table";

const canvasEl = document.querySelector<HTMLCanvasElement>("#table");
const a11yEl = document.querySelector<HTMLDivElement>("#a11y");
if (!canvasEl || !a11yEl) throw new Error("Missing canvas.");
const canvas = canvasEl;
const a11y = a11yEl;

const app = new Application();
await app.init({ canvas, background: "#102018", antialias: true, autoDensity: true, resolution: window.devicePixelRatio || 1 });
app.ticker.stop();
app.stage.sortableChildren = true;

const catalog = (await fetch("/catalog").then((response) => response.json())) as OwnerCardFace[];
const abilityRanges = (await fetch("/catalog/ranges").then((response) => response.json())) as import("./catalog-filters").CatalogFilterOptions["abilityRanges"];

const stage = new Container();
app.stage.addChild(stage);
const overlay = new Container();
overlay.zIndex = 1000;
app.stage.addChild(overlay);

let mode: AppMode = "home";
let statusMessage = "";
let inspector: CardInspectorHandle | null = null;
let inspectorToken = 0;
let bridgeField: HTMLTextAreaElement | null = null;
let inspectFace: OwnerCardFace | null = null;

const home = new HomeScreen();
const lobby = new LobbyScreen();
let table: TableScreen | null = null;
let session: MatchSession | null = null;
let chatChannel: ChatChannelId = "all";
let chatDraft = "";
let socialPaintQueued = false;

const catalogScreen = new CatalogScreen(app, a11y, catalog, abilityRanges, {
  onLeave: () => void setMode("home"),
  onRender: () => app.render(),
});
catalogScreen.attachOverlay(app.stage);
const labScreen = new MechanicLabScreen(app, a11y, catalog, {
  onLeave: () => void setMode("home"),
  onStart: (request) => void startLab(request),
  onRender: () => paint(),
});

function paint(): void {
  app.render();
}

function clearInspectorBridge(): void {
  bridgeField?.remove();
  bridgeField = null;
}

function closeInspector(): void {
  inspectorToken += 1;
  inspector?.dispose();
  inspector = null;
  inspectFace = null;
  clearInspectorBridge();
  overlay.removeChildren();
  paint();
}

async function openInspector(card: OwnerCardFace): Promise<void> {
  closeInspector();
  inspectFace = card;
  const token = ++inspectorToken;
  const handle = await buildCardInspector(
    card,
    app.screen.width,
    app.screen.height,
    () => closeInspector(),
    () => {
      void navigator.clipboard?.writeText(handle.plainText);
      if (bridgeField) {
        bridgeField.focus();
        bridgeField.select();
      }
    },
    () => paint(),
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
  const copyBtn = document.createElement("button");
  copyBtn.textContent = "Copy card text";
  copyBtn.addEventListener("click", () => {
    void navigator.clipboard?.writeText(handle.plainText);
    bridgeField?.focus();
    bridgeField?.select();
  });
  a11y.append(closeBtn, copyBtn, bridgeField);
  paint();
}

function disposeSession(): void {
  session?.dispose();
  session = null;
  table?.dispose();
  table = null;
  chatChannel = "all";
  chatDraft = "";
}

function queueSocialPaint(): void {
  if (socialPaintQueued || mode !== "table") return;
  socialPaintQueued = true;
  requestAnimationFrame(() => {
    socialPaintQueued = false;
    void refresh();
  });
}

function leaveMatch(): void {
  session?.clearSavedSession();
  disposeSession();
  void setMode("home");
}

function ensureTable(): TableScreen {
  if (table) return table;
  table = new TableScreen({
    onLeave: () => leaveMatch(),
    onAction: (actionId) => {
      void session?.chooseLegalAction(actionId);
    },
    onInspect: (viewRef) => {
      const observation = session?.observation;
      if (!observation) return;
      const card =
        observation.hand.find((entry) => entry.viewRef === viewRef) ??
        observation.cards.find((entry) => entry.viewRef === viewRef);
      if (!card) return;
      const race = observation.factions.find((faction) => faction.seatId === card.controllerSeat)?.race ?? null;
      const fromCatalog = card.definitionId ? catalog.find((entry) => entry.id === card.definitionId) : undefined;
      void openInspector(fromCatalog ?? ownerFaceFromPublic(card, race));
    },
    onRender: () => paint(),
    onChatChannel: (channel) => {
      chatChannel = channel;
      void refresh();
    },
    onSeatChat: (seatId) => {
      chatChannel = seatId;
      void refresh();
    },
    onChatSend: (text) => {
      if (!session?.socialEnabled()) return;
      const channel = chatChannel === "all" ? "all" : { dm: chatChannel };
      session.sendChat(channel, text);
      chatDraft = "";
      table?.setComposeDraft("");
      void refresh();
    },
    onMicToggle: () => {
      session?.toggleMicMute();
      void refresh();
    },
    onChatComposeFocus: () => {
      table?.focusCompose();
    },
    onLabSeat: (seatId) => {
      session?.setLabSeat(seatId);
    },
  });
  return table;
}

async function refresh(): Promise<void> {
  if (inspector) {
    paint();
    return;
  }
  stage.removeChildren();
  const width = app.screen.width;
  const height = app.screen.height;

  if (mode === "home") {
    catalogScreen.deactivate();
    const canReconnect = Boolean(sessionStorage.getItem("b5.session.token") && sessionStorage.getItem("b5.session.matchId"));
    home.show(width, height, statusMessage, canReconnect);
    stage.addChild(home.root);
    a11y.replaceChildren();
    const practiceBtn = document.createElement("button");
    practiceBtn.textContent = "Practice versus scripted seat";
    practiceBtn.addEventListener("click", () => void startPractice());
    const hostBtn = document.createElement("button");
    hostBtn.textContent = "Host private table";
    hostBtn.addEventListener("click", () => void startHost());
    const joinBtn = document.createElement("button");
    joinBtn.textContent = "Join with code";
    joinBtn.addEventListener("click", () => void startJoin());
    const catalogBtn = document.createElement("button");
    catalogBtn.textContent = "Card catalog";
    catalogBtn.addEventListener("click", () => void setMode("catalog"));
    const labBtn = document.createElement("button");
    labBtn.textContent = "Mechanic lab";
    labBtn.addEventListener("click", () => void setMode("lab"));
    a11y.append(practiceBtn, hostBtn, joinBtn, catalogBtn, labBtn);
    if (canReconnect) {
      const reconnectBtn = document.createElement("button");
      reconnectBtn.textContent = "Reconnect to match";
      reconnectBtn.addEventListener("click", () => void startReconnect());
      a11y.append(reconnectBtn);
    }
    paint();
    return;
  }

  if (mode === "catalog") {
    labScreen.deactivate();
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

  if (mode === "lobby") {
    lobby.show(width, height, session?.lobby ?? null, session?.observation ?? null, statusMessage);
    stage.addChild(lobby.root);
    a11y.replaceChildren();
    const ready = document.createElement("button");
    ready.textContent = "Acknowledge and submit starter deck";
    ready.addEventListener("click", () => void session?.prepareSeat());
    const opening = document.createElement("button");
    opening.textContent = "Select opening cards";
    opening.addEventListener("click", () => void session?.selectOpeningFromHand());
    const leave = document.createElement("button");
    leave.textContent = "Leave";
    leave.addEventListener("click", () => leaveMatch());
    a11y.append(ready, opening, leave);
    paint();
    return;
  }

  if (mode === "table" && session?.observation) {
    const choiceObservation = session.choiceObservation()!;
    const focusedAction = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.actionId : undefined;
    const screen = ensureTable();
    stage.addChild(screen.root);
    chatDraft = screen.getComposeDraft() || chatDraft;
    const socialEnabled = session.socialEnabled();
    await screen.show(width, height, choiceObservation, statusMessage, {
      enabled: socialEnabled,
      channel: chatChannel,
      messages: session.chatMessages,
      draft: chatDraft,
      speakingSeats: session.speakingSeats,
      micMuted: session.isMicMuted(),
      voiceStatus: session.voiceStatus,
      humans: session.lobby?.seats.filter((seat) => seat.controller === "human").map((seat) => ({
        seatId: seat.seatId,
        displayName: seat.displayName,
      })) ?? [],
      catalog,
    }, session.lobby?.lab ? {
      note: session.lobby.labNote || "Mechanic lab",
      seats: session.lobby.seats.map((seat) => ({ seatId: seat.seatId, label: seat.displayName })),
      activeSeatId: session.lobby.you ?? session.observation.recipient,
    } : null);
    if (socialEnabled) screen.positionChatInput(canvas, width, height);
    a11y.replaceChildren();
    const leave = document.createElement("button");
    leave.textContent = "Leave table";
    leave.addEventListener("click", () => leaveMatch());
    a11y.append(leave);
    if (session.lobby?.lab) {
      for (const seat of session.lobby.seats) {
        const view = document.createElement("button");
        view.textContent = session.lobby.you === seat.seatId ? `Viewing ${seat.displayName}` : `View ${seat.displayName}`;
        view.addEventListener("click", () => session?.setLabSeat(seat.seatId));
        a11y.append(view);
      }
    }
    if (socialEnabled) {
      const mic = document.createElement("button");
      mic.textContent = session.isMicMuted() ? "Unmute microphone" : "Mute microphone";
      mic.addEventListener("click", () => {
        session?.toggleMicMute();
        void refresh();
      });
      const focusChat = document.createElement("button");
      focusChat.textContent = "Focus chat";
      focusChat.addEventListener("click", () => screen.focusCompose());
      a11y.append(mic, focusChat);
    }
    for (const card of [...session.observation.cards.filter(card => (card.zone === "hand" || card.zone === "deck") && !card.hidden), ...(session.observation.pending?.decision?.kind === "hand-discard" ? session.observation.hand : [])]) {
      const inspect = document.createElement("button"); inspect.textContent = "Inspect " + card.name;
      inspect.addEventListener("click", () => { const race = session?.observation?.factions.find(seat => seat.seatId === card.controllerSeat)?.race ?? null; void openInspector(catalog.find(face => face.id === card.definitionId) ?? ownerFaceFromPublic(card, race)); });
      a11y.append(inspect);
    }
    for (const action of choiceObservation.legalActions) {
      const button = document.createElement("button");
      button.dataset.actionId = action.id;
      button.textContent = action.label;
      if (action.id.startsWith("local:selection:toggle:")) button.setAttribute("aria-pressed", String(action.label.startsWith("[Selected]")));
      button.addEventListener("click", () => void session?.chooseLegalAction(action.id));
      a11y.append(button);
      if (focusedAction === action.id) button.focus();
    }
    paint();
  }
}

async function setMode(next: AppMode): Promise<void> {
  if (mode === "catalog" && next !== "catalog") catalogScreen.deactivate();
  if (mode === "lab" && next !== "lab") labScreen.deactivate();
  mode = next;
  await refresh();
}

function bindSessionListeners(): MatchSession {
  return new MatchSession({
    onStatus: (status) => {
      statusMessage = status;
      void refresh();
    },
    onError: (message) => {
      statusMessage = message;
      void refresh();
    },
    onLobby: () => {
      void session?.advancePracticeSetup();
      void refresh();
    },
    onObservation: (observation) => {
      if (observation.status !== "setup") {
        void setMode("table");
        void session?.ensureVoice();
        return;
      }
      void session?.advancePracticeSetup();
      void refresh();
    },
    onChatMessage: () => queueSocialPaint(),
    onChatHistory: () => queueSocialPaint(),
    onChatError: (message) => {
      statusMessage = message;
      void refresh();
    },
    onVoiceSpeaking: () => queueSocialPaint(),
    onVoiceMute: () => queueSocialPaint(),
    onVoiceStatus: () => queueSocialPaint(),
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
  disposeSession();
  statusMessage = "Opening practice session…";
  await setMode("lobby");
  session = bindSessionListeners();
  try {
    await session.startPractice("Player", "Human");
  } catch (error) {
    statusMessage = error instanceof Error ? error.message : "Could not start practice.";
    disposeSession();
    await setMode("home");
  }
}

async function startHost(): Promise<void> {
  disposeSession();
  statusMessage = "Hosting private table…";
  await setMode("lobby");
  session = bindSessionListeners();
  try {
    await session.hostPrivate("Player", "Human");
  } catch (error) {
    statusMessage = error instanceof Error ? error.message : "Could not host table.";
    disposeSession();
    await setMode("home");
  }
}

async function startJoin(): Promise<void> {
  const code = window.prompt("Enter the private table code");
  if (!code) return;
  disposeSession();
  statusMessage = "Joining private table…";
  await setMode("lobby");
  session = bindSessionListeners();
  try {
    await session.joinPrivate(code, "Guest", "Narn");
  } catch (error) {
    statusMessage = error instanceof Error ? error.message : "Could not join table.";
    disposeSession();
    await setMode("home");
  }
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

canvas.addEventListener("pointerdown", (event) => {
  if (inspector) return;
  const point = pointerToLocal(event);
  if (mode === "catalog") {
    catalogScreen.handlePointerDown(point, event, canvas);
    return;
  }
  if (mode === "lab") {
    labScreen.handlePointer(point.x, point.y);
    return;
  }
  if (mode === "home") {
    const action = home.hit(point.x, point.y);
    if (action === "practice") void startPractice();
    if (action === "host") void startHost();
    if (action === "join") void startJoin();
    if (action === "reconnect") void startReconnect();
    if (action === "catalog") void setMode("catalog");
    if (action === "lab") void setMode("lab");
    return;
  }
  if (mode === "lobby") {
    const action = lobby.hit(point.x, point.y);
    if (action === "ready") void session?.prepareSeat();
    if (action === "opening") void session?.selectOpeningFromHand();
    if (action === "home") leaveMatch();
    return;
  }
  if (mode === "table") table?.handlePointer(point.x, point.y);
});

canvas.addEventListener("pointermove", (event) => {
  if (inspector) return;
  if (mode === "catalog") catalogScreen.handlePointerMove(pointerToLocal(event));
});

canvas.addEventListener("pointerup", (event) => {
  if (mode === "catalog") catalogScreen.handlePointerUp();
  try {
    canvas.releasePointerCapture(event.pointerId);
  } catch {
    /* already released */
  }
});

canvas.addEventListener("pointercancel", () => {
  if (mode === "catalog") catalogScreen.handlePointerUp();
});

canvas.addEventListener(
  "wheel",
  (event) => {
    if (inspector) return;
    if (mode === "catalog") catalogScreen.handleWheel(pointerToLocal(event as unknown as PointerEvent), event);
  },
  { passive: false },
);

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && inspector) {
    event.preventDefault();
    closeInspector();
    return;
  }
  if (mode === "catalog") catalogScreen.handleKey(event);
  if (mode === "lab") labScreen.handleKey(event);
});

function readViewportSize(): { width: number; height: number } {
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return { width: Math.max(1, Math.round(vv.width)), height: Math.max(1, Math.round(vv.height)) };
  }
  return {
    width: Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || 1)),
    height: Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || 1)),
  };
}

let viewportSyncQueued = false;
let lastViewportW = 0;
let lastViewportH = 0;
let viewportSyncGeneration = 0;
let pendingViewportForce = false;

async function applyViewportSync(force = false): Promise<void> {
  const { width, height } = readViewportSize();
  const sizeChanged = force || width !== lastViewportW || height !== lastViewportH;
  const screenChanged = Math.round(app.screen.width) !== width || Math.round(app.screen.height) !== height;
  if (!sizeChanged && !screenChanged) return;
  lastViewportW = width;
  lastViewportH = height;
  const token = ++viewportSyncGeneration;
  app.renderer.resize(width, height);
  if (inspector && inspectFace) {
    await openInspector(inspectFace);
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
