import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeckDraft, DeckRecipe, LobbyView, ServerMessage } from "@b5/protocol";
import type { DeckList } from "@b5/rules-api";
import { httpPermission } from "./access-control";
import { serveDeckAdmin } from "./deck-api";
import { SqliteDeckLibrary, validateDeckRecipe } from "./deck-library";
import { GameGateway } from "./gateway";
import { bundledDecks, loadDeck, practiceDeckSummaries, savedOpening } from "./practice-decks";
import { MemoryMatchStore } from "./store";

const paths: string[] = [];
const libraries: SqliteDeckLibrary[] = [];
function open(path = ":memory:") {
  const library = new SqliteDeckLibrary(path);
  libraries.push(library);
  return library;
}
afterEach(() => {
  for (const library of libraries.splice(0)) library.close();
  for (const path of paths.splice(0)) rmSync(path, { recursive: true });
});

function recipe(id = "human-diplomacy"): DeckRecipe {
  const { id: _, ...recipe } = bundledDecks.get(id)!;
  return { ...structuredClone(recipe), title: `Custom ${recipe.race}` };
}
function activeId(draft: DeckDraft) { return `${draft.id}-v${draft.revision}`; }
function lobby(messages: ServerMessage[]): LobbyView {
  const message = messages.find(message => message.type === "lobby");
  if (!message) throw new Error(JSON.stringify(messages));
  return message.lobby;
}
function errors(messages: ServerMessage[]) {
  return messages.filter(message => message.type === "error" || message.type === "commandResult" && !message.ok);
}
const quantities = (deck?: DeckList) => deck && Object.fromEntries(deck.cards.map(card => [card.definitionId, card.count]));

