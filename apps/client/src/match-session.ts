import { markPartnerTargets } from "./race-teams";
import type {
  ChatChannel,
  ChatMessageView,
  ClientMessage,
  LobbyView,
  ServerMessage,
  VoiceSignalPayload,
  TutorialView,
} from "@b5/protocol";
import type { MonitoredDealIntent, SeatObservation } from "@b5/rules-api";
import { reloadIfClientChanged } from "./client-version";
import { VoiceSession } from "./voice-session";
import { ChoiceSelection, TAKE_BACK, UNDO_DISCARD } from "./choice-selection";
import { MovePlayback, type MoveCue } from "./move-playback";
import { matchResult } from "./match-result";

export type MatchSessionListener = {
  onLobby?: (lobby: LobbyView) => void;
  onObservation?: (observation: SeatObservation) => void;
  /** Return true when a canvas has painted pending intent without a board rebuild. */
  onChoiceSubmitted?: (observation: SeatObservation, optionIds: readonly string[]) => boolean;
  onReconnectRequired?: (message: string) => void;
  onReconnectUnavailable?: () => void;
  onMoveCue?: (cue: MoveCue | null) => void;
  onError?: (message: string) => void;
  onStatus?: (status: string) => void;
  onChatMessage?: (message: ChatMessageView) => void;
  onChatHistory?: (messages: ChatMessageView[]) => void;
  onChatError?: (message: string, clientMsgId?: string) => void;
  onVoiceCall?: (call: Extract<ServerMessage,{type:"voiceCall"}> | null) => void;
  onVoiceSpeaking?: (seatId: string, speaking: boolean) => void;
  onVoiceMute?: (seatId: string, muted: boolean) => void;
  onVoiceStatus?: (status: "idle" | "connecting" | "connected" | "denied" | "error", detail?: string) => void;
};

const STORAGE_TOKEN = "b5.session.token";
const STORAGE_MATCH = "b5.session.matchId";
const STORAGE_NAME = "b5.session.displayName";
const CHOICE_UPDATE_TIMEOUT_MS = 15_000;
// Waits before each automatic reconnect after a dropped connection: about 30 s in all, enough for a redeploy.
const RECOVER_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000];

/**
 * Browser seat adapter for the authoritative match gateway.
 * Catalog search does not use this — deck builder / table play will.
 */
export class MatchSession {
  readonly playback = new MovePlayback((observation, cue) => {
    this.observation = observation;
    this.listeners.onMoveCue?.(cue);
    const discard = cue ? undefined : this.choiceSelection.nextDiscard(observation);
    this.listeners.onObservation?.(observation);
    if (discard) this.submitChoice(observation, discard);
    if (observation.status === "finished" && !cue) {
      this.resetCall();
      this.teardownVoice();
      this.listeners.onStatus?.(matchResult(observation)!.announcement);
    } else this.listeners.onStatus?.(cue ? "Watching moves · Pause (P) or Next (N)" :
      observation.pending?.youAreChooser ? observation.pending.publicPrompt : `${observation.phase} · turn ${observation.turn}`);
  });
  private readonly choiceSelection = new ChoiceSelection();
  private pendingChoice: {
    commandId: string;
    version: number;
    recipient: string;
    timer: ReturnType<typeof setTimeout>;
  } | undefined;
  private readonly pendingMonitoredCommands=new Set<string>();
  private voiceScope:string|undefined;
  private voiceSuspendedForCall=false;
  voiceCall:Extract<ServerMessage,{type:"voiceCall"}>|null=null;
  token = "";
  lobby: LobbyView | null = null;
  observation: SeatObservation | null = null;
  tutorial: TutorialView | undefined;
  private advancingTutorial = false;
  get tutorialBusy(): boolean { return this.advancingTutorial || Boolean(this.pendingChoice); }
  chatMessages: ChatMessageView[] = [];
  speakingSeats = new Set<string>();
  mutedSeats = new Map<string, boolean>();
  /** Seats currently in the table call, whether or not this player joined it. */
  callSeats = new Set<string>();
  /** This player chose to be in the table call. Voice never starts without it. */
  private callWanted = false;
  private soundMuted = false;
  voiceStatus: "idle" | "connecting" | "connected" | "denied" | "error" = "idle";
  private socket: WebSocket | null = null;
  private readonly listeners: MatchSessionListener;
  private deckSubmitted = false;
  private openingSubmitted = false;
  private reconnecting = false;
  private recovering = false;
  private reconnectRejected = false;
  private disposed = false;
  private voice: VoiceSession | null = null;
  private voiceStarted = false;

