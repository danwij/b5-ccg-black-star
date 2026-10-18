import { describe, expect, it } from "vitest";
import { ChatRoom, parseIceServers, visibleToSeat } from "./chat-room";

describe("ChatRoom", () => {
  it("keeps a ring buffer and filters DM visibility", () => {
    const room = new ChatRoom();
    const all = room.push("m1", "seat-1", "all", "hello", "a");
    const dm = room.push("m1", "seat-1", { dm: "seat-2" }, "psst", "b");
    if ("error" in all || "error" in dm) throw new Error("push failed");
    expect(visibleToSeat(all, "seat-2")).toBe(true);
    expect(visibleToSeat(dm, "seat-2")).toBe(true);
    expect(visibleToSeat(dm, "seat-3")).toBe(false);
    expect(room.historyFor("seat-3")).toHaveLength(1);
    expect(room.historyFor("seat-2")).toHaveLength(2);
  });

  it("rejects empty and oversized text", () => {
    const room = new ChatRoom();
    expect(room.push("m1", "seat-1", "all", "   ", "a")).toMatchObject({ error: expect.any(String) });
    expect(room.push("m1", "seat-1", "all", "x".repeat(281), "b")).toMatchObject({ error: expect.any(String) });
  });
});

describe("parseIceServers", () => {
  it("defaults to google stun and accepts JSON env", () => {
    expect(parseIceServers(undefined)[0]?.urls).toContain("stun:");
    expect(parseIceServers('[{"urls":"stun:example"}]')).toEqual([{ urls: "stun:example" }]);
  });
});
