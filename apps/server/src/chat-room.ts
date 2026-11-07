import { randomUUID } from "node:crypto";
import type { ChatChannel, ChatMessageView } from "@b5/protocol";

const MAX_HISTORY = 100;
const MAX_TEXT_LENGTH = 280;
const RATE_WINDOW_MS = 5_000;
const RATE_MAX = 8;

export class ChatRoom {
  private readonly messages: ChatMessageView[] = [];
  private readonly recentBySeat = new Map<string, number[]>();

  push(matchId: string, fromSeatId: string, channel: ChatChannel, text: string, clientMsgId: string): ChatMessageView | { error: string } {
    const trimmed = text.trim();
    if (!trimmed) return { error: "Message is empty." };
    if (trimmed.length > MAX_TEXT_LENGTH) return { error: `Message exceeds ${MAX_TEXT_LENGTH} characters.` };
    const now = Date.now();
    const recent = (this.recentBySeat.get(fromSeatId) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
    if (recent.length >= RATE_MAX) return { error: "Sending too quickly. Wait a moment." };
    recent.push(now);
    this.recentBySeat.set(fromSeatId, recent);
    const message: ChatMessageView = {
      messageId: randomUUID(),
      matchId,
      fromSeatId,
      channel,
      text: trimmed,
      sentAt: now,
      clientMsgId,
    };
    this.messages.push(message);
    if (this.messages.length > MAX_HISTORY) this.messages.splice(0, this.messages.length - MAX_HISTORY);
    return message;
  }

  history(): ChatMessageView[] {
    return [...this.messages];
  }

  /** Messages the given seat is allowed to see (All + DMs involving them). */
  historyFor(seatId: string): ChatMessageView[] {
    return this.messages.filter((message) => visibleToSeat(message, seatId));
  }
}

export function visibleToSeat(message: ChatMessageView, seatId: string): boolean {
  if (message.channel === "all") return true;
  if (typeof message.channel === "object" && "dm" in message.channel) {
    return message.fromSeatId === seatId || message.channel.dm === seatId;
  }
  return false;
}

export function parseIceServers(raw: string | undefined): Array<{ urls: string | string[]; username?: string; credential?: string }> {
  if (!raw?.trim()) {
    return [{ urls: "stun:stun.l.google.com:19302" }];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [{ urls: "stun:stun.l.google.com:19302" }];
    }
    return parsed as Array<{ urls: string | string[]; username?: string; credential?: string }>;
  } catch {
    return [{ urls: "stun:stun.l.google.com:19302" }];
  }
}
