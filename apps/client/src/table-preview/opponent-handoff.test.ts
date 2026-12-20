import { describe, expect, it } from "vitest";
import { handoffAside, handoffDirection } from "./opponent-handoff";

describe("opponent handoff", () => {
  const seats = ["you", "a", "b", "c", "d"];
  it("turns the short way round the table", () => {
    expect(handoffDirection(seats, "a", "b")).toBe(1);
    expect(handoffDirection(seats, "d", "a")).toBe(1); // wraps past you
    expect(handoffDirection(seats, "c", "a")).toBe(-1);
    expect(handoffDirection(seats, "b", "you")).toBe(-1);
  });
  it("goes forward for a tie or an unknown seat", () => {
    expect(handoffDirection(["you", "a", "b", "c"], "a", "c")).toBe(1);
    expect(handoffDirection(seats, "gone", "a")).toBe(1);
  });
  it("sets a card aside sideways and smaller, keeping its depth and turn", () => {
    const pose = { position: { x: 1, y: 0.2, z: -4 }, rotation: { x: 0, y: Math.PI, z: 0 } };
    expect(handoffAside(pose, -1)).toEqual({ position: { x: -6, y: 0.2, z: -4 }, rotation: pose.rotation, scale: 0.85 });
  });
});
