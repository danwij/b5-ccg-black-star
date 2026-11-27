import type { ChatChannel, ChatMessageView } from "@b5/protocol";

/** One seat as chat sees it. Only human seats can receive a private message. */
export type ChatPlayer = { seatId: string; displayName: string; human: boolean };

export type ParsedChat =
  | { ok: true; channel: ChatChannel; text: string }
  | { ok: false; error: string };

/** What to type to message this player privately. */
export function privatePrefix(displayName: string): string {
  return `/${displayName} `;
}

/**
 * Turn what the player typed into a chat message.
 * Plain text goes to the table. `/name message` goes privately to that player:
 * `name` is a full display name (spaces allowed) or an unambiguous start of one.
 */
export function parseChatInput(raw: string, players: readonly ChatPlayer[], you: string): ParsedChat {
  const input = raw.trim();
  if (!input) return { ok: false, error: "Type a message first." };
  if (!input.startsWith("/")) return { ok: true, channel: "all", text: input };

  const rest = input.slice(1), lower = rest.toLowerCase();
  const others = players.filter(player => player.seatId !== you && player.displayName.trim());
  const ends = (length: number) => length === rest.length || /\s/.test(rest[length]);

  // A full name wins, longest first, so "/Ann Lee hi" reaches "Ann Lee" rather than "Ann".
  const exact = others
    .filter(player => lower.startsWith(player.displayName.trim().toLowerCase()) && ends(player.displayName.trim().length))
    .sort((a, b) => b.displayName.trim().length - a.displayName.trim().length);
  let target: ChatPlayer | undefined, used = 0;
  if (exact.length) {
    const length = exact[0].displayName.trim().length;
    const same = exact.filter(player => player.displayName.trim().length === length);
    if (same.length > 1) return { ok: false, error: `More than one player is named ${same[0].displayName.trim()}.` };
    target = exact[0]; used = length;
  } else {
    const token = rest.split(/\s/, 1)[0];
    if (!token) return { ok: false, error: "Type a player's name after the slash, for example /name hello." };
    const matches = others.filter(player => player.displayName.trim().toLowerCase().startsWith(token.toLowerCase()));
    if (matches.length > 1) return { ok: false, error: `/${token} matches ${matches.map(player => player.displayName.trim()).join(" and ")}. Type more of the name.` };
    if (!matches.length) {
      const self = players.find(player => player.seatId === you)?.displayName.trim().toLowerCase();
      if (self && self.startsWith(token.toLowerCase())) return { ok: false, error: "You can't send a private message to yourself." };
      const names = others.filter(player => player.human).map(player => player.displayName.trim());
      return { ok: false, error: names.length ? `No player is named ${token}. You can message ${names.join(", ")}.` : `No player is named ${token}.` };
    }
    target = matches[0]; used = token.length;
  }
  if (!target.human) return { ok: false, error: `${target.displayName.trim()} is a computer player and can't receive messages.` };
  const text = rest.slice(used).trim();
  if (!text) return { ok: false, error: `Write a message after /${target.displayName.trim()}.` };
  return { ok: true, channel: { dm: target.seatId }, text };
}

/** One chat message as the panel shows it. */
export type ChatLine = {
  id: string;
  /** Text before the message body, for example "Ana" or "Bo to you, private". */
  label: string;
  text: string;
  /** Private messages are marked in words as well as color. */
  private: boolean;
  own: boolean;
  /** Present on a private message someone sent you: activating reply addresses this player. */
  reply?: { seatId: string; displayName: string };
};

export function chatLines(messages: readonly ChatMessageView[], players: readonly ChatPlayer[], you: string): ChatLine[] {
  const name = (seatId: string) => players.find(player => player.seatId === seatId)?.displayName.trim() || seatId;
  return messages.map(message => {
    const own = message.fromSeatId === you;
    if (message.channel === "all") return { id: message.messageId, label: own ? "You" : name(message.fromSeatId), text: message.text, private: false, own };
    const other = own ? message.channel.dm : message.fromSeatId;
    return {
      id: message.messageId, text: message.text, private: true, own,
      label: own ? `You to ${name(other)}, private` : `${name(other)} to you, private`,
      ...(own ? {} : { reply: { seatId: other, displayName: name(other) } }),
    };
  });
}