describe("published deck library", () => {
  it("saves incomplete drafts, supports multiple decks per faction, and retains immutable versions on disk", () => {
    const directory = mkdtempSync(join(tmpdir(), "b5-deck-library-"));
    paths.push(directory);
    const path = join(directory, "decks.sqlite");
    let library = new SqliteDeckLibrary(path);
    try {
      const initial = { ...recipe(), cards: [], opening: [null, null, null], ambassador: undefined };
      const draft = library.save(initial, "admin");
      const second = library.save({ ...recipe(), title: "Second Human deck" }, "admin");
      expect(library.list()).toHaveLength(bundledDecks.list().length);
      expect(() => library.publish(draft.id, draft.version, "admin")).toThrow("readiness");
      library.close();
      library = new SqliteDeckLibrary(path);
      expect(library.draft(draft.id).recipe).toEqual(initial);
      expect(library.draft(second.id).recipe.race).toBe("Human");
      const changed = library.save(recipe(), "admin", draft.id, draft.version);
      expect(() => library.save(recipe(), "other admin", draft.id, draft.version)).toThrow("changed");
      const published = library.publish(changed.id, changed.version, "admin");
      expect(library.publish(changed.id, changed.version, "admin")).toEqual(published);
      const newer = library.save({ ...recipe(), title: "Updated Human deck" }, "admin", draft.id, changed.version);
      expect(library.get(activeId(published))?.title).toBe("Custom Human");
      const publishedAgain = library.publish(newer.id, newer.version, "admin");
      expect(library.get(activeId(published))).toBeUndefined();
      expect(library.get(activeId(published), true)?.title).toBe("Custom Human");
      expect(library.get(activeId(publishedAgain))?.title).toBe("Updated Human deck");
      library.archive(newer.id, newer.version, "admin");
      expect(library.get(activeId(publishedAgain))).toBeUndefined();
      expect(library.get(activeId(publishedAgain), true)?.title).toBe("Updated Human deck");
    } finally { library.close(); }
  });

  it("validates the actual opening and original constructed quantities", () => {
    const human = recipe();
    expect(validateDeckRecipe(human)).toEqual([]);
    const opening = new Set([human.ambassador, ...human.opening]);
    const reduced = structuredClone(human), removable = reduced.cards.filter(card => !opening.has(card.printingId));
    let total = 60;
    for (const card of removable) {
      const remove = Math.min(card.count, total - 45);
      card.count -= remove; total -= remove;
      if (total === 45) break;
    }
    reduced.cards = reduced.cards.filter(card => card.count > 0);
    expect(validateDeckRecipe(reduced)).toEqual([]);
    const index = reduced.cards.findIndex(card => !opening.has(card.printingId));
    if (--reduced.cards[index]!.count === 0) reduced.cards.splice(index, 1);
    expect(validateDeckRecipe(reduced)).toContainEqual(expect.objectContaining({ field: "cards", message: expect.stringContaining("44 cards") }));
    expect(validateDeckRecipe({ ...human, opening: [human.opening[0]!, null, null] })).toContainEqual(expect.objectContaining({ field: "opening" }));
    expect(validateDeckRecipe(recipe("non-aligned-coalition"))).toEqual([]);
  });

  it("serves admin writes with fresh authorization and keeps drafts out of player summaries", async () => {
    const library = open();
    const human = recipe(), printings = new Set(human.cards.map(card => card.printingId));
    const changes = vi.fn();
    let role: "admin" | "user" = "user";
    const server = createServer((req, res) => {
      const path = new URL(req.url!, "http://localhost").pathname;
      void serveDeckAdmin(req, res, path, library, printings, () =>
        ({ role, id: "editor", username: "editor", gameToken: "", disabled: false }), changes);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Missing test server address");
      const post = (path: string, body: object) => fetch(`http://127.0.0.1:${addr.port}/admin/decks${path}`,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      expect(httpPermission("/admin/decks", "GET")).toBe("admin");
      expect(httpPermission("/admin/decks/custom-id/publish", "POST")).toBe("admin");
      expect((await post("", { recipe: human })).status).toBe(403);
      role = "admin";
      expect((await post("", { recipe: { ...human, cards: [{ printingId: -1, count: 1 }] } })).status).toBe(400);
      const created = await post("", { recipe: human });
      expect(created.status).toBe(201);
      const draft = await created.json() as DeckDraft;
      expect(practiceDeckSummaries(library).some(deck => deck.title === human.title)).toBe(false);
      const publication = await post(`/${draft.id}/publish`, { version: draft.version });
      expect(publication.status).toBe(200);
      expect(practiceDeckSummaries(library).find(deck => deck.id === `${draft.id}-v1`)?.title).toBe(human.title);
      expect(changes).toHaveBeenCalledOnce();
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });

  it("plays both practice seats and resumes a private table with the selected revision after archive", async () => {
    const library = open(), matches = new MemoryMatchStore();
    const game = () => new GameGateway(matches, undefined, undefined, undefined, undefined, library);
    const guest = game();
    const modified = recipe();
    // Swap a non-opening printing so a fallback to the bundled Human list fails this test.
    modified.cards = modified.cards.filter(card => card.printingId !== 319);
    modified.cards.find(card => card.printingId === 365)!.count++;
    const custom = library.save(modified, "admin");
    const id = activeId(library.publish(custom.id, custom.version, "admin"));
    for (const human of [true, false]) {
      const user = guest.openSession("Practice player");
      const result = await guest.handle(user.token, {
        type: "createPractice", displayName: "Practice player", playerDeckId: human ? id : "narn-war", computerDeckId: human ? "narn-war" : id,
      });
      expect(errors(result.direct)).toEqual([]);
      const seatId = human ? "seat-1" : "seat-2";
      const engine = guest.engineForSeat(user.token)!;
      expect(engine.state.status).toBe("playing");
      expect(quantities(engine.state.submittedDeckLists?.[seatId])).toEqual(quantities(loadDeck(id, ["Narn"], library).deck));
      expect(quantities(engine.state.submittedDeckLists?.[seatId])).toMatchObject({ "owner:365": 2 });
      expect(quantities(engine.state.submittedDeckLists?.[seatId])).not.toHaveProperty("owner:319");
    }

    const gateway = game(), host = gateway.openSession("Host"), visitor = gateway.openSession("Visitor");
    const room = lobby((await gateway.handle(host.token, { type: "createLobby", displayName: "Host", race: "Human",
      humanDeckId: id, privateRoom: true, capacity: 3 })).direct);
    expect(errors((await gateway.handle(visitor.token, { type: "joinLobby", lobbyId: room.lobbyId, displayName: "Visitor",
      race: "Narn", humanDeckId: "narn-war" })).direct)).toEqual([]);
    const minbari = library.save(recipe("minbari-fleets"), "admin");
    const botId = activeId(library.publish(minbari.id, minbari.version, "admin"));
    expect(errors((await gateway.handle(host.token, { type: "configureLobby", lobbyId: room.lobbyId, addComputerDeckId: botId })).direct)).toEqual([]);
    const updated = library.save({ ...recipe(), title: "Next revision" }, "admin", custom.id, custom.version);
    library.publish(updated.id, updated.version, "admin");
    library.archive(updated.id, updated.version, "admin");
    const result = await gateway.handle(host.token, { type: "startMatch", lobbyId: room.lobbyId });
    expect(errors(result.direct)).toEqual([]);
    const matchId = gateway.engineForSeat(host.token)!.state.matchId;
    expect((await matches.load(matchId))?.seats?.[0]).toMatchObject({ deckSelectionId: id, deckName: "Custom Human" });
    const restarted = game();
    expect(await restarted.resume(matchId)).toBe(true);
    const engine = restarted.engineForSeat(host.token)!;
    for (const [user, seatId, deckId] of [[host, "seat-1", id], [visitor, "seat-2", "narn-war"]] as const) {
      for (const type of ["acknowledge", "submitDeck"] as const)
        expect(errors((await restarted.handle(user.token, { type, lobbyId: room.lobbyId })).direct)).toEqual([]);
      const deck = loadDeck(deckId, [], library, true);
      expect(quantities(engine.state.submittedDeckLists?.[seatId])).toEqual(quantities(deck.deck));
      const opening = savedOpening(engine, seatId, deck);
      expect(errors((await restarted.handle(user.token, { type: "selectOpening", lobbyId: room.lobbyId, ...opening })).direct)).toEqual([]);
    }
    expect(engine.state.status).toBe("playing");
    expect(quantities(engine.state.submittedDeckLists?.["seat-3"])).toEqual(quantities(loadDeck(botId, [], library).deck));
    const stale = gateway.openSession("Stale player");
    expect(errors((await gateway.handle(stale.token, { type: "createPractice", displayName: "Stale player",
      playerDeckId: id, computerDeckId: "narn-war" })).direct)).toHaveLength(1);
  });
});