  constructor(listeners: MatchSessionListener = {}) {
    this.listeners = listeners;
  }

  async startPractice(playerDeckId: string, computerDeckId: string, displayName = "Player", computerPlayerId?: string): Promise<void> {
    await this.beginSession(displayName);
    this.deckSubmitted = true;
    this.openingSubmitted = true;
    this.send({ type: "createPractice", displayName, playerDeckId, computerDeckId, computerPlayerId });
  }

  async startTutorial(part = 1): Promise<void> {
    await this.beginSession("Player");
    this.deckSubmitted = true;
    this.openingSubmitted = true;
    this.send({ type: "createTutorial", displayName: "Player", part });
  }

  advanceTutorial(): void {
    if (!this.tutorial || this.tutorial.waitingForAction || this.tutorialBusy || !this.lobby?.matchId) return;
    this.advancingTutorial = true;
    this.send({ type: "advanceTutorial", matchId: this.lobby.matchId, revision: this.tutorial.revision });
    this.listeners.onObservation?.(this.observation!);
  }

  canFinishGame(): boolean {
    return Boolean(this.lobby?.matchId && this.observation && this.observation.status !== "finished" &&
      this.lobby.seats.filter(seat => seat.controller === "human").length === 1);
  }

  finishGame(): void {
    if (!this.canFinishGame() || !this.lobby?.matchId || !this.observation) return;
    this.send({ type: "submitCommand", command: { matchId: this.lobby.matchId,
      commandId: crypto.randomUUID(), expectedVersion: this.observation.version, kind: "finishGame", args: {} } });
  }

  async hostPrivate(displayName = "Player", race = "Human", humanDeckId?: string): Promise<void> {
    await this.beginSession(displayName);
    this.send({ type: "createLobby", displayName, race, practice: false, privateRoom: true, capacity: 4, humanDeckId });
  }

  async startLab(request: Extract<ClientMessage, { type: "createLab" }>): Promise<void> {
    await this.beginSession(request.displayName || "Mechanic lab");
    this.deckSubmitted = true;
    this.openingSubmitted = true;
    this.send(request);
  }

  setLabSeat(seatId: string): void {
    this.send({ type: "setLabSeat", seatId });
  }

  async joinPrivate(privateCode: string, displayName = "Player"): Promise<void> {
    await this.beginSession(displayName);
    this.send({ type: "joinLobby", privateCode: privateCode.trim().toUpperCase(), displayName });
  }

