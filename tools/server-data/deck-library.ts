import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { catalogMap, isOrdinaryRace, normalizeDesignations, ORDINARY_RACES, PHASE3_DESIGNATIONS } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import { getBehavior } from "@b5/card-behaviors";
import type { DeckDraft, DeckIssue, DeckRecipe } from "@b5/protocol";
import { DEFAULT_SELECTION, PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { bundledDecks, loadDeck, practicePrinting, savedOpening, type DeckSource, type PublishedDeck } from "./practice-decks";

export class DeckRequestError extends Error {
  constructor(readonly status: number, message: string, readonly issues?: DeckIssue[]) {
    super(message);
  }
}

const catalog = catalogMap();
export function deckCardOptions(knownPrintings: ReadonlySet<number>) {
  const cards: Array<{ printingId: number; race?: string; slots?: number; openingForbidden?: boolean; typeExempt?: boolean }> = [];
  for (const printingId of knownPrintings) {
    try {
      const definition = catalog.get(practicePrinting(printingId))!;
      const behavior = getBehavior(definition.behaviorRefsByRuleset["published-original-v1"]);
      cards.push({ printingId, ...(definition.startingAmbassador && {
        race: definition.printedRace ?? undefined, slots: 3 + (behavior?.character?.openingExtraCards ?? 0),
      }), openingForbidden: behavior?.event?.forbidOpening || behavior?.character?.characterPolicy === "sprach" || undefined,
      typeExempt: behavior?.contingency?.openingTypeExempt || undefined });
    } catch { /* Unsupported printings remain visible through the catalog. */ }
  }
  return { cards, races: ORDINARY_RACES, modules: PRODUCT_REGISTRY.filter(pkg => pkg.kind === "module" &&
    (PHASE3_SELECTION as readonly string[]).includes(pkg.id)).map(({ id, title }) => ({ id, title })) };
}
const invalid = (message: string): never => { throw new DeckRequestError(400, message); };
const conflict = (): never => { throw new DeckRequestError(409, "The saved draft changed. Reload it or save your edits as a new deck."); };
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Expected a deck object.");
  return value as Record<string, unknown>;
}
function string(value: unknown, limit: number): string {
  if (typeof value !== "string" || value.length > limit) return invalid("One of the text fields is invalid or too long.");
  return value;
}

export function readDeckRecipe(input: unknown, knownPrintings: ReadonlySet<number>, existing?: DeckRecipe): DeckRecipe {
  const value = object(input);
  const retained = new Set(existing?.cards.map(card => card.printingId));
  if (existing?.ambassador) retained.add(existing.ambassador);
  if (existing?.secondaryAmbassador) retained.add(existing.secondaryAmbassador);
  for (const id of existing?.opening ?? []) if (id) retained.add(id);
  for (const rule of existing?.contextualCards ?? []) { retained.add(rule.printingId); retained.add(rule.fallbackPrintingId); }
  function printing(id: unknown): number {
    if (typeof id !== "number" || !Number.isSafeInteger(id) || !knownPrintings.has(id) && !retained.has(id))
      return invalid("The recipe references an unknown printing.");
    return id;
  }
  const list = (items: unknown, max: number): unknown[] => {
    if (!Array.isArray(items) || items.length > max) return invalid("A recipe list is invalid or too long.");
    return items;
  };
  const cards = list(value.cards, knownPrintings.size + retained.size).map(entry => {
    const { printingId, count } = object(entry);
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1 || count > 10_000)
      return invalid("Enter a positive whole-number quantity.");
    return { printingId: printing(printingId), count };
  });
  if (new Set(cards.map(card => card.printingId)).size !== cards.length) return invalid("Combine quantities for the same printing.");
  const contextualCards = value.contextualCards === undefined ? undefined : list(value.contextualCards, 32).map(entry => {
    const rule = object(entry);
    const printingId = printing(rule.printingId), fallbackPrintingId = printing(rule.fallbackPrintingId);
    if (typeof rule.opponentRace !== "string" || !isOrdinaryRace(rule.opponentRace)) return invalid("Choose a valid opponent race.");
    const name = (id: number, label: unknown) => catalog.get(`owner:${id}`)?.name ?? string(label, 160);
    return { printingId, fallbackPrintingId, opponentRace: rule.opponentRace,
      name: name(printingId, rule.name), fallbackName: name(fallbackPrintingId, rule.fallbackName) };
  });
  if (contextualCards && new Set(contextualCards.map(rule => rule.printingId)).size !== contextualCards.length)
    return invalid("Use one substitution per printing.");
  return {
    title: string(value.title, 160).trim(), description: string(value.description, 4000), race: string(value.race, 40),
    ruleset: string(value.ruleset, 70), format: string(value.format, 70),
    designations: list(value.designations, 3).map(id => string(id, 50)),
    requiredPackages: list(value.requiredPackages, 8).map(id => string(id, 70)),
    cards, opening: list(value.opening, 8).map(id => id === null ? null : printing(id)),
    ambassador: value.ambassador == null ? undefined : printing(value.ambassador),
    secondaryAmbassador: value.secondaryAmbassador == null ? undefined : printing(value.secondaryAmbassador),
    contextualCards,
  };
}

