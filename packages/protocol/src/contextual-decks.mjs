/** Resolve curated substitutions once, using the other starting factions only. */
export function resolveContextualDeck(deck, opponentRaces) {
  const replacements = new Map((deck.contextualCards ?? [])
    .filter(rule => !opponentRaces.includes(rule.opponentRace))
    .map(rule => [rule.printingId, rule]));
  const cards = [];
  for (const card of deck.cards) {
    const rule = replacements.get(card.printingId);
    const entry = rule ? { ...card, printingId: rule.fallbackPrintingId,
      ...('name' in card ? { name: rule.fallbackName } : {}) } : { ...card };
    const existing = cards.find(other => other.printingId === entry.printingId);
    if (existing) existing.count += entry.count;
    else cards.push(entry);
  }
  cards.sort((a, b) => a.printingId - b.printingId);
  return { ...deck, cards };
}

export function contextualDeckNotes(deck, opponentRaces) {
  return (deck.contextualCards ?? []).map(rule =>
    `${rule.name} requires another ${rule.opponentRace} starting faction for this deck selection. ` +
    (opponentRaces.includes(rule.opponentRace)
      ? `Using ${rule.name}.`
      : `Using ${rule.fallbackName} instead.`)).join(' ');
}