  /** Restore after reload using the last token + match id. */
  async reconnect(): Promise<boolean> {
    const token = sessionStorage.getItem(STORAGE_TOKEN);
    const matchId = sessionStorage.getItem(STORAGE_MATCH);
    const displayName = sessionStorage.getItem(STORAGE_NAME) || "Player";
    if (!token || !matchId) return false;
    this.reconnecting = true;
    this.reconnectRejected = false;
    this.deckSubmitted = true;
    this.openingSubmitted = true;
    this.listeners.onStatus?.("Reconnecting…");
    const session = (await fetch("/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName, token }),
    }).then(async (response) => {
      if (!response.ok) throw new Error("Please log in again to use the table.");
      return response.json();
    })) as { token: string };
    this.token = session.token;
    this.ensureSession(displayName);
    await this.connectSocket();
    this.send({ type: "authenticate", token: this.token });
    this.send({ type: "requestSnapshot", matchId });
    return true;
  }

  configureLobby(change: {capacity?:number;addComputerRace?:string;addComputerDeckId?:string;removeComputerSeat?:string;updateComputerSeat?:string;humanDeckId?:string;computerDeckId?:string;computerPlayerId?:string;raceTeams?:{power:number;lead:number}|null;fillComputers?:boolean}): void { if(this.lobby) this.send({type:"configureLobby",lobbyId:this.lobby.lobbyId,...change}); }

  startLobby():void { if(this.lobby)this.send({type:"startMatch",lobbyId:this.lobby.lobbyId}); }

  async prepareSeat(): Promise<void> {
    if (!this.lobby || !this.token) throw new Error("No lobby.");
    if (this.deckSubmitted) return;
    this.deckSubmitted = true;
    this.listeners.onStatus?.("Preparing your selected deck…");
    const lobbyId = this.lobby.lobbyId;
    const own = this.lobby.seats.find(s => s.seatId === this.lobby!.you);
    this.send({ type: "acknowledge", lobbyId });
    // The seat's deck is the one chosen when hosting or joining; the server refuses a seat without one.
    if (!own?.deckReady) this.send({ type: "submitDeck", lobbyId });
  }

  async selectOpeningFromHand(): Promise<boolean> {
    if (!this.lobby || !this.observation || this.openingSubmitted) return false;
    const hand = this.observation.hand;
    const recipe=this.lobby.seats.find(s=>s.seatId===this.lobby!.you)?.openingRecipe;
    if(recipe){
      const pick=(id:string)=>hand.find(c=>c.definitionId===id)?.viewRef;
      const ambassadorId=pick(recipe.ambassadorDefinitionId),otherIds=recipe.otherDefinitionIds.map(pick),secondaryAmbassadorId=recipe.secondaryDefinitionId?pick(recipe.secondaryDefinitionId):undefined;
      if(!ambassadorId || otherIds.some(id=>!id) || recipe.secondaryDefinitionId && !secondaryAmbassadorId){this.listeners.onError?.('The configured opening is unavailable in the submitted deck.');return false;}
      this.openingSubmitted=true;
      this.send({type:'selectOpening',lobbyId:this.lobby.lobbyId,ambassadorId,otherIds:otherIds as string[],...(secondaryAmbassadorId?{secondaryAmbassadorId}:{})});return true;
    }
    const ambassador = hand.find((card) => card.name?.toLowerCase().includes("ambassador"));
    const character = hand.find((card) => card.primaryType === "character" && card.viewRef !== ambassador?.viewRef);
    const fleet = hand.find((card) => card.primaryType === "fleet");
    const event = hand.find((card) => card.primaryType === "event");
    if (!ambassador || !character || !fleet || !event) {
      this.listeners.onError?.("Opening hand is missing ambassador / character / fleet / event.");
      return false;
    }
    this.openingSubmitted = true;
    this.listeners.onStatus?.("Selecting opening cards…");
    this.send({
      type: "selectOpening",
      lobbyId: this.lobby.lobbyId,
      ambassadorId: ambassador.viewRef,
      ...(this.lobby.seats.find(s=>s.seatId===this.lobby!.you)?.race==='Non-Aligned'?{secondaryAmbassadorId:hand.find(card=>card.name?.includes('Ambassador')&&card.definitionId!==ambassador.definitionId)?.viewRef}:{}),
      otherIds: [character.viewRef, fleet.viewRef, event.viewRef],
    });
    return true;
  }

  isAtTable(): boolean {
    return Boolean(this.observation && this.observation.status !== "setup");
  }

  /** True when All/DM chat and table voice are available (≥2 humans, match playing). */
  socialEnabled(): boolean {
    if (this.lobby?.lab) return false;
    if (!this.lobby?.matchId || this.observation?.status !== "playing") return false;
    return this.lobby.seats.filter((seat) => seat.controller === "human").length >= 2;
  }

  /** Returns the client message id, so a rejection can be matched to this message. */
  sendChat(channel: ChatChannel, text: string): string | null {
    if (!this.lobby?.matchId || !this.socialEnabled()) return null;
    const clientMsgId = crypto.randomUUID();
    this.send({
      type: "sendChat",
      matchId: this.lobby.matchId,
      channel,
      text,
      clientMsgId,
    });
    return clientMsgId;
  }

  /** In the table call: connected, or connecting after pressing Join. */
  inCall(): boolean {
    return this.callWanted;
  }

  joinCall(): void {
    if (!this.socialEnabled() || this.callWanted) return;
    this.callWanted = true;
    void this.ensureVoice();
    this.listeners.onVoiceStatus?.(this.voiceStatus);
  }

  leaveCall(): void {
    if (!this.callWanted) return;
    this.callWanted = false;
    // A private call keeps its own audio; only table audio stops here.
    if (!this.voiceScope && !this.voiceSuspendedForCall) this.teardownVoice(false);
    if (this.lobby?.you) this.callSeats.delete(this.lobby.you);
    if (this.lobby?.matchId) this.send({ type: "voiceLeave", matchId: this.lobby.matchId });
    this.listeners.onVoiceStatus?.(this.voiceStatus);
  }

  /** Joined without a usable microphone: this player hears the call but cannot talk. */
  micBlocked(): boolean {
    return this.voice?.listenOnly ?? false;
  }

  isSoundMuted(): boolean {
    return this.soundMuted;
  }

  toggleSoundMute(): boolean {
    this.soundMuted = !this.soundMuted;
    this.voice?.setOutputMuted(this.soundMuted);
    this.listeners.onVoiceStatus?.(this.voiceStatus);
    return this.soundMuted;
  }

  submitMonitoredDeal(intent:MonitoredDealIntent):boolean {
    if(this.playback.active||!this.socket||this.socket.readyState!==1||this.pendingMonitoredCommands.size||!this.observation||!this.lobby?.matchId||this.observation.status!=="playing")return false;
    const commandId=crypto.randomUUID();this.pendingMonitoredCommands.add(commandId);
    this.send({type:"submitCommand",command:{matchId:this.lobby.matchId,commandId,expectedVersion:this.observation.version,kind:"monitoredDeal",args:{...structuredClone(intent)}}});return true;
  }

  invitePrivateVoice(toSeatId:string):void {
    if(!this.socialEnabled()||!this.lobby?.matchId||this.voiceCall&&this.voiceCall.status!=="ended")return;
    this.voiceSuspendedForCall=true;this.teardownVoice(false);
    this.send({type:"voiceCall",matchId:this.lobby.matchId,op:"invite",toSeatId});
    this.listeners.onVoiceCall?.(null);
  }
  answerPrivateVoice(accept:boolean):void {
    const call=this.voiceCall;if(!call||call.status!=="invited"||!this.lobby?.matchId)return;
    if(accept){this.voiceSuspendedForCall=true;this.teardownVoice(false);}
    this.send({type:"voiceCall",matchId:this.lobby.matchId,op:accept?"accept":"decline",callId:call.callId});
  }
  leavePrivateVoice():void {
    if(!this.voiceCall||!this.lobby?.matchId)return;
    this.teardownVoice(false);this.send({type:"voiceCall",matchId:this.lobby.matchId,op:"leave",callId:this.voiceCall.callId});
  }

  toggleMicMute(): boolean {
    if (!this.voice) return true;
    const muted = this.voice.toggleMute();
    if (this.lobby?.matchId) this.send({ type: "voiceMute", matchId: this.lobby.matchId, muted,...(this.voiceScope?{callId:this.voiceScope}:{}) });
    const you = this.lobby?.you;
    if (you) {
      this.mutedSeats.set(you, muted);
      this.listeners.onVoiceMute?.(you, muted);
    }
    return muted;
  }

  voiceAudience():"table"|"awaiting-private"|"private" {return this.voiceScope?"private":this.voiceSuspendedForCall?"awaiting-private":"table";}

  isMicMuted(): boolean {
    return this.voice?.isMuted ?? true;
  }

  async ensureVoice(): Promise<void> {
    if (!this.callWanted || !this.socialEnabled() || this.voiceStarted || this.voiceSuspendedForCall || !this.lobby?.matchId) return;
    this.voiceStarted = true;
    this.send({ type: "voiceReady", matchId: this.lobby.matchId });
  }

  async chooseLegalAction(optionId: string): Promise<void> {
    if (this.playback.active) return;
    if (!this.observation || !this.lobby?.matchId) return;
    if(optionId.startsWith("anytime-free:") && this.observation.legalActions.some(action=>action.id===optionId)){
      this.send({type:"submitCommand",command:{matchId:this.lobby.matchId,commandId:crypto.randomUUID(),expectedVersion:this.observation.version,kind:"freeCharacterEntry",args:{actionId:optionId}}});return;
    }
    if(optionId.startsWith("anytime-discard:") && this.observation.legalActions.some(action=>action.id===optionId)){
      const [,sourceId,generation]=optionId.split(":");
      this.send({type:"submitCommand",command:{matchId:this.lobby.matchId,commandId:crypto.randomUUID(),expectedVersion:this.observation.version,kind:"discardPowerRestriction",args:{sourceId,generation:Number(generation)}}});return;
    }
    if(optionId===UNDO_DISCARD && this.observation.legalActions.some(action=>action.id===optionId)){
      this.send({type:"submitCommand",command:{matchId:this.lobby.matchId,commandId:crypto.randomUUID(),expectedVersion:this.observation.version,kind:"undoDiscard",args:{}}});return;
    }
    if(optionId===TAKE_BACK && this.observation.legalActions.some(action=>action.id===optionId)){
      this.send({type:"submitCommand",command:{matchId:this.lobby.matchId,commandId:crypto.randomUUID(),expectedVersion:this.observation.version,kind:"takeBack",args:{}}});return;
    }
    const observation = this.observation;
    const decision = observation.pending?.decision;
    if (!decision) return;
    const optionIds = this.choiceSelection.choose(observation, optionId);
    if (!optionIds) { this.listeners.onObservation?.(this.observation); return; }
    this.submitChoice(observation, optionIds);
  }

  private submitChoice(observation: SeatObservation, optionIds: string[]): void {
    const decisionId = observation.pending?.decision?.decisionId, matchId = this.lobby?.matchId;
    if (!decisionId || !matchId) return;
    const commandId = crypto.randomUUID();
    this.pendingChoice = {
      commandId,
      version: observation.version,
      recipient: observation.recipient,
      // No answer usually means the connection died without saying so (a deploy behind a proxy): rejoin quietly, as for a closed one.
      timer: setTimeout(() => void this.recover("The table did not update after your selection."), CHOICE_UPDATE_TIMEOUT_MS),
    };
    // Publish intent locally before waiting for native apply, persistence or bots.
    if (!this.listeners.onChoiceSubmitted?.(this.choiceSelection.view(observation), optionIds))
      this.listeners.onObservation?.(observation);
    try {
      this.send({
        type: "submitCommand",
        command: {
          matchId,
          commandId,
          expectedVersion: observation.version,
          kind: "submitChoice",
          args: { decisionId, optionIds },
        },
      }, true);
    } catch {
      void this.recover("Your selection could not be sent to the table.");
    }
  }

  private clearPendingChoice(): void {
    if (this.pendingChoice) clearTimeout(this.pendingChoice.timer);
    this.pendingChoice = undefined;
  }

  /** A dropped table connection (a server restart or deploy): reconnect quietly before asking the player. */
  private async recover(message: string): Promise<void> {
    if (this.recovering) return;
    this.recovering = true;
    // A connection that went quiet may still look open: drop it, so the new one is the only one heard.
    const stale = this.socket; this.socket = null; stale?.close();
    this.clearPendingChoice();
    this.choiceSelection.retry();
    try {
      for (const delay of RECOVER_DELAYS_MS) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (this.disposed) return;
        let reconnected: boolean;
        try {
          reconnected = await this.reconnect();
        } catch {
          continue; // The server is still restarting; try again after the next delay.
        }
        if (!reconnected) break;
        await reloadIfClientChanged();
        return;
      }
    } finally {
      this.recovering = false;
    }
    if (!this.disposed) this.requireReconnect(message);
  }

  private requireReconnect(message: string): void {
    this.clearPendingChoice();
    this.choiceSelection.retry();
    this.listeners.onReconnectRequired?.(`${message} Use Reconnect to match to return.`);
  }

  choiceObservation(): SeatObservation | null {
    if (!this.observation) return null;
    if (this.playback.active) return { ...this.observation, legalActions: [],
      pending: this.observation.pending ? { ...this.observation.pending, youAreChooser: false, decision: null,
        publicPrompt: "Watching moves · Pause (P) or Next (N)" } : null };
    return markPartnerTargets(this.choiceSelection.view(this.observation));
  }

  async advancePracticeSetup(): Promise<void> {
    if (!this.lobby || this.lobby.lab || this.lobby.status !== "open") return;
    // Private rooms wait for the second seat before submitting decks.
    if (!this.lobby.matchId) return;
    if (!this.deckSubmitted) {
      await this.prepareSeat();
      return;
    }
    if (this.observation?.status === "setup" && this.observation.hand.length > 0 && !this.openingSubmitted) {
      await this.selectOpeningFromHand();
    }
  }

  dispose(): void {
    this.disposed = true;this.pendingMonitoredCommands.clear();
    this.clearPendingChoice();
    this.playback.reset();
    this.listeners.onMoveCue?.(null);
    this.resetCall();
    this.teardownVoice();
    this.socket?.close();
    this.socket = null;
  }

  clearSavedSession(): void {
    sessionStorage.removeItem(STORAGE_TOKEN);
    sessionStorage.removeItem(STORAGE_MATCH);
    sessionStorage.removeItem(STORAGE_NAME);
  }

  private rejectFinishedReconnect(): void {
    this.reconnecting = false;
    this.reconnectRejected = true;
    sessionStorage.removeItem(STORAGE_MATCH);
    this.dispose();
    this.listeners.onReconnectUnavailable?.();
  }

  /** Forget the table call entirely: a new table starts with nobody joined. */
  private resetCall(): void {
    this.callWanted = false;
    this.callSeats.clear();
  }

  private teardownVoice(clearCall=true): void {
    this.voice?.dispose();
    this.voice = null;
    this.voiceStarted = false;this.voiceScope=undefined;
    if(clearCall){this.voiceCall=null;this.voiceSuspendedForCall=false;}
    this.speakingSeats.clear();
    this.mutedSeats.clear();
    document.querySelectorAll("audio[data-voice-peer]").forEach((node) => node.remove());
  }

  private async beginSession(displayName: string): Promise<void> {
    this.disposed = false;
    this.reconnecting = false;
    this.reconnectRejected = false;
    this.clearPendingChoice();
    this.choiceSelection.retry();
    this.playback.reset();
    this.deckSubmitted = false;
    this.openingSubmitted = false;
    this.observation = null;
    this.lobby = null;
    this.chatMessages = [];
    this.resetCall();
    this.teardownVoice();
    this.clearSavedSession();
    this.listeners.onStatus?.("Opening session…");
    const session = (await fetch("/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName }),
    }).then(async (response) => {
      if (!response.ok) throw new Error("Please log in again to use the table.");
      return response.json();
    })) as { token: string };
    this.token = session.token;
    this.ensureSession(displayName);
    await this.connectSocket();
    this.send({ type: "authenticate", token: this.token, restoreMatch: false });
  }

  private ensureSession(displayName: string): void {
    sessionStorage.setItem(STORAGE_TOKEN, this.token);
    sessionStorage.setItem(STORAGE_NAME, displayName);
  }

  private connectSocket(): Promise<void> {
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${protocol}://${window.location.host}/ws`;
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      this.socket = socket;
      let opened = false;
      socket.addEventListener("open", () => { opened = true; resolve(); });
      socket.addEventListener("error", () => reject(new Error("WebSocket failed.")));
      socket.addEventListener("close", () => {
        if (this.disposed || this.socket !== socket) return;
        this.socket = null;
        if (!opened) reject(new Error("The table connection closed."));
        else if (this.reconnecting || (this.observation?.status === "playing" && this.lobby?.matchId))
          void this.recover("The table connection closed.");
      });
      socket.addEventListener("message", (event) => {
        if (this.socket !== socket) return;
        try {
          this.onMessage(JSON.parse(String(event.data)) as ServerMessage);
        } catch (error) {
          this.listeners.onError?.(error instanceof Error ? error.message : "Bad server message.");
        }
      });
    });
  }

  private send(message: ClientMessage, requireOpen = false): void {
    if (requireOpen && this.socket?.readyState !== WebSocket.OPEN) throw new Error("The table connection closed.");
    this.socket?.send(JSON.stringify(message));
  }

  private isCurrentMatch(matchId: string): boolean {
    return Boolean(this.lobby?.matchId && this.lobby.matchId === matchId);
  }

  private onMessage(message: ServerMessage): void {
    if (this.disposed || this.reconnectRejected) return;
    if(message.type==="commandResult"&&this.pendingMonitoredCommands.delete(message.commandId)){
      if(!message.ok)this.listeners.onError?.(message.error??"The monitored proposal changed. Review the current revision.");
      if(this.observation)this.listeners.onObservation?.(this.observation);return;
    }
    if(message.type==="voiceCall"){
      if(message.matchId!==this.lobby?.matchId)return;
      if(message.status==="ended"&&this.voiceCall&&this.voiceCall.status!=="ended"&&message.callId!==this.voiceCall.callId)return;
      if(message.status==="ended"&&this.voiceSuspendedForCall&&this.voiceCall?.status==="ended")return;
      if(message.status==="invited"&&this.voiceCall?.status==="active"&&message.callId!==this.voiceCall.callId)return;
      if(message.status==="invited"&&message.fromSeatId===this.lobby.you){this.voiceSuspendedForCall=true;this.teardownVoice(false);}
      const alreadyActive=message.status==="active"&&this.voiceCall?.callId===message.callId&&this.voiceScope===message.callId;
      this.voiceCall=message;
      if(message.status==="active"&&!alreadyActive){
        this.voiceSuspendedForCall=true;this.teardownVoice(false);this.voiceScope=message.callId;
        this.send({type:"voiceReady",matchId:message.matchId,callId:message.callId});
      }else if(message.status==="ended"){
        this.teardownVoice(false);this.voiceSuspendedForCall=false;void this.ensureVoice();
      }
      this.listeners.onVoiceCall?.(message);return;
    }
    if (message.type === "commandResult" && message.commandId === this.pendingChoice?.commandId) {
      if (!message.ok) {
        this.clearPendingChoice();
        this.choiceSelection.retry();
        this.listeners.onError?.(message.error ?? "The selection was rejected. Please try again.");
        if (this.observation) this.listeners.onObservation?.(this.observation);
      }
      return;
    }
    if (message.type === "error") {
      if(!message.code.startsWith("voice-"))this.pendingMonitoredCommands.clear();
      if(message.code==="voice-call-invite"&&(!this.voiceCall||this.voiceCall.status==="ended")){this.teardownVoice();void this.ensureVoice();this.listeners.onVoiceCall?.(null);}
      this.advancingTutorial = false;
      if (this.pendingChoice && message.code === "server") {
        this.requireReconnect("The server returned an error while confirming your selection.");
        return;
      }
      this.listeners.onError?.(message.message);
      return;
    }
    if (message.type === "chatError") {
      this.listeners.onChatError?.(message.message, message.clientMsgId);
      return;
    }
    if (message.type === "chatHistory") {
      if (!this.isCurrentMatch(message.matchId)) return;
      this.chatMessages = message.messages.filter(entry => this.isCurrentMatch(entry.matchId));
      this.listeners.onChatHistory?.(this.chatMessages);
      return;
    }
    if (message.type === "chatMessage") {
      if (!this.isCurrentMatch(message.message.matchId)) return;
      this.chatMessages = [...this.chatMessages, message.message].slice(-100);
      this.listeners.onChatMessage?.(message.message);
      return;
    }
    if (message.type === "voiceSpeaking") {
      if (!this.isCurrentMatch(message.matchId)) return;
      if(message.callId!==this.voiceScope)return;
      if (message.speaking) this.speakingSeats.add(message.seatId);
      else this.speakingSeats.delete(message.seatId);
      this.listeners.onVoiceSpeaking?.(message.seatId, message.speaking);
      return;
    }
    if (message.type === "voiceMute") {
      if (!this.isCurrentMatch(message.matchId)) return;
      if(message.callId!==this.voiceScope)return;
      this.mutedSeats.set(message.seatId, message.muted);
      this.listeners.onVoiceMute?.(message.seatId, message.muted);
      return;
    }
    if (message.type === "voicePeer") {
      if (!this.isCurrentMatch(message.matchId)) return;
      void this.onVoicePeer(message);
      return;
    }
    if (message.type === "voiceSignal") {
      if (!this.isCurrentMatch(message.matchId)) return;
      if(message.callId===this.voiceScope)void this.voice?.handleSignal(message.fromSeatId, message.signal);
      return;
    }
    if (message.type === "lobby") {
      if (this.reconnecting && message.lobby.status === "finished") {
        this.rejectFinishedReconnect();
        return;
      }
      const changedLobby = this.lobby?.lobbyId && message.lobby.lobbyId && this.lobby.lobbyId !== message.lobby.lobbyId;
      const changedMatch = this.lobby?.matchId && this.lobby.matchId !== message.lobby.matchId;
      if (changedLobby || changedMatch) {
        this.clearPendingChoice();
        this.choiceSelection.retry();
        this.playback.reset();
        this.observation = null;
        this.deckSubmitted = false;
        this.openingSubmitted = false;
        this.chatMessages = [];
        this.resetCall();
        this.teardownVoice();
      }
      this.lobby = message.lobby;
      if (message.lobby.status === "finished") sessionStorage.removeItem(STORAGE_MATCH);
      else if (message.lobby.matchId && this.observation?.status !== "finished") sessionStorage.setItem(STORAGE_MATCH, message.lobby.matchId);
      this.listeners.onLobby?.(message.lobby);
      if (message.lobby.lab) {
        if (!this.observation) {
          this.listeners.onStatus?.(message.lobby.labNote ? `Mechanic lab · ${message.lobby.labNote}` : "Mechanic lab");
        }
      } else {
        const code = message.lobby.privateCode ? ` · code ${message.lobby.privateCode}` : "";
        this.listeners.onStatus?.(
          message.lobby.status === "playing"
            ? "Match in progress"
            : message.lobby.status === "finished"
              ? "Match finished"
              : `Lobby ${message.lobby.status}${code}`,
        );
      }
      if (message.lobby.matchId && !this.observation) {
        this.send({ type: "requestSnapshot", matchId: message.lobby.matchId });
      }
      return;
    }
    if (message.type === "projection") {
      if(message.matchId && (!this.lobby || message.matchId!==this.lobby.matchId))return;
      if (this.reconnecting && message.observation.status === "finished") {
        this.rejectFinishedReconnect();
        return;
      }
      this.reconnecting = false;
      if (message.tutorial && this.tutorial && this.observation &&
        (message.observation.version < this.observation.version || message.tutorial.revision < this.tutorial.revision ||
          (message.observation.version === this.observation.version && message.tutorial.revision === this.tutorial.revision))) return;
      this.tutorial = message.tutorial;
      this.advancingTutorial = false;
      if (this.pendingChoice && (message.observation.recipient !== this.pendingChoice.recipient ||
          message.observation.version > this.pendingChoice.version)) this.clearPendingChoice();
      // Same-version snapshots cannot unlock a command still awaiting authority.
      // ChoiceSelection resets itself when recipient/version/decision changes.
      if (message.observation.status === "finished") sessionStorage.removeItem(STORAGE_MATCH);
      else if (this.lobby?.matchId && this.observation?.status !== "finished") sessionStorage.setItem(STORAGE_MATCH, this.lobby.matchId);
      // Lessons have their own revision and may change without a rules command.
      if (message.tutorial) this.playback.reset();
      // Older practice snapshots retain the formerly garbled generated name.
      // Repair that exact prefix before any HUD, inspector or playback uses it.
      this.playback.receive({ ...message.observation, factions: message.observation.factions.map(seat => ({
        ...seat, displayName: seat.displayName.replace(/^Computer \u00c2\u00b7 /, "Computer · "),
      })) });
      if (this.socialEnabled()) void this.ensureVoice();
    }
  }

  private async onVoicePeer(message: Extract<ServerMessage, { type: "voicePeer" }>): Promise<void> {
    if (!this.socialEnabled()) return;
    if (!message.callId) {
      // The table-call roster reaches every human seat, joined or not.
      this.callSeats = new Set(message.peers.map((peer) => peer.seatId));
      if (!this.voiceScope) for (const seatId of [...this.speakingSeats]) if (!this.callSeats.has(seatId)) this.speakingSeats.delete(seatId);
      this.listeners.onVoiceStatus?.(this.voiceStatus);
    }
    if (message.callId!==this.voiceScope||this.voiceSuspendedForCall&&!message.callId) return;
    const scope=message.callId;
    for (const peer of message.peers) this.mutedSeats.set(peer.seatId, peer.muted);
    // Audio connects only for a player who asked to be in the table call.
    if (!scope && (!this.callWanted || !message.peers.some((peer) => peer.seatId === message.you))) return;
    if (!this.voice) {
      this.voice = new VoiceSession({
        onSignal: (toSeatId, signal) => this.forwardSignal(toSeatId, signal),
        onSpeaking: (speaking) => {
          if (!this.lobby?.matchId || !this.lobby.you) return;
          this.send({ type: "voiceSpeaking", matchId: this.lobby.matchId, speaking,...(scope?{callId:scope}:{}) });
        },
        onStatus: (status, detail) => {
          this.voiceStatus = status;
          this.listeners.onVoiceStatus?.(status, detail);
        },
      });
      this.voice.setOutputMuted(this.soundMuted);
    }
    const voice = this.voice;
    await voice.start(
      message.you,
      message.peers.map((peer) => peer.seatId),
      message.iceServers,
    );
    // Leaving the call while the microphone prompt is open tears this audio down.
    if (!this.disposed && this.voice === voice && this.isCurrentMatch(message.matchId) && this.voiceScope === scope) {
      this.send({ type: "voiceMute", matchId: message.matchId, muted: voice.isMuted,...(scope?{callId:scope}:{}) });
    }
  }

  private forwardSignal(toSeatId: string, signal: VoiceSignalPayload): void {
    if (!this.lobby?.matchId) return;
    this.send({ type: "voiceSignal", matchId: this.lobby.matchId, toSeatId, signal,...(this.voiceScope?{callId:this.voiceScope}:{}) });
  }
}
