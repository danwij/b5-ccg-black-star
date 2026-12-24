import type { PracticeDeckSummary } from "@b5/protocol";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { deckButton as button, deckField as field, deckGroup as group, deckText as text, openDeckDialog, withDeckFace } from "./deck-dialog";

/** The same deck chooser serves practice, private-table seats and new tables. */
export function requestLobbyFaction(background: HTMLElement, decks: PracticeDeckSummary[], catalog: readonly OwnerCardFace[],
  options: { title?: string; selected?: string; race?: string; unavailable?: (deck: PracticeDeckSummary) => string | undefined;
    /** Opens the full card inspector, which steps through `cards`; resolves with the last card shown once the player closes it. */
    inspect?: (face: OwnerCardFace, cards: readonly OwnerCardFace[]) => Promise<OwnerCardFace> } = {}): Promise<PracticeDeckSummary | null> {
  return new Promise(resolve => {
    const title = options.title ?? "Choose your deck";
    const dialog = openDeckDialog(background, title, () => close(null));
    const faces = new Map(catalog.map(card => [card.printingId, card]));
    const races = [...new Set(decks.map(deck => deck.race))].sort();
    let query = "", race = options.race ?? "", selected = decks.find(deck => deck.id === options.selected), detail = Boolean(selected), list = false;
    let page = 0, pageSize = 20;
    const reason = (deck: PracticeDeckSummary) => options.unavailable?.(deck) || deck.unavailableReason;
    function close(deck: PracticeDeckSummary | null) { dialog.close(); resolve(deck); }
    let inspecting = false;
    // Cards in the order the preview shows them, each once, with the first button that shows it.
    const shown = new Map<OwnerCardFace, string>();
    const cardButton = (id: string, label: string, face: OwnerCardFace) => {
      if (!shown.has(face)) shown.set(face, id);
      return withDeckFace(button(id, label, async () => {
        if (!options.inspect || inspecting) return;
        inspecting = true;
        dialog.hide(true);
        let last = face;
        try { last = await options.inspect(face, [...shown.keys()]); }
        finally { inspecting = false; dialog.hide(false); dialog.focus(shown.get(last) ?? id); }
      }, { accessible: `Inspect ${label}` }), face);
    };
    function draw() {
      shown.clear();
      const needle = query.trim().toLowerCase();
      const filtered = decks.filter(deck => (!race || deck.race === race) &&
        `${deck.title} ${deck.factionLabel ?? deck.race} ${deck.opening[0] ?? ""}`.toLowerCase().includes(needle));
      if (selected && !filtered.includes(selected)) { selected = undefined; detail = false; list = false; }
      page = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
      const browse = group("deck-scroll deck-stack",
        ...filtered.slice(page * pageSize, (page + 1) * pageSize).map(deck => withDeckFace(button(`deck:${deck.id}`,
          `${deck.title}\n${deck.opening[0] ?? "Ambassador"} · ${deck.factionLabel ?? deck.race} · ${deck.cardCount} cards${reason(deck) ? ` · ${reason(deck)}` : ""}`,
          () => { selected = deck; detail = true; list = false; draw(); if (dialog.width() < 900) dialog.focus("back-results"); },
          { selected: selected?.id === deck.id }), faces.get(deck.ambassadorPrintingId))),
        ...(!filtered.length ? [text(decks.length ? "No decks match. Change the search or faction." : "There are no decks to choose from."),
          ...(decks.length ? [button("clear", "Clear filters", () => { query = ""; race = ""; draw(); dialog.focus("deck-search"); })] : [])] : []),
        ...(filtered.length > pageSize ? [group("deck-row",
          button("previous", "Previous", () => { page--; draw(); dialog.focus("deck-search"); }, { disabled: page === 0 }),
          button("next", "Next", () => { page++; draw(); dialog.focus("deck-search"); }, { disabled: (page + 1) * pageSize >= filtered.length }))] : []),
      );
      browse.dataset.scroll = "deck-picker";
      browse.dataset.arrowList = "";
      for (const entry of browse.querySelectorAll<HTMLElement>('[data-control^="deck:"]')) entry.dataset.listItem = "";
      const compact = dialog.width() < 900;
      const deck = selected, face = deck && faces.get(deck.ambassadorPrintingId);
      const preview = group("deck-scroll deck-stack", ...(deck ? [
        ...(compact ? [button("back-results", "Back to results", () => { detail = false; list = false; draw(); dialog.focus(`deck:${deck.id}`); })] : []),
        text(deck.title, "h2"), text(`${deck.factionLabel ?? deck.race} · ${deck.cardCount} cards`),
        text(`Starts in play: ${deck.opening[0] ?? "Ambassador"}`),
        ...(face ? [cardButton("card:ambassador", face.name, face)] : []),
        text(`Starts in hand: ${deck.opening.slice(1).join(", ")}`),
        group("deck-stack", ...[deck.secondaryAmbassadorPrintingId, ...deck.openingPrintingIds].flatMap((id, index) => {
          const openingFace = id === undefined ? undefined : faces.get(id);
          return openingFace ? [cardButton(`card:opening:${index}`, openingFace.name, openingFace)] : [];
        })),
        ...(deck.contextualCards ?? []).map(rule => text(`Against a ${rule.opponentRace} seat, use ${rule.name}. Otherwise use ${rule.fallbackName}.`)),
        ...(reason(deck) ? [text(reason(deck)!)] : []),
        button("show-list", list ? "Hide full deck" : "Inspect full deck", () => { list = !list; draw(); }),
        ...(!list && deck.description ? [text(deck.description)] : []),
        ...(list ? deck.cards.map(card => {
          const face = faces.get(card.printingId);
          const label = `${card.count} × ${face?.name ?? "Printing"} · ${face?.edition ?? ""} #${card.printingId}`;
          return face ? cardButton(`card:list:${card.printingId}`, label, face) : text(label);
        }) : []),
      ] : [text("Select a deck to see its opening and full list.")]));
      preview.dataset.scroll = "deck-preview";
      dialog.render(group("deck-row", text(title, "h1"), button("cancel", "Cancel", () => close(null))),
        ...(!compact || !detail ? [group("deck-row",
          field("deck-search", "Search title or ambassador", query, value => { query = value; page = 0; draw(); }),
          field("deck-race", "Faction", race, value => { race = value; page = 0; draw(); },
            { choices: [["", "All factions"], ...races.map(value => [value, value] as const)] }))] : []),
        group("deck-work", ...(compact ? [detail ? preview : browse] : [browse, preview])),
        ...(deck && (detail || !compact) ? [group("deck-row", button("use", "Use deck", () => close(deck), { disabled: Boolean(reason(deck)) }))] : []),
      );
    }
    const resize = () => draw();
    window.addEventListener("resize", resize);
    const cleanup = dialog.close;
    dialog.close = () => { window.removeEventListener("resize", resize); cleanup(); };
    draw(); dialog.focus(detail && dialog.width() < 900 ? "back-results" : "deck-search");
  });
}