export function validateDeckRecipe(recipe: DeckRecipe): DeckIssue[] {
  const issues: DeckIssue[] = [];
  if (!recipe.title.trim()) issues.push({ field: "title", message: "Enter the deck title." });
  if (!isOrdinaryRace(recipe.race)) issues.push({ field: "race", message: "Choose a starting race." });
  if (recipe.ruleset !== DEFAULT_SELECTION[0] || recipe.format !== DEFAULT_SELECTION[1] ||
      recipe.requiredPackages.some(id => !(PHASE3_SELECTION as readonly string[]).includes(id)) ||
      recipe.designations.some(id => !(PHASE3_DESIGNATIONS as readonly string[]).includes(id))) {
    issues.push({ field: "packages", message: "Choose supported original constructed packages and designations." });
  }
  if (recipe.designations.includes("psi-corps") && recipe.race !== "Human" ||
      recipe.designations.includes("home-faction") && !["Human", "Narn", "Centauri", "Minbari"].includes(recipe.race) ||
      recipe.designations.length > 1 ||
      recipe.designations.includes("drakh")) {
    issues.push({ field: "race", message: "Choose a supported starting designation for this race. Drakh conversion uses the module with the original starting designation." });
  }
  const total = recipe.cards.reduce((sum, card) => sum + card.count, 0);
  if (total < 45) issues.push({ field: "cards", message: `${total} cards. Original constructed requires at least 45, including your opening.` });
  const identities = new Map<string, { count: number; printingId: number }>();
  for (const card of recipe.cards) {
    try {
      const definition = catalog.get(practicePrinting(card.printingId))!;
      const entry = identities.get(definition.identityKey) ?? { count: 0, printingId: card.printingId };
      entry.count += card.count;
      identities.set(definition.identityKey, entry);
    } catch (error) {
      issues.push({ field: "cards", printingId: card.printingId, message: (error as Error).message });
    }
  }
  for (const { count, printingId } of identities.values()) {
    if (count > 3) issues.push({ field: "cards", printingId, message: "A deck can include at most three copies of a card identity across all printings." });
  }
  const openingCounts = new Map<number, number>();
  for (const id of [recipe.ambassador, recipe.secondaryAmbassador, ...recipe.opening]) {
    if (id) openingCounts.set(id, (openingCounts.get(id) ?? 0) + 1);
  }
  for (const [printingId, count] of openingCounts) {
    if ((recipe.cards.find(card => card.printingId === printingId)?.count ?? 0) < count)
      issues.push({ field: "opening", printingId, message: "Add the assigned opening copy to the deck or choose a replacement." });
  }
  if (!recipe.ambassador || recipe.opening.includes(null) || recipe.race === "Non-Aligned" && !recipe.secondaryAmbassador ||
      recipe.race !== "Non-Aligned" && recipe.secondaryAmbassador) {
    issues.push({ field: "opening", message: "Complete the ambassador and opening slots for this faction." });
  }
  for (const rule of recipe.contextualCards ?? []) {
    if (!recipe.cards.some(card => card.printingId === rule.printingId))
      issues.push({ field: "cards", printingId: rule.printingId, message: "Restore the card referenced by this substitution or remove the substitution." });
  }
  if (issues.length) return issues;
  const deck: PublishedDeck = { ...recipe, id: "preview", ambassador: recipe.ambassador!, opening: recipe.opening as number[] };
  const source: DeckSource = { get: () => deck, list: () => [deck] };
  let field: DeckIssue["field"] = "packages";
  try {
    const packages = [...new Set([...DEFAULT_SELECTION, ...recipe.requiredPackages])];
    const manifest = resolvePackages(packages, PRODUCT_REGISTRY, { cardSemanticsHash: "curated-practice-v1" });
    const designations = normalizeDesignations(recipe.designations, packages);
    const contextualRaces = ORDINARY_RACES.filter(race => recipe.contextualCards?.some(rule => rule.opponentRace === race));
    const opponentSets = contextualRaces.reduce<string[][]>((sets, race) => [...sets, ...sets.map(set => [...set, race])], [[]]);
    for (const opponents of opponentSets) {
      field = "cards";
      const selected = loadDeck(deck.id, opponents, source);
      const engine = new Engine("deck-validation", manifest,
        [{ seatId: "seat-1", factionId: "deck-validation", race: recipe.race, designations, displayName: recipe.title }], 11, { catalog });
      function apply(kind: string, args = {}) {
        const result = engine.apply("seat-1", { matchId: engine.state.matchId, commandId: kind, expectedVersion: engine.state.version, kind, args });
        if (!result.ok) throw new Error(result.error?.message ?? "This setup cannot be played.");
      }
      apply("acknowledge");
      apply("submitDeck", { deck: selected.deck });
      field = "opening";
      if (opponents.length || recipe.contextualCards?.length) {
        for (const [printingId, count] of openingCounts) {
          if ((selected.saved.cards.find(card => card.printingId === printingId)?.count ?? 0) < count)
            throw new Error("A matchup substitution removes an assigned opening printing.");
        }
      }
      apply("selectOpening", savedOpening(engine, "seat-1", selected));
      if (!engine.state.openingsSelected["seat-1"])
        throw new Error("This opening requires a setup choice the saved deck cannot complete.");
    }
  } catch (error) {
    issues.push({ field, message: (error as Error).message });
  }
  return issues;
}

