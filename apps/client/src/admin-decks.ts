import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { DeckDraft, DeckIssue, DeckRecipe } from "@b5/protocol";
import { cardMatchesFilters, emptyFilterState } from "./catalog-filters";
import { deckButton as button, deckFace, deckField as field, deckGroup as group, deckText as text, openDeckDialog, withDeckFace } from "./deck-dialog";

type Section = "Details" | "Cards" | "Opening" | "Review";
type Options = {
  cards: Array<{ printingId: number; race?: string; slots?: number; openingForbidden?: boolean; typeExempt?: boolean }>;
  races: string[];
  modules: Array<{ id: string; title: string }>;
};
type Slot = "ambassador" | "secondaryAmbassador" | number;
const sections: Section[] = ["Details", "Cards", "Opening", "Review"];
const basePackages = ["published-original-v1", "original-constructed"];
const emptyRecipe = (): DeckRecipe => ({
  title: "", description: "", race: "", ruleset: basePackages[0]!, format: basePackages[1]!,
  requiredPackages: [...basePackages], designations: [], cards: [], opening: [null, null, null],
});
const count = (recipe: DeckRecipe) => recipe.cards.reduce((total, entry) => total + entry.count, 0);
const row = (...children: Node[]) => group("deck-row", ...children);
const stack = (...children: Node[]) => group("deck-stack", ...children);
function scroll(id: string, ...children: Node[]) {
  const node = group("deck-scroll deck-stack", ...children);
  node.dataset.scroll = id;
  return node;
}

