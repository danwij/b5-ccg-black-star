import { starterDeck } from "@b5/card-catalog";
import { afterAll, expect, it } from "vitest";
import { GameGateway } from "./gateway";
import { configureServerKernel } from "./kernel-backend";
import { MemoryMatchStore } from "./store";

const service = process.env.B5_RUST_ENGINE_SERVICE;
const children: Array<{ stop(): void }> = [];
afterAll(() => children.forEach(child => child.stop()));
/** A rust-process kernel whose engine-service child stops after the file's tests. */
function kernel() {
  const configured = configureServerKernel("rust-process", service);
  if (configured.authority) children.push(configured.authority);
  return configured;
}

async function table(gateway: GameGateway) {
  const host = gateway.openSession("Human");
  const guest = gateway.openSession("Narn");
  const created = await gateway.handle(host.token, { type: "createLobby", displayName: "Human", race: "Human" });
  const lobbyId = created.direct.find(message => message.type === "lobby")!.lobby.lobbyId;
  const joined = await gateway.handle(guest.token, { type: "joinLobby", lobbyId, displayName: "Narn", race: "Narn" });
  const matchId = joined.direct.find(message => message.type === "lobby")!.lobby.matchId!;
  for (const [session, race] of [[host, "Human"], [guest, "Narn"]] as const) {
    await gateway.handle(session.token, { type: "acknowledge", lobbyId });
    await gateway.handle(session.token, { type: "submitDeck", lobbyId, deck: starterDeck(race, 45) });
  }
  const prefer = async (autoDeclineOptional: boolean) => {
    const before = gateway.engineForSeat(host.token)!.state.version;
    const result = await gateway.handle(host.token, { type: "setPreference", matchId, autoDeclineOptional });
    expect(result.direct.filter(message => message.type === "error")).toEqual([]);
    expect(gateway.engineForSeat(host.token)!.state.version).toBe(before + 1);
  };
  return { host, guest, matchId, prefer };
}

it.skipIf(!service)("unloads an idle match with no connected human and reopens it on resume", async () => {
  const { authority } = kernel();
  const store = new MemoryMatchStore();
  const gateway = new GameGateway(store, undefined, undefined, undefined, authority);
  const match = await table(gateway);
  await match.prefer(true);
  const engine = gateway.engineForSeat(match.host.token)!;
  expect(authority!.isOpen(engine)).toBe(true);
  const later = Date.now() + 3_600_000;
  expect(await gateway.unloadIdle(token => token === match.guest.token, 60_000, later)).toEqual([]);
  expect(await gateway.unloadIdle(() => false, 60_000, later)).toEqual([]);
  expect(await gateway.unloadIdle(() => false, 60_000, later + 60_001)).toEqual([match.matchId]);
  expect(authority!.isOpen(engine)).toBe(false);
  expect(gateway.engineForSeat(match.host.token)).toBeNull();
  const saved = (await store.load(match.matchId))!.snapshot;

  expect(await gateway.resume(match.matchId)).toBe(true);
  gateway.ensureSession(match.host.token, "Human");
  await gateway.handle(match.host.token, { type: "requestSnapshot", matchId: match.matchId });
  expect(gateway.engineForSeat(match.host.token)!.snapshot()).toEqual(saved);
  await match.prefer(false);
});

it.skipIf(!service)("poisons only the match that panics and reloads it from its last save", async () => {
  process.env.B5_RUST_ALLOW_TEST_PANIC = "1";
  const { authority } = kernel();
  const store = new MemoryMatchStore();
  const gateway = new GameGateway(store, undefined, undefined, undefined, authority);
  const broken = await table(gateway), other = await table(gateway);
  await broken.prefer(true);
  await other.prefer(true);
  const engine = gateway.engineForSeat(broken.host.token)!;
  const saved = engine.snapshot();
  await authority!.injectPanic(engine);
  // The panic poisons and closes that match only; the table keeps its last saved state.
  expect(authority!.isOpen(engine)).toBe(false);
  expect(engine.snapshot()).toEqual(saved);
  // The other match keeps its handle and state.
  await other.prefer(false);
  // The next command reopens the poisoned match from that state.
  await broken.prefer(false);
  expect(authority!.isOpen(engine)).toBe(true);
});

// The first card play is still behind an engine guard (restoreRaceStatPlans), so this stops before it.
it.skipIf(!service)("opens the tutorial on rust-process, reads the introduction and resumes it", async () => {
  const { authority } = kernel();
  const store = new MemoryMatchStore();
  let gateway = new GameGateway(store, undefined, undefined, undefined, authority);
  const { token } = gateway.openSession("Learner");
  const created = await gateway.handle(token, { type: "createTutorial", displayName: "Learner" });
  expect(created.direct.filter(message => message.type === "error")).toEqual([]);
  let engine = gateway.engineForSeat(token)!;
  const matchId = engine.state.matchId;
  while (engine.state.tutorial!.stage === "intro") {
    const read = await gateway.handle(token, { type: "advanceTutorial", matchId, revision: engine.state.tutorial!.revision });
    expect(read.direct.filter(message => message.type === "error")).toEqual([]);
  }
  const saved = engine.snapshot();
  gateway = new GameGateway(store, undefined, undefined, undefined, authority);
  expect(await gateway.resume(matchId)).toBe(true);
  engine = gateway.engineForSeat(token)!;
  expect(engine.state.tutorial).toEqual(saved.tutorial);
});

// A deck pair whose opening stays clear of the engine guards the lanes still own.
it.skipIf(!service)("opens a practice table against the computer on rust-process and resumes it", async () => {
  const { authority } = kernel();
  const store = new MemoryMatchStore();
  let gateway = new GameGateway(store, undefined, undefined, undefined, authority);
  const { token } = gateway.openSession("Player");
  const made = await gateway.handle(token, { type: "createPractice", displayName: "Player", playerDeckId: "minbari-fleets", computerDeckId: "narn-war" });
  expect(made.direct.filter(message => message.type === "error")).toEqual([]);
  let engine = gateway.engineForSeat(token)!;
  // shortcut: practice setup applies synchronously, which rust-process runs in TypeScript, so the
  // match opens in Rust on its first live command. Expect true once setup runs in the service.
  expect(authority!.isOpen(engine)).toBe(false);
  const saved = (await store.load(engine.state.matchId))!.snapshot;
  const matchId = engine.state.matchId;
  gateway = new GameGateway(store, undefined, undefined, undefined, authority);
  expect(await gateway.resume(matchId)).toBe(true);
  engine = gateway.engineForSeat(token)!;
  expect(engine.snapshot()).toEqual(saved);
});