type DraftRow = { id: string; recipe: string; version: number; published_version: number | null; revision: number | null; archived: number; updated_at: string };
const draftFrom = (row: DraftRow): DeckDraft => ({
  id: row.id, recipe: JSON.parse(row.recipe), version: row.version, publishedVersion: row.published_version ?? undefined,
  revision: row.revision ?? undefined, archived: Boolean(row.archived), updatedAt: row.updated_at,
});

export class SqliteDeckLibrary implements DeckSource {
  private readonly db: DatabaseSync;
  private readonly availability = new Map<string, string | null>();

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    const version = Number(this.db.prepare("PRAGMA user_version").get()?.user_version);
    if (version > 1) throw new Error("This deck database requires a newer server.");
    if (version === 0) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS deck_drafts (
        id TEXT PRIMARY KEY, recipe TEXT NOT NULL, version INTEGER NOT NULL,
        revision INTEGER, published_version INTEGER, archived INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS deck_revisions (
        selection_id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES deck_drafts(id),
        revision INTEGER NOT NULL, draft_version INTEGER NOT NULL, recipe TEXT NOT NULL,
        published_by TEXT NOT NULL, published_at TEXT NOT NULL, UNIQUE(deck_id, revision), UNIQUE(deck_id, draft_version)
      ) STRICT;
      PRAGMA user_version = 1;
      COMMIT;
    `);
  }

  close() { this.db.close(); }

  drafts(): DeckDraft[] {
    const bundled = bundledDecks.list().map(({ id, ...recipe }) => ({ id, recipe, version: 0, bundled: true }));
    const custom = this.db.prepare("SELECT * FROM deck_drafts ORDER BY created_at, id").all() as DraftRow[];
    return [...bundled, ...custom.map(draftFrom)];
  }

  draft(id: string): DeckDraft {
    const row = this.db.prepare("SELECT * FROM deck_drafts WHERE id = ?").get(id) as DraftRow | undefined;
    if (!row) throw new DeckRequestError(404, "The custom draft was not found.");
    return draftFrom(row);
  }

  save(recipe: DeckRecipe, editor: string, id?: string, expected?: number): DeckDraft {
    const now = new Date().toISOString();
    if (!id) {
      id = `custom-${randomUUID()}`;
      this.db.prepare(`INSERT INTO deck_drafts (id, recipe, version, created_by, created_at, updated_by, updated_at)
        VALUES (?, ?, 1, ?, ?, ?, ?)`).run(id, JSON.stringify(recipe), editor, now, editor, now);
    } else if (!this.db.prepare(`UPDATE deck_drafts SET recipe = ?, version = version + 1, updated_by = ?, updated_at = ?
      WHERE id = ? AND version = ? AND archived = 0`).run(JSON.stringify(recipe), editor, now, id, expected ?? -1).changes) {
      conflict();
    }
    return this.draft(id);
  }

  publish(id: string, expected: number, editor: string): DeckDraft {
    const draft = this.draft(id);
    if (draft.archived) return conflict();
    if (draft.publishedVersion === expected) return draft;
    if (draft.version !== expected) return conflict();
    const issues = validateDeckRecipe(draft.recipe);
    if (issues.length) throw new DeckRequestError(422, "Fix the readiness issues before publishing.", issues);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const latest = this.draft(id);
      if (latest.archived || latest.version !== expected) return conflict();
      if (latest.publishedVersion !== expected) {
        const revision = (latest.revision ?? 0) + 1;
        this.db.prepare("INSERT INTO deck_revisions VALUES (?, ?, ?, ?, ?, ?, ?)").run(
          `${id}-v${revision}`, id, revision, expected, JSON.stringify(draft.recipe), editor, new Date().toISOString());
        this.db.prepare("UPDATE deck_drafts SET revision = ?, published_version = ? WHERE id = ?").run(revision, expected, id);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.draft(id);
  }

  archive(id: string, expected: number, editor: string): DeckDraft {
    if (!this.db.prepare(`UPDATE deck_drafts SET archived = 1, updated_by = ?, updated_at = ?
      WHERE id = ? AND version = ?`).run(editor, new Date().toISOString(), id, expected).changes) return conflict();
    return this.draft(id);
  }

  get(id: string, pinned = false): PublishedDeck | undefined {
    const bundled = bundledDecks.get(id);
    if (bundled) return bundled;
    const row = this.db.prepare(`SELECT r.recipe FROM deck_revisions r JOIN deck_drafts d ON d.id = r.deck_id
      WHERE r.selection_id = ? AND (? OR (d.archived = 0 AND d.revision = r.revision))`).get(id, Number(pinned));
    if (!row) return undefined;
    const deck: PublishedDeck = { ...JSON.parse(String(row.recipe)), id };
    return pinned || !this.unavailableReason(deck) ? deck : undefined;
  }

  list(): PublishedDeck[] {
    const rows = this.db.prepare(`SELECT r.selection_id, r.recipe FROM deck_revisions r JOIN deck_drafts d
      ON d.id = r.deck_id AND d.revision = r.revision WHERE d.archived = 0 ORDER BY d.created_at, d.id`).all();
    const active = new Set(rows.map(row => String(row.selection_id)));
    for (const id of this.availability.keys()) if (!active.has(id)) this.availability.delete(id);
    return [...bundledDecks.list(), ...rows.map(row => ({ ...JSON.parse(String(row.recipe)), id: row.selection_id }))];
  }

  unavailableReason(deck: PublishedDeck): string | null {
    if (!this.availability.has(deck.id))
      this.availability.set(deck.id, validateDeckRecipe(deck)[0]?.message ?? null);
    return this.availability.get(deck.id) ?? null;
  }
}
