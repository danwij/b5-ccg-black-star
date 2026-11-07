import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_PLAYER_ID, BUILTIN_COMPUTER_PLAYERS, createComputerPlayer, validateComputerPlayer, type ComputerPlayerDefinition } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import type { ComputerPlayerSummary } from "@b5/protocol";

/** Only administrator-installed, validated artifacts are selectable. Client IDs are never paths. */
export class ComputerPlayerRegistry {
  private readonly players = new Map<string, { definition: ComputerPlayerDefinition; hash: string }>();
  constructor(directory = process.env.B5_COMPUTER_PLAYERS ?? resolve("data/computer-players")) {
    for (const player of BUILTIN_COMPUTER_PLAYERS) this.add(player);
    if (existsSync(directory)) for (const file of readdirSync(directory).filter(name => name.endsWith(".player.json")).sort()) this.add(JSON.parse(readFileSync(join(directory, file), "utf8")));
  }
  private add(value: ComputerPlayerDefinition) {
    const definition = validateComputerPlayer(value);
    if (this.players.has(definition.id)) throw new Error(`Duplicate computer player: ${definition.id}`);
    this.players.set(definition.id, { definition, hash: createHash("sha256").update(JSON.stringify(definition)).digest("hex") });
  }
  get(id: string, expectedHash?: string) {
    const player = this.players.get(id);
    if (!player) throw new Error("Choose an installed computer player version.");
    if (expectedHash && player.hash !== expectedHash) throw new Error("The saved computer player artifact has changed. Restore its original version to resume.");
    return structuredClone(player);
  }
  list(): ComputerPlayerSummary[] {
    return [...this.players.values()].sort((a,b) => Number(b.definition.id === DEFAULT_PLAYER_ID) - Number(a.definition.id === DEFAULT_PLAYER_ID)).map(({ definition: p, hash }) => ({ id: p.id, title: p.title, description: p.description, calibration: p.calibration, hash }));
  }
  create(id: string, definitions: Iterable<CardDefinition>, expectedHash?: string) { return createComputerPlayer(this.get(id, expectedHash).definition, definitions); }
}
