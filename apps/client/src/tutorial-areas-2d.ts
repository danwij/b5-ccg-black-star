import type { TutorialArea } from "@b5/protocol";
import type { TableLayoutModel } from "./table-layout";
import { tutorialAreaLabels, type TutorialTarget } from "./tutorial-highlight";
import type { PanelRect } from "./tutorial-panel-layout";

export function tutorialAreas2d(area: TutorialArea, layout: TableLayoutModel, resources: readonly PanelRect[], width: number): TutorialTarget[] {
  const label = tutorialAreaLabels[area];
  const mark = (rects: readonly PanelRect[], caption = label) => rects.map(rect => ({ ...rect, label: caption }));
  const boardY = layout.ownBoard[0]?.y ?? layout.ownDeck.y + layout.ownDeck.h - layout.cardH;
  const emptyBoard = { x: width * 0.46, y: boardY, w: layout.cardW * 1.8, h: layout.cardH };
  switch (area) {
    case "hand": return mark(layout.ownHand);
    case "innerCircle": return mark(layout.ownBoard.filter(card => card.card.zone === "innerCircle"));
    case "support":
    case "aftermath": {
      const cards = layout.ownBoard.filter(card => card.card.zone === "support" && (area !== "aftermath" || card.card.primaryType === "aftermath"));
      return mark(cards.length ? cards : [emptyBoard], `${label} · board row`);
    }
    // These widgets have a dedicated presentation in 3D. Point to the actual
    // renderer switch rather than marking an unrelated part of the 2D table.
    case "agenda":
    case "sharedInfluence":
    case "tensions": return mark(layout.hits.filter(hit => hit.id === "menu:graphics"), `${label} · switch to 3D to view`);
    case "deck": return mark([layout.ownDeck]);
    case "discard": return mark([layout.ownDiscard]);
    case "conflicts": return mark(layout.conflicts.length ? layout.conflicts : [{ x: width * 0.35, y: layout.prompt.y - 82, w: width * 0.3, h: 70 }]);
    case "opponent": return mark(layout.opponents.length ? layout.opponents.flatMap(lane => [lane.seat, ...lane.board, lane.deck, lane.discard]) : [{ x: width * 0.35, y: resources.reduce((bottom, rect) => Math.max(bottom, rect.y + rect.h), 0) + 36, w: width * 0.3, h: layout.cardH }]);
    case "resources": return mark(resources);
    case "controls": return mark([layout.prompt, ...layout.hits.filter(hit => hit.kind === "action" || hit.id === "menu:home" || hit.id === "menu:graphics")]);
  }
}
