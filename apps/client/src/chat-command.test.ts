import { describe, expect, it } from "vitest";
import type { ChatMessageView } from "@b5/protocol";
import { chatLines, parseChatInput, privatePrefix, type ChatPlayer } from "./chat-command";

const players: ChatPlayer[] = [
  { seatId: "seat-1", displayName: "Dana", human: true },
  { seatId: "seat-2", displayName: "Ann", human: true },
  { seatId: "seat-3", displayName: "Ann Lee", human: true },
  { seatId: "seat-4", displayName: "Bo", human: true },
  { seatId: "seat-5", displayName: "Computer · Narn · Babylon 5", human: false },
];

describe("chat input", () => {
  it("sends plain text to the whole table, trimmed", () => {
    expect(parseChatInput("  hello all  ", players, "seat-1")).toEqual({ ok: true, channel: "all", text: "hello all" });
    // A slash later in the text is ordinary text.
    expect(parseChatInput("vote 2/3 with me", players, "seat-1")).toEqual({ ok: true, channel: "all", text: "vote 2/3 with me" });
  });

  it("sends /name text privately to that player only", () => {
    expect(parseChatInput("/Bo support my vote?", players, "seat-1")).toEqual({ ok: true, channel: { dm: "seat-4" }, text: "support my vote?" });
    expect(parseChatInput("/bo   hi", players, "seat-1")).toEqual({ ok: true, channel: { dm: "seat-4" }, text: "hi" });
  });

  it("prefers the longest full name, so a name with spaces is reachable", () => {
    expect(parseChatInput("/Ann Lee meet me", players, "seat-1")).toEqual({ ok: true, channel: { dm: "seat-3" }, text: "meet me" });
    expect(parseChatInput("/Ann meet me", players, "seat-1")).toEqual({ ok: true, channel: { dm: "seat-2" }, text: "meet me" });
    // "Ann Leeds" is not the player "Ann Lee": the full name must end at a space.
    expect(parseChatInput("/Ann Leeds castle", players, "seat-1")).toEqual({ ok: true, channel: { dm: "seat-2" }, text: "Leeds castle" });
  });

  it("accepts an unambiguous start of a name and refuses an ambiguous one", () => {
    expect(parseChatInput("/B hi", players, "seat-1")).toEqual({ ok: true, channel: { dm: "seat-4" }, text: "hi" });
    const ambiguous = parseChatInput("/An hi", players, "seat-1");
    expect(ambiguous).toEqual({ ok: false, error: "/An matches Ann and Ann Lee. Type more of the name." });
  });

  it("explains every message it cannot send instead of sending it to the table", () => {
    expect(parseChatInput("   ", players, "seat-1")).toEqual({ ok: false, error: "Type a message first." });
    expect(parseChatInput("/Zed hi", players, "seat-1")).toEqual({ ok: false, error: "No player is named Zed. You can message Ann, Ann Lee, Bo." });
    expect(parseChatInput("/Bo", players, "seat-1")).toEqual({ ok: false, error: "Write a message after /Bo." });
    expect(parseChatInput("/Bo   ", players, "seat-1")).toEqual({ ok: false, error: "Write a message after /Bo." });
    expect(parseChatInput("/ hi", players, "seat-1")).toMatchObject({ ok: false });
    expect(parseChatInput("/Dana note to self", players, "seat-1")).toEqual({ ok: false, error: "You can't send a private message to yourself." });
    expect(parseChatInput("/Computer hello", players, "seat-1")).toEqual({ ok: false, error: "Computer · Narn · Babylon 5 is a computer player and can't receive messages." });
  });

  it("refuses two players with the same full name rather than guessing", () => {
    const twins: ChatPlayer[] = [...players, { seatId: "seat-6", displayName: "bo", human: true }];
    expect(parseChatInput("/Bo hi", twins, "seat-1")).toEqual({ ok: false, error: "More than one player is named Bo." });
  });

  it("round-trips the reply prefix, including names with spaces", () => {
    expect(parseChatInput(`${privatePrefix("Ann Lee")}agreed`, players, "seat-1")).toEqual({ ok: true, channel: { dm: "seat-3" }, text: "agreed" });
  });
});

describe("chat lines", () => {
  const message = (id: string, from: string, channel: ChatMessageView["channel"], text: string): ChatMessageView =>
    ({ messageId: id, matchId: "m", fromSeatId: from, channel, text, sentAt: 1 });

  it("marks private messages in words and offers reply only on ones received", () => {
    const lines = chatLines([
      message("a", "seat-4", "all", "hello"),
      message("b", "seat-1", "all", "hi"),
      message("c", "seat-4", { dm: "seat-1" }, "psst"),
      message("d", "seat-1", { dm: "seat-4" }, "yes?"),
    ], players, "seat-1");
    expect(lines).toEqual([
      { id: "a", label: "Bo", text: "hello", private: false, own: false },
      { id: "b", label: "You", text: "hi", private: false, own: true },
      { id: "c", label: "Bo to you, private", text: "psst", private: true, own: false, reply: { seatId: "seat-4", displayName: "Bo" } },
      { id: "d", label: "You to Bo, private", text: "yes?", private: true, own: true },
    ]);
  });
});
