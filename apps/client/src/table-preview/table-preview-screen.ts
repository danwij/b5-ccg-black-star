import {CardSurfaceBatches} from "./card-surface-batches";
import { cardSizeFactor } from "../card-size";
import { freezeWorldMatrices, thawWorldMatrices } from "./stationary-transforms";
import { freezeStaticTableMaterial } from "./static-material";
import { InspectionFaces } from "./inspection-faces";
import { cardAttachments } from "../card-attachments";
import { chaosTokenLabel } from "./chaos-token";
import { InactiveFaceCache } from "./inactive-face-cache";
import { phoneActions, phoneHandSize, type PhoneSheet } from "./phone-table";
import type { TutorialArea } from "@b5/protocol";
import { tutorialAreaLabels, type TutorialTarget } from "../tutorial-highlight";
import { bindTouchTaps } from "../touch-tap";
import { actionSheetLayout, actionSheetImage } from "../action-phase-sheet";
import { DESKTOP_CHAT_WIDTH } from "../table-chat-layout";
import { actionMenuAttentionStyle, decisionActionAppearance, DecisionDockPlacement, foldedPromptSize, layoutTurnActionPrompt, SUSTAIN_CHECKBOX_INSET, turnPromptPage, type TurnActionPrompt, type PromptRect } from "../turn-action-prompt";
import { insideChrome, tableChromeLayout } from "./table-chrome-layout";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { CardPlacementPreview, SeatObservation, VisualPlacementRequest } from "@b5/rules-api";
import { createVisualCardPoseResolver, placementPose, placementTargetGeometry, visualCardPose } from "./placement-geometry";
import type { MatchPresentation } from "./match-presentation";
import type { LivePlacement } from "./live-placement";
import { InfluenceCrystals, powerCalculationText, type CrystalInfluence } from "./influence-crystals";
import type { TableGraphics } from "../table-graphics";
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  Engine,
  FreeCamera,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  RenderTargetTexture,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  Viewport,
  type AbstractMesh,
} from "@babylonjs/core";
import {
  AdvancedDynamicTexture,
  Button,
  Checkbox,
  Control,
  Rectangle,
  Image as GuiImage,
  ScrollViewer,
  Slider,
  StackPanel,
  TextBlock,
} from "@babylonjs/gui";
import type { DiscardPileView } from "../discard-pile";
import { discardCardLabel, discardPileNote } from "../discard-pile";
import { layoutReplayTransport, REPLAY_HEADER_HEIGHT, replayTransportHeight, type ReplayTransportState } from "../replay-transport";
import { resourceHudLayout } from "../player-resources";
import { fitGuiResolution } from "./gui-resolution";
import { applyHardwareScaling, currentDevicePixelRatio, FULL_MAX_PIXEL_RATIO } from "./render-scale";
import { pickCardMesh } from "./card-picking";
import { targetingLayout } from "./targeting-layout";
import { StarAmbience } from "./star-ambience";
import { buildBabylonStation } from "./babylon-station";
import { buildElderShipMarkers } from "./elder-ships";
import { tensionTableView } from "./tension-table";
import { installPartialGuiUpload, type GuiUploadStats } from "./gui-partial-upload";
import { TableStatusWidget } from "./table-status-widget";
import { InfluenceCounter } from "./influence-counter";
import { influenceColumnSlot } from "./influence-layout";
import { BOARD_FACE_WIDTH, CARD_BACK_URL, renderFaceCanvases, yieldTableWork } from "./card-textures";
import { damageLesson, damageLessonText, layoutDamageBadge } from "../damage-lesson";
import { projectToCanvas } from "./screen-projection";
import { cardTextOutlineLabel, cycleCardTextOutline, getCardTextOutline } from "../card-text-outline";
import { cycleCardTextTexture, getCardTextTexture } from "../card-text-texture";
import { getCardStyle } from "../card-style";
import { loadCollapsedSections, loadPanelPlaces, loadTableTheme, saveCollapsedSections, tableThemeSpec, tintContext } from "../table-theme";
import { TableThemeLayer } from "./table-theme-layer";
import { createTurnRecap, sessionRecapStore, tableStory } from "./table-story";
import { actingStatus } from "../multiplayer-hud";
import { randomPreviewDecks } from "./demo-deck";
import {
  actionAvailability,
  closeInspect,
  createDemoState,
  cycleCamera,
  draw,
  inspectSelected,
  playSelected,
  resetDemo,
  selectCard,
  selectStep,
  snapMotion,
  standingReason,
  toggleReducedMotion,
  zoneCounts,
  type CommandResult,
  type DemoState,
  type DemoCard,
} from "./demo-state";
import {
  CARD_HEIGHT,
  CARD_THICKNESS,
  CARD_WIDTH,
  fieldRegion,
  frameCamera,
  hoverPose,
  handFocusPose,
  handDragPose,
  inspectPose,
  tableDivider,
  motionDuration,
  pileZ,
  pileExtraHeight,
  boardFarLeft,
  setSideColumnFree,
  discardPosition,
  projectNdc,
  sampleCardMotion,
  sampleHoverMotion,
  type CameraFrame,
  type CardPose,
} from "./poses";
import { HANDOFF_ARRIVE_MS, HANDOFF_BANNER_MS, HANDOFF_LEAVE_MS, HANDOFF_SHIFT, handoffAside, type OpponentHandoff } from "./opponent-handoff";
import { raceTone } from "./table-theme-layer";

export interface TablePreviewHandlers {
  showCommandMenu?: boolean;
  onExit: () => void;
  onAccessibility: () => void;
  onContextLost: () => void;
  onFrame?: () => void;
}

export interface LiveTableView {
  matchHeaderVisible?: boolean;
  /** Created only with the admin command-menu preference enabled. */
  showCommandMenu?: boolean;
  /** Authorized cards across all seats, including attachments outside the focused board. */
  attachmentCards?: readonly import("@b5/rules-api").PublicCard[];
  conflictBriefings?: ReadonlyMap<string, string>;
  turnPrompt?: TurnActionPrompt | null;
  boardChoiceActions?: PreviewAction[];
  presentation: MatchPresentation;
  /** The seat's own view of the match; a themed table reads its conflicts and what changed from it. */
  observation?: SeatObservation;
  status: string;
  summary?: string;
  decisionFocus?: { prompt: string; refs: ReadonlySet<string> };
  actions: PreviewAction[];
  discardPiles?: DiscardPileView[];
  onAction: (id: string) => void;
  onCard: (id: string) => void;
  /** Read-only inspection bypasses any active board-target selection. */
  onInspectCard?: (id: string) => void;
  /** Viewer hook: browsing a card can suspend replay without changing live play. */
  onPreview?: () => void;
  legalCardRefs?: ReadonlySet<string>;
  targetCardRefs?: ReadonlySet<string>;
  placements?: ReadonlyMap<string, LivePlacement[]>;
  /** Read-only film bar. Absent during a live match. */
  transport?: ReplayTransportState;
  /** Set on the one update where following the acting player turned the table to another opponent. */
  handoff?: OpponentHandoff;
}

export interface PreviewAction {
  id: string;
  label: string;
  disabled: boolean;
}

export interface PreviewStats {
  frameTimesMs: number[];
  textureCount: number;
  running: boolean;
  userAgent: string;
  /** Fullscreen GUI texture uploads, and a parity check for QA. */
  guiUpload?: GuiUploadStats;
}

declare global {
  interface Window {
    __b5TablePreview?: PreviewStats;
  }
}

interface CardNodes {
  root: TransformNode;
  outline: AbstractMesh;
  pickable: AbstractMesh[];
  edge: AbstractMesh;
  front: AbstractMesh;
  back: AbstractMesh;
}

const CAMERA_LABEL: Record<DemoState["camera"], string> = {
  low: "Low 35°",
  medium: "Medium 50°",
  high: "High 65°",
};

type PreviewStyle = "place" | "side";
type InfluenceKey = "babylon5Influence" | "vorlonInfluence" | "shadowInfluence";

/**
 * Shared Babylon table renderer. Live matches use an authorized projection and
 * delegate commands to MatchSession; isolated preview commands stay in demo-state.
 */
export class TablePreviewScreen {
  private live: LiveTableView | null = null;
  private quality: TableGraphics = "full";
  private liveStatus: TextBlock | null = null;
  private influenceCrystals: InfluenceCrystals | null = null;
  private liveScores: TextBlock | null = null;
  private liveScorePanel: Rectangle | null = null;
  private liveScoreRect: { x: number; y: number; w: number; h: number } | null = null;
  private readonly tableTheme = tableThemeSpec(loadTableTheme());
  /** Where the player put this theme's panels. The table is rebuilt when settings change, so reading once is enough. */
  private readonly panelPlaces = loadPanelPlaces(loadTableTheme());
  /** The status panel takes the side the lists do not. */
  private get statusLeft(): boolean { return this.panelPlaces.lists === "right"; }
  /** Room a news strip along the top takes from what stands under it. */
  private get newsInset(): number { return this.tableTheme && this.tableTheme.recap !== "panel" && this.panelPlaces.news === "top" ? 28 : 0; }
  private themeLayer: TableThemeLayer | null = null;
  private readonly turnRecap = createTurnRecap(sessionRecapStore());
  private themedObservation: SeatObservation | undefined;
  private liveActions: StackPanel | null = null;
  private turnPromptPanel: Rectangle | null = null;
  private turnPromptAttention: Button | null = null;
  private turnPromptPulse = 0;
  private turnPromptRect: PromptRect | null = null;
  private turnPromptKey = "";
  private turnPromptPageIndex = 0;
  private cancelActionArt?: () => void;
  private turnPromptContext = "";
  private dismissedTurnPrompt = "";
  private expandedTurnPrompt = "";
  private readonly decisionDock = new DecisionDockPlacement();
  private readonly turnPromptButtons = new Map<string, Button>();
  private readonly promptPreviewRefs = new Map<string, string>();
  private dialogueHover: string | null = null;
  private discardBrowser: Rectangle | null = null;
  private discardBrowserSeat: string | null = null;
  private discardBrowserKey = "";
  private controlPanel: Rectangle | null = null;
  private controlScroll: ScrollViewer | null = null;
  private controlStack: StackPanel | null = null;
  private drawerButton: Button | null = null;
  private menuTab: Button | null = null;
  private compactActions: StackPanel | null = null;
  private discardScroll: ScrollViewer | null = null;
  private discardList: StackPanel | null = null;
  private readonly discardButtons = new Map<string, Button>();
  private drawerExpanded = false;
  private phoneSheet: PhoneSheet = "actions";
  private handButton: Button | null = null;
  private moreButton: Button | null = null;
  private phoneHud: Rectangle | null = null;
  private phoneHudText: TextBlock | null = null;
  private readonly phoneResourceLabels = new Map<string, TextBlock>();
  private handScroll: ScrollViewer | null = null;
  private handStack: StackPanel | null = null;
  private handKey = "";
  private readonly handButtons = new Map<string, Button>();
  private readonly phoneButtons = new Map<string, Button>();
  private touchInput: ReturnType<typeof bindTouchTaps> | null = null;
  private touchEpoch = 0;
  private powerScroll: ScrollViewer | null = null;
  private powerBody: TextBlock | null = null;
  private powerClose: Button | null = null;
  private transportBar: Rectangle | null = null;
  private transportCaptionBack: Rectangle | null = null;
  private transportCaption: TextBlock | null = null;
  private transportBack: Button | null = null;
  private transportPerspective: Button | null = null;
  private transportExport: Button | null = null;
  private transportPlay: Button | null = null;
  private transportPrevious: Button | null = null;
  private transportNext: Button | null = null;
  private transportSlider: Slider | null = null;
  private transportSync = false;
  private readonly frontMaterials = new Map<string, StandardMaterial>();
  /** `elapsed` starts below zero for a delayed tween; `ms` overrides the usual 450 ms. */
  private readonly liveTweens = new Map<string, { from: CardPose; to: CardPose; elapsed: number; ms?: number }>();
  /** The previous opponent's cards sliding off the table, disposed when they are gone. */
  private leavingCards: { nodes: CardNodes; x: number; scale: [number, number, number]; side: number; elapsed: number }[] = [];
  private handoffBanner: { control: Rectangle; elapsed: number } | null = null;
  private shadows: ShadowGenerator | null = null;
  private cardTemplates: Record<"edge" | "plane" | "outline", import("@babylonjs/core").Mesh> | null = null;
  private liveUpdateToken = 0;
  private lastRenderedFrameAt = 0;
  private damageLayoutRevision = 0;
  private damageLayoutCache?: {
    revision: number; state: DemoState; live: LiveTableView; hover: string | null; inspecting: string | null;
    width: number; height: number;
  };

  static async createLive(canvas: HTMLCanvasElement, handlers: TablePreviewHandlers, live: LiveTableView, quality: TableGraphics, signal?: AbortSignal): Promise<TablePreviewScreen> {
    const screen = new TablePreviewScreen(canvas, handlers);
    screen.live = live;
    screen.quality = quality;
    const abort = () => screen.dispose();
    if (signal?.aborted) throw new Error("Table loading canceled.");
    signal?.addEventListener("abort", abort, { once: true });
    try { await screen.build([], Math.random); return screen; }
    catch (error) { screen.dispose(); throw error; }
    finally { signal?.removeEventListener("abort", abort); }
  }

  private choiceSubmissionPrompt = "";
  private choiceSubmissionPanel: Rectangle | null = null;
  private choiceSubmissionRefs: ReadonlySet<string> | null = null;

  /** A local receipt, kept on-screen until the next authoritative redraw. */
  showChoiceSubmission(prompt: string, refs: ReadonlySet<string>): void {
    if (!this.ui || !this.state) return;
    this.requestRender();
    this.choiceSubmissionPanel?.dispose();
    this.choiceSubmissionRefs = refs;
    this.choiceSubmissionPrompt = prompt;
    if (this.live) this.live = {...this.live,boardChoiceActions:[],placements:new Map(),turnPrompt:undefined};
    this.turnPromptPanel?.dispose();this.turnPromptPanel=null;this.turnPromptRect=null;this.turnPromptButtons.clear();this.turnPromptKey="";
    const panel = new Rectangle("choice-submission");
    panel.widthInPixels = Math.min(480, Math.max(1, (this.canvas.clientWidth || 1280) - 24));panel.heightInPixels=64;
    panel.horizontalAlignment=Control.HORIZONTAL_ALIGNMENT_LEFT;panel.verticalAlignment=Control.VERTICAL_ALIGNMENT_TOP;
    panel.leftInPixels=Math.max(12,((this.canvas.clientWidth || 1280)-panel.widthInPixels)/2);panel.topInPixels=Math.max(this.chromeLayout().board.y,this.resourceHud().height)+12;
    panel.background="#102018";panel.color="#f5cf72";panel.thickness=2;panel.cornerRadius=8;panel.zIndex=40;panel.isPointerBlocker=true;
    const text=bodyText("choice-submission-text",16,48);text.text=prompt;text.textWrapping=true;text.widthInPixels=panel.widthInPixels-24;
    panel.addControl(text);this.ui.addControl(panel);this.choiceSubmissionPanel=panel;
    for(const [id,nodes] of this.nodes){thawWorldMatrices([nodes.outline]);nodes.outline.setEnabled(refs.has(id));if(refs.has(id))nodes.outline.scaling.setAll(1.08);freezeWorldMatrices([nodes.outline]);}
    this.handlers.onAccessibility();
  }

  async updateLive(live: LiveTableView): Promise<void> {
    if (this.closing || !this.scene || !this.state) return;
    this.touchInput?.cancel(); this.touchEpoch++;
    this.cancelDrag();
    this.clearDestinations();
    this.choiceSubmissionPanel?.dispose();this.choiceSubmissionPanel=null;this.choiceSubmissionRefs=null;this.choiceSubmissionPrompt="";
    // Dialogue-only faces have no table material to evict when a page changes.
    for (const { id } of this.live?.presentation.faces ?? []) {
      if (live.presentation.publicCards.has(id) || this.faceTextures.has(id)) continue;
      this.faces.delete(id); this.faceCanvases.delete(id); this.faceUrls.delete(id); this.cachedFaces.delete(id);
    }
    this.live = live;
    const token = ++this.liveUpdateToken;
    const pilePointer = this.pileHover?.event;
    const resumeHover = this.suspendHover();
    const nextCards = new Map(live.presentation.state.cards.map(card => [card.instanceId, card]));
    const handoff = live.handoff && !this.state.reducedMotion ? live.handoff : undefined;
    // A newer handoff replaces one still running rather than queueing behind it.
    if (handoff) this.finishHandoff();
    // Withdraw departed or newly concealed faces immediately; keep every other card visible while artwork loads.
    for (const [id, nodes] of this.nodes) {
      const next = nextCards.get(id);
      const old = this.state.cards.find(card => card.instanceId === id);
      if (!next || next.definitionId === "hidden" && old?.definitionId !== "hidden") {
        this.shadows?.removeShadowCaster(nodes.edge);
        if (handoff && !next && old?.seat === "opponent") {
          for (const mesh of nodes.pickable) mesh.isPickable = false;
          const s = nodes.root.scaling;
          this.leavingCards.push({ nodes, x: nodes.root.position.x, scale: [s.x, s.y, s.z], side: handoff.direction, elapsed: 0 });
        } else nodes.root.dispose();
        this.nodes.delete(id); this.displayed.delete(id); this.liveTweens.delete(id);
      }
    }
    const faceOutline = getCardTextOutline(), faceTextTexture = getCardTextTexture(), faceStyle = getCardStyle();
    for (const face of live.presentation.faces) {
      if (this.faceCanvases.has(face.id)) continue;
      const stamp = JSON.stringify([face, faceOutline, faceTextTexture, faceStyle]);
      const canvas = this.inactiveFaces.take(face.id, stamp);
      if (canvas) { this.faceCanvases.set(face.id, canvas); this.cachedFaces.set(face.id, stamp); }
    }
    const changedFaces = live.presentation.faces.filter(face => JSON.stringify([face, faceOutline, faceTextTexture, faceStyle]) !== (this.cachedFaces.get(face.id) ?? (this.faces.has(face.id) ? JSON.stringify([this.faces.get(face.id),faceOutline,faceTextTexture,faceStyle]) : undefined)));
    // Apply the acknowledged board immediately. New cards get a readable fallback
    // while artwork loads; overlapping live updates must not starve their meshes.
    this.state = { ...live.presentation.state, camera: this.state.camera, reducedMotion: this.state.reducedMotion };
    this.buildCards(this.scene, this.faceCanvases, this.shadows);
    for (const card of this.state.cards) {
      const to = this.poseOf(card.instanceId), from = this.displayed.get(card.instanceId);
      if (handoff && !from && card.seat === "opponent") {
        // The new opponent's cards wait off the far side until the old ones have cleared.
        const aside = handoffAside(to, -handoff.direction);
        this.applyPose(card.instanceId, aside, true);
        this.liveTweens.set(card.instanceId, { from: aside, to, elapsed: -HANDOFF_LEAVE_MS, ms: HANDOFF_ARRIVE_MS });
      } else if (!from || this.state.reducedMotion) {
        this.liveTweens.delete(card.instanceId); this.applyPose(card.instanceId, to);
      } else if (JSON.stringify(this.liveTweens.get(card.instanceId)?.to) !== JSON.stringify(to)) {
        if (JSON.stringify(from) !== JSON.stringify({ ...to, scale: to.scale ?? 1 }))
          this.liveTweens.set(card.instanceId, { from, to, elapsed: 0 });
        else { this.liveTweens.delete(card.instanceId); this.applyPose(card.instanceId, to); }
      }
    }
    // The hand tray already keys its content and layout; opponent switches
    // must not recreate unchanged GUI images or reset hand navigation.
    this.syncView();
    if (live.handoff) this.showHandoffBanner(live.handoff);
    resumeHover();
    if (pilePointer) this.onCanvasMove(pilePointer);
    const paintedFaces = new Map(changedFaces.map(face => [face.id, face]));
    const published = new Set<string>();
    const publishFace = (id: string, canvas: HTMLCanvasElement, face = paintedFaces.get(id)): void => {
      if (this.closing || token !== this.liveUpdateToken) return;
      this.faceCanvases.set(id, canvas); this.faceUrls.delete(id);
      const texture = this.faceTextures.get(id);
      if (texture) {
        const scale = this.quality === "reduced" ? 0.5 : 1;
        const width = Math.round(canvas.width * scale), height = Math.round(canvas.height * scale);
        const previousSize = texture.getSize();
        if (previousSize.width !== width || previousSize.height !== height) texture.scaleTo(width, height);
        const size = texture.getSize();
        const ctx = texture.getContext() as CanvasRenderingContext2D;
        ctx.clearRect(0, 0, size.width, size.height); ctx.drawImage(canvas, 0, 0, size.width, size.height);
        texture.update(true);
        this.requestRender();
      }
      if (face) {
        this.faces.set(id, face);
        this.cachedFaces.delete(id); this.cachedFaces.set(id, JSON.stringify([face, faceOutline, faceTextTexture, faceStyle]));
      }
      published.add(id);
    };
    // Publish each finished face, charging its upload to the composition slice.
    // Artwork lookahead continues while the browser renders between slices.
    const canvases = changedFaces.length
      ? await renderFaceCanvases(changedFaces, faceOutline, faceTextTexture, true, this.boardFaceWidth(), () => !this.closing && token === this.liveUpdateToken,
        { sliceMs: 8, framePaced: true, lastFrameTime: () => this.lastRenderedFrameAt, onFace: (face, canvas) => publishFace(face.id, canvas, face) }) : new Map<string, HTMLCanvasElement>();
    if (this.closing || token !== this.liveUpdateToken) return;
    // Support non-streaming producers without uploading streamed faces twice.
    const remaining = [...canvases].filter(([id]) => !published.has(id));
    let uploadsRemaining = remaining.length;
    let uploadSliceStarted = performance.now();
    for (const [id, canvas] of remaining) {
      if (this.closing || token !== this.liveUpdateToken) return;
      publishFace(id, canvas);
      if (--uploadsRemaining > 0 && performance.now() - uploadSliceStarted >= 8) {
        await yieldTableWork(); uploadSliceStarted = performance.now();
      }
    }
    if (this.closing || token !== this.liveUpdateToken) return;
    this.faces.clear();
    for (const face of live.presentation.faces) this.faces.set(face.id, face);
    const definitions = new Set(this.state.cards.map(card => card.definitionId));
    for (const [id, material] of this.frontMaterials) if (!definitions.has(id) && this.frontMaterials.size > Math.max(32,definitions.size)) {
      const canvas = this.faceCanvases.get(id), stamp = this.cachedFaces.get(id);
      if (canvas && stamp) this.inactiveFaces.park(id, stamp, canvas);
      material.dispose(false, true); this.frontMaterials.delete(id); this.faceTextures.delete(id);
      this.faceCanvases.delete(id); this.faceUrls.delete(id); this.cachedFaces.delete(id);
    }
    // The acknowledged board and controls were already synchronized above.
    // Only newly painted faces can change hand thumbnails after that pass.
    if (canvases.size) {
      // A preview held through the update still shows its old face until it is resumed.
      const resumeRepainted = this.suspendHover();
      this.handKey = ""; this.syncView();
      resumeRepainted();
    }
  }

  private syncTheme(): void {
    const observation = this.live?.observation;
    if (!this.themeLayer || !observation) return;
    const chrome = this.chromeLayout();
    // A phone's lists sit between its status strip and its bottom bar, and step aside for an open sheet; the administrator's open menu lists the same things itself.
    this.themeLayer.layout(this.canvas.clientWidth || 1280, this.canvas.clientHeight || 800, chrome.compact, this.leftTaken() ?? 0,
      chrome.compact ? chrome.board.y : 0, chrome.compact ? chrome.panel.h : 0, chrome.compact ? !this.drawerExpanded : !chrome.board.x,
      this.roomBeside(this.statusLeft ? "right" : "left"));
    if (observation === this.themedObservation) return;
    this.themedObservation = observation;
    this.themeLayer.update(tableStory(observation, this.turnRecap(observation), actingStatus(observation)), this.crystalValues(), Boolean(this.live?.matchHeaderVisible));
  }

