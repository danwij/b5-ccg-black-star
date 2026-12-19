import { tableChromeLayout } from "./table-preview/table-chrome-layout";

export type ChatRect = { x: number; y: number; w: number; h: number };
export type CallButtonId = "join" | "mic" | "sound" | "leave";

export type TableChatLayout = {
  /** Panel position in the viewport. Every other rectangle is relative to its top-left corner. */
  panel: ChatRect;
  close: ChatRect;
  returnToDecision?: ChatRect;
  recipient: ChatRect;
  callButtons: Array<{ id: CallButtonId; rect: ChatRect }>;
  /** One line naming who is in the call, or what the call icon under the pointer does. */
  roster: ChatRect;
  messages: ChatRect;
  /** One line for an error or a hint, directly above the message box. */
  notice: ChatRect;
  compose: ChatRect;
  send: ChatRect;
};

export const CHAT_HEADER = 44;
export const DESKTOP_CHAT_WIDTH = 360;
export const usesChatSheet = (width: number): boolean => width < 1040;

/** Where the closed chat waits: a round button in the bottom right corner, clear of the hand in the middle. The panel opens from there. */
export function chatBubbleRect(width: number, height: number): ChatRect {
  const size = 56, margin = 12, chrome = tableChromeLayout(width, height);
  // A small screen has the table's Hand / Actions / More bar along the bottom: the bubble waits above it.
  // shortcut: it assumes the bar at its closed height; if an open sheet ever hides the bubble's corner, hide the bubble while the sheet is open.
  const bar = chrome.compact ? chrome.panel.h : 0;
  return { x: width - size - margin, y: height - size - margin - bar, w: size, h: size };
}

/**
 * A panel that opens from the chat bubble in the bottom right corner on desktop, and a bottom sheet above the phone keyboard.
 * `height` is the visible viewport height, so an on-screen keyboard shortens the panel
 * and the message box stays above it.
 */
export function tableChatLayout(width: number, height: number, top: number, inCall: boolean, pendingDecision = false): TableChatLayout {
  const margin = 8, pad = 10, gap = 6;
  const compact = usesChatSheet(width);
  const w = Math.max(1, Math.min(compact ? width : DESKTOP_CHAT_WIDTH, width - margin * 2));
  const h = Math.max(1, Math.min(440, height - top - margin * 2));
  const inner = Math.max(1, w - pad * 2);
  // Call controls are icons in the header, right-aligned before the close button, so they cost no rows.
  const ids: CallButtonId[] = inCall ? ["mic", "sound", "leave"] : ["join"];
  const iconW = 40, callRight = w - CHAT_HEADER - 2;
  const callButtons = ids.map((id, index) => ({ id, rect: { x: callRight - (ids.length - index) * iconW, y: 0, w: iconW, h: CHAT_HEADER } }));
  const returnToDecision = compact && pendingDecision ? { x: pad, y: CHAT_HEADER, w: inner, h: 44 } : undefined;
  const roster = { x: pad, y: CHAT_HEADER + (returnToDecision?.h ?? 0), w: inner, h: 20 };
  const sendW = Math.min(68, inner / 3);
  const compose = { x: pad, y: h - pad - 40, w: inner - sendW - gap, h: 40 };
  const send = { x: pad + inner - sendW, y: compose.y, w: sendW, h: 40 };
  const notice = { x: pad, y: compose.y - 22, w: inner, h: 18 };
  const messagesY = roster.y + roster.h + 4;
  const recipient = {x: pad, y: notice.y - 36, w: inner, h: 36};
  const messages = { x: pad, y: messagesY, w: inner, h: Math.max(0, recipient.y - 4 - messagesY) };
  return {
    panel: { x: width - w - margin, y: height - h - margin, w, h },
    recipient, returnToDecision,
    close: { x: w - CHAT_HEADER, y: 0, w: CHAT_HEADER, h: CHAT_HEADER },
    callButtons, roster, messages, notice, compose, send,
  };
}

/** Break text into lines no wider than `maxWidth`, splitting a single over-long word by characters. */
export function wrapChatText(measure: (text: string) => number, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  const push = () => { lines.push(line); line = ""; };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined) <= maxWidth) { line = joined; continue; }
    if (line) push();
    if (measure(word) <= maxWidth) { line = word; continue; }
    for (const character of word) {
      if (line && measure(line + character) > maxWidth) push();
      line += character;
    }
  }
  if (line || !lines.length) push();
  return lines;
}