class DeckApiError extends Error {
  constructor(readonly status: number, message: string, readonly issues?: DeckIssue[]) { super(message); }
}
async function request<T>(path = "", body?: object): Promise<T> {
  const response = await fetch(`/admin/decks${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new DeckApiError(response.status, data.error ?? "The deck request failed.", data.issues);
  return data as T;
}

export function manageDecks(background: HTMLElement, catalog: readonly OwnerCardFace[]): Promise<void> {
  return new Promise(resolve => {
    const faces = new Map(catalog.map(card => [card.printingId, card]));
    const dialog = openDeckDialog(background, "Deck library", back);
    let entries: DeckDraft[] = [], options: Options | undefined;
    let cardOptions = new Map<number, Options["cards"][number]>();
    let saved: DeckDraft | undefined, recipe: DeckRecipe | undefined, section: Section = "Details";
    let query = "", libraryQuery = "", libraryRace = "", libraryStatus = "", archived = false;
    let type = "", edition = "", race = "", includeUnsupported = false, page = 0, compactDeck = false, filtersOpen = false;
    let message = "", pending = false, stale = false, closed = false, conflict = false, leave = false;
    let inspection: number | undefined, inspectionReturn = "", slot: Slot | undefined, slotHint: Slot | undefined;
    let archiveTarget: DeckDraft | undefined, reloadConfirm = false;
    let undo: { cards: DeckRecipe["cards"]; opening: DeckRecipe["opening"]; ambassador?: number; secondaryAmbassador?: number } | undefined;
    let validation: { key: string; issues: DeckIssue[] } | undefined;
    let compact = dialog.width() < 900;
    const name = (id: number) => faces.get(id)?.name ?? `Printing #${id}`;
    const faceLabel = (id: number) => `${name(id)} · ${faces.get(id)?.edition || "Printing"} #${id}`;
    const key = () => JSON.stringify(recipe);
    const dirty = () => Boolean(recipe && key() !== JSON.stringify(saved?.recipe ?? emptyRecipe()));
    const readOnly = () => Boolean(saved?.bundled || saved?.archived);
    const copyRecipe = (source: DeckRecipe) => ({ ...structuredClone(source), title: `${source.title.slice(0, 150)} (copy)` });
    const widthChanged = () => {
      const next = dialog.width() < 900;
      if (compact !== next && !closed) { compact = next; draw(); }
    };
    function confirmUnload(event: BeforeUnloadEvent) {
      if (dirty() && !readOnly()) event.preventDefault();
    }
    window.addEventListener("resize", widthChanged);
    window.addEventListener("beforeunload", confirmUnload);

    function finish() {
      closed = true;
      window.removeEventListener("resize", widthChanged);
      window.removeEventListener("beforeunload", confirmUnload);
      dialog.close(); resolve();
    }
    function resetEditor() {
      leave = false; conflict = false; validation = undefined; message = ""; undo = undefined;
      slot = undefined; slotHint = undefined; inspection = undefined; reloadConfirm = false;
      query = ""; type = ""; edition = ""; race = ""; page = 0; compactDeck = false; filtersOpen = false; includeUnsupported = false;
    }
    function edit(entry?: DeckDraft, copy = false) {
      resetEditor();
      saved = copy ? undefined : entry;
      recipe = entry ? copy ? copyRecipe(entry.recipe) : structuredClone(entry.recipe) : emptyRecipe();
      section = entry ? "Cards" : "Details";
      draw();
      dialog.focus(entry ? "section:Cards" : "title");
    }
    function library() {
      const id = saved?.id;
      recipe = undefined; saved = undefined; resetEditor(); draw();
      dialog.focus(id ? `open:${id}` : "new");
    }
    function back() {
      if (pending) return;
      if (inspection !== undefined) { inspection = undefined; draw(); dialog.focus(inspectionReturn); return; }
      if (slot !== undefined) { const previous = slot; slot = undefined; draw(); dialog.focus(`slot:${previous}`); return; }
      if (filtersOpen) { filtersOpen = false; draw(); dialog.focus("filters"); return; }
      if (archiveTarget || leave || reloadConfirm) { archiveTarget = undefined; leave = false; reloadConfirm = false; draw(); return; }
      if (!recipe) { finish(); return; }
      if (dirty() && !readOnly()) { leave = true; draw(); dialog.focus("keep"); return; }
      library();
    }
    function remember(entry: DeckDraft) {
      entries = [...entries.filter(deck => deck.id !== entry.id), entry].sort((a, b) =>
        Number(Boolean(b.bundled)) - Number(Boolean(a.bundled)) || a.recipe.title.localeCompare(b.recipe.title));
    }
    async function run(operation: () => Promise<void>) {
      if (pending) return;
      pending = true; stale = false; message = ""; draw();
      try { await operation(); }
      catch (error) {
        message = error instanceof Error ? error.message : "The deck request failed.";
        if (error instanceof DeckApiError) {
          conflict = error.status === 409;
          stale = error.status === 401 || error.status === 403;
          if (error.issues) validation = { key: key(), issues: error.issues };
        }
      } finally { pending = false; if (!closed) draw(); }
    }
    async function load() {
      await run(async () => {
        [entries, options] = await Promise.all([request<DeckDraft[]>(), request<Options>("/options")]);
        entries.sort((a, b) => Number(Boolean(b.bundled)) - Number(Boolean(a.bundled)) || a.recipe.title.localeCompare(b.recipe.title));
        cardOptions = new Map(options.cards.map(card => [card.printingId, card]));
      });
    }
    async function save(asCopy = false) {
      const outgoing = key();
      const entry = await request<DeckDraft>(!asCopy && saved ? `/${saved.id}` : "", { recipe, version: saved?.version });
      saved = entry;
      if (key() === outgoing) recipe = structuredClone(entry.recipe);
      if (validation?.key === outgoing) validation.key = JSON.stringify(entry.recipe);
      remember(entry);
      conflict = false;
      message = `Draft saved at ${new Date(entry.updatedAt!).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`;
    }
    function saveDraft(asCopy = false, exit = false) {
      void run(async () => {
        await save(asCopy);
        if (exit && !dirty()) library();
      });
    }
    function check() {
      const checking = key();
      void run(async () => {
        const result = await request<{ issues: DeckIssue[] }>("/validate", { id: saved?.id, recipe });
        validation = { key: checking, issues: result.issues };
      });
    }
    function publish() {
      void run(async () => {
        if (dirty() || !saved) await save();
        if (dirty()) { message = "Draft saved. Review the newer edits before publishing."; return; }
        try {
          const entry = await request<DeckDraft>(`/${saved!.id}/publish`, { version: saved!.version });
          saved = entry; remember(entry); message = "Players can now choose this deck.";
        } catch (error) {
          if (error instanceof DeckApiError) throw error;
          message = "Publication could not be confirmed. Retry to check the saved revision.";
        }
      });
    }
    function patch(change: Partial<DeckRecipe>, rerender = true) {
      recipe = { ...recipe!, ...change };
      undo = undefined;
      if (rerender) draw();
      else updateStatus();
    }
    function changeQuantity(id: number, delta: number) {
      const previous = recipe!;
      const amount = (previous.cards.find(card => card.printingId === id)?.count ?? 0) + delta;
      if (amount < 0 || amount > 10_000) return;
      const cards = previous.cards.filter(card => card.printingId !== id);
      if (amount) cards.push({ printingId: id, count: amount });
      patch({ cards }, false);
      undo = amount === 0 ? { cards: previous.cards, opening: previous.opening, ambassador: previous.ambassador, secondaryAmbassador: previous.secondaryAmbassador } : undefined;
      message = `${name(id)} · ${amount} in deck · ${count(recipe!)} cards total.`;
      draw();
      if (!amount) dialog.focus("undo");
    }
    function inspect(id: number, from: string) {
      inspection = id; inspectionReturn = from; draw(); dialog.focus("inspect-back");
    }
    function assign(target: Slot, id?: number) {
      if (typeof target === "number") {
        const next = [...recipe!.opening];
        while (next.length <= target) next.push(null);
        next[target] = id ?? null;
        const minimum = cardOptions.get(recipe!.ambassador ?? 0)?.slots ?? 3;
        while (next.length > minimum && next.at(-1) === null) next.pop();
        patch({ opening: next }, false);
      } else {
        const next = [...recipe!.opening];
        const slots = cardOptions.get(id ?? 0)?.slots ?? 3;
        if (target === "ambassador") while (next.length > slots && next.at(-1) === null) next.pop();
        patch({ [target]: id, opening: next }, false);
      }
      slot = undefined; slotHint = undefined; draw(); dialog.focus(`slot:${target}`);
    }
    function suiteStatus() {
      if (pending) return "Working…";
      if (!recipe) return message;
      const live = saved?.revision ? `Published v${saved.revision}` : saved?.bundled ? "Bundled deck" : "Draft";
      const editStatus = dirty() && !readOnly() ? "Unsaved changes" :
        saved?.revision && saved.publishedVersion !== saved.version ? "Saved draft changes" : "";
      return [live, editStatus, message].filter(Boolean).join(" · ");
    }
    let status: HTMLElement;
    function updateStatus() {
      if (status) status.textContent = suiteStatus();
      const action = status?.parentElement?.querySelector<HTMLButtonElement>('[data-control="save"]');
      if (action) action.disabled = pending || stale || Boolean(saved && !dirty());
      dialog.redraw();
    }
    function listView() {
      const needle = libraryQuery.trim().toLowerCase();
      const matches = entries.filter(entry => Boolean(entry.archived) === archived &&
        (!libraryRace || entry.recipe.race === libraryRace) &&
        (!libraryStatus || (entry.bundled ? "bundled" : entry.revision ? "published" : "draft") === libraryStatus) &&
        `${entry.recipe.title} ${entry.recipe.ambassador ? name(entry.recipe.ambassador) : ""}`.toLowerCase().includes(needle));
      return [
        row(button("back", "Back", back), text("Deck library", "h1"), button("new", "New deck", () => edit(), { disabled: pending || !options })),
        row(field("library-search", "Search title or ambassador", libraryQuery, value => { libraryQuery = value; draw(); }),
          field("library-race", "Faction", libraryRace, value => { libraryRace = value; draw(); },
            { choices: [["", "All factions"], ...(options?.races ?? []).map(value => [value, value] as const)] }),
          field("library-status", "Status", libraryStatus, value => { libraryStatus = value; draw(); },
            { choices: [["", "All statuses"], ["bundled", "Bundled"], ["published", "Published"], ["draft", "Draft"]] })),
        row(button("active", "Active decks", () => { archived = false; draw(); }, { selected: !archived }),
          button("archived", "Archived", () => { archived = true; draw(); }, { selected: archived })),
        group("deck-work", scroll("library",
          ...matches.map(entry => {
            const { id, recipe } = entry;
            const state = entry.archived ? "Archived" : entry.bundled ? "Bundled" : !entry.revision ? "Draft" :
              `Published v${entry.revision}${entry.publishedVersion === entry.version ? "" : " · Draft changes"}`;
            const open = button(`open:${id}`, `${recipe.title || "Untitled deck"}\n${recipe.ambassador ? `${name(recipe.ambassador)} · ` : ""}${recipe.race || "Choose a faction"}${recipe.designations.length ? ` · ${recipe.designations.join(", ")}` : ""} · ${count(recipe)} cards · ${state}`, () => edit(entry));
            open.classList.add("grow");
            return row(withDeckFace(open, faces.get(recipe.ambassador ?? 0)), button(`copy:${id}`, "Make a copy", () => edit(entry, true)),
              ...(!entry.bundled && !entry.archived ? [button(`archive:${id}`, "Archive", () => {
                archiveTarget = entry; draw(); dialog.focus("cancel-archive");
              })] : []));
          }),
          ...(!matches.length && !pending ? [text(entries.length ? "No decks match this view." : "The library could not be loaded."),
            entries.length ? button("clear-library", "Clear filters", () => { libraryQuery = ""; libraryRace = ""; libraryStatus = ""; draw(); }) :
              button("retry-library", "Retry", () => void load())] : [])
        )),
      ];
    }
    function details() {
      const d = recipe!;
      const designationModules: Record<string, string> = { "home-faction": "module-home-factions", "psi-corps": "module-psi-corps" };
      if (readOnly()) return scroll("details", text(d.title), text(d.description), text(`${d.race} · Original constructed`),
        ...d.requiredPackages.map(id => text(options?.modules.find(module => module.id === id)?.title ?? id)));
      return scroll("details",
        field("title", "Deck title", d.title, title => patch({ title }, false), { max: 160 }),
        field("description", "Description shown to players", d.description, description => patch({ description }, false), { multiline: true, max: 4000 }),
        field("race", "Starting race", d.race, race => patch({ race }), { choices: [["", "Choose a faction"], ...(options?.races ?? []).map(value => [value, value] as const)] }),
        field("designation", "Starting designation", d.designations[0] ?? "", designation => {
          const required = d.requiredPackages.filter(id => id !== designationModules[d.designations[0] ?? ""]);
          const module = designationModules[designation];
          if (module && !required.includes(module)) required.push(module);
          patch({ designations: designation ? [designation] : [], requiredPackages: required });
        }, { choices: [["", "Babylon 5 faction"], ["home-faction", "Home Faction"], ["psi-corps", "Psi Corps"]] }),
        text("Published original · Original constructed"),
        text("Optional rules modules", "h2"),
        ...(options?.modules ?? []).map(module => button(`module:${module.id}`, module.title, () => {
          patch({ requiredPackages: d.requiredPackages.includes(module.id) ? d.requiredPackages.filter(id => id !== module.id) : [...d.requiredPackages, module.id] });
        }, { selected: d.requiredPackages.includes(module.id), disabled: d.designations.some(id => designationModules[id] === module.id) })),
      );
    }
    function cards() {
      const d = recipe!, amounts = new Map(d.cards.map(card => [card.printingId, card.count]));
      const reserved = [d.ambassador, d.secondaryAmbassador, ...d.opening];
      const list = [text(`Deck list · ${count(d)} cards`, "h2")];
      const grouped = new Map<string, typeof d.cards>();
      for (const entry of [...d.cards].sort((a, b) => name(a.printingId).localeCompare(name(b.printingId)) || a.printingId - b.printingId)) {
        const type = faces.get(entry.printingId)?.primaryType ?? "Missing printing";
        const values = grouped.get(type) ?? []; values.push(entry); grouped.set(type, values);
      }
      const deckChildren: Node[] = [...list];
      if (!d.cards.length) deckChildren.push(text("Add a card from the catalog to start the list."));
      if (undo) deckChildren.push(button("undo", "Undo removal", () => { if (undo) patch(undo); }));
      for (const [type, values] of [...grouped].sort(([a], [b]) => a.localeCompare(b))) {
        deckChildren.push(text(`${type} · ${values.reduce((total, entry) => total + entry.count, 0)}`, "h2"));
        for (const { printingId: id, count } of values) {
          const label = `${faceLabel(id)}${reserved.includes(id) ? " · Opening" : ""}${!cardOptions.has(id) ? " · Unsupported" : ""}`;
          deckChildren.push(group("deck-list-row", withDeckFace(button(`card:${id}`, label, () => inspect(id, `card:${id}`)), faces.get(id)),
            row(...(!readOnly() ? [button(`decrease:${id}`, "−", () => changeQuantity(id, -1),
              { accessible: `Decrease ${faceLabel(id)}, currently ${count}` })] : []), text(String(count), "span"),
            ...(!readOnly() ? [button(`increase:${id}`, "+", () => changeQuantity(id, 1),
              { accessible: `Increase ${faceLabel(id)}, currently ${count}` })] : []))));
        }
      }
      const issues = validation?.key === key() ? validation.issues.filter(issue => issue.field === "cards") : [];
      deckChildren.splice(1, 0, ...issues.map(issue => text(issue.message)));
      const deckList = scroll("deck-list", ...deckChildren);
      deckList.dataset.arrowList = "";
      for (const entry of deckList.querySelectorAll<HTMLElement>('[data-control^="card:"]')) entry.dataset.listItem = "";
      if (readOnly()) return group("deck-work", deckList);
      const filters = { ...emptyFilterState(), query, types: new Set(type ? [type] : []),
        races: new Set(race ? [race] : []), editions: new Set(edition ? [edition] : []) };
      const results = catalog.filter(card => (includeUnsupported || cardOptions.has(card.printingId)) && cardMatchesFilters(card, filters));
      const pageSize = 24;
      page = Math.min(page, Math.max(0, Math.ceil(results.length / pageSize) - 1));
      const choices = (items: Array<string | null>, title: string) => [["", title] as const,
        ...[...new Set(items.filter((value): value is string => Boolean(value)))].sort().map(value => [value, value] as const)];
      const catalogView = scroll("deck-catalog",
        text("Card catalog", "h2"),
        field("card-search", "Name or effect text", query, queryValue => { query = queryValue; page = 0; draw(); }),
        row(button("filters", filtersOpen ? "Close filters" : "Filters", () => { filtersOpen = !filtersOpen; draw(); }), text(`${results.length} results`, "span")),
        ...(filtersOpen ? [
          field("card-type", "Card type", type, value => { type = value; page = 0; draw(); }, { choices: choices(catalog.map(card => card.primaryType), "All types") }),
          field("card-race", "Card race", race, value => { race = value; page = 0; draw(); }, { choices: choices(catalog.map(card => card.race), "All races") }),
          field("card-edition", "Edition", edition, value => { edition = value; page = 0; draw(); }, { choices: choices(catalog.map(card => card.edition), "All editions") }),
          row(button("include-unsupported", "Include unsupported", () => { includeUnsupported = !includeUnsupported; page = 0; draw(); }, { selected: includeUnsupported }),
            button("clear-card-filters", "Clear filters", () => { query = ""; type = ""; race = ""; edition = ""; includeUnsupported = false; page = 0; draw(); })),
        ] : []),
        ...(!results.length ? [text("No cards match. Change your search or filters.")] : []),
        ...results.slice(page * pageSize, (page + 1) * pageSize).map(card => {
          const id = card.printingId;
          return group("deck-list-row", withDeckFace(button(`result:${id}`, `${faceLabel(id)}\n${card.primaryType} · ${amounts.get(id) ?? 0} in deck${cardOptions.has(id) ? "" : " · Unsupported"}`, () => inspect(id, `result:${id}`)), card),
            button(`add:${id}`, "Add", () => changeQuantity(id, 1), { accessible: `Add ${faceLabel(id)}` }));
        }),
        row(button("page-previous", "Previous", () => { page--; draw(); dialog.focus("card-search"); }, { disabled: page === 0 }),
          button("page-next", "Next", () => { page++; draw(); dialog.focus("card-search"); }, { disabled: (page + 1) * pageSize >= results.length })),
      );
      catalogView.dataset.arrowList = "";
      for (const entry of catalogView.querySelectorAll<HTMLElement>('[data-control^="result:"]')) entry.dataset.listItem = "";
      return compact ? stack(
        row(button("pane-catalog", "Catalog", () => { compactDeck = false; draw(); }, { selected: !compactDeck }),
          button("pane-deck", `Deck · ${count(d)}`, () => { compactDeck = true; draw(); }, { selected: compactDeck })),
        group("deck-work", compactDeck ? deckList : catalogView)) : group("deck-work", catalogView, deckList);
    }
    function opening() {
      const d = recipe!;
      const slots = cardOptions.get(d.ambassador ?? 0)?.slots ?? 3;
      function slotRow(target: Slot, label: string, id?: number | null, extra = false) {
        const needed = [d.ambassador, d.secondaryAmbassador, ...d.opening].filter(current => current === id).length;
        const missing = id && (d.cards.find(card => card.printingId === id)?.count ?? 0) < needed;
        return stack(text(`${label}${extra ? " · Clear this assignment for the selected faction" : ""}`), row(
          withDeckFace(button(`slot:${target}`, id ? `${faceLabel(id)}${missing ? " · Missing from the deck. Choose replacement." : ""}` : "Choose card", () => {
            if (readOnly() && id) inspect(id, `slot:${target}`);
            else { slot = target; draw(); dialog.focus("slot-back"); }
          }, { disabled: readOnly() && !id }), faces.get(id ?? 0)),
          ...(id && !readOnly() ? [button(`clear:${target}`, "Clear", () => assign(target))] : []),
          ...(typeof target === "number" && id && !readOnly() ? [-1, 1].filter(step => target + step >= 0 && target + step < d.opening.length).map(step =>
            button(`move:${target}:${step}`, step < 0 ? "Move earlier" : "Move later", () => {
              const hand = [...d.opening]; [hand[target], hand[target + step]] = [hand[target + step] ?? null, hand[target] ?? null]; patch({ opening: hand });
              dialog.focus(`slot:${target + step}`);
            })) : []),
        ));
      }
      return scroll("opening", text("Starts in play", "h2"), slotRow("ambassador", "Starting ambassador", d.ambassador),
        text("Starts in hand", "h2"),
        ...(d.race === "Non-Aligned" || d.secondaryAmbassador ? [slotRow("secondaryAmbassador", "Secondary species ambassador", d.secondaryAmbassador, d.race !== "Non-Aligned")] : []),
        ...Array.from({ length: Math.max(slots, d.opening.length) }, (_, index) => slotRow(index, `Opening card ${index + 1}`, d.opening[index], index >= slots)),
        ...(slotHint !== undefined ? [button("resume-slot", "Return to opening choice", () => { slot = slotHint; draw(); dialog.focus("slot-back"); })] : []),
        ...(d.contextualCards ?? []).map((rule, index) => row(
          text(`Against another ${rule.opponentRace} seat, use ${rule.name}. Otherwise use ${rule.fallbackName}.`),
          ...(!readOnly() ? [button(`remove-rule:${index}`, "Remove substitution", () => patch({ contextualCards: d.contextualCards!.filter((_, i) => i !== index) }))] : []),
        )),
      );
    }
    function chooseOpening(target: Slot) {
      const d = recipe!, targetId = typeof target === "number" ? d.opening[target] : d[target];
      const reserved = [d.ambassador, d.secondaryAmbassador, ...d.opening];
      const handTypes = new Set(d.opening.flatMap((id, i) => id && i !== target && !cardOptions.get(id)?.typeExempt ? [faces.get(id)?.primaryType] : []));
      const candidates = [...d.cards].sort((a, b) => name(a.printingId).localeCompare(name(b.printingId))).map(card => {
        const id = card.printingId, options = cardOptions.get(id);
        const available = card.count - reserved.filter(other => other === id).length + Number(targetId === id);
        let reason = "";
        if (!options) reason = "Unsupported printing";
        else if (available <= 0) reason = "All copies are assigned";
        else if (typeof target !== "number" && options.race !== d.race) reason = "Requires a starting ambassador for this faction";
        else if (typeof target === "number" && options.openingForbidden) reason = "This card cannot start in hand";
        else if (typeof target === "number" && !options.typeExempt && handTypes.has(faces.get(id)?.primaryType)) reason = "This primary type is already assigned";
        return { id, reason, available };
      }).sort((a,b) => Number(Boolean(a.reason)) - Number(Boolean(b.reason)));
      return [row(button("slot-back", "Back to opening", back),
        text(typeof target === "number" ? `Choose opening card ${target + 1}` : target === "ambassador" ? "Choose starting ambassador" : "Choose secondary ambassador", "h1"),
        button("find-slot", "Find cards for this slot", () => {
          slotHint = target; slot = undefined; section = "Cards"; compactDeck = false; query = ""; type = typeof target === "number" ? "" : "Character";
          race = typeof target === "number" ? "" : d.race; page = 0; draw(); dialog.focus("card-search");
        })),
        group("deck-work", scroll("choose-opening",
          ...candidates.map(({ id, reason, available }) => withDeckFace(button(`choose:${id}`,
            `${faceLabel(id)} · ${faces.get(id)?.primaryType ?? ""} · ${reason || `${available} available`}`, () => assign(target, id), { disabled: Boolean(reason) }), faces.get(id))),
          ...(!candidates.length ? [text("Add cards to the deck before filling this slot.")] : []))), status];
    }
    function review() {
      const d = recipe!;
      const current = validation?.key === key(), issues = validation?.issues;
      const live = Boolean(saved?.revision && saved.publishedVersion === saved.version && !dirty());
      return scroll("review",
        text(d.title || "Untitled deck", "h2"), text(d.description),
        text(`${d.race || "Choose a faction"} · ${count(d)} cards · Original constructed`),
        text(`Starts in play: ${d.ambassador ? name(d.ambassador) : "Choose an ambassador"}`),
        text(`Starts in hand: ${[d.secondaryAmbassador, ...d.opening].filter((id): id is number => Boolean(id)).map(name).join(", ") || "Choose opening cards"}`),
        text(`Packages: ${d.requiredPackages.map(id => options?.modules.find(module => module.id === id)?.title ??
          (id === basePackages[0] ? "Published original" : id === basePackages[1] ? "Original constructed" : id)).join(", ")}`),
        ...(!readOnly() ? [text(current ? issues?.length ? "Fix before publishing" : live ? "Published and ready to play" : "Ready to publish" : "Check readiness for this edit", "h2"),
          ...((issues ?? []).map((issue, index) => button(`issue:${index}`, `${current ? "" : "Previous check · "}${issue.message}`, () => {
            section = issue.field === "cards" ? "Cards" : issue.field === "opening" ? "Opening" : "Details";
            compactDeck = true; draw();
            const openingIndex = issue.printingId ? d.opening.indexOf(issue.printingId) : -1;
            const openingSlot = openingIndex >= 0 ? openingIndex :
              issue.printingId && issue.printingId === d.secondaryAmbassador ? "secondaryAmbassador" : "ambassador";
            dialog.focus(issue.printingId && section === "Cards" ? `card:${issue.printingId}` :
              section === "Opening" ? `slot:${openingSlot}` : issue.field === "title" ? "title" : "race");
          }))),
          text(saved?.revision ? `Players currently see revision ${saved.revision}.` : "Publishing adds this deck to practice and private tables."),
          row(button("check", "Check readiness", check, { disabled: pending || stale }),
            ...(!live ? [button("publish", dirty() || !saved ? "Save and publish" : saved.revision ? "Publish update" : "Publish deck", publish,
              { disabled: pending || stale || !current || Boolean(issues?.length) })] : [])),
        ] : []),
      );
    }
    function draw() {
      if (closed) return;
      status = text(suiteStatus()); status.className = "deck-status"; status.setAttribute("role", "status");
      if (archiveTarget) {
        const entry = archiveTarget;
        dialog.render(text(`Archive ${entry.recipe.title || "this draft"}?`, "h1"),
          text("Players can keep using a version they already seated. This deck disappears from new choices."),
          row(button("confirm-archive", "Archive deck", () => void run(async () => {
            const updated = await request<DeckDraft>(`/${entry.id}/archive`, { version: entry.version });
            remember(updated); archiveTarget = undefined; message = "Deck archived.";
          }), { disabled: pending }), button("cancel-archive", "Cancel", back, { disabled: pending })), status);
        return;
      }
      if (!recipe) { dialog.render(...listView(), status); return; }
      if (inspection !== undefined) {
        const id = inspection, card = faces.get(id);
        dialog.render(row(button("inspect-back", "Back", back), text(name(id), "h1")),
          group("deck-work", scroll("inspect",
            ...(card ? [deckFace(card, true)] : []),
            text(faceLabel(id)), text(card?.primaryType ?? "Missing printing"),
            text(cardOptions.has(id) ? "Enabled for original constructed" : "Unsupported for original constructed"),
            ...(card?.boldText ? [text(card.boldText)] : []), ...(card?.rulesText ? [text(card.rulesText)] : []),
            ...(card?.rulings ?? []).map(ruling => text(ruling.text)),
            ...(!readOnly() && card ? [button("inspect-add", "Add to deck", () => changeQuantity(id, 1))] : []))), status);
        return;
      }
      if (slot !== undefined) { dialog.render(...chooseOpening(slot)); return; }
      if (leave || reloadConfirm) {
        dialog.render(text(reloadConfirm ? "Reload saved draft?" : "Leave this deck?", "h1"), text("The current edits are still in this editor."),
          row(button("keep", "Keep editing", back, { disabled: pending }),
            ...(!reloadConfirm ? [button("save-leave", "Save and leave", () => saveDraft(false, true), { disabled: pending || stale })] : []),
            button("discard", "Discard edits", () => {
              if (reloadConfirm && saved) void run(async () => {
                const entry = await request<DeckDraft>(`/${saved!.id}`); remember(entry); edit(entry);
              }); else library();
            }, { disabled: pending })), status);
        return;
      }
      const tabs = sections.map(label => {
        const tab = button(`section:${label}`, label, () => { section = label; filtersOpen = false; draw(); }, { selected: section === label });
        tab.className = "deck-tab"; return tab;
      });
      const work = section === "Cards" ? cards() : group("deck-work", section === "Details" ? details() : section === "Opening" ? opening() : review());
      if (section === "Cards") {
        work.style.flex = "1";
        work.style.minHeight = "0";
      }
      dialog.render(
        row(button("back", "Deck library", back, { disabled: pending }), text(recipe.title || "New deck", "h1")),
        row(...tabs), work, status,
        row(text(`${count(recipe)} cards`, "span"),
          ...(slotHint !== undefined && section === "Cards" ? [button("return-slot", "Back to opening choice", () => {
            section = "Opening"; slot = slotHint; draw(); dialog.focus("slot-back");
          })] : []),
          ...(readOnly() ? [button("copy-current", "Make a copy", () => edit(saved, true))] : [
            button("save", "Save draft", () => saveDraft(), { disabled: pending || stale || Boolean(saved && !dirty()) }),
            ...(section !== "Review" ? [button("review", "Review", () => { section = "Review"; draw(); dialog.focus("check"); })] : []),
            ...(conflict ? [
              button("save-new", "Save as new deck", () => saveDraft(true)),
              button("reload", "Reload saved draft", () => { reloadConfirm = true; draw(); dialog.focus("keep"); }),
            ] : []),
            ...(stale ? [button("session-return", "Back to administration", back)] : []),
          ]),
        ),
      );
    }
    draw();
    dialog.focus("back");
    void load();
  });
}
