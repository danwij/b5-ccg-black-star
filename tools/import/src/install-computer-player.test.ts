import { expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLAYER_FEATURES, PLAYER_FEATURE_SCHEMA, type ComputerPlayerDefinition } from "@b5/engine-kernel";
import { installComputerPlayer, verifyPlayerParity } from "./install-computer-player";
import { ComputerPlayerRegistry } from "../../../apps/server/src/computer-players";

it("installs distinct versions, loads them for play, and refuses overwrites or mismatched exports", () => {
  const dir = mkdtempSync(join(process.cwd(), ".b5-player-registry-test-")), installed = join(dir, "installed");
  try {
    const value: ComputerPlayerDefinition = { schema: "b5.computer-player.v1", id: "tree-v1", title: "Tree v1", description: "Experimental", policy: "learned-action-v1", calibration: "experimental",
      model: { schema: "b5.action-model.v1", featureSchema: PLAYER_FEATURE_SCHEMA, features: [...PLAYER_FEATURES], algorithm: "decision-tree", bias: 0, transform: "identity", trees: [{ value: .5 }] } };
    const path = join(dir, "tree-v1.json"), parity = join(dir, "tree-v1.parity.json");
    writeFileSync(path, JSON.stringify(value)); writeFileSync(parity, JSON.stringify([{ features: PLAYER_FEATURES.map(() => 0), prediction: .5 }]));
    expect(verifyPlayerParity(path).id).toBe("tree-v1");
    const first = installComputerPlayer(path, installed), saved = readFileSync(first, "utf8");
    expect(() => installComputerPlayer(path, installed)).toThrow("already installed");
    value.id = "tree-v2"; value.title = "Tree v2"; writeFileSync(path, JSON.stringify(value)); installComputerPlayer(path, installed);
    const registry = new ComputerPlayerRegistry(installed);
    expect(registry.list().map(p => p.id)).toEqual(expect.arrayContaining(["heuristic-0.65.0", "relaxed-0.65.0", "tree-v1", "tree-v2"]));
    expect(registry.create("tree-v1", []).agentType).toBe("learned-action");
    writeFileSync(parity, JSON.stringify([{ features: PLAYER_FEATURES.map(() => 0), prediction: .9 }]));
    expect(() => verifyPlayerParity(path)).toThrow("differs"); expect(readFileSync(first, "utf8")).toBe(saved);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