  private syncLiveControls(): void {
    if (!this.live) return;
    this.syncTheme();
    this.syncControlPanel();
    if (this.liveStatus) this.liveStatus.text = this.live.summary ?? this.live.status.split("\n\n").slice(0, 2).join("\n");
    if (this.liveScores && this.liveScorePanel) {
      const prompt = this.live.turnPrompt ? undefined : this.live.decisionFocus?.prompt;
      const resources = this.allPlayerValues();
      const text = [prompt, resources.length<=2 ? this.live.presentation.diplomaticStates : ""].filter(Boolean).join("\n\n");
      this.liveScores.text = text;
      this.liveScorePanel.isVisible = Boolean(text) && !this.chromeLayout().compact;
      this.liveScorePanel.color = prompt ? "#f5cf72" : "#8aa0b4";
      // The strip takes the room between the lists and the relations panel, so it lies under neither.
      const canvasWidth = this.canvas.clientWidth || 1280;
      let from = 16, to = canvasWidth - 16;
      for (const taken of [this.themeLayer?.listsRect, this.statusWidgetRect()]) if (taken && taken.y < 140) {
        if (taken.x + taken.w / 2 < canvasWidth / 2) from = Math.max(from, taken.x + taken.w + 12); else to = Math.min(to, taken.x - 12);
      }
      const width = Math.max(100, Math.min(to - from, canvasWidth - 312));
      this.liveScorePanel.leftInPixels = to - canvasWidth;
      const charsPerLine = Math.max(8, Math.floor((width - 24) / 9));
      const lines = text.split("\n").reduce((count, line) => count + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
      this.liveScorePanel.height = `${24 + lines * 24}px`;
      this.liveScorePanel.width = `${width}px`;
      this.liveScoreRect = this.liveScorePanel.isVisible ? { x: to - width, y: 12, w: width, h: 24 + lines * 24 } : null;
    }
    if (!this.liveActions || !this.liveStatus) {
      this.syncTransport(); this.syncDiscardBrowser(); this.fitControlPanel(); this.paintFocus();
      return;
    }
    const compact = this.chromeLayout().compact;
    this.liveStatus.isVisible = !compact;
    const actions = compact ? this.visiblePhoneActions() : this.getActions().filter(action => action.id !== "drawer" && !action.id.startsWith("select:") && !action.id.startsWith("target:") && !action.id.startsWith("inspect:") && action.id !== "discard:close");
    this.syncActionControls(actions, compact);
    this.syncTransport();
    this.fitControlPanel();
    this.syncDiscardBrowser();
    this.syncTurnPrompt();
    this.paintFocus();
  }

  private liveActionControls?: { panel: StackPanel; compact: boolean; prompt?: TextBlock;
    details: TextBlock; labels: Map<string, string>; order: Control[] };

  private syncActionControls(actions: readonly PreviewAction[], compact: boolean): void {
    const panel = this.liveActions;
    if (!panel || !this.live) return;
    // The More sheet embeds a dynamic tension table; retain its existing rebuild.
    const rebuild = compact && this.phoneSheet === "more";
    let controls = this.liveActionControls;
    if (rebuild || !controls || controls.panel !== panel || controls.compact !== compact) {
      for (const child of [...panel.children]) child.dispose();
      this.buttons.clear();
      const prompt = compact ? bodyText("phone-decision", 15, 48) : undefined;
      if (prompt) { prompt.resizeToFit = true; panel.addControl(prompt); }
      const details = bodyText("match-details", 14, 100); details.resizeToFit = true;
      controls = { panel, compact, prompt, details, labels: new Map(), order: [] };
      this.liveActionControls = rebuild ? undefined : controls;
      if (rebuild) this.addPhoneTensionTable(panel);
    }
    if (controls.prompt) {
      controls.prompt.width = `${(this.canvas.clientWidth || 390) - 32}px`;
      controls.prompt.text = this.phoneSheet === "actions" ? this.currentDecision() : "Table controls and public information";
    }
    const wanted = new Set(actions.map(action => action.id));
    for (const [id, button] of this.buttons) if (!wanted.has(id)) {
      button.dispose(); this.buttons.delete(id); controls.labels.delete(id);
    }
    const buttons = actions.map(action => {
      let button = this.buttons.get(action.id);
      // A changed label can change decision styling. Recreate that button only.
      if (!button || controls!.labels.get(action.id) !== action.label) {
        button?.dispose(); button = this.makeButton(action.id, action.label);
        this.buttons.set(action.id, button); controls!.labels.set(action.id, action.label);
      }
      button.isEnabled = !action.disabled;
      button.height = `${Math.max(44, Math.ceil(action.label.length / 25) * 20 + 16)}px`;
      if (button.textBlock) button.textBlock.textWrapping = true;
      return button;
    });
    controls.details.text = !compact || this.phoneSheet === "more" ? this.live.status.split("\n\n").slice(2).join("\n\n") : "Tap Hand to inspect a card and choose an enabled action.";
    if (rebuild) {
      for (const button of buttons) panel.addControl(button);
      panel.addControl(controls.details);
    } else {
      const order: Control[] = [...(controls.prompt ? [controls.prompt] : []), ...buttons, controls.details];
      if (order.length !== controls.order.length || order.some((control, i) => control !== controls!.order[i])) {
        for (const child of [...panel.children]) panel.removeControl(child);
        for (const child of order) panel.addControl(child);
        controls.order = order;
      }
    }
  }

  private chatSheetOpen = false;
  private sideChatOpen = false;
  setChatSheetOpen(open: boolean, side = false): void {
    if (this.chatSheetOpen === open && this.sideChatOpen === side) return;
    this.sideChatOpen = side;
    this.chatSheetOpen = open; this.syncTurnPrompt();
  }

  private syncTurnPrompt(): void {
    if (this.choiceSubmissionRefs) return;
    const prompt = this.live?.turnPrompt;
    const visible = !this.chatSheetOpen && !(prompt?.actionPhase && this.chromeLayout().compact && this.drawerExpanded) && prompt && !this.discardBrowserSeat && !this.state?.inspectingId;
    const collapsed = prompt?.key === this.dismissedTurnPrompt || Boolean(prompt?.startCollapsed && prompt.key !== this.expandedTurnPrompt);
    const layout = this.chromeLayout();
    const board = { ...layout.board, y: Math.max(layout.board.y, this.resourceHud().height) };
    board.h -= board.y - layout.board.y;
    const centerX = board.x + board.w / 2;
    if (this.sideChatOpen) board.w = Math.min(board.w, this.canvas.clientWidth - DESKTOP_CHAT_WIDTH - 20 - board.x);
    const status = this.statusWidgetRect();
    if (status && status.x - board.x >= 384) board.w = Math.min(board.w, status.x - board.x - 12);
    if (prompt?.key !== this.turnPromptContext) { this.turnPromptPageIndex = 0; this.turnPromptContext = prompt?.key ?? ""; }
    const inspectionFacesReady = [
      ...((prompt?.sponsorSheet || prompt?.borderRaid) && prompt.source ? [prompt.source.viewRef] : []),
      ...(prompt?.inspectionCards ?? []).map(card => card.viewRef),
      ...(prompt?.actions ?? []).flatMap(action => (action.showFace || prompt?.borderRaid) && action.viewRef ? [action.viewRef] : []),
    ].map(ref => this.faceCanvases.has(ref));
    const key = visible ? `${prompt.key}:${prompt.contentKey}:${board.x}:${board.y}:${board.w}:${board.h}:${this.turnPromptPageIndex}:${collapsed}:${Boolean(prompt.attention)}:${inspectionFacesReady}` : "";
    if (key === this.turnPromptKey || !this.ui) return;
    this.turnPromptKey = key;
    this.cancelActionArt?.(); this.cancelActionArt = undefined;
    if (this.dialogueHover) this.releaseHover();
    this.promptPreviewRefs.clear();
    this.turnPromptPanel?.dispose(); this.turnPromptPanel = null;
    this.turnPromptAttention = null;
    this.turnPromptRect = null; this.turnPromptButtons.clear();
    if (!visible) return;
    if (collapsed) {
      const size = foldedPromptSize(prompt);
      // Folded, a decision waits at the top of the table, under the header, on the side with more room: in the middle it lay over the cards
      // the player is choosing among, and a corner picked by free space moved whenever the hand grew. A phone keeps its free corner.
      const lists = this.themeLayer?.listsRect;
      const rect = prompt.sponsorSheet && layout.compact ? layoutTurnActionPrompt(board, 1, 124, layout.compact, centerX) :
        this.decisionDock.place(prompt.key, layout.compact ? board : { ...board, h: Math.min(board.h, size.h + 16) }, [...this.getCardScreenRects(), ...(status ? [status] : []), ...(lists ? [lists] : []), ...(this.liveScoreRect ? [this.liveScoreRect] : [])],
          size.w, size.h);
      const dock = new Rectangle("target-decision-dock");
      dock.thickness = 0; dock.widthInPixels = rect.w; dock.heightInPixels = rect.h;
      dock.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; dock.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      dock.leftInPixels = rect.x; dock.topInPixels = rect.y; dock.zIndex = 30;
      const button = this.makeButton("turn-prompt:show", prompt.sponsorSheet ?? prompt.foldedQuestion ?? prompt.label ?? "Decision pending");
      if (prompt.foldedQuestion && button.textBlock) button.textBlock.textWrapping = true;
      if (prompt.sponsorSheet && button.textBlock) {
        button.textBlock.textWrapping = true;
        button.textBlock.paddingBottomInPixels = 36;
        const action = new TextBlock("list-sponsors", "List eligible sponsors");
        action.heightInPixels = 32; action.fontSize = 15; action.color = "#c6e4f4";
        action.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
        action.isHitTestVisible = false; button.addControl(action);
        if (prompt.source) {
          button.textBlock.paddingLeftInPixels = 68;
          this.addPromptFace(button, prompt.source.viewRef, {w:52,h:75}, -18);
        }
      }
      button.widthInPixels = prompt.commit ? rect.w - 108 : rect.w; button.heightInPixels = rect.h;
      button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      dock.addControl(button); this.turnPromptButtons.set("turn-prompt:show", button);
      if (prompt.attention) { this.turnPromptAttention = button; this.pulseTurnPrompt(0); }
      this.ui.addControl(dock); this.turnPromptPanel = dock; this.turnPromptRect = rect;
      if (prompt.commit) {
        const commit = this.makeButton(`legal:${prompt.commit.id}`, prompt.commit.label);
        commit.widthInPixels = 100; commit.heightInPixels = rect.h;
        commit.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; commit.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        commit.leftInPixels = rect.w - 100;
        commit.isEnabled = !prompt.commit.disabled;
        dock.addControl(commit);
        this.turnPromptButtons.set(`legal:${prompt.commit.id}`, commit);
      }
      return;
    }
    if (prompt.actionPhase) {
      const sheet = actionSheetLayout(prompt, board, layout.compact, centerX, this.turnPromptPageIndex);
      const rect = sheet.rect, panel = new Rectangle("action-phase-sheet");
      panel.thickness = 0; panel.widthInPixels = rect.w; panel.heightInPixels = rect.h;
      panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      panel.leftInPixels = rect.x; panel.topInPixels = rect.y; panel.zIndex = 30; panel.isPointerBlocker = true;
      this.turnPromptPageIndex = sheet.page; this.turnPromptPanel = panel; this.turnPromptRect = rect;
      this.ui.addControl(panel);
      if (typeof document !== "undefined") {
        const art = new GuiImage("action-phase-art"); art.isHitTestVisible = false; art.stretch = GuiImage.STRETCH_FILL;
        panel.addControl(art);
        this.cancelActionArt = actionSheetImage(sheet,prompt,ref=>this.live?.presentation.faces?.find(f=>f.id===ref),
          canvas=>{ if (this.turnPromptPanel === panel) art.source=canvas.toDataURL("image/png"); });
      }
      for (const item of sheet.controls) {
        const button = this.makeButton(item.id, item.label);
        button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        button.leftInPixels=item.x; button.topInPixels=item.y; button.widthInPixels=item.w; button.heightInPixels=item.h;
        button.paddingTop=button.paddingBottom="0px"; button.background="transparent"; button.color="transparent";
        if (button.textBlock) button.textBlock.alpha=0;
        button.pointerEnterAnimation=()=>{button.background="#dfc48c19";};
        button.pointerOutAnimation=()=>{button.background="transparent";};
        panel.addControl(button); this.turnPromptButtons.set(item.id,button);
      }
      return;
    }
    const page = turnPromptPage(prompt, board, this.turnPromptPageIndex);
    this.turnPromptPageIndex = page.page;
    const rect = layoutTurnActionPrompt(board, page.actions.length, page.height, layout.compact, centerX);
    this.turnPromptRect = rect;
    const panel = new Rectangle("turn-action-prompt");
    panel.width = `${rect.w}px`; panel.height = `${rect.h}px`;
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.left = `${rect.x}px`; panel.top = `${rect.y}px`;
    panel.background = "#142431"; panel.color = "#577182"; panel.thickness = 1; panel.cornerRadius = 8;
    panel.isPointerBlocker = true; panel.zIndex = 30;
    this.ui.addControl(panel); this.turnPromptPanel = panel;
    const title = bodyText("turn-prompt-title", 18, 36);
    title.text = prompt.label ?? "Your decision"; title.width = `${rect.w - 76}px`; title.left = "-20px";
    title.top = "8px"; title.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.addControl(title);
    const close = this.makeButton("turn-prompt:hide", "×");
    close.width = "44px"; close.height = "40px"; close.top = "4px"; close.left = "-4px";
    close.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT; close.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.addControl(close); this.turnPromptButtons.set("turn-prompt:hide", close);
    if (prompt.source) {
      const id = "turn-prompt:inspect", source = this.makeButton(id, `${prompt.source.name} · Inspect`);
      source.width = `${rect.w - 24}px`; source.height = `${page.sourceHeight}px`;
      source.top = "44px"; source.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      source.color = "#f5cf72";
      if (source.textBlock) { source.textBlock.textWrapping = true; source.textBlock.color = "#f5cf72"; }
      if (prompt.borderRaid) this.addPromptFace(source, prompt.source.viewRef, {w:26,h:37});
      panel.addControl(source); this.turnPromptButtons.set(id, source);
      this.promptPreviewRefs.set(id, prompt.source.viewRef);
    }
    const note = bodyText("turn-prompt-note", 14, prompt.borderRaid ? 28 : page.noteHeight);
    note.text = prompt.borderRaid?.state ?? prompt.question ?? "Choose an action."; note.width = `${rect.w - 24}px`;
    note.top = `${page.noteTop}px`; note.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.addControl(note);
    for (const row of page.raidSections) {
      const text = bodyText("raid-consequence",row.size,row.h); text.text=row.text; text.color=row.color;
      text.widthInPixels=rect.w-24; text.topInPixels=row.y; text.verticalAlignment=Control.VERTICAL_ALIGNMENT_TOP;
      panel.addControl(text);
    }
    const inspectionCards = prompt.inspectionCards ?? [];
    const cardLeft = (rect.w - inspectionCards.length * (page.cardWidth + 8) + 8) / 2;
    inspectionCards.forEach((card, index) => {
      const id = `turn-prompt:review:${card.viewRef}`;
      const button = this.makeButton(id, card.name);
      button.widthInPixels = page.cardWidth; button.heightInPixels = page.cardHeight;
      button.leftInPixels = cardLeft + index * (page.cardWidth + 8); button.topInPixels = page.cardTop;
      button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      button.paddingTop = "0px"; button.paddingBottom = "0px";
      if (button.textBlock) button.textBlock.textWrapping = true;
      this.addPromptFace(button, card.viewRef);
      panel.addControl(button); this.turnPromptButtons.set(id, button);
      this.promptPreviewRefs.set(id, card.viewRef);
    });
    page.actions.forEach((action, index) => {
      const id = `legal:${action.id}`;
      const button = this.makeButton(id, prompt.borderRaid && action.selected ? `✓ ${action.label}` : action.label, action.selected);
      const columns = page.columns, width = (rect.w - 24 - (columns - 1) * 8) / columns;
      button.width = `${width}px`; button.height = `${page.buttonHeight}px`;
      button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      button.left = `${12 + index % columns * (width + 8)}px`;
      button.top = `${page.top + Math.floor(index / columns) * page.rowHeight}px`; button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      if (button.textBlock) button.textBlock.textWrapping = true;
      if (action.own) { button.background = "#4a3d1c"; if (button.textBlock) button.textBlock.color = "#ffe9a8"; }
      if (prompt.sustain && action.selected !== undefined) {
        const checkbox = new Checkbox(`${id}:checkbox`);
        checkbox.widthInPixels = 22; checkbox.heightInPixels = 22;
        checkbox.leftInPixels = 12;
        checkbox.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        checkbox.color = action.selected ? "#f5cf72" : "#aabbb2";
        checkbox.background = "#102018";
        checkbox.isChecked = action.selected;
        checkbox.isHitTestVisible = false;
        button.addControl(checkbox);
        if (button.textBlock) {
          button.textBlock.paddingLeftInPixels = SUSTAIN_CHECKBOX_INSET;
          button.textBlock.paddingRightInPixels = 12;
          button.textBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        }
      }
      if (prompt.borderRaid && action.viewRef && width >= 110) {
        if (button.textBlock) button.textBlock.paddingLeftInPixels = 36;
        this.addPromptFace(button,action.viewRef,{w:24,h:34});
      }
      if (action.showFace && action.viewRef) {
        if (button.textBlock) button.textBlock.paddingLeftInPixels = page.faceWidth + 16;
        this.addPromptFace(button, action.viewRef, { w: page.faceWidth, h: page.faceHeight });
      }
      panel.addControl(button); this.turnPromptButtons.set(id, button);
      if (action.viewRef && !prompt.borderRaid) this.promptPreviewRefs.set(id, action.viewRef);
    });
    if (prompt.commit) {
      const id = `legal:${prompt.commit.id}`, button = this.makeButton(id, prompt.commit.label);
      button.width = `${rect.w - 24}px`; button.height = "44px";
      button.top = `${rect.h - 48}px`; button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      button.isEnabled = !prompt.commit.disabled;
      if (prompt.borderRaid && button.textBlock) { button.background = "#e6c986"; button.textBlock.color = "#182630"; }
      panel.addControl(button); this.turnPromptButtons.set(id, button);
    }
    if (page.pages > 1) for (const [direction, label, enabled] of [
      ["previous", "Previous answers", page.page > 0], ["next", "More answers", page.page + 1 < page.pages],
    ] as const) {
      const id = `turn-prompt:${direction}`, button = this.makeButton(id, label);
      button.width = `${(rect.w - 32) / 2}px`; button.height = "40px";
      button.top = `${rect.h - 44 - page.commitHeight}px`; button.left = direction === "previous" ? "12px" : `${rect.w / 2 + 4}px`;
      button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      button.isEnabled = enabled; panel.addControl(button);
      if (enabled) this.turnPromptButtons.set(id, button);
    }
  }

  private addPromptFace(button: Button, viewRef: string, size?: { w: number; h: number }, top = 0): void {
    const face = this.faceCanvases.get(viewRef);
    if (!face) return;
    const url = this.faceUrls.get(viewRef) ?? face.toDataURL("image/png");
    this.faceUrls.set(viewRef, url);
    const image = new GuiImage(`${button.name}:face`, url);
    image.stretch = GuiImage.STRETCH_UNIFORM;
    image.isHitTestVisible = false;
    if (size) {
      image.widthInPixels = size.w; image.heightInPixels = size.h; image.topInPixels = top;
      image.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; image.leftInPixels = 8;
    }
    button.addControl(image);
  }

  refreshChrome(): void { this.syncLiveControls(); }

  private openDiscardPile(seatId: string | null): void {
    this.releaseHover();
    this.closePowerDetails();
    this.discardBrowserSeat = seatId;
    if (seatId) this.live?.onPreview?.();
    this.syncDiscardBrowser();
    this.syncTurnPrompt();
    this.handlers.onAccessibility();
  }

  private syncDiscardBrowser(): void {
    const pile = this.live?.discardPiles?.find(entry => entry.seatId === this.discardBrowserSeat);
    if (!pile || !this.ui) {
      this.discardBrowserSeat = pile ? this.discardBrowserSeat : null;
      this.discardBrowserKey = "";
      this.discardBrowser?.dispose();
      this.discardBrowser = null;
      return;
    }
    const key = `${this.canvas.clientWidth}:${this.canvas.clientHeight}:${pile.seatId}:${pile.ordered}:${pile.knownTopCount ?? 0}:${pile.cards.map(card => card.viewRef).join("|")}`;
    if (key === this.discardBrowserKey && this.discardBrowser) return;
    this.discardBrowserKey = key;
    this.discardBrowser?.dispose();
    this.discardButtons.clear();
    this.discardBrowser = null;
    const panel = new Rectangle("discard-browser");
    const panelHeight = Math.max(120, Math.min(680, (this.canvas.clientHeight || 720) - 24));
    const panelWidth = Math.min(380, (this.canvas.clientWidth || 1280) - 24);
    panel.width = `${panelWidth}px`;
    panel.height = `${panelHeight}px`;
    panel.thickness = 1;
    panel.color = "#8aa0b4";
    panel.background = "#102018";
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    panel.left = "-16px";
    panel.isPointerBlocker = true;
    panel.zIndex = 50;
    this.ui.addControl(panel);
    this.discardBrowser = panel;
    const title = bodyText("discard-title", 18, 56);
    title.width = `${panelWidth - 20}px`;
    title.text = pile.title;
    title.top = "8px";
    title.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.addControl(title);
    const note = bodyText("discard-note", 14, 88);
    note.width = `${panelWidth - 20}px`;
    note.text = discardPileNote(pile);
    note.top = "64px";
    note.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.addControl(note);
    const reader = new ScrollViewer("discard-scroll");
    reader.width = `${panelWidth - 20}px`;
    reader.height = `${Math.max(this.chromeLayout().compact ? 40 : 120, panelHeight - 228)}px`;
    reader.top = "156px";
    reader.thickness = 0;
    reader.barSize = 12;
    reader.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    const list = new StackPanel("discard-list");
    list.width = `${panelWidth - 40}px`;
    list.adaptHeightToChildren = true;
    if (!pile.cards.length) {
      const empty = bodyText("discard-empty", 15, 48);
      empty.text = pile.count ? `${pile.count} cards are not visible.` : "Empty.";
      list.addControl(empty);
    }
    pile.cards.forEach((card, index) => {
      const button = this.makeButton(`inspect:${card.viewRef}`, discardCardLabel(pile, index));
      button.width = `${panelWidth - 60}px`;
      this.discardButtons.set(`inspect:${card.viewRef}`, button);
      list.addControl(button);
    });
    this.discardScroll = reader; this.discardList = list;
    reader.addControl(list);
    panel.addControl(reader);
    const close = this.makeButton("discard:close", "Close discard pile");
    close.width = `${panelWidth - 40}px`;
    close.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    close.top = "-12px";
    this.discardButtons.set("discard:close", close);
    panel.addControl(close);
  }

  private buildReplayTransport(ui: AdvancedDynamicTexture): void {
    if (!this.live?.transport) return;
    const bar = new Rectangle("replay-transport");
    bar.thickness = 0;
    bar.background = "#102018";
    bar.isPointerBlocker = true;
    bar.zIndex = 20;
    bar.clipChildren = false;
    ui.addControl(bar);
    this.transportBar = bar;
    const edge = new Rectangle("replay-transport-edge");
    edge.height = "2px";
    edge.thickness = 0;
    edge.background = "#8aa0b4";
    edge.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    edge.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    edge.width = "100%";
    edge.isHitTestVisible = false;
    bar.addControl(edge);
    const captionBack = new Rectangle("replay-caption-back");
    captionBack.thickness = 0;
    captionBack.background = "#163028";
    captionBack.isHitTestVisible = false;
    captionBack.zIndex = 21;
    captionBack.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    captionBack.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    ui.addControl(captionBack);
    this.transportCaptionBack = captionBack;
    const caption = new TextBlock("replay-caption", "");
    caption.color = "#f7f3ea";
    caption.fontSize = 15;
    caption.fontFamily = "Georgia, serif";
    caption.textWrapping = false;
    caption.resizeToFit = false;
    caption.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    caption.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    caption.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    caption.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    caption.width = "100%";
    caption.height = "100%";
    caption.paddingLeft = "8px";
    caption.paddingRight = "8px";
    caption.isHitTestVisible = false;
    captionBack.addControl(caption);
    this.transportCaption = caption;
    const back = this.transportButton("archive", "← Back");
    back.zIndex = 32; back.isPointerBlocker = true;
    ui.addControl(back); this.transportBack = back;
    const perspective = this.transportButton("perspective", this.live.transport.perspectiveLabel ?? "Perspective");
    perspective.zIndex = 32; perspective.isPointerBlocker = true;
    if (perspective.textBlock) { perspective.textBlock.textWrapping = true; perspective.textBlock.fontSize = 14; }
    ui.addControl(perspective); this.transportPerspective = perspective;
    const exportButton = this.transportButton("export", "Export JSON");
    exportButton.zIndex = 32; exportButton.isPointerBlocker = true;
    ui.addControl(exportButton); this.transportExport = exportButton;
    const play = this.transportButton("play", "Play");
    const previous = this.transportButton("step-previous", "Prev");
    const next = this.transportButton("step-next", "Next");
    const slider = new Slider("replay-slider");
    slider.minimum = 0;
    slider.maximum = 1;
    slider.step = 1;
    slider.color = "#c4a46a";
    slider.background = "#253646";
    slider.borderColor = "#8aa0b4";
    slider.thumbColor = "#f7f3ea";
    slider.isThumbClamped = true;
    slider.thumbWidth = "18px";
    slider.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    slider.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    slider.onValueChangedObservable.add(value => {
      if (this.transportSync) return;
      const sequence = Math.round(value);
      if (sequence === this.live?.transport?.sequence) return;
      this.live?.onAction(`seek:${sequence}`);
    });
    bar.addControl(play); bar.addControl(previous); bar.addControl(next); bar.addControl(slider);
    this.transportPlay = play; this.transportPrevious = previous; this.transportNext = next; this.transportSlider = slider;
    this.layoutTransport();
  }

  private transportButton(id: string, label: string): Button {
    const button = Button.CreateSimpleButton(id, label);
    button.cornerRadius = 6;
    button.thickness = 1;
    button.color = "#8aa0b4";
    button.background = "#3d5c49";
    button.fontFamily = "Georgia, serif";
    button.paddingLeft = "4px";
    button.paddingRight = "4px";
    button.paddingTop = "0px";
    button.paddingBottom = "0px";
    button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    button.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    if (button.textBlock) {
      button.textBlock.color = "#f7f3ea";
      button.textBlock.fontSize = 15;
      button.textBlock.fontFamily = "Georgia, serif";
      button.textBlock.textWrapping = false;
      button.textBlock.paddingLeft = "0px";
      button.textBlock.paddingRight = "0px";
    }
    button.onPointerClickObservable.add(() => { if (button.isEnabled) this.live?.onAction(id); });
    return button;
  }

  private layoutTransport(): void {
    const bar = this.transportBar;
    if (!bar || !this.transportCaption || !this.transportPlay || !this.transportPrevious || !this.transportNext || !this.transportSlider) return;
    const width = this.canvas.clientWidth || 1280;
    const height = this.canvas.clientHeight || 800;
    const layout = layoutReplayTransport(width, height);
    const place = (control: Control, rect: { x: number; y: number; w: number; h: number }, origin: { x: number; y: number }) => {
      control.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      control.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      control.leftInPixels = rect.x - origin.x;
      control.topInPixels = rect.y - origin.y;
      control.widthInPixels = rect.w;
      control.heightInPixels = rect.h;
    };
    bar.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    bar.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    bar.left = "0px";
    bar.top = `${layout.bar.y}px`;
    bar.width = `${layout.bar.w}px`;
    bar.height = `${layout.bar.h}px`;
    if (this.transportCaptionBack) place(this.transportCaptionBack, layout.caption, { x: 0, y: 0 });
    if (this.transportBack) place(this.transportBack, layout.back, { x: 0, y: 0 });
    if (this.transportPerspective) place(this.transportPerspective, layout.perspective, { x: 0, y: 0 });
    if (this.transportExport) place(this.transportExport, layout.export, { x: 0, y: 0 });
    place(this.transportPlay, layout.play, layout.bar);
    place(this.transportPrevious, layout.previous, layout.bar);
    place(this.transportNext, layout.next, layout.bar);
    place(this.transportSlider, layout.slider, layout.bar);
  }

  private syncTransport(): void {
    const transport = this.live?.transport;
    if (!transport || !this.transportSlider || !this.transportCaption || !this.transportPlay || !this.transportPrevious || !this.transportNext) return;
    if (this.transportPerspective?.textBlock) this.transportPerspective.textBlock.text = transport.perspectiveLabel ?? "Perspective";
    this.syncControlPanel();
    this.fitControlPanel();
    this.layoutTransport();
    this.applyViewport();
    this.transportCaption.text = (this.canvas.clientWidth || 1280) < 640
      ? `${transport.paused ? "Paused" : "Playing"} · Action ${transport.sequence}/${transport.lastSequence}` : transport.caption;
    const playLabel = transport.ended ? "Ended" : transport.paused ? "Play" : "Pause";
    if (this.transportPlay.textBlock) this.transportPlay.textBlock.text = playLabel;
    this.transportPlay.isEnabled = !transport.ended;
    this.transportPrevious.isEnabled = transport.sequence > 0;
    this.transportNext.isEnabled = !transport.ended;
    this.transportSync = true;
    this.transportSlider.maximum = Math.max(1, transport.lastSequence);
    this.transportSlider.value = transport.sequence;
    this.transportSlider.isEnabled = transport.lastSequence > 0;
    this.transportSync = false;
  }

  private placementContext = "";
  private placementToken = 0;
  private placementRequest: AbortController | null = null;
  private readonly destinations = new Map<string, { mesh: AbstractMesh; label: Rectangle }>();
  private hoveredDestination: string | null = null;
  private readonly stats: PreviewStats = {
    frameTimesMs: [],
    textureCount: 0,
    running: false,
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
  };
  private engine: Engine | null = null;
  private scene: Scene | null = null;
  private shadowMap: RenderTargetTexture | null = null;
  private camera: ArcRotateCamera | null = null;
  private guiCamera: FreeCamera | null = null;
  private ui: AdvancedDynamicTexture | null = null;
  private statusWidget: TableStatusWidget | null = null;
  /** The player's own choice for the right-hand panel, kept between visits; undefined lets the panel fold itself when room is short. */
  private politicsExpanded?: boolean = (saved => saved.has("politics") ? false : saved.has("politics-open") ? true : undefined)(loadCollapsedSections());
  private phoneStatusWidget: TableStatusWidget | null = null;
  private tutorialArea?: TutorialArea;
  private tutorialAreaCompact?: boolean;
  private powerDetails: Rectangle | null = null;
  private powerDetailsSeat: string | null = null;
  private powerDetailsPinned = false;
  private powerDetailsKey = "";
  private powerDetailsBounds = {x:0,y:0,width:0,height:0};

  private crystalValues(): readonly CrystalInfluence[] {
    return this.live?.presentation?.crystalInfluence ?? (["player", "opponent"] as const).map(seat => ({
      seatId: `preview-${seat}`, name: seat === "player" ? "You" : "Opponent", seat,
      rating: 4, available: 4, applied: 0, temporary: 0, power: 4,
      powerBreakdown: [{label:"Influence rating (spent influence still counts)",amount:4}],
    }));
  }

  private allPlayerValues(): readonly CrystalInfluence[] {
    return this.live?.presentation?.resourcePlayers ?? this.crystalValues();
  }

  private closePowerDetails(): void {
    this.powerDetails?.dispose(); this.powerDetails = null;
    this.powerScroll = null; this.powerBody = null; this.powerClose = null;
    this.powerDetailsSeat = null; this.powerDetailsPinned = false; this.powerDetailsKey = "";
  }

  private overPowerDetails(x: number, y: number): boolean {
    const b = this.powerDetailsBounds;
    return Boolean(this.powerDetails && x >= b.x && x <= b.x+b.width && y >= b.y && y <= b.y+b.height);
  }

  private showPowerDetails(value: CrystalInfluence, pinned: boolean, x = 420, y = 120): void {
    if (!this.ui) return;
    const text = powerCalculationText(value);
    const key = `${this.canvas.clientWidth}:${this.canvas.clientHeight}:${text}`;
    this.powerDetailsSeat = value.seatId;
    this.powerDetailsPinned = pinned;
    if (this.powerDetailsKey === key && this.powerDetails) return;
    this.powerDetails?.dispose();
    this.powerDetailsKey = key;
    const width = Math.min(380, Math.max(220, this.canvas.clientWidth - 32));
    const height = Math.min(420, Math.max(160, this.canvas.clientHeight - 32));
    const left = Math.max(16, Math.min(x + 18, this.canvas.clientWidth - width - 16));
    const top = Math.max(16, Math.min(y + 12, this.canvas.clientHeight - height - 16));
    this.powerDetailsBounds = {x:left,y:top,width,height};
    const panel = new Rectangle("power-calculation");
    panel.width = `${width}px`; panel.height = `${height}px`;
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.left = `${left}px`; panel.top = `${top}px`;
    panel.background = "#102018"; panel.color = "#8aa0b4"; panel.thickness = 1;
    panel.isPointerBlocker = true; panel.zIndex = 60;
    const scroll = new ScrollViewer("power-calculation-scroll");
    scroll.width = `${width-24}px`; scroll.height = `${height-68}px`;
    scroll.top = "12px"; scroll.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    scroll.thickness = 0; scroll.barSize = 12;
    const body = bodyText("power-calculation-text", 20, 48);
    body.width = `${width-48}px`; body.text = text;
    body.resizeToFit = true; body.textWrapping = true;
    scroll.addControl(body); panel.addControl(scroll);
    this.powerScroll = scroll; this.powerBody = body;
    const close = Button.CreateSimpleButton("power-calculation-close", "Close (Esc)");
    close.width = `${width-24}px`; close.height = this.chromeLayout().compact ? "44px" : "36px";
    this.powerClose = close;
    close.color = "#f7f3ea"; close.background = "#253646";
    close.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM; close.top = "-10px";
    close.onPointerClickObservable.add(() => { this.closePowerDetails(); this.handlers.onAccessibility(); });
    panel.addControl(close); this.ui.addControl(panel); this.powerDetails = panel;
  }
  private state: DemoState | null = null;
  private cameraFrame: CameraFrame = frameCamera("medium", 16 / 9, 0.18);
  private aspect = 16 / 9;
  private readonly faces = new Map<string, OwnerCardFace>();
  private readonly cachedFaces = new Map<string, string>();
  private readonly inactiveFaces = new InactiveFaceCache(384 * 1024 * 1024);
  private readonly inspectionFaces = new InspectionFaces(async (face, outline, texture) => (await renderFaceCanvases([face], outline, texture, true)).get(face.id)!);
  private inspectionTexture: DynamicTexture | null = null;
  private inspectionMaterial: StandardMaterial | null = null;
  private inspectionNode: string | null = null;
  private inspectionImage: {canvas:HTMLCanvasElement;url:string}|null=null;
  private boardFaceWidth(): number { return this.live ? BOARD_FACE_WIDTH : 768; }
  private previewDeckTitles: readonly [string, string] | null = null;
  private previewTensionRaces: string[] = [];
  private readonly displayed = new Map<string, CardPose>();
  private readonly nodes = new Map<string, CardNodes>();
  private cardSurfaceBatches?: CardSurfaceBatches;
  private readonly buttons = new Map<string, Button>();
  private inspectPanel: Rectangle | null = null;
  private inspectScroll: ScrollViewer | null = null;
  private inspectText: TextBlock | null = null;
  private nameText: TextBlock | null = null;
  private countText: TextBlock | null = null;
  private readonly influenceAnchors = new Map<InfluenceKey, AbstractMesh>();
  private readonly influenceModelWidths = new Map<InfluenceKey, number>();
  private influenceStyle: "models" | "plaques" = "plaques";
  private station: ReturnType<typeof buildBabylonStation> | null = null;
  private readonly influenceCounters = new Map<InfluenceKey, InfluenceCounter>();
  private reasonText: TextBlock | null = null;
  private hoverId: string | null = null;
  private pileHover: { id: string; event: PointerEvent } | null = null;
  private pileLabel: TextBlock | null = null;
  private conflictHover: Rectangle | null = null;
  private conflictHoverText: TextBlock | null = null;
  private conflictHoverRect: PromptRect | null = null;
  private hoverCopy: TransformNode | null = null;
  private readonly hiddenPreviewSource = new Map<AbstractMesh, boolean>();
  private hoverCopyTween: { from: CardPose; to: CardPose; elapsed: number } | null = null;
  private readonly hoverTweens = new Map<string, { from: CardPose; to: CardPose; elapsed: number }>();
  private readonly faceCanvases = new Map<string, HTMLCanvasElement>();
  private readonly faceTextures = new Map<string, DynamicTexture>();
  private updatingTextOutline = false;
  private textOutlineError = "";
  private readonly faceUrls = new Map<string, string>();
  private previewStyle: PreviewStyle = "place";
  private starAmbience: StarAmbience | null = null;
  private starAmbienceEnabled = true;
  private sidePreview: Rectangle | null = null;
  private sideAttachments: Button | null = null;
  private sideAttachmentRef: string | null = null;
  private sideImage: GuiImage | null = null;
  private sideLesson: TextBlock | null = null;
  private readonly damagePlates = new Map<string, { plate: Rectangle; text: TextBlock }>();
  private borderPulse = 0;
  private motionFrom: CardPose | null = null;
  private elapsed = 0;
  private focused = "";
  private loopStarted = false;
  private frameRequested = false;
  private renderingFrame = false;
  private closing = false;
  private drag: { id: string; pointerId: number; x: number; y: number; active: boolean; previous: string | null } | null = null;
  private pointerPoint(event: PointerEvent): { x: number; y: number; width: number; height: number } {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top, width: bounds.width, height: bounds.height };
  }
  private readonly onCanvasDown = (event: PointerEvent) => {
    if (!this.state || !this.scene || event.button !== 0 || this.state.motion || this.state.inspectingId || this.discardBrowserSeat) return;
    const p = this.pointerPoint(event);
    if (this.guiContains(this.transportBack, event) || this.guiContains(this.transportPerspective, event)
      || this.guiContains(this.transportExport, event)) return;
    if (this.chromeLayout().compact && p.y < this.chromeLayout().board.y) { this.setPhoneSheet("actions"); return; }
    if (this.pointerInTransport(p.y, p.height) || this.overControls(p.x, p.y) || this.pointerOverSidePreview(p.x, p.y, p.width, p.height)) return;
    if (this.overPowerDetails(p.x, p.y)) return;
    const power = this.influenceCrystals?.powerAt(p.x, p.y);
    if (power) { this.clearHover(); this.showPowerDetails(power, true, p.x, p.y); this.handlers.onAccessibility(); return; }
    this.closePowerDetails();
    const destination = this.pickDestination(p.x, p.y);
    if (destination) { this.playDestination(destination); return; }
    const id = cardIdOf(pickCardMesh(this.scene, p.x, p.y));
    const card = this.state.cards.find((entry) => entry.instanceId === id);
    if (!card || (this.hidesFace(card) && !this.live?.targetCardRefs?.has(card.instanceId))) return;
    if (this.chromeLayout().compact && card.zone === "hand" && card.seat === "player" && !this.live?.targetCardRefs?.has(card.instanceId)) { this.setPhoneSheet("hand"); return; }
    if (card.zone === "discard") {
      const targeted = this.live?.targetCardRefs?.has(card.instanceId) || this.live?.legalCardRefs?.has(card.instanceId);
      if (targeted) { this.live?.onCard(card.instanceId); return; }
      const seatId = card.instanceId.startsWith("discard-pile:")
        ? card.instanceId.slice("discard-pile:".length)
        : this.live?.presentation.publicCards.get(card.instanceId)?.ownerSeat;
      if (seatId) this.openDiscardPile(seatId);
      return;
    }
    if (this.live && !this.live.placements?.get(card.instanceId)?.length) { this.live.onCard(card.instanceId); return; }
    if (this.state.placement?.preview.targets.length && card.zone === "table") return;
    const previous = this.state.selectedId;
    if (card.zone === "hand" && previous === card.instanceId && !this.state.placement?.preview.targets.length) this.placementContext = "";
    this.commit(selectCard(this.state, card.instanceId));
    if (card.zone === "hand" && card.seat === "player") {
      this.drag = { id: card.instanceId, pointerId: event.pointerId, x: p.x, y: p.y, active: false, previous };
      this.canvas.setPointerCapture(event.pointerId);
    }
  };
  private readonly onCanvasUp = (event: PointerEvent) => {
    if (!this.drag || this.drag.pointerId !== event.pointerId || !this.state) return;
    const drag = this.drag;
    const p = this.pointerPoint(event);
    this.drag = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    this.canvas.style.cursor = "";
    if (!drag.active) {
      if (this.live) { this.live.onCard(drag.id); return; }
      // Selecting a card must not dismiss the preview under a stationary pointer.
      this.hoverFromPointer(this.nodes.get(drag.id)?.front ?? null);
      return;
    }
    const destination = !this.overControls(p.x, p.y) && !this.pointerOverSidePreview(p.x, p.y, p.width, p.height) ? this.pickDestination(p.x, p.y) : null;
    if (destination && this.canPlace()) {
      this.playDestination(destination);
    } else this.restoreDrag(drag);
  };
  private restoreDrag(drag: { id: string; previous: string | null }): void {
    if (!this.state) return;
    this.state = { ...this.state, selectedId: drag.previous };
    this.tweenCard(drag.id, this.poseOf(drag.id));
    this.syncView();
    this.handlers.onAccessibility();
  }

