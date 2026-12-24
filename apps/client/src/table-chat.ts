import type { ChatChannel, ChatMessageView } from "@b5/protocol";
import { CALL_ICON_COLORS, callIconFill, drawCallIcon } from "./call-icons";
import { chatLines, parseChatInput, type ChatLine, type ChatPlayer } from "./chat-command";
import { tintContext, type TableThemeSpec } from "./table-theme";
import { CHAT_HEADER, chatBubbleRect, tableChatLayout, usesChatSheet, wrapChatText, type CallButtonId, type ChatRect, type TableChatLayout } from "./table-chat-layout";

export type TableChatCall = {
  joined: boolean;
  micMuted: boolean;
  /** Joined without a usable microphone: listening only. */
  micBlocked: boolean;
  soundMuted: boolean;
  seats: ReadonlySet<string>;
  speaking: ReadonlySet<string>;
  muted: ReadonlyMap<string, boolean>;
};

export type TableChatView = {
  matchId: string;
  you: string;
  players: readonly ChatPlayer[];
  /** Race against race: the partner's seat, offered first as "Message partner". */
  partner?: string;
  messages: readonly ChatMessageView[];
  returnLabel?: string;
  call: TableChatCall;
};

export type TableChatHandlers = {
  /** Returns the client message id, or null when chat is unavailable. */
  send: (channel: ChatChannel, text: string) => string | null;
  joinCall: () => void;
  leaveCall: () => void;
  toggleMic: () => void;
  toggleSound: () => void;
  /** Open state or keyboard focus changed, so the player bar must repaint. */
  changed: () => void;
  returnToDecision?: () => void;
};

type Hit = { key: string; rect: ChatRect; run: () => void };

const LINE = 18, MESSAGE_GAP = 6, FONT = "14px Arial", MAX_LENGTH = 280;
const COLORS = {
  panel: "#101d27", border: "#3d5a70", title: "#f4e7c5", text: "#f4f1e8", muted: "#9db0bd",
  own: "#9fc6e0", name: "#f4e7c5", privateName: "#b4daef", privateBand: "#1b3446",
  button: "#2d4557",
  field: "#0b151c", focus: "#f6db82", error: "#ffab99",
};

/** Who is in the call, in words: color is never the only signal. */
export function callRosterText(view: Pick<TableChatView, "you" | "players" | "call">): string {
  const names = view.players.filter(player => view.call.seats.has(player.seatId)).map(player => {
    const name = player.seatId === view.you ? "you" : player.displayName.trim() || player.seatId;
    const state = view.call.speaking.has(player.seatId) ? " (speaking)" : view.call.muted.get(player.seatId) ? " (muted)" : "";
    return name + state;
  });
  return names.length ? `In call: ${names.join(", ")}` : "Nobody is in the call.";
}

/**
 * Table chat and the voice-call controls, drawn on a 2D canvas above either table renderer.
 * While it is closed a round chat bubble waits in the corner: it counts unread messages and shows when someone is talking.
 * Typing goes through one invisible native input so IME and mobile keyboards work.
 * Only what the server sent to this seat is ever shown or mirrored to assistive technology.
 */
export class TableChat {
  private readonly canvas = document.createElement("canvas");
  private readonly bubble = document.createElement("canvas");
  private bubbleHover = false;
  private readonly input = document.createElement("input");
  private readonly bridge = document.createElement("section");
  private readonly controls = document.createElement("div");
  private readonly log = document.createElement("div");
  private readonly status = document.createElement("p");
  private view: TableChatView | null = null;
  private top = 0;
  private opened = false;
  /** A full-screen view such as the card inspector is in front; the panel waits, keeping its state. */
  private obscured = false;
  private unreadCount = 0;
  private seen = new Set<string>();
  /** The messages in the next update are stored history, not news. */
  private historyPending = true;
  private matchId = "";
  private recipient: string | null = null;
  private drafts = new Map<string | null, string>();
  private pickingRecipient = false;
  private recipientPage = 0;
  /** Pixels scrolled up from the newest message. */
  private scroll = 0;
  private maxScroll = 0;
  private notice: { text: string; error: boolean } | null = null;
  private pending: { id: string; raw: string; recipient: string | null } | null = null;
  private focusKey = "";
  private hits: Hit[] = [];
  private layout: TableChatLayout | null = null;
  private wrapCache = new Map<string, string[]>();
  private controlsKey = "";
  private logEntries = new Map<string, HTMLElement[]>();
  private drag: { id: number; y: number; scroll: number; moved: boolean; inMessages: boolean } | null = null;
  /** The call icon under the mouse pointer; its meaning is spelled out while it is there. */
  private hoverKey = "";

  private theme: TableThemeSpec | null = null;
  /** The table theme's colours and typeface for the panel. Text widths change with the typeface, so wrapped lines are measured again. */
  setTheme(theme: TableThemeSpec | null): void { if (this.theme === theme) return; this.theme = theme; this.wrapCache.clear(); this.draw(); }

