export type ChatRect = { x: number; y: number; w: number; h: number };
export type CallButtonId = "join" | "mic" | "sound" | "leave";

export type TableChatLayout = {
  /** Panel position in the viewport. Every other rectangle is relative to its top-left corner. */
  panel: ChatRect;
  close: ChatRect;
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

/**
 * The chat panel hangs under the player bar at the left edge.
 * `height` is the visible viewport height, so an on-screen keyboard shortens the panel
 * and the message box stays above it.
 */
export function tableChatLayout(width: number, height: number, top: number, inCall: boolean): TableChatLayout {
  const margin = 8, pad = 10, gap = 6;
  const w = Math.max(1, Math.min(360, width - margin * 2));
  const h = Math.max(1, Math.min(440, height - top - margin * 2));
  const inner = Math.max(1, w - pad * 2);
  // Call controls are icons in the header, right-aligned before the close button, so they cost no rows.
  const ids: CallButtonId[] = inCall ? ["mic", "sound", "leave"] : ["join"];
  const iconW = 40, callRight = w - CHAT_HEADER - 2;
  const callButtons = ids.map((id, index) => ({ id, rect: { x: callRight - (ids.length - index) * iconW, y: 0, w: iconW, h: CHAT_HEADER } }));
  const roster = { x: pad, y: CHAT_HEADER, w: inner, h: 20 };
  const sendW = Math.min(68, inner / 3);
  const compose = { x: pad, y: h - pad - 40, w: inner - sendW - gap, h: 40 };
  const send = { x: pad + inner - sendW, y: compose.y, w: sendW, h: 40 };
  const notice = { x: pad, y: compose.y - 22, w: inner, h: 18 };
  const messagesY = roster.y + roster.h + 4;
  const messages = { x: pad, y: messagesY, w: inner, h: Math.max(0, notice.y - 4 - messagesY) };
  return {
    panel: { x: margin, y: top + margin, w, h },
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