  private canPlace(): boolean {
    if (!this.state) return false;
    return this.live ? Boolean(this.state.selectedId && this.live.placements?.get(this.state.selectedId)?.length)
      : actionAvailability(this.state).play;
  }

  private playDestination(id: string): void {
    if (!this.state) return;
    if (!this.live) { this.commit(playSelected(this.state, id)); return; }
    const placement = this.live.placements?.get(this.state.selectedId ?? "")?.find(entry => entry.target.id === id);
    if (!placement) return;
    this.dismissHover();
    this.state = { ...this.state, selectedId: null, placement: undefined };
    this.clearDestinations();
    this.snapAll();
    this.syncLiveControls();
    this.handlers.onAccessibility();
    this.live.onAction(`legal:${placement.actionId}`);
  }
  private readonly cancelDrag = () => {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    if (this.canvas.hasPointerCapture(drag.pointerId)) this.canvas.releasePointerCapture(drag.pointerId);
    this.canvas.style.cursor = "";
    this.restoreDrag(drag);
  };
  private readonly onCanvasLost = (event: Event) => {
    event.preventDefault();
    this.handleLost();
  };
  private readonly onCanvasMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    if (this.closing || !this.scene || !this.state) return;
    if (this.discardBrowserSeat) { this.clearHover(); return; }
    const bounds = this.canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (!this.drag && !this.state.inspectingId && !this.state.motion) {
      for (const [id, ref] of this.promptPreviewRefs) {
        const button = this.turnPromptButtons.get(id);
        if (button && this.guiContains(button, event)) { this.previewDialogueCard(ref); return; }
      }
      if (this.dialogueHover && !this.pointerOverSidePreview(x, y, bounds.width, bounds.height)) this.releaseHover();
    }
    if (this.overPowerDetails(x, y)) { this.clearHover(); return; }
    if (!this.drag && !this.state.inspectingId && !this.state.motion && !this.overControls(x, y) && !this.pointerInTransport(y, bounds.height) && !this.pointerOverSidePreview(x, y, bounds.width, bounds.height)) {
      const power = this.influenceCrystals?.powerAt(x, y);
      if (power) { this.clearHover(); if (!this.powerDetailsPinned) this.showPowerDetails(power, false, x, y); return; }
    }
    if (!this.powerDetailsPinned) this.closePowerDetails();
    if (this.pointerInTransport(y, bounds.height)) { this.clearHover(); return; }
    if (this.drag) {
      if (event.pointerId !== this.drag.pointerId) return;
      this.drag.active ||= Math.hypot(x - this.drag.x, y - this.drag.y) > 8;
      if (this.drag.active) {
        this.dismissHover();
        this.hoverTweens.delete(this.drag.id);
        this.hoveredDestination = !this.overControls(x, y) && !this.pointerOverSidePreview(x, y, bounds.width, bounds.height) ? this.pickDestination(x, y) : null;
        this.canvas.style.cursor = this.hoveredDestination ? "copy" : "no-drop";
        this.paintDestinations();
        this.applyPose(this.drag.id, handDragPose(x / bounds.width * 2 - 1, 1 - y / bounds.height * 2, this.poseOf(this.drag.id), this.cameraFrame), true);
      }
      return;
    }
    if (this.state.placement?.preview.targets.length && !this.overControls(x, y) && !this.state.inspectingId && !this.state.motion) {
      const destination = this.pickDestination(x, y);
      if (this.hoveredDestination !== destination) this.requestRender();
      this.hoveredDestination = destination;
      this.paintDestinations();
      // Keep targets in their table poses while the player is choosing a destination.
      const mesh = pickCardMesh(this.scene, x, y);
      const card = this.state.cards.find(entry => entry.instanceId === cardIdOf(mesh));
      if (card?.zone === "table" || this.hoveredDestination) { this.clearHover(); return; }
    }
    if (this.overControls(x, y) || this.pointerOverSidePreview(x, y, bounds.width, bounds.height) || this.state.inspectingId || this.state.motion) {
      if (!this.pointerOverSidePreview(x, y, bounds.width, bounds.height)) this.clearHover();
      return;
    }
    this.hoverFromPointer(pickCardMesh(this.scene, x, y), event);
  };
  private readonly onCanvasLeave = () => {
    if (!this.powerDetailsPinned) this.closePowerDetails();
    if (this.drag) return;
    if (this.hoveredDestination !== null) this.requestRender();
    this.hoveredDestination = null;
    this.paintDestinations();
    this.clearHover();
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly handlers: TablePreviewHandlers,
  ) {}

  static async create(
    canvas: HTMLCanvasElement,
    catalog: readonly OwnerCardFace[],
    handlers: TablePreviewHandlers,
    random: () => number = Math.random,
  ): Promise<TablePreviewScreen> {
    const screen = new TablePreviewScreen(canvas, handlers);
    try {
      await screen.build(catalog, random);
      return screen;
    } catch (error) {
      screen.dispose();
      throw error;
    }
  }

  resize(width: number, height: number): void {
    if (this.closing || !this.engine || !this.state) return;
    this.cancelDrag();
    this.touchInput?.cancel(); this.touchEpoch++;
    this.aspect = Math.max(width, 1) / Math.max(height, 1);
    this.engine.resize();
    applyHardwareScaling(this.engine, this.quality, currentDevicePixelRatio());
    if(this.ui)fitGuiResolution(this.ui,width,height,this.engine.getRenderWidth());
    this.syncControlPanel();
    this.fitControlPanel();
    this.layoutTransport();
    this.state = snapMotion(this.state);
    this.motionFrom = null;
    this.dismissHover();
    this.cameraFrame = this.framedCamera(this.state.camera);
    this.applyCamera();
    this.snapAll();
    this.syncView();
    // Both are placed against where the new view puts the table's edge and the piles.
    this.fitStatusWidget(); this.syncTheme();
    this.handlers.onAccessibility();
  }

  activate(): void {
    if (this.closing || !this.engine) return;
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    this.resize(width, height);
    this.startLoop();
  }

  dispose(): void {
    this.cancelActionArt?.();
    if (this.closing) return;
    this.cancelDrag();
    this.closing = true;
    this.placementToken++;
    this.placementRequest?.abort();
    this.clearDestinations();
    this.clearDamagePlates();
    this.stats.running = false;
    if (window.__b5TablePreview === this.stats) delete window.__b5TablePreview;
    if (this.loopStarted) document.removeEventListener("visibilitychange", this.updateRenderVisibility);
    this.canvas.removeEventListener("webglcontextlost", this.onCanvasLost);
    this.touchInput?.dispose(); this.touchInput = null;
    this.canvas.removeEventListener("pointermove", this.onCanvasMove);
    this.canvas.removeEventListener("pointerleave", this.onCanvasLeave);
    this.canvas.removeEventListener("pointerdown", this.onCanvasDown);
    this.canvas.removeEventListener("pointerup", this.onCanvasUp);
    this.canvas.removeEventListener("pointercancel", this.cancelDrag);
    this.canvas.removeEventListener("lostpointercapture", this.cancelDrag);
    this.engine?.stopRenderLoop();
    this.engine?.onContextLostObservable.removeCallback(this.handleLost);
    this.discardBrowserSeat = null;
    this.discardBrowserKey = "";
    this.discardBrowser = null;
    this.cardLayoutCache = undefined;
    this.liveActionControls = undefined;
    this.themeLayer?.dispose();
    this.ui?.dispose();
    this.influenceCrystals?.dispose();
    this.influenceCrystals = null;
    for (const counter of this.influenceCounters.values()) counter.dispose();
    this.influenceCounters.clear();
    this.statusWidget = null;
    this.scene?.dispose();
    this.cardSurfaceBatches = undefined;
    this.cardTemplates = null;
    this.shadowMap = null;
    this.influenceAnchors.clear();
    this.influenceModelWidths.clear();
    this.station = null;
    this.starAmbience = null;
    this.engine?.dispose();
    this.engine = null;
    this.scene = null;
    this.restorePreviewSource();
    this.hoverCopy?.dispose();
    this.hoverCopy = null;
    this.nodes.clear();
    this.faceTextures.clear();
    this.frontMaterials.clear();
    this.liveTweens.clear();
    this.inactiveFaces.clear(); this.inspectionFaces.dispose(); this.inspectionImage=null; this.inspectionTexture=null; this.inspectionMaterial=null; this.cachedFaces.clear();
    this.faceCanvases.clear();
    this.faceUrls.clear();
    this.displayed.clear();
  }

  /** Whether Escape has something of the table's to close or cancel; when it has not, the key is free to open the game menu. */
  escapeCancels(): boolean {
    return Boolean(this.pileLabel?.isVisible || this.powerDetails || this.discardBrowserSeat || this.drag || this.state?.selectedId || this.state?.placement);
  }

  handleKey(event: KeyboardEvent): void {
    if (this.closing || !this.state) return;
    if (event.key === "Escape" && this.pileLabel?.isVisible) {
      event.preventDefault(); this.hidePileCount(); return;
    }
    if (event.key === "Escape" && this.powerDetails) {
      event.preventDefault(); this.closePowerDetails(); this.handlers.onAccessibility(); return;
    }
    if (this.live) {
      if (event.key === "Escape") {
        if (this.discardBrowserSeat) {
          event.preventDefault();
          this.openDiscardPile(null);
          return;
        }
        this.cancelDrag();
        this.state = { ...this.state, selectedId: null, placement: undefined };
        this.clearDestinations(); this.snapAll(); this.syncView(); this.handlers.onAccessibility();
      }
      return;
    }
    const target = event.target;
    if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    if (event.key === "Escape") {
      if (this.drag) { event.preventDefault(); this.cancelDrag(); return; }
      if (this.state.inspectingId || this.state.motion?.kind === "inspect-open") {
        event.preventDefault();
        this.perform("close");
      }
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      this.commit(selectStep(this.state, 1));
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      this.commit(selectStep(this.state, -1));
    }
  }

  focusAction(id: string | null): void {
    this.focused = id ?? "";
    const ref = id ? this.promptPreviewRefs.get(id) : undefined;
    if (ref) this.previewDialogueCard(ref);
    else if (this.dialogueHover) this.releaseHover();
    this.paintFocus();
  }

  getActions(): PreviewAction[] {
    if (this.live) {
      const piles = this.live.discardPiles ?? [];
      const open = piles.find(pile => pile.seatId === this.discardBrowserSeat);
      return [
        ...(!this.live.transport && !this.chromeLayout().compact ? [{id:"politics",label:this.statusWidget?.collapsed ? "Expand politics and tension" : "Collapse politics",disabled:false}] : []),
        ...(this.themeLayer?.foldActions() ?? []),
        ...(this.sideAttachments?.isVisible && this.sideAttachmentRef ? [{ id: "preview:attachments", label: this.sideAttachments.textBlock?.text ?? "View attached cards", disabled: false }] : []),
        ...(this.live.boardChoiceActions?.filter(action => !this.live!.actions.some(other => other.id === action.id)) ?? []),
        ...[...this.turnPromptButtons].filter(([id]) => id !== "turn-prompt:hide" && id.startsWith("turn-prompt:"))
          .map(([id, button]) => ({ id, label: id.startsWith("turn-prompt:review:") ? `Inspect ${button.textBlock?.text}`
            : id === "turn-prompt:show" && this.live?.turnPrompt?.sponsorSheet ? `${this.live.turnPrompt.sponsorSheet}. List eligible sponsors`
            : id === "turn-prompt:inspect" ? `Inspect ${this.live!.turnPrompt?.source?.name}` : button.textBlock?.text ?? "Decision pending", disabled: false })),
        ...(this.live.turnPrompt && !this.turnPromptButtons.has("turn-prompt:show") && !this.discardBrowserSeat && !this.state?.inspectingId
          ? [{ id: "turn-prompt:hide", label: "Hide decision prompt", disabled: false }] : []),
        ...(this.chromeLayout().compact ? [
          { id: "drawer", label: "Actions", disabled: false },
          { id: "hand", label: `Hand (${this.phoneHand().length})`, disabled: false },
          { id: "more", label: "More table controls", disabled: false },
          { id: "cancel-selection", label: "Cancel selection", disabled: !this.state?.selectedId },
          ...this.state!.cards.filter(card => !this.hidesFace(card) && card.zone !== "deck" && !card.instanceId.startsWith("discard-pile:")).map(card => ({ id: `inspect:${card.instanceId}`, label: `Inspect ${card.name}`, disabled: false })),
        ] : this.commandMenuVisible() ? [{ id: "drawer", label: this.drawerExpanded ? "Hide menu" : "Show menu", disabled: false }] : []),
        { id: "camera", label: `Camera: ${CAMERA_LABEL[this.requireState().camera]}`, disabled: false },
        ...[...(this.live.placements ?? [])].map(([id]) => ({ id: `select:${id}`, label: `Choose destination: ${this.state?.cards.find(card => card.instanceId === id)?.name ?? "Card"}`, disabled: false })),
        ...(this.live.placements?.get(this.state?.selectedId ?? "") ?? []).map(entry => ({ id: `target:${entry.target.id}`, label: entry.target.label, disabled: false })),
        ...(this.chromeLayout().compact ? this.state!.cards.filter(card => this.live!.targetCardRefs?.has(card.instanceId))
          .map(card => ({ id: `choose-card:${card.instanceId}`, label: `Choose ${card.name}`, disabled: false })) : []),
        ...this.live.actions,
        ...this.allPlayerValues().map(value => ({ id: `power:${value.seatId}`, label: `${value.name}: Power ${value.power ?? value.rating}; show calculation`, disabled: false })),
        ...(this.powerDetails ? [{id:"power:close",label:"Close power calculation",disabled:false}] : []),
        ...piles.map(pile => ({ id: `discard:${pile.seatId}`, label: pile.examineLabel, disabled: false })),
        ...(open ? [
          { id: "discard:close", label: "Close discard pile", disabled: false },
          ...open.cards.map((card, index) => ({ id: `inspect:${card.viewRef}`, label: `Inspect discarded ${discardCardLabel(open, index)}`, disabled: false })),
        ] : []),
      ];
    }
    const state = this.requireState();
    const gate = actionAvailability(state);
    const actions: PreviewAction[] = [
      ...(this.commandMenuVisible() && !this.chromeLayout().compact ? [{ id: "drawer", label: this.drawerExpanded ? "Hide menu" : "Show menu", disabled: false }] : []),
      ...(this.chromeLayout().compact ? [
        { id: "drawer", label: "Actions", disabled: false },
          { id: "hand", label: `Hand (${this.phoneHand().length})`, disabled: false },
          { id: "more", label: "More table controls", disabled: false },
        { id: "cancel-selection", label: "Cancel selection", disabled: !state.selectedId },
        ...this.phoneHand().map(card => ({ id: `inspect:${card.instanceId}`, label: `Inspect ${card.name}`, disabled: Boolean(state.motion || state.inspectingId) })),
        ...state.cards.filter(card => card.seat === "player" && card.zone === "hand").map(card => ({ id: `select:${card.instanceId}`, label: `Select ${card.name}`, disabled: Boolean(state.motion || state.inspectingId) })),
      ] : []),
      ...this.crystalValues().map(value => ({id:`power:${value.seatId}`,label:`${value.name}: Power ${value.power ?? value.rating}; show calculation`,disabled:false})),
      ...(this.powerDetails ? [{id:"power:close",label:"Close power calculation",disabled:false}] : []),
      { id: "draw", label: "Draw", disabled: !gate.draw },
      { id: "play", label: "Play selected", disabled: !gate.play },
      { id: "inspect", label: "Inspect", disabled: !gate.inspect },
    ];
    if (!state.motion && !state.inspectingId && state.placement?.sourceId === state.selectedId)
      actions.push(...state.placement.preview.targets.map(target => ({ id: `target:${target.id}`, label: `Play on ${target.label}`, disabled: !gate.play })));
    if (state.inspectingId) {
      actions.push({ id: "close", label: "Close inspection", disabled: false });
      if (this.chromeLayout().compact && this.phoneHand().some(card => card.instanceId === state.inspectingId))
        actions.push({ id: "inspect-play", label: "Choose a destination", disabled: Boolean(state.motion) });
    }
    actions.push(
      { id: "reset", label: "Reset", disabled: false },
      { id: "camera", label: `Camera: ${CAMERA_LABEL[state.camera]}`, disabled: !gate.camera },
      { id: "motion", label: `Reduced motion: ${state.reducedMotion ? "On" : "Off"}`, disabled: false },
      { id: "influence", label: `Influence: ${this.influenceStyle === "models" ? "Models" : "Plaques"}`, disabled: false },
      { id: "stars", label: `Star ambience: ${this.starAmbienceEnabled ? "On" : "Off"}`, disabled: false },
      { id: "style", label: `Preview: ${this.previewStyle === "place" ? "In place" : "Side"}`, disabled: false },
      { id: "text-outline", label: this.updatingTextOutline ? "Text outline: Updating…" : `Text outline: ${cardTextOutlineLabel()}`, disabled: this.updatingTextOutline },
      { id: "text-texture", label: this.updatingTextOutline ? "Text texture: Updating…" : `Text texture: ${getCardTextTexture()}`, disabled: this.updatingTextOutline },
      { id: "back", label: "Back", disabled: false },
    );
    return actions;
  }

  getStatusText(): string {
    if (this.live) {
      const power = this.allPlayerValues().find(value => value.seatId === this.powerDetailsSeat);
      const chaos = this.state?.cards.flatMap(card => {
        if (card.zone !== "table") return [];
        const label = chaosTokenLabel(this.live!.presentation.publicCards.get(card.instanceId));
        return label ? [`${card.name}: ${label}`] : [];
      }).join("\n");
      return (this.choiceSubmissionPrompt ? this.choiceSubmissionPrompt + "\n" : "") + this.live.status + (this.live.turnPrompt?.borderRaid ? "\n" + this.live.turnPrompt.question : "") + `\n${this.live.presentation.tensionTable?.description ?? tensionTableView().description}` + (power ? `\n${powerCalculationText(power)}` : "") + (chaos ? `\n${chaos}` : "");
    }
    const state = this.requireState();
    const selected = state.cards.find((card) => card.instanceId === state.selectedId);
    const counts = zoneCounts(state);
    const opponent = zoneCounts(state, "opponent");
    const lines = [
      selected ? selected.name : "No card selected",
      `Deck ${counts.deck}, hand ${counts.hand}, table ${counts.table}`,
      `Opponent hand ${opponent.hand}, table ${opponent.table}`,
      `Babylon 5 influence ${state.babylon5Influence} (preview)`,
      `Vorlon influence ${state.vorlonInfluence} (preview)`,
      `Shadow influence ${state.shadowInfluence} (preview)`,
      tensionTableView(undefined, this.previewTensionRaces).description,
    ];
    if (this.previewDeckTitles) lines.push(`Your deck: ${this.previewDeckTitles[0]}`, `Opponent deck: ${this.previewDeckTitles[1]}`);
    const reason = standingReason(state);
    if (reason) lines.push(reason);
    const power = this.crystalValues().find(value => value.seatId === this.powerDetailsSeat);
    if (power) lines.push(powerCalculationText(power));
    return lines.join(". ");
  }

  perform(id: string): void {
    if (id.startsWith("fold:")) { this.themeLayer?.toggleFold(id.slice(5)); this.handlers.onAccessibility(); return; }
    if (id === "politics" && this.live && !this.live.transport && !this.chromeLayout().compact) {
      this.politicsExpanded = this.statusWidget?.collapsed ?? false;
      const saved = loadCollapsedSections();
      saved.delete("politics"); saved.delete("politics-open"); saved.add(this.politicsExpanded ? "politics-open" : "politics");
      saveCollapsedSections(saved);
      this.fitStatusWidget(); this.syncTurnPrompt(); this.handlers.onAccessibility(); return;
    }
    if (id === "preview:attachments") {
      const ref = this.sideAttachmentRef;
      if (ref && this.live) {
        const links = cardAttachments(this.live.attachmentCards ?? this.live.presentation.publicCards.values(), ref);
        if (links.length) this.live.onInspectCard?.(links.some(link => link.relation === "attachment") ? ref : links[0].card.viewRef);
      }
      return;
    }
    if (id === "turn-prompt:show") {
      this.expandedTurnPrompt = this.live?.turnPrompt?.key ?? "";
      this.dismissedTurnPrompt = ""; this.syncLiveControls(); this.handlers.onAccessibility(); return;
    }
    if (id === "turn-prompt:inspect") {
      const source = this.live?.turnPrompt?.source;
      if (source) this.live!.onAction(`inspect:${source.viewRef}`);
      return;
    }
    if (id.startsWith("turn-prompt:review:")) {
      const ref = this.promptPreviewRefs.get(id);
      if (ref && this.turnPromptButtons.has(id)) this.live?.onInspectCard?.(ref);
      return;
    }
    if (id === "turn-prompt:next" || id === "turn-prompt:previous") {
      this.turnPromptPageIndex = Math.max(0, this.turnPromptPageIndex + (id.endsWith(":next") ? 1 : -1));
      this.syncTurnPrompt(); this.handlers.onAccessibility(); return;
    }
    if (id === "turn-prompt:hide") {
      this.expandedTurnPrompt = "";
      this.dismissedTurnPrompt = this.live?.turnPrompt?.key ?? "";
      this.syncLiveControls(); this.handlers.onAccessibility(); return;
    }
    if (id === "drawer" || id === "hand" || id === "more") {
      if (!this.controlsAvailable()) return;
      if (id === "drawer" && !this.chromeLayout().compact) { this.setDrawer(!this.drawerExpanded); return; }
      const sheet = id === "drawer" ? "actions" : id;
      this.setPhoneSheet(sheet, !(this.drawerExpanded && this.phoneSheet === sheet)); return;
    }
    if (this.chromeLayout().compact && id.startsWith("inspect:") && !this.discardBrowserSeat) {
      const ref = id.slice(8), card = this.state?.cards.find(card => card.instanceId === ref);
      if (!card || this.hidesFace(card) || card.zone === "deck" || this.state?.motion) return;
      if (this.live) this.live.onAction(id);
      else if (this.state) { this.commit(selectCard(this.state, ref)); this.commit(inspectSelected(this.state)); }
      return;
    }
    if (id.startsWith("choose-card:") && this.live?.targetCardRefs?.has(id.slice(12))) {
      this.live.onCard(id.slice(12)); return;
    }
    if (id === "inspect-play" && this.state?.inspectingId && !this.state.motion && this.phoneHand().some(card => card.instanceId === this.state!.inspectingId)) {
      this.commit(closeInspect(this.state)); this.setDrawer(false); return;
    }
    if (id === "cancel-selection" && this.state) {
      this.cancelDrag(); this.state = { ...this.state, selectedId: null, placement: undefined };
      this.clearDestinations(); this.snapAll(); this.syncView(); this.handlers.onAccessibility(); return;
    }
    if (!this.live && id.startsWith("select:") && this.state) {
      this.commit(selectCard(this.state, id.slice(7))); this.setDrawer(false); return;
    }
    if (id === "power:close") { this.closePowerDetails(); this.handlers.onAccessibility(); return; }
    if (id.startsWith("power:")) {
      const value = this.allPlayerValues().find(value => value.seatId === id.slice(6));
      if (value) { this.showPowerDetails(value, true); this.handlers.onAccessibility(); }
      return;
    }
    if (this.closing || !this.state) return;
    if (this.live && id.startsWith("discard:")) {
      this.openDiscardPile(id === "discard:close" ? null : id.slice("discard:".length));
      return;
    }
    if (this.live && id.startsWith("inspect:") && this.discardBrowserSeat) {
      this.live.onPreview?.();
      this.live.onAction(id);
      this.handlers.onAccessibility();
      return;
    }
    if (this.live && id !== "camera") {
      if (id.startsWith("conflict-info:") && this.live.actions.some(action => action.id === id)) {
        this.live.onPreview?.(); (this.live.onInspectCard ?? this.live.onCard)(id.slice("conflict-info:".length)); return;
      }
      if (id.startsWith("select:") && this.live.placements?.has(id.slice(7))) {
        this.commit(selectCard(this.state, id.slice(7))); this.setDrawer(false); return;
      }
      if (id.startsWith("target:")) { this.playDestination(id.slice(7)); return; }
      if (this.getActions().some(action => action.id === id && !action.disabled)) this.live.onAction(id);
      return;
    }
    this.cancelDrag();
    if (id === "back") {
      this.handlers.onExit();
      return;
    }
    if (id === "draw") this.commit(draw(this.state));
    else if (id === "play") {
      const targets = this.state.placement?.preview.targets ?? [];
      this.commit(playSelected(this.state, targets.length === 1 ? targets[0]!.id : undefined));
    }
    else if (id.startsWith("target:")) this.commit(playSelected(this.state, id.slice(7)));
    else if (id === "inspect") this.commit(inspectSelected(this.state));
    else if (id === "close") this.commit(closeInspect(this.state));
    else if (id === "reset") this.commit(resetDemo(this.state));
    else if (id === "camera") this.commit(cycleCamera(this.state));
    else if (id === "motion") this.commit(toggleReducedMotion(this.state));
    else if (id === "text-outline" || id === "text-texture") void this.changeTextAppearance(id);
    else if (id === "influence") {
      this.influenceStyle = this.influenceStyle === "models" ? "plaques" : "models";
      this.syncView();
      this.handlers.onAccessibility();
    }
    else if (id === "stars") {
      this.starAmbienceEnabled = !this.starAmbienceEnabled;
      this.starAmbience?.update(0, this.starAmbienceEnabled, this.state.reducedMotion);
      this.syncView();
      this.handlers.onAccessibility();
    }
    else if (id === "style") {
      this.releaseHover();
      this.previewStyle = this.previewStyle === "place" ? "side" : "place";
      this.syncView();
      this.handlers.onAccessibility();
    }
  }

  private async changeTextAppearance(id: "text-outline" | "text-texture"): Promise<void> {
    if (this.updatingTextOutline) return;
    if (id === "text-outline") cycleCardTextOutline();
    else cycleCardTextTexture();
    this.cancelInspectionFace();
    this.updatingTextOutline = true;
    this.textOutlineError = "";
    this.syncView();
    this.handlers.onAccessibility();
    try {
      const canvases = await renderFaceCanvases([...this.faces.values()], getCardTextOutline(), getCardTextTexture(), false, this.boardFaceWidth());
      if (this.closing) return;
      for (const [id, canvas] of canvases) {
        this.faceCanvases.set(id, canvas);
        const texture = this.faceTextures.get(id);
        if (texture) {
          const ctx = texture.getContext();
          const size = texture.getSize();
          ctx.clearRect(0, 0, size.width, size.height);
          ctx.drawImage(canvas, 0, 0, size.width, size.height);
          texture.update(true);
        }
      }
      this.faceUrls.clear();
      if (this.live?.turnPrompt?.inspectionCards || this.live?.turnPrompt?.actions.some(action => action.showFace)) this.turnPromptKey = "";
      const hovered = this.state?.cards.find((card) => card.instanceId === this.hoverId);
      if (hovered && this.sidePreview?.isVisible) this.showSidePreview(hovered);
      if (hovered) this.requestInspectionFace(hovered);
    } catch {
      this.textOutlineError = "Could not update card text appearance. Try again.";
    } finally {
      this.updatingTextOutline = false;
      if (!this.closing) {
        this.syncView();
        this.handlers.onAccessibility();
      }
    }
  }

  private async build(catalog: readonly OwnerCardFace[], random: () => number): Promise<void> {
    if (this.live) {
      this.state = { ...this.live.presentation.state, reducedMotion: this.quality === "reduced" || (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false) };
      for (const face of this.live.presentation.faces) this.faces.set(face.id, face);
    } else {
    const [playerSource, opponentSource] = randomPreviewDecks(catalog, random);
    const deck = playerSource.faces;
    const opponentDeck = opponentSource.faces;
    this.previewDeckTitles = [playerSource.title, opponentSource.title];
    this.previewTensionRaces = [playerSource, opponentSource].flatMap(source =>
      source.faces.find(face => face.printingId === source.ambassador)?.race ?? []);
    for (const face of [...deck, ...opponentDeck]) this.faces.set(face.id, face);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const previewFace = (face: OwnerCardFace, ambassador: number) => ({
      id: face.id,
      name: face.name,
      primaryType: face.primaryType,
      ambassador: face.printingId === ambassador,
    });
    this.state = createDemoState(deck.map(face => previewFace(face, playerSource.ambassador)), {
      reducedMotion,
      presentField: true,
      opponentFaces: opponentDeck.map(face => previewFace(face, opponentSource.ambassador)),
    });
    }
    this.aspect = Math.max(this.canvas.clientWidth, 1) / Math.max(this.canvas.clientHeight || 1, 1);
    this.cameraFrame = this.framedCamera(this.state.camera);
    const canvases = await renderFaceCanvases([...this.faces.values()], getCardTextOutline(), getCardTextTexture(), true, this.boardFaceWidth(), () => !this.closing);
    for (const [id, canvas] of canvases) {
      this.faceCanvases.set(id, canvas);
      const face = this.faces.get(id);
      if (face) this.cachedFaces.set(id, JSON.stringify([face, getCardTextOutline(), getCardTextTexture(), getCardStyle()]));
    }
    if (this.closing) throw new Error("The 3D preview closed before it finished loading.");

    const engine = new Engine(this.canvas, this.quality !== "reduced", { preserveDrawingBuffer: false, stencil: true, antialias: this.quality !== "reduced", limitDeviceRatio: FULL_MAX_PIXEL_RATIO }, this.quality !== "reduced");
    applyHardwareScaling(engine, this.quality, currentDevicePixelRatio());
    this.engine = engine;
    engine.onContextLostObservable.add(this.handleLost);
    engine.onContextRestoredObservable.add(this.requestRender);
    engine.onAfterShaderCompilationObservable.add(this.requestRender);
    this.canvas.addEventListener("webglcontextlost", this.onCanvasLost);

    const scene = new Scene(engine);
    this.scene = scene;
    scene.onDataLoadedObservable.add(this.requestRender);
    scene.clearColor = new Color4(0.04, 0.06, 0.09, 1);
    const camera = new ArcRotateCamera("preview-camera", this.cameraFrame.alpha, this.cameraFrame.beta, this.cameraFrame.radius, Vector3.Zero(), scene);
    camera.fov = 0.8;
    camera.minZ = 0.05;
    camera.maxZ = 200;
    this.camera = camera;
    scene.activeCamera = camera;
    this.applyCamera();

    const hemi = new HemisphericLight("fill", new Vector3(0, 1, 0.15), scene);
    hemi.intensity = 0.7;
    hemi.diffuse = new Color3(0.55, 0.68, 0.86);
    hemi.groundColor = new Color3(0.04, 0.05, 0.07);
    hemi.specular = Color3.Black();

    const sun = new DirectionalLight("key", new Vector3(0.35, -1, -0.2), scene);
    sun.position = new Vector3(-6, 14, 8);
    sun.intensity = 0.9;
    const shadows = this.quality === "reduced" ? null : new ShadowGenerator(1024, sun);
    this.shadows = shadows;
    scene.shadowsEnabled = this.quality !== "reduced";
    if (shadows) {
      shadows.useBlurExponentialShadowMap = true;
      shadows.blurKernel = 24;
      shadows.darkness = 0.4;
      shadows.bias = 0.002;
      this.shadowMap = shadows.getShadowMap();
    }
    // Only card edges cast shadows. Reuse the full-quality blurred map while
    // they are still; every pose, visibility or camera change invalidates it.
    if (this.shadowMap) this.shadowMap.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;

    this.buildTable(scene);
    // A themed table shows each seat's influence and power on its own seat tag instead of crystals.
    this.influenceCrystals = this.tableTheme && this.live ? null : new InfluenceCrystals(scene, this.quality === "reduced" ? "reduced" : "full");
    setSideColumnFree(!this.influenceCrystals); // the crystals and their caption stand beside your rows
    if (this.quality !== "reduced") this.starAmbience = new StarAmbience(scene);
    this.buildCards(scene, canvases, shadows);
    this.buildDivider(scene);
    const station = buildBabylonStation(scene);
    this.station = station;
    const ships = buildElderShipMarkers(scene);
    this.influenceAnchors.set("babylon5Influence", station.anchor);
    this.influenceAnchors.set("vorlonInfluence", ships.vorlon.anchor);
    this.influenceAnchors.set("shadowInfluence", ships.shadow.anchor);
    this.buildGui(scene);
    this.snapAll();
    this.syncView();

    this.installTouchInput();
    this.fitControlPanel();
    this.cameraFrame = this.framedCamera(this.state.camera); this.applyCamera(); this.snapAll();
    this.canvas.addEventListener("pointermove", this.onCanvasMove);
    this.canvas.addEventListener("pointerleave", this.onCanvasLeave);
    this.canvas.addEventListener("pointerdown", this.onCanvasDown);
    this.canvas.addEventListener("pointerup", this.onCanvasUp);
    this.canvas.addEventListener("pointercancel", this.cancelDrag);
    this.canvas.addEventListener("lostpointercapture", this.cancelDrag);
  }

  private buildTable(scene: Scene): void {
    const ground = MeshBuilder.CreateGround("table", { width: 24, height: 20 }, scene);
    ground.position.y = -0.01;
    ground.receiveShadows = true;
    const markings = new DynamicTexture("markings", { width: 1024, height: 1024 }, scene, false);
    const ctx = markings.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = "#141c28";
    ctx.fillRect(0, 0, 1024, 1024);
    markings.update(false);
    const material = new StandardMaterial("table-surface", scene);
    material.diffuseTexture = markings;
    material.emissiveColor = new Color3(0.04, 0.06, 0.09);
    material.specularColor = new Color3(0.03, 0.04, 0.05);
    ground.material = freezeStaticTableMaterial(material);
    freezeWorldMatrices([ground]);
    // Separate raised markings stay in front of the opaque system bodies.
    // Match the former 8px border at 72..952 on the 1024px board texture.
    const borderWidth = 24 * 880 / 1024, borderDepth = 20 * 880 / 1024;
    const borderMaterial = freezeStaticTableMaterial(unlitColor("table-border", scene, new Color3(44 / 255, 69 / 255, 92 / 255)));
    for (const side of [-1, 1]) {
      const horizontal = MeshBuilder.CreateBox(`table-border-horizontal-${side}`,
        { width: borderWidth + 24 * 8 / 1024, height: 0.002, depth: 20 * 8 / 1024 }, scene);
      horizontal.position.set(0, 0.001, side * borderDepth / 2);
      const vertical = MeshBuilder.CreateBox(`table-border-vertical-${side}`,
        { width: 24 * 8 / 1024, height: 0.002, depth: borderDepth + 20 * 8 / 1024 }, scene);
      vertical.position.set(side * borderWidth / 2, 0.001, 0);
      for (const line of [horizontal, vertical]) {
        line.material = borderMaterial; line.isPickable = false; line.receiveShadows = false;
        freezeWorldMatrices([line]);
      }
    }
  }

  private buildDivider(scene: Scene): void {
    const divider = tableDivider();
    const mesh = MeshBuilder.CreateBox("table-divider", { width: divider.width, height: 0.02, depth: divider.depth }, scene);
    mesh.position.set(divider.position.x, divider.position.y, divider.position.z);
    mesh.material = freezeStaticTableMaterial(unlitColor("table-divider", scene, new Color3(0.32, 0.45, 0.58)));
    mesh.isPickable = false;
    mesh.receiveShadows = false;
    freezeWorldMatrices([mesh]);
  }

  private pointerOverChrome(): boolean {
    if (!this.scene) return false;
    return this.overControls(this.scene.pointerX, this.scene.pointerY) || this.scene.pointerX > this.canvas.clientWidth - 24;
  }

  private hoverFromPointer(mesh: AbstractMesh | null, event?: PointerEvent, resumed = false): void {
    if (!this.state || this.state.inspectingId || this.state.motion) {
      this.releaseHover();
      return;
    }
    const cardId = cardIdOf(mesh);
    const card = cardId ? this.state.cards.find((entry) => entry.instanceId === cardId) : undefined;
    if (card && (card.zone === "deck" || card.zone === "discard") && event) {
      if (this.pileHover?.id === card.instanceId) {
        this.pileHover.event = event;
        return;
      }
      if (card.zone === "deck" || card.pileCount !== undefined) {
        this.releaseHover();
        this.showPileCount(card, event);
        return;
      }
    }
    if (!cardId || !card || !this.nodes.has(cardId) || this.hidesFace(card)) {
      this.releaseHover();
      return;
    }
    if (this.hoverId === cardId && (this.previewStyle === "place" || this.sidePreview?.isVisible)) return;
    this.releaseHover();
    this.hoverId = cardId;
    if (!resumed && this.live?.onPreview) { this.live.onPreview(); this.syncLiveControls(); }
    if (this.previewStyle === "side") {
      this.showSidePreview(card);
      this.applyPose(cardId, this.poseOf(cardId));
    } else {
      const base = this.poseOf(cardId);
      // The source remains still and remains the only pickable card. Enlargement
      // must not replace the hit region with a moving, overlapping neighbor.
      this.hoverCopy = this.cardSurfaceBatches
        ? this.cardSurfaceBatches.clone(this.nodes.get(cardId)!.root, `preview-${cardId}`)
        : this.nodes.get(cardId)!.root.clone(`preview-${cardId}`, null);
      if (this.hoverCopy) {
        thawWorldMatrices([this.hoverCopy, ...this.hoverCopy.getChildMeshes()]);
        for (const mesh of this.hoverCopy.getChildMeshes()) {
          mesh.isPickable = false;
          mesh.metadata = null;
          mesh.renderingGroupId = 2;
          if (mesh.name.includes("outline")) mesh.setEnabled(false);
        }
        const to = card.zone === "hand" ? handFocusPose(base, this.cameraFrame) : hoverPose(base, this.cameraFrame);
        this.hoverCopyTween = { from: base, to, elapsed: 0 };
        this.applyHoverCopy(base);
        for (const mesh of this.nodes.get(cardId)!.root.getChildMeshes()) {
          this.hiddenPreviewSource.set(mesh, mesh.isVisible);
          // Custom card picking retains this stationary hit region even when
          // the source is hidden, so browsing cards remains stable.
          mesh.isVisible = false;
        }
        this.shadowMap?.resetRefreshCounter();
      }
    }
    this.requestInspectionFace(card);
    this.showConflictHover(cardId);
    if (card.zone === "discard" && event) this.showPileCount(card, event);
    if (this.nameText) this.nameText.text = card.name;
  }

  /** Puts the preview down for a board update; the returned call picks it up again where it was, if that card is still there to see. */
  private suspendHover(): () => void {
    const id = this.hoverId, dialogue = this.dialogueHover, event = this.pileHover?.event;
    const zone = this.state?.cards.find(card => card.instanceId === id)?.zone;
    const elapsed = this.hoverCopyTween?.elapsed ?? Infinity;
    this.dismissHover();
    return () => {
      if (dialogue) {
        if ([...this.promptPreviewRefs.values()].includes(dialogue)) this.previewDialogueCard(dialogue, true);
        return;
      }
      if (!id || this.discardBrowserSeat || this.state?.cards.find(card => card.instanceId === id)?.zone !== zone) return;
      this.hoverFromPointer(this.nodes.get(id)?.front ?? null, event, true);
      if (this.hoverCopyTween) this.hoverCopyTween.elapsed = elapsed;
    };
  }

  private previewDialogueCard(ref: string, resumed = false): void {
    if (!this.state || this.state.inspectingId || this.state.motion || this.dialogueHover === ref && this.sidePreview?.isVisible) return;
    const boardCard = this.state.cards.find(card => card.instanceId === ref);
    const publicCard = this.live?.presentation.publicCards.get(ref);
    const card = boardCard ?? (publicCard && !publicCard.hidden ? {instanceId:ref,definitionId:ref} : undefined);
    if (!card || card.definitionId === "hidden" || publicCard?.hidden || boardCard && this.hidesFace(boardCard)) { this.releaseHover(); return; }
    this.releaseHover();
    this.dialogueHover = ref; this.hoverId = ref;
    if (!resumed) this.live?.onPreview?.();
    this.showSidePreview(card);
    this.requestInspectionFace(card);
  }

  private requestInspectionFace(card: {definitionId:string;instanceId:string}): void {
    const face=this.faces.get(card.definitionId);
    if(!this.live||!face||this.closing)return;
    this.inspectionFaces.request(face,getCardTextOutline(),getCardTextTexture(),canvas=>{
      if(this.closing||!this.scene||(this.hoverId!==card.instanceId&&this.state?.inspectingId!==card.instanceId))return;
      this.requestRender();
      this.faceUrls.delete(card.definitionId);
      if((this.previewStyle==="side"||this.dialogueHover===card.instanceId)&&this.hoverId===card.instanceId){this.showSidePreview(card);return;}
      if(!this.inspectionTexture){
        this.inspectionTexture=new DynamicTexture("inspection-face",{width:768,height:1100},this.scene,true,Texture.TRILINEAR_SAMPLINGMODE);
        this.inspectionTexture.wAng=Math.PI;
        this.inspectionTexture.anisotropicFilteringLevel=Math.min(8,this.engine!.getCaps().maxAnisotropy||1);
        this.inspectionMaterial=new StandardMaterial("inspection-face",this.scene);
        this.inspectionMaterial.diffuseTexture=this.inspectionTexture;this.inspectionMaterial.emissiveTexture=this.inspectionTexture;
        this.inspectionMaterial.disableLighting=true;this.inspectionMaterial.specularColor=Color3.Black();
      }
      const context=this.inspectionTexture.getContext() as CanvasRenderingContext2D;
      context.clearRect(0,0,768,1100);context.drawImage(canvas,0,0);this.inspectionTexture.update(true);
      if(this.state?.inspectingId===card.instanceId){
        const node=this.nodes.get(card.instanceId);if(node){node.front.material=this.inspectionMaterial;this.inspectionNode=card.instanceId;}
      }else if(this.hoverCopy){
        const boardMaterial=this.frontMaterials.get(card.definitionId);
        for(const mesh of this.hoverCopy.getChildMeshes())if(mesh.material===boardMaterial)mesh.material=this.inspectionMaterial;
      }
    });
  }

  private cancelInspectionFace(): void {
    this.inspectionFaces.cancel();this.inspectionImage=null;
    if(this.inspectionNode){
      const node=this.nodes.get(this.inspectionNode),card=this.state?.cards.find(c=>c.instanceId===this.inspectionNode);
      if(node&&card)node.front.material=this.frontMaterials.get(card.definitionId)??node.front.material;
      this.inspectionNode=null;
    }
  }

  private hidesFace(card: { zone: string; seat: string; instanceId?: string }): boolean {
    return card.zone === "deck" || (card.seat === "opponent" && card.zone === "hand") || Boolean(card.instanceId && this.live?.presentation.publicCards.get(card.instanceId)?.hidden);
  }

  private restorePreviewSource(): void {
    if (this.hiddenPreviewSource.size) {
      this.shadowMap?.resetRefreshCounter();
      this.requestRender();
    }
    for (const [mesh, visible] of this.hiddenPreviewSource) mesh.isVisible = visible;
    this.hiddenPreviewSource.clear();
  }

  private showPileCount(card: DemoCard, event: PointerEvent): void {
    if (!this.state || !this.ui) return;
    let bottom = card;
    let count = 0;
    for (const entry of this.state.cards) {
      if (entry.seat !== card.seat || entry.zone !== card.zone) continue;
      count += entry.pileCount ?? 1;
      if (entry.order > bottom.order) bottom = entry;
    }
    const root = this.nodes.get(bottom.instanceId)?.root;
    const rect = root && this.screenRectOf(root, 1);
    if (!rect) { this.hidePileCount(); return; }
    this.pileHover = { id: card.instanceId, event };
    if (!this.pileLabel) {
      const text = new TextBlock("pile-count");
      text.widthInPixels = 96; text.heightInPixels = 24;
      text.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      text.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      text.fontSize = 16; text.fontWeight = "bold"; text.color = "#ffffff";
      text.outlineWidth = 3; text.outlineColor = "#102018";
      text.isHitTestVisible = false;
      this.ui.addControl(text); this.pileLabel = text;
    }
    const label = this.pileLabel;
    label.text = String(count);
    label.leftInPixels = Math.max(0, Math.min(this.canvas.clientWidth - label.widthInPixels, rect.x + (rect.w - label.widthInPixels) / 2));
    label.topInPixels = Math.min(this.canvas.clientHeight - label.heightInPixels, rect.y + rect.h + 2);
    label.isVisible = true;
    this.requestRender();
  }

  private hidePileCount(): void {
    this.pileHover = null;
    if (this.pileLabel?.isVisible) { this.pileLabel.isVisible = false; this.requestRender(); }
  }

  private releaseHover(): void {
    this.hidePileCount();
    const dialogue = this.dialogueHover !== null;
    this.dialogueHover = null;
    if (this.conflictHover) this.conflictHover.isVisible = false;
    this.conflictHoverRect = null;
    if (!this.state?.inspectingId) this.cancelInspectionFace();
    this.restorePreviewSource();
    this.hoverCopy?.dispose();
    this.hoverCopy = null;
    this.hoverCopyTween = null;
    const id = this.hoverId;
    this.hoverId = null;
    if (this.previewStyle === "side" || dialogue) {
      this.hideSidePreview();
      if (id) {
        const nodes = this.nodes.get(id);
        if (nodes) nodes.outline.scaling.setAll(1);
        this.applyPose(id, this.poseOf(id));
      }
    }
    this.restoreHoverName();
  }

  private dismissHover(): void {
    this.hidePileCount();
    this.dialogueHover = null;
    this.cancelInspectionFace();
    this.restorePreviewSource();
    this.hoverCopy?.dispose();
    this.hoverCopy = null;
    this.hoverCopyTween = null;
    this.hoverTweens.clear();
    this.hoverId = null;
    this.hideSidePreview();
    this.restoreHoverName();
  }

  private tweenCard(id: string, to: CardPose): void {
    const from = this.displayed.get(id) ?? this.poseOf(id);
    this.hoverTweens.set(id, {
      from: { position: { ...from.position }, rotation: { ...from.rotation }, scale: from.scale ?? 1 },
      to: { position: { ...to.position }, rotation: { ...to.rotation }, scale: to.scale ?? 1 },
      elapsed: 0,
    });
  }

  private restoreHoverName(): void {
    if (!this.nameText || !this.state) return;
    const selected = this.state.cards.find((card) => card.instanceId === this.state?.selectedId);
    if (this.nameText) this.nameText.text = selected ? selected.name : "No card selected";
  }

  private clearHover(): void {
    this.releaseHover();
  }

  private buildCards(scene: Scene, canvases: Map<string, HTMLCanvasElement>, shadows: ShadowGenerator | null): void {
    const state = this.requireState();
    const edgeMat = scene.getMaterialByName("card-edge") as StandardMaterial ?? unlitColor("card-edge", scene, new Color3(0.1, 0.09, 0.08));
    const outlineMat = scene.getMaterialByName("card-outline") as StandardMaterial ?? unlitColor("card-outline", scene, getCardStyle() === "Original" ? new Color3(0.96, 0.78, 0.35) : new Color3(0.93, 0.96, 1));
    const backMat = scene.getMaterialByName("card-back") as StandardMaterial ?? new StandardMaterial("card-back", scene);
    if (!backMat.diffuseTexture) {
    const backTexture = new Texture(CARD_BACK_URL, scene);
    backTexture.wrapU = Texture.CLAMP_ADDRESSMODE;
    backTexture.wrapV = Texture.CLAMP_ADDRESSMODE;
    backTexture.wAng = Math.PI;
    backMat.diffuseTexture = backTexture;
    backMat.emissiveTexture = backTexture;
    backMat.disableLighting = true;
    backMat.specularColor = Color3.Black();
    backMat.backFaceCulling = true;
    }

    freezeStaticTableMaterial(edgeMat); freezeStaticTableMaterial(outlineMat); freezeStaticTableMaterial(backMat);
    const fronts = this.frontMaterials;
    for (const card of state.cards) {
      let front = card.definitionId === "hidden" ? backMat : fronts.get(card.definitionId);
      if (!front) {
        const canvas = canvases.get(card.definitionId) ?? fallbackCanvas(card.name, this.live ? 256 : this.boardFaceWidth());
        // Mipmaps prevent thin glyph strokes from aliasing as cards shrink or tilt.
        // Anisotropic sampling preserves detail along the angled table surface.
        const scale = this.quality === "reduced" ? 0.5 : 1;
        const texture = new DynamicTexture(`face-${card.definitionId}`, { width: Math.round(canvas.width * scale), height: Math.round(canvas.height * scale) }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
        texture.anisotropicFilteringLevel = Math.min(8, scene.getEngine().getCaps().maxAnisotropy || 1);
        texture.wrapU = Texture.CLAMP_ADDRESSMODE;
        texture.wrapV = Texture.CLAMP_ADDRESSMODE;
        const ctx = texture.getContext() as CanvasRenderingContext2D;
        const size = texture.getSize();
        ctx.drawImage(canvas, 0, 0, size.width, size.height);
        texture.update(true);
        this.faceTextures.set(card.definitionId, texture);
        // The +90° pitch maps the texture top toward the player. A half-turn around the texture center puts the printed name at the far edge.
        texture.wAng = Math.PI;
        front = new StandardMaterial(`front-${card.definitionId}`, scene);
        front.diffuseTexture = texture;
        front.emissiveTexture = texture;
        front.disableLighting = true;
        front.specularColor = Color3.Black();
        front.backFaceCulling = true;
        fronts.set(card.definitionId, freezeStaticTableMaterial(front));
      }
      const existing = this.nodes.get(card.instanceId);
      if (existing) existing.front.material = front;
      else this.nodes.set(card.instanceId, this.makeCard(scene, card.instanceId, front, backMat, edgeMat, outlineMat, shadows));
      if (card.pileCount !== undefined) {
        const nodes = this.nodes.get(card.instanceId)!;
        nodes.back.setEnabled(card.pileCount > 0);
        nodes.front.setEnabled(card.pileCount > 0);
        nodes.edge.material = card.pileCount ? this.pileEdge(scene) : edgeMat;
      }
    }
  }

  private pileEdge(scene: Scene): StandardMaterial {
    const existing = scene.getMaterialByName("pile-edge") as StandardMaterial | null;
    if (existing) return existing;
    const material = unlitColor("pile-edge", scene, Color3.White());
    const texture = new DynamicTexture("pile-layers", { width: 4, height: 64 }, scene, true);
    const ctx = texture.getContext();
    ctx.fillStyle = "#a59e8e"; ctx.fillRect(0, 0, 4, 64);
    ctx.fillStyle = "#504c43";
    for (let y = 0; y < 64; y += 8) ctx.fillRect(0, y, 4, 2);
    texture.update();
    material.diffuseTexture = texture;
    return freezeStaticTableMaterial(material);
  }

  /** Geometry is immutable; each card still owns its transforms, material and picking identity. */
  private cardTemplate(scene: Scene, kind: "edge" | "plane" | "outline"): Mesh {
    if (!this.cardTemplates) {
      this.cardTemplates = {
        edge: MeshBuilder.CreateBox("card-template-edge", { width: CARD_WIDTH, height: CARD_THICKNESS, depth: CARD_HEIGHT, wrap: true }, scene),
        plane: MeshBuilder.CreatePlane("card-template-plane", { width: CARD_WIDTH, height: CARD_HEIGHT }, scene),
        // A repainted card has a coloured edge of its own, so its outline is thinner (and near-white, below) to stay a separate signal.
        outline: MeshBuilder.CreatePlane("card-template-outline", { width: CARD_WIDTH + (getCardStyle() === "Original" ? 0.07 : 0.022), height: CARD_HEIGHT + (getCardStyle() === "Original" ? 0.07 : 0.022) }, scene),
      };
      for (const mesh of Object.values(this.cardTemplates)) { mesh.setEnabled(false); mesh.isPickable = false; }
    }
    return this.cardTemplates[kind];
  }

  private cardMesh(scene: Scene, kind: "edge" | "plane" | "outline", name: string) {
    const mesh = new Mesh(name, scene);
    this.cardTemplate(scene, kind).geometry!.applyToMesh(mesh);
    mesh.setEnabled(true); mesh.isPickable = kind !== "outline";
    return mesh;
  }

  private makeCard(
    scene: Scene,
    cardId: string,
    frontMat: StandardMaterial,
    backMat: StandardMaterial,
    edgeMat: StandardMaterial,
    outlineMat: StandardMaterial,
    shadows: ShadowGenerator | null,
  ): CardNodes {
    const root = new TransformNode(cardId, scene);
    this.cardSurfaceBatches ??= new CardSurfaceBatches(scene, kind => this.cardTemplate(scene, kind));
    const card = this.state?.cards.find(card => card.instanceId === cardId);
    const group = card?.seat === "opponent" ? 0 : 1;
    const edge = card?.pileCount !== undefined ? this.cardMesh(scene, "edge", `${cardId}-edge`)
      : this.cardSurfaceBatches.make("edge", `${cardId}-edge`, edgeMat, group);
    edge.renderingGroupId = group;
    edge.parent = root;

    edge.metadata = { cardId };
    edge.receiveShadows = false;
    shadows?.addShadowCaster(edge, false);

    // CreatePlane faces -Z. A +90° pitch turns that normal to +Y so the face is visible from above.
    const front = this.cardMesh(scene, "plane", `${cardId}-front`);
    front.parent = root;
    front.rotation.x = Math.PI / 2;
    front.position.y = CARD_THICKNESS / 2 + (card?.pileCount !== undefined ? 0.0001 : 0.004);
    front.material = frontMat;
    front.metadata = { cardId };

    const back = this.cardSurfaceBatches.make("back", `${cardId}-back`, backMat, group);
    back.parent = root;
    back.rotation.x = -Math.PI / 2;
    back.position.y = -CARD_THICKNESS / 2 - (card?.pileCount !== undefined ? 0.0001 : 0.004);

    back.metadata = { cardId };

    const outline = this.cardMesh(scene, "outline", `${cardId}-outline`);
    outline.parent = root;
    outline.rotation.x = Math.PI / 2;
    outline.position.y = CARD_THICKNESS / 2 - 0.001;
    outline.material = outlineMat;
    outline.isPickable = false;
    outline.setEnabled(false);

    return { root, outline, pickable: [edge, front, back], edge, front, back };
  }

  private controlsMode: "phone" | "command" | null = null;

  private buildCommandMenu(ui: AdvancedDynamicTexture): StackPanel | null {
    if (!this.commandMenuVisible()) return null;
    return this.buildControls(ui, false);
  }

  private buildPhoneControls(ui: AdvancedDynamicTexture): StackPanel | null {
    if ((this.canvas.clientWidth || 1280) >= 900) return null;
    return this.buildControls(ui, true);
  }

  private buildControls(ui: AdvancedDynamicTexture, phone: boolean): StackPanel {
    const panel = new Rectangle(phone ? "phone-controls" : "controls");
    this.controlPanel = panel;
    panel.width = "280px";
    panel.height = "100%";
    panel.thickness = 0;
    panel.background = "#102018";
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.isPointerBlocker = true;
    panel.zIndex = 30;
    panel.clipChildren = true;
    panel.clipContent = true;
    ui.addControl(panel);
    if (!phone) {
    const tab = Button.CreateSimpleButton("menu-tab", "›");
    tab.color = "#f7f3ea"; tab.background = "#1a3348"; tab.fontSize = 24;
    tab.thickness = 1; tab.cornerRadius = 5; tab.zIndex = 31; tab.isPointerBlocker = true;
    tab.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    tab.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    tab.onPointerClickObservable.add(() => this.perform("drawer"));
    ui.addControl(tab); this.menuTab = tab;
    }
    const drawer = Button.CreateSimpleButton("phone-actions", "Show actions");
    drawer.height = "52px"; drawer.width = "100%"; drawer.thickness = 0;
    drawer.color = "#f7f3ea"; drawer.background = "#1a3348"; drawer.fontSize = 16;
    drawer.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    drawer.onPointerClickObservable.add(() => this.perform("drawer"));
    panel.addControl(drawer); this.drawerButton = drawer;
    const hand = Button.CreateSimpleButton("phone-hand", "Hand");
    const more = Button.CreateSimpleButton("phone-more", "More");
    for (const [button, action] of [[hand, "hand"], [more, "more"]] as const) {
      button.height = "52px"; button.thickness = 0; button.color = "#f7f3ea";
      button.background = "#1a3348"; button.fontSize = 16;
      button.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
      button.onPointerClickObservable.add(() => this.perform(action)); panel.addControl(button);
    }
    this.handButton = hand; this.moreButton = more;
    const hud = new Rectangle("phone-status"); hud.height = "88px"; hud.width = "100%";
    hud.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP; hud.thickness = 0;
    hud.background = "#172937"; hud.isPointerBlocker = true; hud.zIndex = 31;
    hud.onPointerClickObservable.add(() => this.setPhoneSheet("actions"));
    const hudText = bodyText("phone-status-text", 14, 80); hudText.width = "100%";
    hudText.paddingLeft = "12px"; hudText.paddingRight = "12px"; hudText.textWrapping = true;
    hudText.isHitTestVisible = false; hud.addControl(hudText); ui.addControl(hud);
    this.phoneHud = hud; this.phoneHudText = hudText; this.phoneResourceLabels.clear();
    const handScroll = new ScrollViewer("phone-hand-scroll"); handScroll.thickness = 0;
    handScroll.barSize = 12; handScroll.barColor = "#8aa0b4";
    handScroll.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP; panel.addControl(handScroll);
    const handStack = new StackPanel("phone-hand-cards"); handStack.isVertical = false;
    handStack.adaptWidthToChildren = true; handStack.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    handScroll.addControl(handStack); this.handScroll = handScroll; this.handStack = handStack;


    const scroller = new ScrollViewer("control-scroll");
    this.controlScroll = scroller;
    scroller.width = "280px";
    scroller.height = "100%";
    scroller.thickness = 0;
    scroller.barSize = 10;
    scroller.barColor = "#8aa0b4";
    panel.addControl(scroller);

    const stack = new StackPanel("control-stack");
    this.controlStack = stack;
    stack.width = "260px";
    stack.paddingTop = "12px";
    stack.paddingBottom = "16px";
    scroller.addControl(stack);

    return stack;
  }

  private syncControlPanel(): StackPanel | null {
    if (!this.ui) return null;
    const mode = (this.canvas.clientWidth || 1280) < 900 ? "phone" : this.commandMenuVisible() ? "command" : null;
    if (mode === this.controlsMode) return this.controlStack;
    this.controlPanel?.dispose(); this.menuTab?.dispose(); this.phoneHud?.dispose();
    this.controlPanel = null; this.menuTab = null; this.phoneHud = null; this.phoneHudText = null;
    this.controlStack = null; this.controlScroll = null; this.liveActions = null; this.liveStatus = null;
    this.drawerButton = null; this.handButton = null; this.moreButton = null; this.handScroll = null; this.handStack = null;
    this.liveActionControls = undefined;
    this.buttons.clear(); this.phoneButtons.clear(); this.handButtons.clear(); this.phoneResourceLabels.clear();
    this.handKey = ""; this.drawerExpanded = false; this.controlsMode = mode;
    const stack = mode === "phone" ? this.buildPhoneControls(this.ui) : mode === "command" ? this.buildCommandMenu(this.ui) : null;
    if (this.live && stack) {
        this.liveStatus = bodyText("match-status", 14, 100);
        this.liveStatus.resizeToFit = true;
        this.liveStatus.paddingTop = "4px";
        this.liveStatus.paddingBottom = "12px";
        stack.addControl(this.liveStatus);
        this.liveActions = new StackPanel("match-actions");
        stack.addControl(this.liveActions);
    }
    return stack;
  }

  private buildGui(scene: Scene): void {
    const ui = AdvancedDynamicTexture.CreateFullscreenUI("preview-ui", true, scene);
    const markAsDirty = ui.markAsDirty.bind(ui);
    ui.markAsDirty = () => {
      markAsDirty();
      // GUI changes from input and delayed images can happen
      // while the board sleeps. Layout during a frame already has a render.
      if (!this.renderingFrame) this.requestRender();
    };
    this.stats.guiUpload = installPartialGuiUpload(ui, scene.getEngine() as Engine);
    this.statusWidget = new TableStatusWidget();
    this.statusWidget.panel.onPointerClickObservable.add(() => this.perform("politics"));
    ui.addControl(this.statusWidget.panel);
    this.ui = ui;
    fitGuiResolution(ui,this.canvas.clientWidth || 1280,this.canvas.clientHeight || 800,scene.getEngine().getRenderWidth());
    const theme = this.tableTheme;
    if (theme && this.live) {
      tintContext(ui.getContext(), () => theme);
      this.themeLayer = new TableThemeLayer(scene, ui, theme, { node: ref => this.nodes.get(ref)?.root, camera: () => this.camera, power: seatId => {
        const value = this.allPlayerValues().find(entry => entry.seatId === seatId);
        if (value) this.showPowerDetails(value, true);
      } }, this.panelPlaces);
    }

    for (const [key, anchor] of this.influenceAnchors) {
      const color = key === "shadowInfluence" ? "#ef6767" : key === "vorlonInfluence" ? "#76dc8e" : "#e8c66a";
      this.influenceCounters.set(key, new InfluenceCounter(key, scene, anchor, color));
      this.influenceCounters.get(key)!.mesh.renderingGroupId = 1;
      // The information column shares depth with foreground cards; hovered and
      // inspected cards retain their separate overlay layer.
      for (const mesh of (anchor.parent as TransformNode).getChildMeshes()) mesh.renderingGroupId = 1;
      const bounds = (anchor.parent as TransformNode).getHierarchyBoundingVectors();
      this.influenceModelWidths.set(key, bounds.max.x - bounds.min.x);
    }
    this.layoutInfluenceColumn();

    const stack = this.syncControlPanel();

    if (this.live) {
      const scores = new Rectangle("board-influence-scores");
      scores.height = "92px";
      scores.top = "12px";
      scores.left = "-16px";
      scores.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
      scores.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      scores.background = "#172937";
      scores.color = "#8aa0b4";
      scores.thickness = 1;
      scores.isHitTestVisible = false;
      const scoreText = new TextBlock("board-influence-text");
      scoreText.color = "#f7f3ea";
      scoreText.fontSize = 16;
      scoreText.fontFamily = "Georgia, serif";
      scoreText.textWrapping = true;
      scoreText.paddingLeft = "12px";
      scoreText.paddingRight = "12px";
      scores.addControl(scoreText);
      ui.addControl(scores);
      this.liveScores = scoreText;
      this.liveScorePanel = scores;
      this.buildReplayTransport(ui);
      this.syncLiveControls();
      this.buildSidePreview(ui);
      return;
    }

    if (stack) {
      this.nameText = bodyText("selected-name", 18, 52);
      this.countText = bodyText("counts", 15, 52);
      stack.addControl(this.nameText);
      stack.addControl(this.countText);
      if (this.previewDeckTitles) {
        const sources = bodyText("deck-sources", 14, 112);
        sources.text = `Your deck: ${this.previewDeckTitles[0]}\nOpponent: ${this.previewDeckTitles[1]}`;
        stack.addControl(sources);
      }
      const help = bodyText("hand-help", 14, 76);
      help.height = "112px";
      help.text = "Select to show destinations\nDrop or tap a highlighted target\nEscape cancels a drag\nPlacement demo: no turn timing, payments or card effects";
      stack.addControl(help);
      for (const id of ["draw", "play", "inspect", "reset", "camera", "motion", "stars", "influence", "style", "text-outline", "text-texture", "back"]) {
        const button = this.makeButton(id, id);
        this.buttons.set(id, button);
        stack.addControl(button);
      }
      this.compactActions = new StackPanel("compact-actions"); stack.addControl(this.compactActions);
      this.reasonText = bodyText("reason", 15, 72);
      this.reasonText.color = "#e7c27a";
      stack.addControl(this.reasonText);

    }

    const inspect = new Rectangle("inspect-panel");
    inspect.width = "340px";
    inspect.height = "640px";
    inspect.thickness = 1;
    inspect.color = "#8aa0b4";
    inspect.background = "#102018";
    inspect.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    inspect.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    inspect.paddingRight = "12px";
    inspect.isVisible = false;
    inspect.isPointerBlocker = true;
    inspect.zIndex = 40;
    ui.addControl(inspect);
    this.inspectPanel = inspect;

    const close = this.makeButton("close", "Close inspection");
    close.width = "300px";
    close.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    close.top = "12px";
    this.buttons.set("close", close);
    inspect.addControl(close);
    const choose = this.makeButton("inspect-play", "Choose a destination");
    choose.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM; choose.top = "-8px";
    choose.isVisible = false; inspect.addControl(choose); this.buttons.set("inspect-play", choose);

    const reader = new ScrollViewer("inspect-scroll");
    reader.width = "316px";
    reader.height = "560px";
    reader.top = "64px";
    reader.thickness = 0;
    reader.barSize = 12;
    reader.barColor = "#c8d2c4";
    inspect.addControl(reader);
    this.inspectScroll = reader;
    const text = new TextBlock("inspect-text", "");
    text.textWrapping = true;
    text.resizeToFit = true;
    text.width = "290px";
    text.paddingLeft = "12px";
    text.paddingRight = "12px";
    text.paddingTop = "8px";
    text.paddingBottom = "24px";
    text.color = "#f7f3ea";
    text.fontFamily = "Georgia, serif";
    text.fontSize = 18;
    text.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    text.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    reader.addControl(text);
    this.inspectText = text;
    this.buildSidePreview(ui);
  }

  private buildSidePreview(ui: AdvancedDynamicTexture): void {
    const panel = new Rectangle("side-preview");
    panel.width = "358px";
    panel.height = "535px";
    panel.thickness = 4;
    panel.color = "#e7c27a";
    panel.background = "#0c1218";
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
    panel.left = "-18px";
    panel.isVisible = false;
    panel.isPointerBlocker = true;
    panel.zIndex = 40;
    ui.addControl(panel);
    const image = new GuiImage("side-preview-face", "");
    image.width = "317px";
    image.height = "455px";
    image.stretch = GuiImage.STRETCH_UNIFORM;
    panel.addControl(image);
    const lesson = new TextBlock("side-damage-lesson", "");
    lesson.width = "330px";
    lesson.height = "150px";
    lesson.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    lesson.top = "-8px";
    lesson.color = "#ffe08a";
    lesson.fontFamily = "Arial, Helvetica, sans-serif";
    lesson.fontSize = 15;
    lesson.textWrapping = true;
    lesson.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    lesson.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    lesson.paddingLeft = "12px";
    lesson.paddingRight = "12px";
    lesson.isVisible = false;
    panel.addControl(lesson);
    this.sidePreview = panel;
    this.sideImage = image;
    this.sideLesson = lesson;
    const attachments = Button.CreateSimpleButton("side-preview-attachments", "View attached cards");
    attachments.width = "330px"; attachments.height = "36px";
    attachments.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    attachments.top = "-6px"; attachments.color = "#f7f3ea";
    attachments.background = "#304c40"; attachments.fontSize = 15;
    attachments.isVisible = false;
    attachments.onPointerClickObservable.add(() => this.perform("preview:attachments"));
    panel.addControl(attachments); this.sideAttachments = attachments;
  }

  private pointerOverSidePreview(x: number, y: number, width: number, height: number): boolean {
    if (this.conflictHover?.isVisible && this.conflictHoverRect && insideChrome(this.conflictHoverRect, x, y)) return true;
    return this.previewStyle === "side" && Boolean(this.sidePreview?.isVisible)
      && x >= width - 376 && x <= width - 18 && Math.abs(y - height / 2) <= 267.5;
  }

  private showConflictHover(ref: string): void {
    const briefing = this.live?.conflictBriefings?.get(ref);
    if (!briefing || !this.ui) return;
    const board = this.chromeLayout().board;
    const width = Math.min(330, Math.max(1, board.w - 24));
    const lines = briefing.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(1, (width - 40) / 8))), 0);
    const height = Math.min(340, Math.max(1, board.h - 24), Math.max(48, lines * 20 + 28));
    const rect = {x: board.x + 12, y: board.y + Math.max(12, (board.h - height) / 2), w: width, h: height};
    if (!this.conflictHover) {
      const panel = new Rectangle("conflict-hover");
      panel.cornerRadius = 8; panel.background = "#0c1923"; panel.color = "#e7c27a"; panel.thickness = 2;
      panel.zIndex = 40; panel.isPointerBlocker = true;
      panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      const scroll = new ScrollViewer("conflict-hover-scroll");
      scroll.width = "100%"; scroll.height = "100%"; scroll.thickness = 0; scroll.barSize = 12;
      const text = new TextBlock("conflict-hover-text", "");
      text.width = `${width - 36}px`; text.resizeToFit = true; text.textWrapping = true; text.fontSize = 15;
      text.color = "#f7f3ea"; text.fontFamily = "Arial, sans-serif";
      text.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT; text.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      text.paddingLeft = "14px"; text.paddingRight = "14px"; text.paddingTop = "12px"; text.paddingBottom = "12px";
      scroll.addControl(text); panel.addControl(scroll); this.ui.addControl(panel);
      this.conflictHover = panel; this.conflictHoverText = text;
    }
    this.conflictHoverText!.text = briefing;
    this.conflictHover.width = `${rect.w}px`; this.conflictHover.height = `${rect.h}px`;
    this.conflictHover.leftInPixels = rect.x; this.conflictHover.topInPixels = rect.y;
    this.conflictHover.isVisible = true; this.conflictHoverRect = rect;
  }

  private showSidePreview(card: { definitionId: string; instanceId: string }): void {
    const canvas = this.inspectionFaces.get(card.definitionId) ?? this.faceCanvases.get(card.definitionId);
    if (!canvas || !this.sideImage || !this.sidePreview) return;
    const readout = this.live?.presentation.publicCards.get(card.instanceId)?.damageReadout;
    const related = this.live?.onInspectCard ? cardAttachments(this.live.attachmentCards ?? this.live.presentation.publicCards.values(), card.instanceId) : [];
    const attached = related.filter(link => link.relation === "attachment").length;
    const hasLinks = related.length > 0;
    const previousAttachmentRef = this.sideAttachmentRef;
    this.sideAttachmentRef = hasLinks ? card.instanceId : null;
    if (this.sideAttachments) {
      this.sideAttachments.isVisible = hasLinks;
      if (this.sideAttachments.textBlock) this.sideAttachments.textBlock.text = attached
        ? `View attached cards (${attached})` : "View parent card";
    }
    if (this.sideLesson) {
      this.sideLesson.text = readout ? damageLessonText(damageLesson(readout)) : "";
      this.sideLesson.isVisible = Boolean(readout);
      this.sideLesson.color = readout?.kind === "neutralized" ? "#ffb4a2" : "#ffe08a";
      this.sideLesson.top = hasLinks ? "-48px" : "-8px";
    }
    this.sideImage.height = readout ? (hasLinks ? "300px" : "340px") : "455px";
    this.sideImage.verticalAlignment = readout || hasLinks ? Control.VERTICAL_ALIGNMENT_TOP : Control.VERTICAL_ALIGNMENT_CENTER;
    this.sideImage.top = readout || hasLinks ? "8px" : "0px";
    let url: string;
    if(this.inspectionFaces.get(card.definitionId)){
      if(this.inspectionImage?.canvas!==canvas)this.inspectionImage={canvas,url:canvas.toDataURL("image/png")};
      url=this.inspectionImage!.url;
    }else{
      url=this.faceUrls.get(card.definitionId)??canvas.toDataURL("image/png");
      this.faceUrls.set(card.definitionId,url);
    }
    if (this.sideImage.source !== url) this.sideImage.source = url;
    this.sidePreview.isVisible = true;
    if (previousAttachmentRef !== this.sideAttachmentRef) this.handlers.onAccessibility();
  }

  private hideSidePreview(): void {
    const hadAttachments = this.sideAttachmentRef !== null;
    if (this.sidePreview) this.sidePreview.isVisible = false;
    if (this.sideAttachments) this.sideAttachments.isVisible = false;
    this.sideAttachmentRef = null;
    if (hadAttachments) this.handlers.onAccessibility();
  }

  private pulsePreviewBorder(dt: number): void {
    if (!this.state || this.previewStyle !== "side" || !this.hoverId) return;
    this.borderPulse += dt;
    const nodes = this.nodes.get(this.hoverId);
    if (!nodes) return;
    const wave = this.state.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(this.borderPulse / 520);
    const grow = 0.964 + wave * 0.008;
    thawWorldMatrices([nodes.outline]);
    nodes.outline.scaling.set(grow, grow, 1);
    if (this.sidePreview) this.sidePreview.color = wave > 0.5 ? "#f0dc9a" : "#e4c98a";
  }

  private pulseTurnPrompt(dt: number): void {
    if (!this.turnPromptAttention) return;
    this.turnPromptPulse = (this.turnPromptPulse + Math.max(0, Math.min(dt, 100))) % 1800;
    const style = actionMenuAttentionStyle(this.turnPromptPulse, this.state?.reducedMotion ?? false);
    this.turnPromptAttention.color = style.color;
    this.turnPromptAttention.thickness = style.width;
  }

  private makeButton(id: string, label: string, selected = false): Button {
    const appearance = decisionActionAppearance({ id, label });
    const button = Button.CreateSimpleButton(id, appearance.label);
    button.width = "248px";
    button.height = "44px";
    button.cornerRadius = 6;
    button.thickness = appearance.decline ? 2 : 1;
    button.color = appearance.decline ? "#e8ad8a" : "#8aa0b4";
    button.background = selected ? "#355e44" : appearance.decline ? "#38251e" : "#1a3348";
    button.fontFamily = "Georgia, serif";
    button.paddingTop = "4px";
    button.paddingBottom = "4px";
    if (button.textBlock) {
      button.textBlock.color = selected ? "#fff0b8" : appearance.decline ? "#ffe1cd" : "#f7f3ea";
      button.textBlock.fontSize = 16;
      button.textBlock.fontFamily = "Georgia, serif";
    }
    button.onPointerClickObservable.add(() => this.perform(id));
    return button;
  }

  private startLoop(): void {
    if (this.loopStarted || this.closing || !this.engine) return;
    this.loopStarted = true;
    this.stats.running = true;
    window.__b5TablePreview = this.stats;
    document.addEventListener("visibilitychange", this.updateRenderVisibility);
    this.requestRender();
  }

  private readonly requestRender = (): void => {
    if (!this.loopStarted || this.closing) return;
    this.frameRequested = true;
    if (!document.hidden) this.engine?.runRenderLoop(this.renderNextFrame);
  };

  private readonly updateRenderVisibility = (): void => {
    if (document.hidden) this.engine?.stopRenderLoop(this.renderNextFrame);
    else this.requestRender();
  };

  private readonly renderNextFrame = (): void => {
    const engine = this.engine;
    if (!engine) return;
    this.frameRequested = false;
    this.renderingFrame = true;
    try {
      this.frame();
    } finally {
      this.renderingFrame = false;
    }
    // Reduced-motion tweens settle during frame(). Keep drawing while shaders
    // are compiling, and honor any invalidation made by a frame callback.
    if (this.state?.reducedMotion && !this.frameRequested && engine.areAllEffectsReady()) {
      engine.stopRenderLoop(this.renderNextFrame);
    }
  };

  private frame(): void {
    if (this.closing || !this.engine || !this.scene || !this.state) return;
    // Browser RAF can still run in hidden tabs. Pause only truly hidden pages,
    // not visible windows that merely lost focus (the preview may sit by chat).
    if (typeof document !== "undefined" && document.hidden) return;
    const dt = this.engine.getDeltaTime();
    this.stats.textureCount = this.scene.textures.length;
    if (dt > 0 && dt < 250) {
      this.stats.frameTimesMs.push(dt);
      if (this.stats.frameTimesMs.length > 240) this.stats.frameTimesMs.shift();
    }
    if (this.state.motion && this.motionFrom) {
      this.elapsed += Math.min(dt, 64);
      const duration = motionDuration(this.state.motion.kind, this.state.reducedMotion);
      const t = duration <= 0 ? 1 : Math.min(1, this.elapsed / duration);
      const pose = sampleCardMotion(this.state.motion.kind, this.motionFrom, this.poseOf(this.state.motion.cardId), t);
      this.applyPose(this.state.motion.cardId, pose, t < 1);
      if (t >= 1) {
        this.state = snapMotion(this.state);
        this.motionFrom = null;
        this.snapAll();
        this.syncView();
        if (!this.closing) this.handlers.onAccessibility();
      }
    }
    this.advanceHover(this.state.reducedMotion ? 1000 : Math.min(dt, 64));
    this.advanceLive(this.state.reducedMotion ? 1000 : Math.min(dt, 64));
    this.advanceHandoffBanner(Math.min(dt, 64));
    this.station?.update(dt, this.state.reducedMotion);
    this.influenceCrystals?.update(dt, this.state.reducedMotion);
    this.pulsePreviewBorder(dt);
    this.pulseTurnPrompt(dt);
    // One layout per frame: these consumers all read the same chrome geometry.
    const chrome = this.chromeLayout();
    if (chrome.compact) this.paintDestinations(chrome);
    this.layoutDamageBadges();
    this.themeLayer?.frame(Math.min(dt, 64), this.state.reducedMotion, this.hoverId,
      Boolean(this.hoverId && this.state.cards.find(card => card.instanceId === this.hoverId)?.zone === "hand"),
      this.state.inspectingId ? { x: 0, y: 0, w: Infinity, h: Infinity } : this.hoverCopy?.isEnabled() ? this.screenRectOf(this.hoverCopy, 1) : null);
    this.updateInfluenceCounters(chrome.compact);
    this.starAmbience?.update(dt, this.starAmbienceEnabled, this.state.reducedMotion);
    this.scene.render();
    this.lastRenderedFrameAt = performance.now();
    this.handlers.onFrame?.();
  }

  private applyHoverCopy(pose: CardPose): void {
    if (!this.hoverCopy) return;
    if (!this.renderingFrame) this.requestRender();
    this.hoverCopy.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.hoverCopy.rotation.set(pose.rotation.x, pose.rotation.y, pose.rotation.z);
    this.hoverCopy.scaling.setAll(pose.scale ?? 1);
  }

  private advanceHover(step: number): void {
    if (this.hoverCopyTween) {
      const tween = this.hoverCopyTween;
      tween.elapsed += step;
      const t = Math.min(1, tween.elapsed / 150);
      this.applyHoverCopy(sampleHoverMotion(tween.from, tween.to, t));
      if (t >= 1) this.hoverCopyTween = null;
    }
    if (!this.state || this.hoverTweens.size === 0) return;
    const finished: string[] = [];
    for (const [id, tween] of this.hoverTweens) {
      if (this.state.motion?.cardId === id) continue;
      tween.elapsed += step;
      const t = Math.min(1, tween.elapsed / 150);
      this.applyPose(id, sampleHoverMotion(tween.from, tween.to, t), t < 1);
      if (t >= 1) finished.push(id);
    }
    for (const id of finished) this.hoverTweens.delete(id);
  }

  private advanceLive(step: number): void {
    for (const [id, tween] of this.liveTweens) {
      tween.elapsed += step;
      const t = Math.min(1, tween.elapsed / (tween.ms ?? 450));
      this.applyPose(id, sampleHoverMotion(tween.from, tween.to, t), t < 1);
      if (t >= 1) this.liveTweens.delete(id);
    }
    for (const card of this.leavingCards) {
      card.elapsed += step;
      const t = Math.min(1, card.elapsed / HANDOFF_LEAVE_MS), ease = t * t; // accelerate away
      const root = card.nodes.root, shrink = 1 - 0.15 * ease;
      thawWorldMatrices([root, ...card.nodes.pickable, card.nodes.outline]);
      root.position.x = card.x + card.side * HANDOFF_SHIFT * ease;
      root.scaling.set(card.scale[0] * shrink, card.scale[1] * shrink, card.scale[2] * shrink);
      if (t >= 1) root.dispose();
    }
    if (this.leavingCards.length) {
      this.leavingCards = this.leavingCards.filter(card => card.elapsed < HANDOFF_LEAVE_MS);
      this.shadowMap?.resetRefreshCounter();
    }
  }

  /** Ends a running handoff at once: the old cards go, the arriving ones are left to their tweens. */
  private finishHandoff(): void {
    for (const card of this.leavingCards) card.nodes.root.dispose();
    this.leavingCards = [];
  }

  /** "Now: <player>" in the new opponent's faction colour above their side of the table. */
  private showHandoffBanner(handoff: OpponentHandoff): void {
    if (!this.ui) return;
    this.handoffBanner?.control.dispose();
    const banner = new Rectangle("opponent-handoff");
    banner.adaptWidthToChildren = true; banner.heightInPixels = 34; banner.cornerRadius = 6;
    banner.thickness = 2; banner.color = raceTone(handoff.race); banner.background = "#0B1620E6";
    banner.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    banner.topInPixels = Math.max(this.chromeLayout().board.y, this.resourceHud().height) + 12;
    banner.isHitTestVisible = false; banner.zIndex = 30;
    const text = new TextBlock("opponent-handoff-text", `▸ Now: ${handoff.name}`);
    text.resizeToFit = true; text.color = "#F7F3EA"; text.fontFamily = "Georgia, serif"; text.fontSize = 17;
    text.paddingLeft = "14px"; text.paddingRight = "14px";
    banner.addControl(text);
    this.ui.addControl(banner);
    this.handoffBanner = { control: banner, elapsed: 0 };
  }

  /** Real time, even with reduced motion, so the banner stays long enough to read. */
  private advanceHandoffBanner(dt: number): void {
    const banner = this.handoffBanner;
    if (!banner) return;
    banner.elapsed += dt;
    const fade = 300, left = HANDOFF_BANNER_MS - banner.elapsed;
    banner.control.alpha = this.state?.reducedMotion ? 1 : Math.max(0, Math.min(1, banner.elapsed / 120, left / fade));
    if (left <= 0) { banner.control.dispose(); this.handoffBanner = null; }
    else this.requestRender();
  }

  private commit(result: CommandResult): void {
    this.dismissHover();
    if (!this.state) return;
    const previousMotion = this.state.motion;
    const previousCamera = this.state.camera;
    this.state = result.state;
    if (this.state.camera !== previousCamera) {
      this.cameraFrame = this.framedCamera(this.state.camera);
      this.applyCamera();
    }
    if (this.state.motion && this.state.motion !== previousMotion) {
      const cardId = this.state.motion.cardId;
      this.motionFrom = this.displayed.get(cardId) ?? this.poseOf(cardId);
      this.elapsed = 0;
      this.snapAll(cardId);
    } else {
      this.motionFrom = null;
      this.elapsed = 0;
      this.snapAll();
    }
    this.syncView();
    const inspected=this.state.cards.find(card=>card.instanceId===this.state?.inspectingId);
    if(inspected)this.requestInspectionFace(inspected);
    if (!this.closing) this.handlers.onAccessibility();
  }

  private snapAll(exceptId?: string): void {
    this.liveTweens.clear();
    const state = this.state;
    if (!state) return;
    for (const card of state.cards) {
      if (card.instanceId === exceptId) continue;
      this.applyPose(card.instanceId, this.poseOf(card.instanceId));
    }
  }

  private targetLayoutCache?: { cards: readonly DemoCard[]; refs: ReadonlySet<string> | undefined; camera: CameraFrame; left: number; right: number; poses: Map<string, CardPose> };

  private targetPoses(): Map<string, CardPose> {
    const cards = this.requireState().cards, refs = this.live?.targetCardRefs, camera = this.cameraFrame;
    const layout = this.chromeLayout();
    const leftEdge = layout.compact ? -0.92 : 2 * layout.board.x / (this.canvas.clientWidth || 1280) - 0.92;
    // Reserve the upcoming status panel's full width, even before it has been
    // resized for a new race/faction projection. Never place targets under it.
    const races = this.live?.presentation?.tensionTable?.races.length;
    const statusWidth = races === undefined ? this.statusWidget?.panel.widthInPixels ?? 0 : Math.max(224, 128 + races * 35);
    const reserved = layout.compact || !this.statusWidget ? 0 : 2 * (statusWidth + 32) / (this.canvas.clientWidth || 1280);
    const left = this.statusLeft ? Math.max(leftEdge, leftEdge + 0.92 - 1 + reserved) : leftEdge;
    const right = this.statusLeft ? 0.94 : Math.min(0.94, 1 - reserved);
    const cached = this.targetLayoutCache;
    if (cached && cached.cards === cards && cached.refs === refs && cached.camera === camera && cached.left === left && cached.right === right) return cached.poses;
    const poses = targetingLayout(cards, refs, camera, left, right);
    this.targetLayoutCache = { cards, refs, camera, left, right, poses };
    return poses;
  }

  private cardLayoutCache?: { cards: readonly DemoCard[]; camera: CameraFrame;
    byId: Map<string, DemoCard>; resolve?: (id: string) => CardPose };

  private poseOf(instanceId: string): CardPose {
    const state = this.requireState();
    let layout = this.cardLayoutCache;
    if (!layout || layout.cards !== state.cards || layout.camera !== this.cameraFrame) {
      layout = this.cardLayoutCache = { cards: state.cards, camera: this.cameraFrame,
        byId: new Map(state.cards.map(card => [card.instanceId, card])) };
    }
    const card = layout.byId.get(instanceId);
    if (!card) return { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
    if (state.inspectingId === instanceId) return inspectPose(this.cameraFrame);
    const targetPose = this.targetPoses().get(instanceId);
    if (targetPose) return targetPose;
    layout.resolve ??= createVisualCardPoseResolver(state.cards, this.cameraFrame);
    return layout.resolve(instanceId);
  }

  private applyPose(instanceId: string, pose: CardPose, moving = false): void {
    const nodes = this.nodes.get(instanceId);
    const card = this.state?.cards.find((entry) => entry.instanceId === instanceId);
    if (!nodes || !card || !this.state) return;
    if (!this.renderingFrame) this.requestRender();
    const surfaceGroup = this.state.inspectingId === instanceId || this.live?.targetCardRefs?.has(instanceId) ? 2 : card.seat === "opponent" ? 0 : 1;
    if (this.cardSurfaceBatches) {
      if (nodes.edge.renderingGroupId !== surfaceGroup) {
        this.shadows?.removeShadowCaster(nodes.edge);
        nodes.edge = this.cardSurfaceBatches.group(nodes.edge, surfaceGroup);
        this.shadows?.addShadowCaster(nodes.edge, false);
      }
      nodes.back = this.cardSurfaceBatches.group(nodes.back, surfaceGroup);
      nodes.pickable = [nodes.edge, nodes.front, nodes.back];
    }
    // A hand floats between the sun and the table, so its shadow would land in the middle of the board.
    if (card.zone === "hand") this.shadows?.removeShadowCaster(nodes.edge, false);
    else this.shadows?.addShadowCaster(nodes.edge, false);
    const transforms = [nodes.root, ...nodes.pickable, nodes.outline];
    const size = pose.scale ?? 1;
    const extraHeight = pileExtraHeight(card);
    const heightScale = size * (1 + extraHeight / CARD_THICKNESS);
    const centerY = pose.position.y + size * extraHeight / 2;
    // Live observations also revisit unchanged cards. Preserve their settled
    // matrices and shadow map while still refreshing all interaction styling.
    const settled = !moving && nodes.root.isWorldMatrixFrozen
      && nodes.pickable.every(mesh => mesh.isWorldMatrixFrozen)
      && nodes.root.position.equalsToFloats(pose.position.x, centerY, pose.position.z)
      && nodes.root.rotation.equalsToFloats(pose.rotation.x, pose.rotation.y, pose.rotation.z)
      && nodes.root.scaling.equalsToFloats(size, heightScale, size);
    if (!settled) {
      thawWorldMatrices(transforms);
      this.damageLayoutRevision++;
      this.shadowMap?.resetRefreshCounter();
      nodes.root.position.set(pose.position.x, centerY, pose.position.z);
      nodes.root.rotation.set(pose.rotation.x, pose.rotation.y, pose.rotation.z);
      nodes.root.scaling.set(size, heightScale, size);
    }
    // Opponent cards share scene depth with the elevated station and ships.
    // Inspection and hover copies render above those models; own cards keep
    // their foreground layer in front of the background scene.
    const renderingGroup = this.state.inspectingId === instanceId || this.live?.targetCardRefs?.has(instanceId) ? 2 : card.seat === "opponent" ? 0 : 1;
    for (const mesh of [...nodes.pickable, nodes.outline]) mesh.renderingGroupId = renderingGroup;
    const hidden = card.zone === "deck";
    const selected = this.state.selectedId === instanceId && !hidden;
    const previewed = this.previewStyle === "side" && this.hoverId === instanceId;
    const focus = this.live?.decisionFocus;
    const focusing = Boolean(focus && focus.refs.size);
    const eligible = Boolean(focus?.refs.has(instanceId));
    nodes.outline.setEnabled(this.choiceSubmissionRefs ? this.choiceSubmissionRefs.has(instanceId) : focusing ? eligible : selected || previewed || Boolean(this.live?.legalCardRefs?.has(instanceId)));
    if (!previewed) {
      const outlineScale = eligible ? 1.06 : 1;
      if (!nodes.outline.scaling.equalsToFloats(outlineScale, outlineScale, outlineScale)) {
        thawWorldMatrices([nodes.outline]);
        nodes.outline.scaling.setAll(outlineScale);
        this.damageLayoutRevision++;
      }
    } else thawWorldMatrices([nodes.outline]);
    // Target eligibility is communicated by outlines, never by making physical
    // cards translucent: overlapping front/back faces otherwise bleed through.
    // Preserve inspection and hit testing for ineligible and exhausted cards.
    for (const mesh of nodes.pickable) mesh.visibility = 1;
    const pickable = !this.state.motion;
    for (const mesh of nodes.pickable) mesh.isPickable = pickable;
    if (!settled) this.displayed.set(instanceId, {
      position: { ...pose.position },
      rotation: { ...pose.rotation },
      scale: pose.scale ?? 1,
    });
    if (!moving) freezeWorldMatrices(previewed ? transforms.filter(node => node !== nodes.outline) : transforms);
  }

  private framedCamera(preset: DemoState["camera"]): CameraFrame {
    const width = Math.max(this.canvas.clientWidth || 1, 1);
    const layout = this.chromeLayout();
    return layout.compact ? frameCamera(preset, width / layout.board.h, 0)
      : frameCamera(preset, this.aspect, Math.min(0.36, layout.board.x / width));
  }

  private applyCamera(): void {
    const camera = this.camera;
    if (!camera) return;
    this.requestRender();
    this.shadowMap?.resetRefreshCounter();
    this.damageLayoutRevision++;
    const frame = this.cameraFrame;
    camera.target.copyFromFloats(frame.target.x, frame.target.y, frame.target.z);
    camera.alpha = frame.alpha;
    camera.beta = frame.beta;
    camera.radius = frame.radius;
    this.applyViewport();
    this.layoutInfluenceColumn();
  }

  private pointerInTransport(y: number, height: number): boolean {
    return Boolean(this.live?.transport) && y >= height - replayTransportHeight(this.canvas.clientWidth || 1280);
  }

  private applyViewport(): void {
    const camera = this.camera;
    if (!camera) return;
    const height = Math.max(this.canvas.clientHeight || 1, 1);
    const layout = this.chromeLayout();
    // Fullscreen GUI needs a full viewport; shrinking the board camera otherwise
    // also shrinks every GUI control and makes native GUI picking disagree.
    if (this.scene && this.ui?.layer) {
      if (layout.compact || this.live?.transport) {
        this.guiCamera ??= new FreeCamera("phone-gui-camera", Vector3.Zero(), this.scene);
        this.guiCamera.layerMask = 0x10000000;
        this.ui.layer.layerMask = this.guiCamera.layerMask;
        this.scene.activeCameras = [camera, this.guiCamera];
        this.scene.cameraToUseForPointers = this.guiCamera;
      } else {
        this.scene.activeCameras = null;
        this.scene.activeCamera = camera;
        this.scene.cameraToUseForPointers = null;
        this.ui.layer.layerMask = 0x0fffffff;
      }
    }
    if (layout.compact) {
      const bottom = (height - layout.board.y - layout.board.h) / height;
      camera.viewport = new Viewport(0, bottom, 1, layout.board.h / height);
    } else if (this.live?.transport) {
      const fraction = Math.min(0.45, replayTransportHeight(this.canvas.clientWidth || 1280) / height);
      camera.viewport = new Viewport(0, fraction, 1, 1 - fraction);
    } else camera.viewport = new Viewport(0, 0, 1, 1);
  }

  private controlsAvailable(): boolean {
    return (this.canvas.clientWidth || 1280) < 900 || this.commandMenuVisible();
  }

  private commandMenuVisible(): boolean {
    return this.live ? this.live.showCommandMenu === true : this.handlers.showCommandMenu === true;
  }

  private chromeLayout() {
    const layout = tableChromeLayout(this.canvas.clientWidth || 1280, this.canvas.clientHeight || 800,
      this.controlsAvailable() && this.drawerExpanded, this.live?.transport ? replayTransportHeight(this.canvas.clientWidth || 1280) : 0,
      this.resourceHud().height, this.phoneSheet === "hand");
    if (!this.controlsAvailable()) {
      layout.board = { x: 0, y: 0, w: this.canvas.clientWidth || 1280,
        h: (this.canvas.clientHeight || 800) - (this.live?.transport ? replayTransportHeight(this.canvas.clientWidth || 1280) : 0) };
    }
    return layout;
  }

  private resourceHud() {
    if (this.live?.matchHeaderVisible) return {height:0,footer:0,cells:[]};
    const width = this.canvas.clientWidth || 1280;
    const replay = Boolean(this.live?.transport) && width < 900;
    const header = replay ? REPLAY_HEADER_HEIGHT : 0;
    const resources = resourceHudLayout(width,(this.canvas.clientHeight || 800) - header,
      this.live?.transport ? replayTransportHeight(this.canvas.clientWidth || 1280) : 0,this.allPlayerValues().length>5?this.crystalValues():this.allPlayerValues());
    return header ? { ...resources, height: resources.height + header, cells: resources.cells.map(cell => ({ ...cell, y: cell.y + header })) } : resources;
  }

  private overControls(x: number, y: number): boolean {
    if (this.live?.transport) {
      const transport = layoutReplayTransport(this.canvas.clientWidth || 1280, this.canvas.clientHeight || 800);
      if (insideChrome(transport.back, x, y) || insideChrome(transport.perspective, x, y)
        || insideChrome(transport.export, x, y)) return true;
    }
    if (this.turnPromptRect && insideChrome(this.turnPromptRect, x, y)) return true;
    const status = this.statusWidgetRect();
    if (status && insideChrome(status, x, y)) return true;
    const layout = this.chromeLayout();
    return this.controlsAvailable() && (insideChrome(layout.panel, x, y) || !layout.compact && insideChrome(layout.tab, x, y));
  }

  private setDrawer(expanded: boolean): void {
    if (!this.controlsAvailable()) return;
    if (this.drawerExpanded === expanded) return;
    this.drawerExpanded = expanded; this.touchInput?.cancel(); this.touchEpoch++;
    this.fitControlPanel();
    if (this.state && this.camera) {
      this.dismissHover(); this.cameraFrame = this.framedCamera(this.state.camera); this.applyCamera(); this.snapAll();
    }
    this.syncTheme(); // the lists move beside the open menu
    this.handlers.onAccessibility();
  }

  private phoneHand() {
    return (this.state?.cards ?? []).filter(card => card.seat === "player" && card.zone === "hand" && !this.hidesFace(card));
  }

  private currentDecision(): string {
    if (this.live) return this.live.turnPrompt?.question ?? this.live.decisionFocus?.prompt ?? this.live.summary?.split("\n\n")[1] ?? this.live.status.split("\n\n")[1] ?? "Choose a card or an available action.";
    return this.state?.placement?.preview.reason || (this.state ? standingReason(this.state) : "") || "Tap Hand to inspect a card and choose an action.";
  }

  private visiblePhoneActions(): PreviewAction[] {
    return phoneActions(this.getActions(), this.phoneSheet, new Set(this.phoneHand().map(card => card.instanceId)));
  }

  private setPhoneSheet(sheet: PhoneSheet, expanded = true): void {
    if (!this.controlsAvailable()) return;
    if (sheet === "actions" && this.live?.turnPrompt?.actionPhase) {
      if (this.drawerExpanded) this.setDrawer(false);
      this.perform("turn-prompt:show");
      return;
    }
    const changed = this.phoneSheet !== sheet;
    this.phoneSheet = sheet;
    if (changed && this.controlScroll) this.controlScroll.verticalBar.value = 0;
    if (this.drawerExpanded !== expanded) this.setDrawer(expanded);
    else if (changed) {
      this.touchInput?.cancel(); this.touchEpoch++;
      this.fitControlPanel();
      if (this.state && this.camera) { this.cameraFrame = this.framedCamera(this.state.camera); this.applyCamera(); this.snapAll(); }
    }
    this.syncView(); this.handlers.onAccessibility();
  }

  getControlScreenRects(): Array<{x: number; y: number; w: number; h: number}> {
    const layout = this.chromeLayout();
    const status = this.statusWidgetRect();
    return [...(!this.controlsAvailable() ? [] : layout.compact ? [layout.panel, {x:0,y:0,w:layout.panel.w,h:this.resourceHud().height}] : this.commandMenuVisible() ? [...(this.drawerExpanded ? [layout.panel] : []), layout.tab] : []),
      ...(status ? [status] : []), ...(this.turnPromptRect ? [this.turnPromptRect] : [])];
  }

  /** Reveal the relevant phone sheet once on entry, leaving later user input alone. */
  prepareTutorialArea(area?: TutorialArea): void {
    const compact = this.chromeLayout().compact;
    if (this.tutorialArea === area && this.tutorialAreaCompact === compact) return;
    this.tutorialArea = area;
    this.tutorialAreaCompact = compact;
    if (!compact && this.statusWidget) this.fitStatusWidget();
    if (!area) return;
    if (compact) {
      if (area === "hand") this.setPhoneSheet("hand", true);
      else if (area === "tensions") this.setPhoneSheet("more", true);
      else if (area === "controls") this.setPhoneSheet("actions", true);
      else this.setDrawer(false);
    } else if (area === "controls") this.setDrawer(true);
  }

  /** Bounds in CSS pixels of a GUI control that is on screen. */
  private guiRect(control: Control | null | undefined) {
    if (!control?.isVisible || !this.ui) return null;
    const rect = control._currentMeasure, size = this.ui.getSize();
    return { x: rect.left * this.canvas.clientWidth / size.width, y: rect.top * this.canvas.clientHeight / size.height,
      w: rect.width * this.canvas.clientWidth / size.width, h: rect.height * this.canvas.clientHeight / size.height };
  }

  /** Where the card is drawn right now: in motion, enlarged by hover, or in the phone hand sheet. */
  getTutorialCardRect(ref: string): (Omit<TutorialTarget, "label"> & { depth: number }) | null {
    if (!this.camera) return null;
    if (this.chromeLayout().compact && this.phoneHand().some(card => card.instanceId === ref)) {
      const rect = this.guiRect(this.drawerExpanded && this.phoneSheet === "hand" ? this.handButtons.get(`inspect:${ref}`) : this.handButton);
      return rect && { ...rect, depth: 0 };
    }
    const root = this.hoverId === ref && this.hoverCopy ? this.hoverCopy : this.nodes.get(ref)?.root;
    if (!root?.isEnabled()) return null;
    const world = root.computeWorldMatrix(true);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => projectToCanvas(
      Vector3.TransformCoordinates(new Vector3(x * CARD_WIDTH / 2, CARD_THICKNESS / 2, z * CARD_HEIGHT / 2), world),
      this.camera!, this.canvas.clientWidth, this.canvas.clientHeight));
    const xs = corners.map(p => p.x), ys = corners.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y,
      corners: corners.map(p => ({ x: p.x, y: p.y })), depth: corners.reduce((sum, p) => sum + p.z, 0) };
  }

  getTutorialAreaRects(area: TutorialArea): TutorialTarget[] {
    if (!this.state || !this.camera || !this.engine) return [];
    const label = tutorialAreaLabels[area], chrome = this.chromeLayout();
    const mark = (rects: Array<{x:number;y:number;w:number;h:number} | null>) => rects.filter((r): r is NonNullable<typeof r> => r !== null).map(rect => ({ ...rect, label }));
    if (area === "controls") return mark([chrome.panel, this.turnPromptRect]);
    if (area === "resources") return chrome.compact ? mark([{x:0,y:0,w:chrome.panel.w,h:this.resourceHud().height - this.resourceHud().footer}])
      : mark((this.influenceCrystals?.getDisplayNodes("player") ?? []).map(node => this.screenRectOf(node, 1)));
    if (area === "tensions" || area === "sharedInfluence") {
      if (chrome.compact) {
        if (area === "sharedInfluence") return mark([{x:0,y:this.resourceHud().height - this.resourceHud().footer,w:chrome.panel.w,h:this.resourceHud().footer}]);
        return mark([this.guiRect(this.phoneStatusWidget?.tension.panel)]);
      }
      const status = this.statusWidgetRect();
      if (!status) return [];
      const scale = this.statusWidget!.panel.scaleY;
      const chartHeight = (this.statusWidget!.tension.panel.heightInPixels + 24) * scale;
      if (area === "tensions") return mark([{ ...status, h: chartHeight }]);
      if (this.influenceStyle === "plaques") return mark([{...status, y:status.y+chartHeight, h:status.h-chartHeight}]);
      return mark([...this.influenceAnchors.values()].map(anchor => anchor.parent instanceof TransformNode ? this.screenRectOf(anchor.parent,1) : null));
    }
    if (area === "hand" && chrome.compact && !(this.drawerExpanded && this.phoneSheet === "hand")) return mark([this.guiRect(this.handButton)]);
    const matches = this.state.cards.filter(card => {
      if (area === "opponent") return card.seat === "opponent" && card.zone !== "deck" && card.zone !== "discard";
      if (area === "conflicts") return card.zone === "table" && card.placementArea === "conflict";
      if (card.seat !== "player") return false;
      if (area === "hand" || area === "deck" || area === "discard") return card.zone === area;
      if (card.zone !== "table" || card.attachedTo || card.placementArea === "conflict") return false;
      const region = fieldRegion(card);
      return area === "innerCircle" ? region === "ambassador" || region === "inner-circle"
        : area === "support" ? region === "supporting" : region === area;
    });
    const rects = matches.map(card => this.getTutorialCardRect(card.instanceId)).filter(r => r !== null)
      .sort((a, b) => b.depth - a.depth);
    if (rects.length) return mark(rects);
    // Empty spaces use the very same placement geometry as real cards.
    const card: DemoCard = { instanceId:"tutorial-area",definitionId:"",name:"",order:0,
      zone: area === "deck" || area === "discard" || area === "hand" ? area : "table",
      seat:area === "opponent" ? "opponent" : "player", ambassador:area === "innerCircle" || area === "opponent",
      primaryType:area === "agenda" ? "Agenda" : area === "aftermath" ? "Aftermath" : "Character",
      placementArea:area === "support" ? "support" : area === "conflicts" ? "conflict" : undefined };
    const pose = visualCardPose({...this.state,cards:[...this.state.cards,card]},card.instanceId,this.cameraFrame);
    const points = [-1,1].flatMap(x => [-1,1].map(z => projectToCanvas(new Vector3(
      pose.position.x+x*CARD_WIDTH/2,pose.position.y,pose.position.z+z*CARD_HEIGHT/2),this.camera!,this.canvas.clientWidth,this.canvas.clientHeight)));
    const x = Math.min(...points.map(p=>p.x)), y = Math.min(...points.map(p=>p.y));
    return mark([{x,y,w:Math.max(...points.map(p=>p.x))-x,h:Math.max(...points.map(p=>p.y))-y}]);
  }

  private statusWidgetRect() {
    const panel = this.statusWidget?.panel;
    if (!panel?.isVisible || this.chromeLayout().compact) return null;
    const w = panel.widthInPixels * panel.scaleX, h = panel.heightInPixels * panel.scaleY;
    return { x: this.statusLeft ? panel.leftInPixels : (this.canvas.clientWidth || 1280) - 20 - w, y: panel.topInPixels, w, h };
  }

  private syncHandTray(): void {
    if (!this.handStack || !this.handScroll || !this.chromeLayout().compact) return;
    const cards = this.phoneHand(), layout = this.chromeLayout();
    const size = phoneHandSize(layout.panel.h - layout.headerHeight - 12);
    const key = JSON.stringify([size, cards.map(card => [card.instanceId,card.definitionId,card.name])]);
    if (key === this.handKey) return;
    this.handKey = key;
    for (const child of [...this.handStack.children]) child.dispose();
    this.handButtons.clear(); this.handStack.height = `${size.height}px`;
    this.handStack.horizontalAlignment = cards.length * size.width < layout.panel.w ? Control.HORIZONTAL_ALIGNMENT_CENTER : Control.HORIZONTAL_ALIGNMENT_LEFT;
    for (const card of cards) {
      const id = `inspect:${card.instanceId}`;
      const tile = new Button(id); tile.width = `${size.width}px`; tile.height = `${size.height}px`;
      tile.color = "#8aa0b4"; tile.background = "#1a2420"; tile.thickness = 1; tile.paddingRight = "8px";
      const face = this.faceCanvases.get(card.definitionId);
      if (face) {
        let url = this.faceUrls.get(card.definitionId);
        if (!url) { url = face.toDataURL("image/png"); this.faceUrls.set(card.definitionId,url); }
        const image = new GuiImage(`hand-face:${card.instanceId}`,url);
        image.width = `${size.width - 12}px`; image.height = `${size.artHeight}px`;
        image.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP; image.stretch = GuiImage.STRETCH_UNIFORM;
        image.isHitTestVisible = false; tile.addControl(image);
      }
      const caption = bodyText(`hand-name:${card.instanceId}`,12,44);
      caption.width = "100%"; caption.text = card.name; caption.textWrapping = true;
      caption.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM; caption.isHitTestVisible = false;
      tile.addControl(caption);
      tile.onPointerClickObservable.add(() => this.perform(id));
      this.handStack.addControl(tile); this.handButtons.set(id,tile);
    }
  }

  private fitControlPanel(): void {
    if (!this.controlPanel) { this.fitStatusWidget(); this.syncTurnPrompt(); return; }
    const layout = this.chromeLayout(), { panel, compact, headerHeight } = layout;
    this.controlPanel.width = `${panel.w}px`; this.controlPanel.height = `${panel.h}px`;
    this.controlPanel.left = `${panel.x}px`;
    this.controlPanel.isVisible = compact || this.commandMenuVisible() && this.drawerExpanded;
    this.controlPanel.top = `${panel.y}px`;
    if (this.menuTab) {
      this.menuTab.isVisible = !compact && this.commandMenuVisible();
      this.menuTab.leftInPixels = layout.tab.x; this.menuTab.topInPixels = layout.tab.y;
      this.menuTab.widthInPixels = layout.tab.w; this.menuTab.heightInPixels = layout.tab.h;
      if (this.menuTab.textBlock) this.menuTab.textBlock.text = this.drawerExpanded ? "‹" : "›";
    }
    const handCount = this.phoneHand().length;
    for (const [index, button, label] of [[0,this.handButton,`Hand (${handCount})`],[1,this.drawerButton,"Actions"],[2,this.moreButton,"More"]] as const) {
      if (!button) continue;
      button.isVisible = compact; button.width = "33.333%";
      button.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
      button.left = `${index * panel.w / 3}px`; button.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
      button.background = this.drawerExpanded && this.phoneSheet === (["hand","actions","more"] as const)[index] ? "#3d5c49" : "#1a3348";
      if (button.textBlock) button.textBlock.text = label;
    }
    if (this.phoneHud) {
      const resources = this.resourceHud();
      this.phoneHud.isVisible = compact && resources.height > 0;
      this.phoneHud.height = `${resources.height}px`;
      for (const [id,label] of this.phoneResourceLabels) if (!resources.cells.some(cell=>cell.seatId===id)) {
        label.dispose();this.phoneResourceLabels.delete(id);
      }
      for (const cell of resources.cells) {
        let label = this.phoneResourceLabels.get(cell.seatId);
        if (!label) {
          label = bodyText(`resources:${cell.seatId}`,13,44);label.isHitTestVisible=false;label.textWrapping=false;
          label.horizontalAlignment=Control.HORIZONTAL_ALIGNMENT_LEFT;label.verticalAlignment=Control.VERTICAL_ALIGNMENT_TOP;
          label.textHorizontalAlignment=Control.HORIZONTAL_ALIGNMENT_LEFT;this.phoneHud.addControl(label);this.phoneResourceLabels.set(cell.seatId,label);
        }
        label.leftInPixels=cell.x;label.topInPixels=cell.y;label.widthInPixels=cell.w;label.heightInPixels=cell.h;
        label.text=`${cell.name}\n${cell.metrics}`;
      }
      if (this.phoneHudText) {
        this.phoneHudText.verticalAlignment=Control.VERTICAL_ALIGNMENT_TOP;
        this.phoneHudText.topInPixels=resources.height-resources.footer;this.phoneHudText.heightInPixels=resources.footer;this.phoneHudText.fontSize=13;
        this.phoneHudText.isVisible=resources.footer>=18;
      }
    }
    if (this.phoneHud?.isVisible && this.phoneHudText && this.state) {
      const decision = this.live?.turnPrompt && !this.turnPromptButtons.has("turn-prompt:show") ? "" : this.currentDecision();
      const limit = Math.max(16,Math.floor(((this.canvas.clientWidth || 390)-24)/7));
      const brief = decision.length > limit ? `${decision.slice(0,limit-1)}…` : decision;
      this.phoneHudText.text = `B5 ${this.state.babylon5Influence} · Shadow ${this.state.shadowInfluence} · Vorlon ${this.state.vorlonInfluence}${this.resourceHud().footer>=36?`\n${brief}`:""}`;
    }
    if (this.handScroll) {
      this.handScroll.width = `${panel.w}px`; this.handScroll.top = "0px";
      this.handScroll.height = `${Math.max(0,panel.h-headerHeight)}px`;
      this.handScroll.isVisible = compact && this.drawerExpanded && this.phoneSheet === "hand";
    }
    this.syncHandTray();
    if (this.controlScroll) {
      this.controlScroll.width = `${panel.w}px`;
      this.controlScroll.height = `${Math.max(0, panel.h - headerHeight)}px`;
      this.controlScroll.top = "0px";
      this.controlScroll.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      this.controlScroll.isVisible = !compact || this.drawerExpanded && this.phoneSheet !== "hand";
    }
    if (this.controlStack) this.controlStack.width = `${panel.w - 20}px`;
    for (const button of [...this.buttons.values(), ...this.phoneButtons.values()]) if (button.parent === this.controlStack || button.parent === this.liveActions || button.parent === this.compactActions)
      button.width = `${panel.w - 32}px`;
    if (this.liveStatus) this.liveStatus.width = `${panel.w - 32}px`;
    if (this.liveActions) this.liveActions.width = `${panel.w - 20}px`;
    if (compact && this.liveScorePanel) this.liveScorePanel.isVisible = false;
    this.fitStatusWidget();
    this.syncTurnPrompt();
  }

  /** Public table information stays laid out when the optional command menu is absent. */
  private fitStatusWidget(): void {
    const compact = this.chromeLayout().compact;
    if (this.statusWidget && this.state) {
      const table = this.statusWidget.panel;
      const oldSize = `${table.widthInPixels}:${table.heightInPixels}`;
      const onLeft = this.statusLeft, canvasWidth = this.canvas.clientWidth || 1280;
      table.horizontalAlignment = onLeft ? Control.HORIZONTAL_ALIGNMENT_LEFT : Control.HORIZONTAL_ALIGNMENT_RIGHT;
      table.leftInPixels = onLeft ? 20 + (this.leftTaken() ?? 0) : -20;
      table.topInPixels = 16 + this.newsInset + (this.live?.transport ? REPLAY_HEADER_HEIGHT : 0);
      const interactive = Boolean(this.live && !this.live.transport && !compact);
      const adaptive = interactive && this.tutorialArea !== "tensions" && this.tutorialArea !== "sharedInfluence";
      // A panel too wide to stand beside the table's far row folds itself.
      const beside = this.roomBeside(onLeft ? "left" : "right") - 28;
      const space = adaptive && this.politicsExpanded === undefined ? {
        width:Math.min(this.chromeLayout().board.w - 600, beside),
        height:(this.canvas.clientHeight || 800) - table.topInPixels - 16,
      } : undefined;
      table.isHitTestVisible = interactive; table.isPointerBlocker = interactive;
      const transport = this.live?.transport ? replayTransportHeight(this.canvas.clientWidth || 1280) : 0;
      // Your deck and discard pile lie along the near edge in this panel's column, so the panel ends above them.
      const height = this.canvas.clientHeight || 800;
      const room = Math.max(1, Math.min(height - 16 - transport, this.pilesTop(height) - 8) - table.topInPixels);
      this.statusWidget.update(this.live?.presentation.tensionTable ?? tensionTableView(undefined, this.previewTensionRaces),
        this.state, this.influenceStyle === "plaques", this.live?.presentation.resourcePlayers, adaptive && this.politicsExpanded === false, space, room);
      // On the left the administrator's open menu stands where the panel would; it lists the same things itself.
      table.isVisible = !compact && !(onLeft && this.chromeLayout().board.x);
      // The counters have already given what they can; only then does the whole panel shrink.
      const scale = Math.min(1, room / table.heightInPixels);
      table.transformCenterX = onLeft ? 0 : 1; table.transformCenterY = 0;
      table.scaleX = table.scaleY = scale;
      if (oldSize !== `${table.widthInPixels}:${table.heightInPixels}`) this.layoutInfluenceColumn();
    }
  }

  /** The free width beside the table's far row on one side: on the right the other side's deck and discard pile lie there, on the left the row itself ends, after whatever the game's own menu takes. */
  private roomBeside(side: "left" | "right"): number {
    const width = this.canvas.clientWidth || 1280, far = discardPosition(0, 1);
    const column = (point: Parameters<typeof projectNdc>[0]) => (projectNdc(point, this.cameraFrame).x + 1) / 2 * width;
    return side === "left" ? column(boardFarLeft()) - (this.leftTaken() ?? 0) : width - column({ x: far.x - CARD_WIDTH / 2, y: 0, z: CARD_HEIGHT / 2 - far.z });
  }

  /** The pixel row where your deck and discard pile begin: the right-hand column ends above it. */
  private pilesTop(height: number): number {
    return (1 - projectNdc({ x: 0, y: 0, z: pileZ() - CARD_HEIGHT * cardSizeFactor() / 2 }, this.cameraFrame).y) / 2 * height;
  }

  private addPhoneTensionTable(stack: StackPanel): void {
    if (!this.state) return;
    const table = new TableStatusWidget();
    this.phoneStatusWidget = table;
    table.panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    table.panel.zIndex = 0;
    table.update(this.live?.presentation.tensionTable ?? tensionTableView(undefined, this.previewTensionRaces), this.state, true, this.live?.presentation.resourcePlayers);
    stack.addControl(table.panel);
  }

  private guiContains(control: Control | null, event: PointerEvent): boolean {
    if (!control || !control.isVisible || !control.isEnabled || !this.ui) return false;
    const p = this.pointerPoint(event), size = this.ui.getSize();
    return control.contains(p.x * size.width / p.width, p.y * size.height / p.height);
  }

  private touchTarget(event: PointerEvent): string | null {
    if (!this.state || !this.scene || this.closing) return null;
    const p = this.pointerPoint(event);
    if (this.overPowerDetails(p.x, p.y)) return this.guiContains(this.powerClose, event) ? "power:close" : null;
    if (this.discardBrowserSeat) {
      for (const [id, button] of this.discardButtons) if (this.guiContains(button, event)
        && (id === "discard:close" || this.guiContains(this.discardScroll, event))) return `action:${id}`;
      return null;
    }
    if (this.state.inspectingId) {
      if (this.guiContains(this.buttons.get("close") ?? null, event)) return "action:close";
      return this.guiContains(this.buttons.get("inspect-play") ?? null, event) ? "action:inspect-play" : null;
    }
    if (this.guiContains(this.transportBack, event)) return "action:archive";
    if (this.guiContains(this.transportPerspective, event)) return "action:perspective";
    if (this.guiContains(this.transportExport, event)) return "action:export";
    for (const [id, button] of this.turnPromptButtons) if (this.guiContains(button, event)) return `action:${id}`;
    if (!this.chromeLayout().compact && this.commandMenuVisible() && this.guiContains(this.menuTab, event)) return "drawer";
    if (this.chromeLayout().compact && this.guiContains(this.phoneHud, event)) return "drawer";
    if (this.overControls(p.x, p.y)) {
      if (this.chromeLayout().compact) {
        if (this.guiContains(this.drawerButton, event)) return "drawer";
        if (this.guiContains(this.handButton, event)) return "hand";
        if (this.guiContains(this.moreButton, event)) return "more";
        if (this.phoneSheet === "hand") {
          for (const [id, button] of this.handButtons) if (this.guiContains(button, event) && this.guiContains(this.handScroll, event)) return `action:${id}`;
          return null;
        }
      }
      if (this.chromeLayout().compact && !this.drawerExpanded) return null;
      for (const [id, button] of [...this.buttons, ...this.phoneButtons]) if (this.guiContains(button, event) && this.guiContains(this.controlScroll, event)) return `action:${id}`;
      return null;
    }
    if (this.chromeLayout().compact && p.y < this.chromeLayout().board.y) return null;
    if (this.state.motion || this.state.inspectingId) return null;
    if (this.chromeLayout().compact) {
      for (const [id, { label }] of this.destinations) if (!label.notRenderable && this.guiContains(label, event)) return `destination:${id}`;
    }
    const power = this.influenceCrystals?.powerAt(p.x, p.y);
    if (power) return `power:${power.seatId}`;
    const destination = this.pickDestination(p.x, p.y);
    if (destination) return `destination:${destination}`;
    const id = cardIdOf(pickCardMesh(this.scene, p.x, p.y));
    const card = this.state.cards.find(card => card.instanceId === id);
    if (card?.zone === "hand" && card.seat === "player" && this.chromeLayout().compact && !this.live?.targetCardRefs?.has(card.instanceId)) return "hand";
    return card && (!this.hidesFace(card) || this.live?.targetCardRefs?.has(card.instanceId)) ? `card:${id}` : null;
  }

  private activateTouch(event: PointerEvent): void {
    const target = this.touchTarget(event);
    if (!target || !this.state) return;
    if (target === "drawer" || target === "hand" || target === "more") { this.perform(target); return; }
    if (target.startsWith("action:")) { this.perform(target.slice(7)); return; }
    if (target.startsWith("power:")) { this.perform(target); return; }
    if (target.startsWith("destination:")) { this.playDestination(target.slice(12)); return; }
    const id = target.slice(5), card = this.state.cards.find(card => card.instanceId === id);
    if (!card) return;
    if (card.zone === "discard" && this.live) {
      if (this.live.targetCardRefs?.has(id) || this.live.legalCardRefs?.has(id)) { this.live.onCard(id); return; }
      const seatId = id.startsWith("discard-pile:") ? id.slice("discard-pile:".length) : this.live.presentation.publicCards.get(id)?.ownerSeat;
      if (seatId) this.openDiscardPile(seatId);
      return;
    }
    if (this.live && !this.live.placements?.get(id)?.length) { this.live.onCard(id); return; }
    this.commit(selectCard(this.state, id));
    this.handlers.onAccessibility();
  }

  private installTouchInput(): void {
    let scrollOwner: "controls" | "discard" | "inspect" | "power" | "hand" | null = null;
    this.touchInput = bindTouchTaps(this.canvas, {
      enabled: event => {
        const p = this.pointerPoint(event);
        return !this.closing
          && !this.pointerInTransport(p.y, p.height) && !this.pointerOverSidePreview(p.x, p.y, p.width, p.height);
      },
      target: event => {
        const p = this.pointerPoint(event);
        scrollOwner = this.guiContains(this.powerScroll, event) ? "power" : this.discardBrowserSeat ? (this.guiContains(this.discardScroll, event) ? "discard" : null)
          : this.state?.inspectingId ? (this.guiContains(this.inspectScroll, event) ? "inspect" : null)
          : this.overControls(p.x, p.y) ? this.phoneSheet === "hand" && this.handScroll?.isVisible ? "hand" : "controls" : null;
        const target = this.touchTarget(event); return target ? `${this.touchEpoch}:${target}` : null;
      },
      activate: event => this.activateTouch(event),
      pan: dx => {
        if (scrollOwner !== "hand" || !this.handScroll || !this.handStack) return;
        const overflow = this.handStack.widthInPixels - this.handScroll.widthInPixels;
        if (overflow > 0) this.handScroll.horizontalBar.value = Math.max(0,Math.min(1,this.handScroll.horizontalBar.value + dx / overflow));
      },
      scroll: delta => {
        const reader = scrollOwner === "power" ? this.powerScroll : scrollOwner === "discard" ? this.discardScroll : scrollOwner === "inspect" ? this.inspectScroll : scrollOwner === "controls" ? this.controlScroll : null;
        const content = scrollOwner === "power" ? this.powerBody : scrollOwner === "discard" ? this.discardList : scrollOwner === "inspect" ? this.inspectText : this.controlStack;
        if (!reader || !content || !reader.isVisible) return;
        const overflow = content.heightInPixels - reader.heightInPixels;
        if (overflow > 0) reader.verticalBar.value = Math.max(0, Math.min(1, reader.verticalBar.value + delta / overflow));
      },
    });
  }

  /** Room taken at the screen's left edge by the administrator's menu, or only by its tab: the influence block and a theme's lists start beside it. */
  private leftTaken(): number | undefined {
    const layout = this.chromeLayout();
    return layout.compact ? undefined : layout.board.x || (this.commandMenuVisible() ? layout.tab.w : 0);
  }

  private layoutInfluenceColumn(): void {
    if (!this.engine) return;
    const width = this.canvas.clientWidth || this.engine.getRenderWidth();
    const height = this.canvas.clientHeight || this.engine.getRenderHeight();
    this.influenceCrystals?.layout(this.cameraFrame, width, height, this.leftTaken(), this.statusLeft);
    const order: InfluenceKey[] = ["vorlonInfluence", "shadowInfluence", "babylon5Influence"];
    for (const [index, key] of order.entries()) {
      const slot = influenceColumnSlot(index, this.cameraFrame, width, height,
        this.statusWidget?.panel.widthInPixels, (this.statusWidget?.panel.heightInPixels ?? 192) + this.newsInset, this.pilesTop(height) - 8,
        this.statusLeft ? this.leftTaken() ?? 0 : undefined);
      const anchor = this.influenceAnchors.get(key);
      const root = anchor?.parent;
      const modelWidth = this.influenceModelWidths.get(key);
      if (anchor && root instanceof TransformNode && modelWidth) {
        const place = (scale: number) => {
          root.scaling.setAll(scale);
          root.position.setAll(0);
          root.computeWorldMatrix(true);
          anchor.computeWorldMatrix(true);
          const offset = anchor.getAbsolutePosition();
          root.position.set(slot.position.x - offset.x, slot.position.y - offset.y, slot.position.z - offset.z);
        };
        place(slot.worldWidth / modelWidth);
        // Off-axis perspective exposes depth as extra apparent width. Fit the
        // actual projected bounds on camera/resize changes, never per frame.
        const centre = projectNdc(slot.position, this.cameraFrame);
        for (let pass = 0; pass < 3; pass++) {
          let halfWidth = 0, halfHeight = 0;
          for (const part of root.getChildMeshes()) {
            part.computeWorldMatrix(true);
            for (const vertex of part.getBoundingInfo().boundingBox.vectorsWorld) {
              const point = projectNdc(vertex, this.cameraFrame);
              halfWidth = Math.max(halfWidth, Math.abs(point.x - centre.x));
              halfHeight = Math.max(halfHeight, Math.abs(point.y - centre.y));
            }
          }
          const fit = Math.min(1, slot.halfWidthNdc / halfWidth, slot.halfHeightNdc / halfHeight);
          if (fit >= 1) break;
          place(root.scaling.x * fit * 0.98);
        }
      }
    }
  }

  private syncView(): void {
    if (!this.renderingFrame) this.requestRender();
    if (this.state?.inspectingId || this.discardBrowserSeat) this.closePowerDetails();
    if (this.powerDetailsSeat) {
      const value = this.allPlayerValues().find(value => value.seatId === this.powerDetailsSeat);
      if (value) this.showPowerDetails(value, this.powerDetailsPinned, this.powerDetailsBounds.x-18, this.powerDetailsBounds.y-12);
      else this.closePowerDetails();
    }
    this.influenceCrystals?.sync(this.crystalValues(), this.state?.reducedMotion ?? true);
    if (this.engine) this.influenceCrystals?.layout(this.cameraFrame,
      this.canvas.clientWidth || this.engine.getRenderWidth(), this.canvas.clientHeight || this.engine.getRenderHeight(), this.leftTaken(), this.statusLeft);
    if (this.live) { this.refreshPlacement(); this.updateInfluenceCounters(); this.syncLiveControls(); return; }
    this.refreshPlacement();
    const state = this.state;
    if (!state || !this.inspectPanel || !this.inspectText) return;
    const selected = state.cards.find((card) => card.instanceId === state.selectedId);
    const counts = zoneCounts(state);
    const opponent = zoneCounts(state, "opponent");
    if (this.nameText) this.nameText.text = selected ? selected.name : "No card selected";
    this.updateInfluenceCounters();
    if (this.countText) {
    this.countText.text = `Deck ${counts.deck}   Hand ${counts.hand}   Table ${counts.table}\nOpponent hand ${opponent.hand}   table ${opponent.table}`;
    if (this.chromeLayout().compact) {
      this.countText.text += `\nBabylon 5 ${state.babylon5Influence} · Vorlon ${state.vorlonInfluence} · Shadow ${state.shadowInfluence}`;
      this.countText.height = "76px";
    } else this.countText.height = "52px";
    }
    if (this.reasonText) this.reasonText.text = this.textOutlineError || standingReason(state);
    for (const action of this.getActions()) {
      const button = this.buttons.get(action.id);
      if (!button) continue;
      if (button.textBlock) button.textBlock.text = action.label;
      button.isEnabled = !action.disabled;
      button.alpha = action.disabled ? 0.45 : 1;
    }
    if (this.compactActions) {
      for (const child of [...this.compactActions.children]) child.dispose();
      this.phoneButtons.clear();
      const compact = this.chromeLayout().compact;
      for (const child of this.controlStack?.children ?? []) child.isVisible = !compact || child === this.compactActions;
      this.compactActions.isVisible = compact;
      if (compact) {
        const prompt = bodyText("phone-decision", 15, 48); prompt.resizeToFit = true;
        prompt.width = `${this.canvas.clientWidth - 32}px`;
        prompt.text = this.phoneSheet === "actions" ? this.currentDecision() : "Table controls and public information";
        this.compactActions.addControl(prompt);
        if (this.phoneSheet === "more") this.addPhoneTensionTable(this.compactActions);
        for (const action of this.visiblePhoneActions()) {
          const button = this.makeButton(action.id, action.label); button.isEnabled = !action.disabled;
          button.height = `${Math.max(48, Math.ceil(action.label.length / 25) * 20 + 16)}px`;
          if (button.textBlock) button.textBlock.textWrapping = true;
          this.phoneButtons.set(action.id, button); this.compactActions.addControl(button);
        }
      }
    }
    this.fitControlPanel();
    const face = selected ? this.faces.get(selected.definitionId) : undefined;
    this.inspectPanel.isVisible = Boolean(state.inspectingId);
    if (state.inspectingId && face) this.inspectText.text = printedText(face);
    const panelHeight = Math.max(280, Math.min(640, (this.canvas.clientHeight || 640) - 24));
    this.inspectPanel.height = `${panelHeight}px`;
    if (this.chromeLayout().compact) {
      const width = Math.min(340, (this.canvas.clientWidth || 390) - 24);
      this.inspectPanel.width = `${width}px`;
      if (this.inspectScroll) { this.inspectScroll.width = `${width - 24}px`; this.inspectScroll.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP; }
      this.inspectText.width = `${width - 50}px`;
      const close = this.buttons.get("close"); if (close) close.width = `${width - 40}px`;
      const choose = this.buttons.get("inspect-play"); if (choose) choose.width = `${width - 40}px`;
    } else {
      this.inspectPanel.width = "340px"; if (this.inspectScroll) { this.inspectScroll.width = "316px"; this.inspectScroll.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER; }
      this.inspectText.width = "290px"; const close = this.buttons.get("close"); if (close) close.width = "300px";
    }
    const choose = this.buttons.get("inspect-play");
    if (choose) {
      choose.isVisible = this.chromeLayout().compact && this.phoneHand().some(card => card.instanceId === state.inspectingId);
      choose.isEnabled = !state.motion;
    }
    if (this.inspectScroll) this.inspectScroll.height = `${Math.max(80, panelHeight - (choose?.isVisible ? 128 : 80))}px`;
    this.paintFocus();
  }

  private paintFocus(): void {
    if (this.transportPerspective) {
      this.transportPerspective.thickness = this.focused === "perspective" ? 3 : 1;
      this.transportPerspective.color = this.focused === "perspective" ? "#f4e7c5" : "#8aa0b4";
    }
    if (this.transportBack) {
      this.transportBack.thickness = this.focused === "archive" ? 3 : 1;
      this.transportBack.color = this.focused === "archive" ? "#f4e7c5" : "#8aa0b4";
    }
    if (this.transportExport) {
      this.transportExport.thickness = this.focused === "export" ? 3 : 1;
      this.transportExport.color = this.focused === "export" ? "#f4e7c5" : "#8aa0b4";
    }
    if (this.sideAttachments) {
      this.sideAttachments.thickness = this.focused === "preview:attachments" ? 3 : 1;
      this.sideAttachments.color = this.focused === "preview:attachments" ? "#f4e7c5" : "#f7f3ea";
    }
    if (this.menuTab) {
      this.menuTab.thickness = this.focused === "drawer" ? 3 : 1;
      this.menuTab.color = this.focused === "drawer" ? "#f4e7c5" : "#8aa0b4";
    }
    for (const [id, button] of [...this.buttons, ...this.phoneButtons, ...this.handButtons, ...this.turnPromptButtons, ...([["hand",this.handButton],["drawer",this.drawerButton],["more",this.moreButton]] as const).filter((entry): entry is readonly ["hand" | "drawer" | "more", Button] => entry[1] !== null)]) {
      const focused = id === this.focused && button.isEnabled;
      if (this.live?.turnPrompt?.actionPhase && this.turnPromptPanel?.name === "action-phase-sheet" && this.turnPromptButtons.get(id) === button) {
        button.thickness=focused?2:0; button.color=focused?"#ead2a4":"transparent"; continue;
      }
      const decline = decisionActionAppearance({id, label: button.textBlock?.text ?? ""}).decline;
      button.thickness = focused ? 3 : decline ? 2 : 1;
      button.color = focused ? "#f4e7c5" : decline ? "#e8ad8a" : "#8aa0b4";
    }
    this.paintDestinations();
  }

  private refreshPlacement(): void {
    if (this.live) {
      if (this.state) {
        const sourceId = this.state.selectedId;
        const entries = this.live.placements?.get(sourceId ?? "") ?? [];
        this.state = { ...this.state, placement: sourceId && entries.length
          ? { sourceId, preview: { targets: entries.map(entry => entry.target), reason: "Drop or click a highlighted destination." } } : undefined };
      }
      this.drawDestinations();
      return;
    }
    const state = this.state;
    const source = state?.cards.find(card => card.instanceId === state.selectedId && card.seat === "player" && card.zone === "hand");
    if (!state || !source || state.motion || state.inspectingId) {
      if (this.placementContext) { this.placementToken++; this.placementRequest?.abort(); }
      this.placementContext = "";
      this.clearDestinations();
      if (state) this.state = { ...state, placement: undefined };
      return;
    }
    const request: VisualPlacementRequest = { sourceId: source.instanceId,
      cards: state.cards.filter(card => card.zone === "table" || (card.seat === "player" && card.zone === "hand"))
        .map(card => ({ id: card.instanceId, definitionId: card.definitionId, seat: card.seat,
          zone: card.zone as "hand" | "table", ambassador: card.ambassador, attachedTo: card.attachedTo })) };
    const context = JSON.stringify(request);
    if (context === this.placementContext) { this.drawDestinations(); return; }
    this.placementContext = context;
    this.placementRequest?.abort();
    const controller = new AbortController();
    this.placementRequest = controller;
    const token = ++this.placementToken;
    this.state = { ...state, placement: { sourceId: source.instanceId, preview: { targets: [], reason: "Checking destinations…" } } };
    this.clearDestinations();
    void (async () => {
      let preview: CardPlacementPreview;
      try {
        const response = await fetch("/lab/placement", { method: "POST", headers: { "content-type": "application/json" }, body: context, signal: controller.signal });
        if (!response.ok) throw new Error("Placement query failed.");
        preview = await response.json() as CardPlacementPreview;
      } catch {
        preview = { targets: [], reason: "Destinations are unavailable. Select the card again to retry." };
      }
      if (this.closing || token !== this.placementToken || !this.state || this.state.selectedId !== source.instanceId) return;
      this.state = { ...this.state, placement: { sourceId: source.instanceId, preview } };
      this.syncView();
      this.handlers.onAccessibility();
    })();
  }

  private clearDestinations(): void {
    for (const { mesh, label } of this.destinations.values()) { label.dispose(); mesh.dispose(false, true); }
    this.destinations.clear();
    this.hoveredDestination = null;
  }

  private drawDestinations(): void {
    this.clearDestinations();
    const state = this.state;
    if (!state || !this.scene || !this.ui || !this.canPlace()) return;
    const source = state.cards.find(card => card.instanceId === state.selectedId);
    if (!source || state.placement?.sourceId !== source.instanceId) return;
    for (const target of state.placement.preview.targets) {
      const geometry = placementTargetGeometry(state, source, target, this.cameraFrame);
      const pose = target.kind === "card" ? this.poseOf(target.id) : geometry.pose;
      const mesh = MeshBuilder.CreatePlane(`destination:${target.id}`, { width: geometry.width, height: geometry.height }, this.scene);
      mesh.position.set(pose.position.x, pose.position.y - CARD_THICKNESS / 2 + 0.003, pose.position.z);
      mesh.rotation.set(Math.PI / 2, 0, pose.rotation.z);
      const material = unlitColor(`destination:${target.id}`, this.scene, new Color3(0.25, 0.92, 0.68));
      material.alpha = 0.3;
      material.backFaceCulling = false;
      mesh.material = material;
      mesh.isPickable = target.kind === "area";
      mesh.metadata = { destinationId: target.id };
      const label = new Rectangle(`destination-label:${target.id}`);
      label.width = "180px";
      label.height = "44px";
      label.thickness = 2;
      label.cornerRadius = 5;
      label.color = "#57ebbc";
      label.background = "#102b25";
      label.isPointerBlocker = false;
      const text = new TextBlock(`destination-text:${target.id}`, `✓ ${target.label}`);
      text.color = "#dcfff0";
      text.fontSize = 14;
      text.textWrapping = true;
      text.isPointerBlocker = false;
      label.addControl(text);
      label.onPointerClickObservable.add(() => { if (this.chromeLayout().compact) this.playDestination(target.id); });
      this.ui.addControl(label);
      label.linkWithMesh(mesh);
      label.linkOffsetY = -62;
      this.destinations.set(target.id, { mesh, label });
    }
    this.paintDestinations();
  }

  private pickDestination(x: number, y: number): string | null {
    if (!this.scene || !this.state || !this.canPlace()) return null;
    const sourceId = this.state.selectedId;
    const areaIds = new Set(this.state.placement?.preview.targets.filter(target => target.kind === "area").map(target => target.id));
    // Ordinary board plays accept the entire band, even behind existing cards.
    // Ignore the dragged card and all other card surfaces for this area hit.
    const area = this.scene.pick(x, y, mesh => mesh.isPickable && areaIds.has(mesh.metadata?.destinationId), false, this.camera);
    if (area?.pickedMesh) return area.pickedMesh.metadata.destinationId;
    // Attachment/target choices still require the actual frontmost card.
    const pick = this.scene.pick(x, y, mesh => mesh.isPickable &&
      Boolean(mesh.metadata?.cardId) && mesh.metadata.cardId !== sourceId, false, this.camera);
    const id = pick?.pickedMesh?.metadata?.destinationId ?? pick?.pickedMesh?.metadata?.cardId;
    return id && this.destinations.has(id) ? id : null;
  }

  private paintDestinations(chrome = this.destinations.size ? this.chromeLayout() : null): void {
    if (!chrome) return;
    for (const [id, { mesh, label }] of this.destinations) {
      label.isPointerBlocker = chrome.compact;
      // The label is as tall as its text needs at this width: a fixed height cut a long sentence off mid-line.
      const fit = (width: number): number => {
        const text = label.children.find(child => child instanceof TextBlock) as TextBlock | undefined;
        const lines = Math.ceil((text?.text.length ?? 0) / Math.max(1, Math.floor((width - 16) / 7.5)));
        const height = Math.max(44, lines * 18 + 12);
        label.width = `${width}px`; label.height = `${height}px`;
        if (text) { text.paddingLeft = "8px"; text.paddingRight = "8px"; }
        return height;
      };
      if (this.camera && this.ui) {
        if (chrome.compact) {
          label.linkWithMesh(null);
          const board = chrome.board;
          const width = Math.min(280, Math.max(1, board.w - 24));
          const height = Math.min(board.h, fit(width));
          const point = projectToCanvas(mesh.getAbsolutePosition(), this.camera, this.canvas.clientWidth, this.canvas.clientHeight);
          label.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
          label.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
          label.notRenderable = point.z < 0 || point.z > 1;
          label.leftInPixels = Math.max(12, Math.min(board.w - width - 12, point.x - width / 2));
          label.topInPixels = Math.max(board.y, Math.min(board.y + board.h - height, point.y - height - 40));
        } else {
          label.linkWithMesh(mesh);
          label.linkOffsetY = -40 - fit(260) / 2; // its bottom edge stays 40px above the area's middle however tall it grows
        }
      }
      const active = id === this.hoveredDestination || this.focused === `target:${id}`;
      label.color = active ? "#ffffff" : "#57ebbc";
      label.thickness = active ? 4 : 2;
      if (mesh.material) mesh.material.alpha = active ? 0.65 : 0.3;
    }
  }

  private updateInfluenceCounters(compact?: boolean): void {
    if (!this.state || !this.camera || !this.engine || this.influenceCounters.size === 0) return;
    const height = this.canvas.clientHeight || this.engine.getRenderHeight();
    compact ??= this.chromeLayout().compact;
    for (const [key, counter] of this.influenceCounters) {
      const plaques = this.influenceStyle === "plaques";
      this.influenceAnchors.get(key)?.parent?.setEnabled(!plaques && !compact);
      counter.mesh.setEnabled(!plaques && !compact);
      if (!plaques) counter.update(this.state[key], this.camera, height);
    }
  }

  private requireState(): DemoState {
    if (!this.state) throw new Error("Preview state is not ready.");
    return this.state;
  }

  /** Readable impairment on each damaged card. The badge follows hover enlargement. */
  private layoutDamageBadges(): void {
    if (!this.ui || !this.state || !this.live) return;
    const width = this.canvas.clientWidth, height = this.canvas.clientHeight;
    const cached = this.damageLayoutCache;
    // Resting cards keep exactly the same projected bounds and damage text.
    // Hover outlines pulse and hover copies move, so lay them out every frame.
    if (!this.hoverId && cached && cached.revision === this.damageLayoutRevision
      && cached.state === this.state && cached.live === this.live && cached.hover === this.hoverId
      && cached.inspecting === this.state.inspectingId
      && cached.width === width && cached.height === height) return;
    this.damageLayoutCache = { revision: this.damageLayoutRevision, state: this.state, live: this.live,
      hover: this.hoverId, inspecting: this.state.inspectingId, width, height };
    const wanted = new Set<string>();
    for (const card of this.state.cards) {
      if (card.zone !== "table") continue;
      // Screen-space labels otherwise render above an enlarged, unrelated card.
      // The modal inspector supplies its own status; hover previews retain only their own.
      if(this.state.inspectingId || this.hoverId && this.hoverId!==card.instanceId)continue;
      const readout = this.live.presentation.publicCards.get(card.instanceId)?.damageReadout;
      const host = this.hoverId === card.instanceId && this.hoverCopy ? this.hoverCopy : this.nodes.get(card.instanceId)?.root;
      if (!readout || !host) continue;
      const rect = this.screenRectOf(host);
      if (!rect) continue;
      wanted.add(card.instanceId);
      let entry = this.damagePlates.get(card.instanceId);
      if (!entry) {
        const plate = new Rectangle(`damage-${card.instanceId}`);
        plate.thickness = 2;
        plate.cornerRadius = 6;
        plate.background = "#140e08";
        plate.alpha = 0.94;
        plate.isPointerBlocker = false;
        plate.clipChildren = true;
        plate.zIndex = 4;
        plate.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        plate.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        const text = new TextBlock(`damage-text-${card.instanceId}`, "");
        text.color = "#f7f3ea";
        text.fontFamily = "Arial, Helvetica, sans-serif";
        text.textWrapping = true;
        text.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        text.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        text.paddingLeft = "8px";
        text.paddingRight = "8px";
        text.paddingTop = "6px";
        text.paddingBottom = "6px";
        text.isPointerBlocker = false;
        plate.addControl(text);
        this.ui.addControl(plate);
        entry = { plate, text };
        this.damagePlates.set(card.instanceId, entry);
      }
      const bandHeight = Math.max(52, Math.min(rect.h * 0.46, rect.h >= 280 ? 320 : 150));
      const bandWidth = Math.max(96, rect.w - 8);
      const layout = layoutDamageBadge(readout, bandWidth, bandHeight);
      entry.text.text = layout.text;
      entry.text.fontSize = layout.fontSize;
      entry.text.color = readout.kind === "neutralized" ? "#ffd0c4" : "#f7f3ea";
      entry.plate.color = readout.kind === "neutralized" ? "#e07a6a" : "#e7c27a";
      entry.plate.width = `${Math.round(bandWidth)}px`;
      entry.plate.height = `${Math.round(bandHeight)}px`;
      entry.plate.left = `${Math.round(rect.x + (rect.w - bandWidth) / 2)}px`;
      entry.plate.top = `${Math.round(rect.y + rect.h - bandHeight - 4)}px`;
      entry.plate.isVisible = true;
    }
    for (const [id, entry] of this.damagePlates) {
      if (wanted.has(id)) continue;
      entry.plate.dispose();
      this.damagePlates.delete(id);
    }
  }

  private clearDamagePlates(): void {
    this.damageLayoutCache = undefined;
    for (const entry of this.damagePlates.values()) entry.plate.dispose();
    this.damagePlates.clear();
  }

  /** Current animated/hovered card bounds in CSS pixels relative to the canvas. */
  getCardScreenRects(): Array<{ x: number; y: number; w: number; h: number }> {
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const { root } of this.nodes.values()) {
      if (!root.isEnabled()) continue;
      const rect = this.screenRectOf(root, 1);
      if (rect) rects.push(rect);
    }
    if (this.hoverCopy?.isEnabled()) {
      const rect = this.screenRectOf(this.hoverCopy, 1);
      if (rect) rects.push(rect);
    }
    return rects;
  }

  private screenRectOf(node: TransformNode, minimumSize = 24): { x: number; y: number; w: number; h: number } | null {
    if (!this.engine || !this.camera) return null;
    node.computeWorldMatrix(true);
    const { min, max } = node.getHierarchyBoundingVectors(true);
    if (max.x - min.x < 0.01 && max.z - min.z < 0.01) return null;
    const width = this.canvas.clientWidth || this.engine.getRenderWidth();
    const height = this.canvas.clientHeight || this.engine.getRenderHeight();
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const x of [min.x, max.x]) {
      for (const y of [min.y, max.y]) {
        for (const z of [min.z, max.z]) {
          const ndc = projectNdc({ x, y, z }, this.cameraFrame);
          if (ndc.depth <= 0) continue;
          const { x: px, y: py } = projectToCanvas(new Vector3(x, y, z), this.camera, width, height);
          left = Math.min(left, px);
          right = Math.max(right, px);
          top = Math.min(top, py);
          bottom = Math.max(bottom, py);
        }
      }
    }
    if (!Number.isFinite(left) || right - left < minimumSize || bottom - top < minimumSize) return null;
    return { x: left, y: top, w: right - left, h: bottom - top };
  }

  private readonly handleLost = (): void => {
    if (this.closing) return;
    this.handlers.onContextLost();
  };
}