  constructor(private readonly handlers: TableChatHandlers) {
    for (const canvas of [this.canvas, this.bubble]) { const context = canvas.getContext?.("2d"); if (context) tintContext(context, () => this.theme); }
    Object.assign(this.bubble.style, { position: "fixed", zIndex: "9", display: "none", touchAction: "none", cursor: "pointer" });
    this.bubble.setAttribute("aria-hidden", "true");
    this.bubble.addEventListener("pointerdown", event => { event.preventDefault(); event.stopPropagation(); });
    this.bubble.addEventListener("click", event => { event.stopPropagation(); this.toggle(true); });
    for (const [type, over] of [["pointerenter", true], ["pointerleave", false]] as const) this.bubble.addEventListener(type, () => { this.bubbleHover = over; this.draw(); });
    Object.assign(this.canvas.style, { position: "fixed", zIndex: "9", display: "none", touchAction: "none" });
    this.canvas.setAttribute("aria-hidden", "true");
    Object.assign(this.input.style, {
      position: "fixed", zIndex: "10", display: "none", opacity: "0.01", color: "transparent", caretColor: "transparent",
      background: "transparent", border: "0", outline: "none", padding: "0 10px", boxSizing: "border-box", font: "16px Arial",
    });
    this.input.type = "text"; this.input.maxLength = MAX_LENGTH; this.input.autocomplete = "off";
    this.input.enterKeyHint = "send";
    this.input.setAttribute("aria-label", "Chat message. Start with a slash and a player's name for a private message.");
    Object.assign(this.bridge.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)" });
    this.bridge.setAttribute("aria-label", "Table chat and voice call");
    this.bridge.hidden = true;
    this.log.setAttribute("role", "log"); this.log.setAttribute("aria-live", "polite"); this.log.setAttribute("aria-label", "Chat messages");
    this.status.setAttribute("role", "status");
    this.bridge.append(this.controls, this.status, this.log);
    document.body.append(this.canvas, this.bubble, this.bridge, this.input);

    this.input.addEventListener("input", () => { if (this.notice?.error) this.notice = null; this.syncBridge(); this.draw(); });
    this.input.addEventListener("keydown", event => {
      // Keys typed into chat never reach table shortcuts.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter") { event.preventDefault(); this.submit(); }
      else if (event.key === "Escape") { event.preventDefault(); this.toggle(false); }
      else window.setTimeout(this.draw, 0);
    });
    for (const type of ["focus", "blur", "select", "keyup", "click", "compositionupdate", "compositionend"]) this.input.addEventListener(type, () => this.draw());
    this.canvas.addEventListener("pointerdown", this.pointerDown);
    this.canvas.addEventListener("pointermove", this.pointerMove);
    this.canvas.addEventListener("pointerup", this.pointerUp);
    this.canvas.addEventListener("pointercancel", () => { this.drag = null; });
    this.canvas.addEventListener("pointerleave", () => this.hover(""));
    this.canvas.addEventListener("wheel", event => {
      event.preventDefault(); event.stopPropagation();
      this.scrollTo(this.scroll - event.deltaY);
    }, { passive: false });
    window.addEventListener("resize", this.draw);
    window.visualViewport?.addEventListener("resize", this.draw);
    document.fonts?.addEventListener?.("loadingdone", () => { this.wrapCache.clear(); this.draw(); });
  }

  get isOpen(): boolean { return this.opened && Boolean(this.view); }
  get unread(): number { return this.unreadCount; }
  /** Which player-bar button mirrors the keyboard focus, if any. */
  get barFocus(): "chat" | "call" | null {
    return this.focusKey === "chat" ? "chat" : this.focusKey === "join" || this.focusKey === "mic" ? "call" : null;
  }

  /** Step aside while a card is inspected, and come back as it was afterwards. */
  setObscured(obscured: boolean): void {
    if (this.obscured === obscured) return;
    this.obscured = obscured;
    if (obscured) this.input.blur();
    this.draw();
  }

  /** The server sent the stored history: it is context, not new messages. */
  historyLoaded(): void { this.historyPending = true; }