export function createTablePreview(
  canvas: HTMLCanvasElement,
  catalog: readonly OwnerCardFace[],
  handlers: TablePreviewHandlers,
): Promise<TablePreviewScreen> {
  return TablePreviewScreen.create(canvas, catalog, handlers);
}

function unlitColor(name: string, scene: Scene, color: Color3): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = color;
  material.emissiveColor = color;
  material.disableLighting = true;
  material.specularColor = Color3.Black();
  return material;
}

function fallbackCanvas(name: string, width = 768): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round(width * 1100 / 768);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = "#1c2430";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#f4e7c5";
  ctx.font = `600 ${42 * width / 768}px Georgia, serif`;
  ctx.textAlign = "center";
  ctx.fillText(name || "Card", canvas.width / 2, canvas.height / 2);
  return canvas;
}

function bodyText(name: string, fontSize: number, height: number): TextBlock {
  const text = new TextBlock(name, "");
  text.width = "248px";
  text.height = `${height}px`;
  text.color = "#f7f3ea";
  text.fontFamily = "Georgia, serif";
  text.fontSize = fontSize;
  text.textWrapping = true;
  text.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
  text.paddingLeft = "8px";
  text.paddingRight = "8px";
  return text;
}

function printedText(face: OwnerCardFace): string {
  const typeLine = [face.race, face.primaryType, face.subtype].filter(Boolean).join(" ");
  const parts = [face.name, typeLine];
  if (face.boldText.trim()) parts.push(face.boldText.trim());
  if (face.rulesText.trim()) parts.push(face.rulesText.trim());
  if (face.flavorText.trim()) parts.push(face.flavorText.trim());
  return parts.join("\n\n");
}

function cardIdOf(mesh: AbstractMesh | null): string | null {
  const meta = mesh?.metadata as { cardId?: string } | null;
  return meta?.cardId ?? null;
}