  /** Show the current table's chat and call state. `null` hides everything. */
  update(view: TableChatView | null, top: number): void {
    if (!view) { this.hide(); return; }
    if (view.matchId !== this.matchId || view.you !== this.view?.you) {
      this.drafts.clear(); this.recipient = null; this.pickingRecipient = false;
      this.matchId = view.matchId; this.opened = false; this.input.value = ""; this.notice = null; this.pending = null;
      this.scroll = 0; this.historyPending = true; this.logEntries.clear(); this.log.replaceChildren(); this.wrapCache.clear();
    }
    this.view = view; this.top = top;
    this.input.setAttribute("aria-label", this.recipient ? `Private message to ${this.recipientName()}` : "Chat message. Use /name for a private message.");
    const ids = view.messages.map(message => message.messageId);
    this.seen = new Set(ids.filter(id => this.seen.has(id)));
    if (this.historyPending) this.seen = new Set(ids);
    else if (this.opened && !this.obscured && !this.pickingRecipient) this.markVisibleRead();
    this.historyPending = false;
    const unreadBefore = this.unreadCount;
    this.unreadCount = view.messages.filter(message => !this.seen.has(message.messageId) && message.fromSeatId !== view.you).length;
    this.bridge.hidden = false;
    this.syncBridge();
    this.draw();
    // A new message makes the bubble hop twice, unless the player asked the system for less motion.
    if (this.unreadCount > unreadBefore && !this.opened && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      this.bubble.animate?.([{ transform: "scale(1)" }, { transform: "scale(1.2)" }, { transform: "scale(1)" }], { duration: 420, iterations: 2 });
  }

  hide(): void {
    if (!this.view && this.canvas.style.display === "none") return;
    this.view = null; this.opened = false; this.unreadCount = 0; this.matchId = ""; this.seen.clear(); this.historyPending = true;
    this.input.value = ""; this.drafts.clear(); this.recipient = null; this.pickingRecipient = false;
    this.notice = null; this.pending = null; this.focusKey = ""; this.hits = [];
    this.canvas.style.display = "none"; this.bubble.style.display = "none"; this.input.style.display = "none"; this.bridge.hidden = true;
    this.controls.replaceChildren(); this.controlsKey = ""; this.log.replaceChildren(); this.logEntries.clear(); this.status.textContent = "";
  }

  toggle(open = !this.opened): void {
    if (!this.view || open === this.opened) return;
    this.opened = open;
    if (open) {
      this.markVisibleRead(); this.scroll = 0;
    } else {
      this.pickingRecipient = false;
      const hadFocus = document.activeElement === this.input;
      this.input.blur();
      if (hadFocus) this.controls.querySelector<HTMLButtonElement>('[data-chat-key="chat"]')?.focus();
    }
    this.syncBridge();
    this.draw();
    // Typing can start at once with a keyboard; a touch keyboard opens only when the box is tapped.
    if (open && !this.obscured && !window.matchMedia?.("(pointer: coarse)").matches) this.input.focus({ preventScroll: true });
    this.handlers.changed();
  }

  /** The server refused a message. Put it back so nothing typed is lost. */
  rejected(message: string, clientMsgId?: string): void {
    if (!this.view) return;
    if (clientMsgId && this.pending?.id === clientMsgId) {
      if (this.pending.recipient === this.recipient && !this.input.value) this.input.value = this.pending.raw;
      else if (this.pending.recipient !== this.recipient && !this.drafts.get(this.pending.recipient)) this.drafts.set(this.pending.recipient, this.pending.raw);
    }
    this.pending = null;
    this.setNotice(message, true);
  }

  dispose(): void {
    this.hide();
    window.removeEventListener("resize", this.draw);
    window.visualViewport?.removeEventListener("resize", this.draw);
    this.canvas.remove(); this.bubble.remove(); this.input.remove(); this.bridge.remove();
  }

  private setNotice(text: string, error: boolean): void {
    this.notice = { text, error };
    this.status.textContent = text;
    this.draw();
  }

  private submit(): void {
    const view = this.view;
    if (!view) return;
    const raw = this.input.value;
    if (this.recipient && !view.players.some(p => p.seatId === this.recipient && p.human)) {
      this.setNotice("This player is unavailable.", true); return;
    }
    const parsed = this.recipient && raw.trim()
      ? {ok: true as const, channel: {dm: this.recipient}, text: raw.trim()}
      : parseChatInput(raw, view.players, view.you);
    if (!parsed.ok) { this.setNotice(parsed.error, true); return; }
    const id = this.handlers.send(parsed.channel, parsed.text);
    if (!id) { this.setNotice("Chat isn't available right now.", true); return; }
    this.pending = { id, raw, recipient: this.recipient }; this.input.value = ""; this.notice = null; this.status.textContent = ""; this.scroll = 0;
    this.syncBridge(); this.draw();
  }

  private visibleMessages(): readonly ChatMessageView[] {
    const view = this.view;
    if (!view) return [];
    if (this.recipient === null) return view.messages;
    return view.messages.filter(message => message.channel !== "all" &&
      (message.fromSeatId === view.you ? message.channel.dm : message.fromSeatId) === this.recipient);
  }

  private markVisibleRead(): void {
    for (const message of this.visibleMessages()) this.seen.add(message.messageId);
    this.unreadCount = this.view?.messages.filter(message => message.fromSeatId !== this.view?.you && !this.seen.has(message.messageId)).length ?? 0;
  }

  private selectRecipient(seat: string | null): void {
    this.drafts.set(this.recipient, this.input.value);
    this.recipient = seat;
    this.input.value = this.drafts.get(seat) ?? "";
    this.input.setAttribute("aria-label", seat ? `Private message to ${this.recipientName()}` : "Chat message. Use /name for a private message.");
    this.pickingRecipient = false; this.notice = null; this.scroll = 0;
    this.markVisibleRead(); this.syncBridge(); this.draw(); this.handlers.changed();
  }

  /** Other people at the table, the partner first. */
  private privateRecipients(view: TableChatView): ChatPlayer[] {
    return view.players.filter(p => p.human && p.seatId !== view.you).sort((a, b) => Number(b.seatId === view.partner) - Number(a.seatId === view.partner));
  }

  private recipientName(): string {
    return this.view?.players.find(player => player.seatId === this.recipient)?.displayName ?? "unavailable player";
  }

  private recipientLabel(): string {
    if (this.recipient) return `Private to ${this.recipientName()}`;
    if (!this.input.value.trimStart().startsWith("/")) return "To everyone";
    const parsed = parseChatInput(this.input.value, this.view!.players, this.view!.you);
    if (!parsed.ok || parsed.channel === "all") return "Private message · enter /name and text";
    const seat = parsed.channel.dm;
    return `Private to ${this.view!.players.find(player => player.seatId === seat)?.displayName ?? seat}`;
  }

  private toggleRecipients(): void {
    this.pickingRecipient = !this.pickingRecipient; this.recipientPage = 0;
    this.syncBridge(); this.draw();
  }

  private resumeDecision(): void {
    this.toggle(false);
    this.handlers.returnToDecision?.();
  }

  private callAction(id: CallButtonId): void {
    if (id === "join") this.handlers.joinCall();
    else if (id === "leave") this.handlers.leaveCall();
    else if (id === "sound") this.handlers.toggleSound();
    else if (!this.view?.call.micBlocked) this.handlers.toggleMic();
  }

  private callLabel(id: CallButtonId, spoken = false): string {
    const call = this.view!.call;
    if (id === "join") return spoken ? "Join voice call" : "Join call";
    if (id === "leave") return spoken ? "Leave voice call" : "Leave call";
    if (id === "sound") return spoken ? (call.soundMuted ? "Call sound is off. Turn it on" : "Call sound is on. Turn it off") : call.soundMuted ? "Sound off" : "Sound on";
    if (call.micBlocked) return spoken ? "Microphone unavailable. You are listening only" : "No mic";
    return spoken ? (call.micMuted ? "Microphone is off. Turn it on" : "Microphone is on. Turn it off") : call.micMuted ? "Mic off" : "Mic on";
  }

  private scrollTo(value: number): void {
    const next = Math.max(0, Math.min(this.maxScroll, value));
    if (next === this.scroll) return;
    this.scroll = next;
    this.draw();
  }

  private point(event: PointerEvent): { x: number; y: number } {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  private hitAt(x: number, y: number): Hit | undefined {
    return this.hits.find(hit => x >= hit.rect.x && x < hit.rect.x + hit.rect.w && y >= hit.rect.y && y < hit.rect.y + hit.rect.h);
  }

  private pointerDown = (event: PointerEvent): void => {
    event.preventDefault(); event.stopPropagation();
    const { x, y } = this.point(event), area = this.layout?.messages;
    const inMessages = Boolean(area && x >= area.x && x < area.x + area.w && y >= area.y && y < area.y + area.h);
    this.drag = { id: event.pointerId, y: event.clientY, scroll: this.scroll, moved: false, inMessages };
    this.canvas.setPointerCapture?.(event.pointerId);
  };

  private hover(key: string): void {
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.draw();
  }

  private pointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag && event.pointerType === "mouse") {
      const { x, y } = this.point(event), hit = this.hitAt(x, y);
      this.canvas.style.cursor = hit ? "pointer" : "default";
      this.hover(hit && ["join", "mic", "sound", "leave"].includes(hit.key) ? hit.key : "");
      return;
    }
    if (!drag || drag.id !== event.pointerId || !drag.inMessages) return;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < 8) return;
    drag.moved = true;
    // Dragging down reveals older messages.
    this.scrollTo(drag.scroll + dy);
  };

  private pointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.id !== event.pointerId || drag.moved) return;
    event.preventDefault(); event.stopPropagation();
    const { x, y } = this.point(event);
    this.hitAt(x, y)?.run();
  };

  /** Offscreen native controls: the keyboard and screen-reader path to everything the canvas shows. */
  private syncBridge(): void {
    const view = this.view;
    if (!view) return;
    const call = view.call, buttons: Array<{ key: string; label: string; run: () => void; disabled?: boolean; expanded?: boolean }> = [];
    buttons.push({ key: "chat", label: this.opened ? "Close chat" : this.unreadCount ? `Open chat, ${this.unreadCount} unread` : "Open chat", run: () => this.toggle(), expanded: this.opened });
    for (const id of (call.joined ? ["mic", "sound", "leave"] : ["join"]) as CallButtonId[])
      buttons.push({ key: id, label: this.callLabel(id, true), run: () => this.callAction(id), disabled: id === "mic" && call.micBlocked });
    if (this.opened) {
      if (view.returnLabel && usesChatSheet(window.visualViewport?.width ?? window.innerWidth))
        buttons.push({key: "decision", label: view.returnLabel, run: () => this.resumeDecision()});
      buttons.push({key: "recipient", label: `${this.recipientLabel()}. Choose recipient`, expanded: this.pickingRecipient, run: () => this.toggleRecipients()});
      if (this.pickingRecipient) {
        buttons.push({key: "all", label: "Everyone", run: () => this.selectRecipient(null)});
        for (const player of this.privateRecipients(view))
          buttons.push({key: `dm:${player.seatId}`, label: player.seatId === view.partner ? `Message partner, ${player.displayName}` : `Private to ${player.displayName}`, run: () => this.selectRecipient(player.seatId)});
      }
      if (!this.pickingRecipient) buttons.push({ key: "send", label: "Send message", run: () => this.submit() });
    }
    const roster = callRosterText(view);
    const key = JSON.stringify([buttons.map(button => [button.key, button.label, button.disabled, button.expanded]), roster]);
    if (key !== this.controlsKey) {
      this.controlsKey = key;
      const focused = (document.activeElement as HTMLElement | null)?.dataset?.chatKey;
      this.controls.replaceChildren();
      for (const button of buttons) {
        const element = document.createElement("button");
        element.textContent = button.label; element.dataset.chatKey = button.key; element.disabled = Boolean(button.disabled);
        if (button.expanded !== undefined) element.setAttribute("aria-expanded", String(button.expanded));
        element.addEventListener("click", button.run);
        element.addEventListener("focus", () => this.focusChanged(button.key));
        element.addEventListener("blur", () => this.focusChanged(""));
        this.controls.append(element);
        if (focused === button.key) element.focus({ preventScroll: true });
      }
      const summary = document.createElement("p"); summary.textContent = roster; this.controls.append(summary);
    }
    // Append only new messages, and drop ones that scrolled out, so each is announced once.
    const lines = chatLines(this.visibleMessages(), view.players, view.you).slice(-30), current = new Set(lines.map(line => line.id));
    for (const [id, elements] of this.logEntries) if (!current.has(id)) { for (const element of elements) element.remove(); this.logEntries.delete(id); }
    for (const line of lines) {
      if (this.logEntries.has(line.id)) continue;
      const entry = document.createElement("p"); entry.textContent = `${line.label}: ${line.text}`;
      const elements: HTMLElement[] = [entry];
      if (line.reply) {
        const reply = line.reply, element = document.createElement("button");
        element.textContent = `Reply privately to ${reply.displayName}`; element.dataset.chatKey = `reply:${line.id}`;
        element.addEventListener("click", () => { if (!this.opened) this.toggle(true); this.selectRecipient(reply.seatId); });
        element.addEventListener("focus", () => this.focusChanged(`reply:${line.id}`));
        element.addEventListener("blur", () => this.focusChanged(""));
        elements.push(element);
      }
      this.log.append(...elements);
      this.logEntries.set(line.id, elements);
    }
  }

  private focusChanged(key: string): void {
    if (this.focusKey === key) return;
    const before = this.barFocus;
    this.focusKey = key;
    this.draw();
    if (before !== this.barFocus) this.handlers.changed();
  }

  private wrapped(context: CanvasRenderingContext2D, line: ChatLine, width: number): string[] {
    const key = `${line.id}|${width}|${line.label}`;
    let lines = this.wrapCache.get(key);
    if (!lines) {
      if (this.wrapCache.size > 600) this.wrapCache.clear();
      lines = wrapChatText(text => context.measureText(text).width, `${line.label}: ${line.text}`, width);
      this.wrapCache.set(key, lines);
    }
    return lines;
  }

  /** The closed chat: a speech bubble with the unread count, and a small call mark when someone is talking or a call is waiting. */
  private drawBubble(): void {
    const view = this.view;
    if (!view || this.opened || this.obscured) { this.bubble.style.display = "none"; return; }
    const viewport = window.visualViewport, ratio = window.devicePixelRatio || 1;
    const rect = chatBubbleRect(Math.round(viewport?.width ?? window.innerWidth), Math.round(viewport?.height ?? window.innerHeight));
    Object.assign(this.bubble.style, { display: "block", left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
    const pixels = Math.round(rect.w * ratio);
    if (this.bubble.width !== pixels) this.bubble.width = this.bubble.height = pixels;
    const c = this.bubble.getContext("2d")!, mid = rect.w / 2, unread = this.unreadCount;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, rect.w, rect.h);
    // Unread turns the whole button to the highlight colour; the count says how many.
    c.fillStyle = unread ? COLORS.focus : COLORS.button; c.strokeStyle = this.focusKey === "chat" || this.bubbleHover ? COLORS.focus : COLORS.border; c.lineWidth = 2;
    c.beginPath(); c.arc(mid, mid, 22, 0, Math.PI * 2); c.fill(); c.stroke();
    // A speech bubble with three dots, drawn so it needs no icon font.
    c.fillStyle = unread ? COLORS.field : COLORS.text;
    c.beginPath(); c.roundRect(mid - 12, mid - 10, 24, 16, 5); c.moveTo(mid - 7, mid + 5); c.lineTo(mid - 8, mid + 12); c.lineTo(mid, mid + 5); c.closePath(); c.fill();
    c.fillStyle = unread ? COLORS.focus : COLORS.button;
    for (const dx of [-5.5, 0, 5.5]) { c.beginPath(); c.arc(mid + dx, mid - 2, 1.7, 0, Math.PI * 2); c.fill(); }
    if (unread) {
      c.fillStyle = "#c8372d"; c.beginPath(); c.arc(rect.w - 11, 11, 10, 0, Math.PI * 2); c.fill();
      c.font = "bold 12px Arial"; c.fillStyle = "#ffffff"; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(unread > 9 ? "9+" : String(unread), rect.w - 11, 11.5);
    }
    // Voice: a loudspeaker while someone else is talking, a handset while others are in a call you have not joined.
    const others = (seats: ReadonlySet<string>) => [...seats].some(seat => seat !== view.you);
    const mark = others(view.call.speaking) ? "sound" : !view.call.joined && others(view.call.seats) ? "join" : null;
    if (mark) { c.save(); c.translate(11, rect.h - 11); c.scale(0.62, 0.62); drawCallIcon(c, mark, 0, 0, CALL_ICON_COLORS.on, false, true); c.restore(); }
  }

  private draw = (): void => {
    const view = this.view;
    this.drawBubble();
    if (!view || !this.opened || this.obscured) {
      this.canvas.style.display = "none"; this.input.style.display = "none"; this.hits = []; this.layout = null;
      return;
    }
    const viewport = window.visualViewport;
    const width = Math.round(viewport?.width ?? window.innerWidth), height = Math.round(viewport?.height ?? window.innerHeight);
    const layout = tableChatLayout(width, height, this.top, view.call.joined, Boolean(view.returnLabel)), { panel } = layout, ratio = window.devicePixelRatio || 1;
    this.layout = layout;
    Object.assign(this.canvas.style, { display: "block", left: `${panel.x}px`, top: `${panel.y}px`, width: `${panel.w}px`, height: `${panel.h}px` });
    const pixelW = Math.round(panel.w * ratio), pixelH = Math.round(panel.h * ratio);
    if (this.canvas.width !== pixelW) this.canvas.width = pixelW;
    if (this.canvas.height !== pixelH) this.canvas.height = pixelH;
    const c = this.canvas.getContext("2d")!;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, panel.w, panel.h);
    this.hits = [];

    c.fillStyle = COLORS.panel; c.strokeStyle = COLORS.border; c.lineWidth = 1;
    c.beginPath(); c.roundRect(0.5, 0.5, panel.w - 1, panel.h - 1, 8); c.fill(); c.stroke();
    c.textBaseline = "middle";
    c.font = "bold 16px Georgia"; c.fillStyle = COLORS.title;
    const title = this.recipient ? `Private with ${this.recipientName()}` : "Match chat";
    const focusRing = (key: string, rect: ChatRect) => {
      if (this.focusKey !== key) return;
      c.strokeStyle = COLORS.focus; c.lineWidth = 2; c.strokeRect(rect.x + 2, rect.y + 2, rect.w - 4, rect.h - 4); c.lineWidth = 1;
    };
    const fit = (text: string, max: number) => {
      if (c.measureText(text).width <= max) return text;
      let cut = text.length;
      while (cut > 1 && c.measureText(`${text.slice(0, cut)}…`).width > max) cut--;
      return `${text.slice(0, cut)}…`;
    };
    const button = (key: string, label: string, rect: ChatRect, fill: string, run: () => void) => {
      c.fillStyle = fill; c.beginPath(); c.roundRect(rect.x, rect.y, rect.w, rect.h, 6); c.fill();
      c.font = "bold 14px Arial"; c.fillStyle = COLORS.text; c.textAlign = "center";
      c.fillText(fit(label, rect.w - 8), rect.x + rect.w / 2, rect.y + rect.h / 2);
      c.textAlign = "left";
      focusRing(key, rect);
      this.hits.push({ key, rect, run });
    };

    const titleEnd = layout.callButtons[0]?.rect.x ?? layout.close.x;
    c.fillText(fit(title, titleEnd - 18), 12, CHAT_HEADER / 2);
    // Close: a drawn cross, so it does not depend on a font glyph.
    const close = layout.close, cx = close.x + close.w / 2, cy = close.y + close.h / 2;
    c.strokeStyle = COLORS.text; c.lineWidth = 2; c.beginPath();
    c.moveTo(cx - 6, cy - 6); c.lineTo(cx + 6, cy + 6); c.moveTo(cx + 6, cy - 6); c.lineTo(cx - 6, cy + 6); c.stroke(); c.lineWidth = 1;
    focusRing("chat", close);
    this.hits.push({ key: "chat", rect: close, run: () => this.toggle(false) });

    // Call controls: round icon buttons in the header. The line below names the one under the pointer.
    const call = view.call;
    for (const { id, rect } of layout.callButtons) {
      const off = id === "sound" ? call.soundMuted : id === "mic" && (call.micBlocked || call.micMuted);
      drawCallIcon(c, id, rect.x + rect.w / 2, rect.y + rect.h / 2, callIconFill(id, call), off, this.hoverKey === id);
      focusRing(id, rect);
      this.hits.push({ key: id, rect, run: () => this.callAction(id) });
    }
    c.font = "12px Arial";
    const hovered = layout.callButtons.find(entry => entry.id === this.hoverKey);
    if (hovered) { c.fillStyle = COLORS.text; c.fillText(fit(this.callLabel(hovered.id, true), layout.roster.w), layout.roster.x, layout.roster.y + layout.roster.h / 2); }
    else {
      c.fillStyle = COLORS.muted;
      const hint = call.joined && call.micBlocked ? "Listening only: no microphone. " : "";
      c.fillText(fit(hint + callRosterText(view), layout.roster.w), layout.roster.x, layout.roster.y + layout.roster.h / 2);
    }

    if (layout.returnToDecision && view.returnLabel)
      button("decision", "←  " + view.returnLabel, layout.returnToDecision, "#4b402c", () => this.resumeDecision());
    button("recipient", this.recipientLabel() + "  ▾", layout.recipient, "#203e53", () => this.toggleRecipients());
    if (this.pickingRecipient) {
      this.input.style.display = "none";
      const recipients = [{seatId: null, displayName: "Everyone"}, ...this.privateRecipients(view).map(p => p.seatId === view.partner ? {...p, displayName: `Message partner · ${p.displayName}`} : p)];
      const top = layout.messages.y, bottom = layout.recipient.y - 4;
      const rowHeight = Math.min(44, Math.max(24, (bottom - top) / 2));
      const slots = Math.max(1, Math.floor((bottom - top) / rowHeight));
      const perPage = recipients.length > slots ? Math.max(1, slots - 1) : slots;
      const pages = Math.ceil(recipients.length / perPage);
      this.recipientPage = Math.min(this.recipientPage, pages - 1);
      recipients.slice(this.recipientPage * perPage, (this.recipientPage + 1) * perPage).forEach((p,i) =>
        button(p.seatId ? "dm:"+p.seatId : "all", p.displayName, {x:10,y:top+i*rowHeight,w:panel.w-20,h:rowHeight-2}, COLORS.button, () => this.selectRecipient(p.seatId)));
      if (pages > 1) button("more-recipients", `More players · ${this.recipientPage+1}/${pages}`, {x:10,y:top+perPage*rowHeight,w:panel.w-20,h:rowHeight-2}, COLORS.field, () => { this.recipientPage=(this.recipientPage+1)%pages; this.draw(); });
      return;
    }
    // Messages, newest at the bottom.
    const area = layout.messages, lines = chatLines(this.visibleMessages(), view.players, view.you);
    c.font = FONT;
    const rows = lines.map(line => {
      const text = this.wrapped(c, line, area.w - 8);
      // The reply icon follows the last line, or takes its own line when there is no room.
      const ownLine = Boolean(line.reply) && c.measureText(text[text.length - 1]).width + 34 > area.w - 8;
      return { line, text, height: (text.length + (ownLine ? 1 : 0)) * LINE + MESSAGE_GAP, ownLine };
    });
    const total = rows.reduce((sum, row) => sum + row.height, 0);
    this.maxScroll = Math.max(0, total - area.h);
    this.scroll = Math.min(this.scroll, this.maxScroll);
    c.save(); c.beginPath(); c.rect(area.x, area.y, area.w, area.h); c.clip();
    if (!rows.length) {
      c.fillStyle = COLORS.muted;
      const empty = wrapChatText(text => c.measureText(text).width, "No messages yet. Type below to start the conversation.", area.w - 8);
      empty.forEach((text, index) => c.fillText(text, area.x + 4, area.y + 12 + index * LINE));
    }
    let y = total > area.h ? area.y + area.h - total + this.scroll : area.y;
    for (const row of rows) {
      const { line, text } = row, bottom = y + row.height;
      if (bottom > area.y && y < area.y + area.h) {
        if (line.private) { c.fillStyle = COLORS.privateBand; c.fillRect(area.x, y, area.w, row.height - MESSAGE_GAP + 2); }
        const label = `${line.label}:`;
        text.forEach((value, index) => {
          const baseline = y + index * LINE + LINE / 2 + 1;
          // The sender is colored when it sits whole on the first line; its words always say who and whether private.
          const colored = index === 0 && value.startsWith(label) ? label : "";
          if (colored) { c.fillStyle = line.private ? COLORS.privateName : line.own ? COLORS.own : COLORS.name; c.fillText(colored, area.x + 4, baseline); }
          c.fillStyle = COLORS.text; c.fillText(value.slice(colored.length), area.x + 4 + (colored ? c.measureText(colored).width : 0), baseline);
        });
        if (line.reply) {
          const reply = line.reply, last = text.length - 1;
          const iconX = row.ownLine ? area.x + 4 : area.x + 4 + c.measureText(text[last]).width + 8;
          const iconY = y + (row.ownLine ? text.length : last) * LINE;
          this.drawReply(c, iconX, iconY, this.focusKey === `reply:${line.id}`);
          // A larger target than the icon, clipped to the visible message area.
          const top = Math.max(area.y, iconY - 6), rect = { x: iconX - 8, y: top, w: 40, h: Math.min(area.y + area.h, iconY + LINE + 6) - top };
          if (rect.h > 8) this.hits.push({ key: `reply:${line.id}`, rect, run: () => this.selectRecipient(reply.seatId) });
        }
      }
      y = bottom;
    }
    c.restore();
    if (this.maxScroll) {
      // Scroll thumb: shows there is more and where the view is.
      const thumb = Math.max(24, area.h * area.h / total), travel = area.h - thumb;
      c.fillStyle = COLORS.border; c.fillRect(area.x + area.w - 3, area.y + travel * (1 - this.scroll / this.maxScroll), 3, thumb);
    }

    c.font = "12px Arial";
    if (this.notice) { c.fillStyle = this.notice.error ? COLORS.error : COLORS.muted; c.fillText(fit(this.notice.text, layout.notice.w), layout.notice.x, layout.notice.y + layout.notice.h / 2); }
    else if (!this.recipient && !this.input.value) { c.fillStyle = COLORS.muted; c.fillText(fit("/name message sends a private message", layout.notice.w), layout.notice.x, layout.notice.y + layout.notice.h / 2); }

    // Message box: the native input sits invisibly on top; text, selection and caret are drawn here.
    const box = layout.compose, focused = document.activeElement === this.input, value = this.input.value;
    c.fillStyle = COLORS.field; c.beginPath(); c.roundRect(box.x, box.y, box.w, box.h, 6); c.fill();
    c.strokeStyle = focused ? COLORS.focus : COLORS.border; c.stroke();
    c.save(); c.beginPath(); c.rect(box.x + 6, box.y + 1, box.w - 12, box.h - 2); c.clip();
    c.font = "16px Arial";
    if (!value) { c.fillStyle = COLORS.muted; c.fillText(focused ? "" : this.recipient ? "Write a private message" : "Message the table", box.x + 10, box.y + box.h / 2); }
    const start = focused ? this.input.selectionStart ?? value.length : 0, end = focused ? this.input.selectionEnd ?? start : 0;
    const prefix = c.measureText(value.slice(0, start)).width, offset = focused ? Math.max(0, prefix - (box.w - 30)) : 0;
    if (focused && end > start) { c.fillStyle = "#4b5f6e"; c.fillRect(box.x + 10 + prefix - offset, box.y + 8, c.measureText(value.slice(start, end)).width, box.h - 16); }
    c.fillStyle = COLORS.text; c.fillText(value, box.x + 10 - offset, box.y + box.h / 2);
    if (focused) { c.fillStyle = COLORS.focus; c.fillRect(box.x + 10 + prefix - offset, box.y + 8, 1.5, box.h - 16); }
    c.restore();
    Object.assign(this.input.style, { display: "block", left: `${panel.x + box.x}px`, top: `${panel.y + box.y}px`, width: `${box.w}px`, height: `${box.h}px` });

    button("send", "Send", layout.send, COLORS.button, () => this.submit());
  };

  /** A small "reply" arrow drawn with strokes: an arrowhead pointing left with a hooked tail. */
  private drawReply(c: CanvasRenderingContext2D, x: number, y: number, focused: boolean): void {
    c.save();
    c.fillStyle = COLORS.button; c.beginPath(); c.roundRect(x, y + 1, 24, LINE - 2, 4); c.fill();
    if (focused) { c.strokeStyle = COLORS.focus; c.lineWidth = 2; c.stroke(); }
    c.strokeStyle = COLORS.privateName; c.lineWidth = 1.6; c.lineJoin = "round"; c.lineCap = "round";
    const mid = y + LINE / 2 - 1;
    c.beginPath();
    c.moveTo(x + 10, mid - 4); c.lineTo(x + 6, mid); c.lineTo(x + 10, mid + 4);
    c.moveTo(x + 6, mid); c.lineTo(x + 14, mid); c.quadraticCurveTo(x + 18, mid, x + 18, mid + 5);
    c.stroke();
    c.restore();
  }
}
