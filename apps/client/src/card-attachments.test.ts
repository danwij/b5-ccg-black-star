import { describe, expect, it, vi } from "vitest";
import type { PublicCard } from "@b5/rules-api";
import { cardAttachments } from "./card-attachments";
import { TablePreviewScreen } from "./table-preview/table-preview-screen";

function card(ref: string, attachedTo?: string, extra: Partial<PublicCard> = {}): PublicCard {
  return { viewRef: ref, name: ref, zone: "support", primaryType: "enhancement", hidden: false,
    attachedTo, ...extra } as PublicCard;
}

describe("card attachment inspection", () => {
  it("lists current visible attachments and links each child back to its parent", () => {
    const cards = [card("host"), card("weapon", "host"), card("training", "host"), card("nested", "weapon")];
    const before = structuredClone(cards);
    expect(cardAttachments(cards, "host").map(link => link.label)).toEqual(["View attachment: weapon", "View attachment: training"]);
    expect(cardAttachments(cards, "weapon").map(link => [link.relation, link.card.viewRef])).toEqual([["parent", "host"], ["attachment", "nested"]]);
    expect(cards).toEqual(before);
    cards[1].attachedTo = "other";
    expect(cardAttachments(cards, "host").map(link => link.card.viewRef)).toEqual(["training"]);
  });

  it("does not reveal hidden cards, hidden parents, or stale attachment metadata", () => {
    const cards = [card("host"), card("secret", "host", { hidden: true }), card("gone", "host", { zone: "discard" }),
      card("hand", "host", { zone: "hand" }), card("self", "self"), card("visible-child", "secret")];
    expect(cardAttachments(cards, "host")).toEqual([]);
    expect(cardAttachments(cards, "secret")).toEqual([]);
    expect(cardAttachments(cards, "visible-child")).toEqual([]);
    expect(cardAttachments(cards, "self")).toEqual([]);
  });

  it("opens related cards from a side preview through read-only inspection and rechecks stale links", () => {
    const inspect = vi.fn(), choose = vi.fn();
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    const cards = new Map([card("host"), card("child", "host")].map(card => [card.viewRef, card]));
    Object.assign(screen, {
      live: { presentation: { publicCards: cards }, onInspectCard: inspect, onCard: choose },
      sideImage: {}, sidePreview: {}, sideAttachments: { textBlock: {} },
    });
    const canvases = Reflect.get(screen, "faceCanvases") as Map<string, unknown>;
    for (const id of cards.keys()) canvases.set(id, { toDataURL: () => "data:image/png;base64,test" });
    const preview = (id: string) => Reflect.get(screen, "showSidePreview").call(screen, { definitionId: id, instanceId: id });
    preview("host");
    expect(Reflect.get(screen, "sideAttachments")).toMatchObject({ isVisible: true, textBlock: { text: "View attached cards (1)" } });
    screen.perform("preview:attachments");
    expect(inspect).toHaveBeenLastCalledWith("host");
    preview("child");
    screen.perform("preview:attachments");
    expect(inspect).toHaveBeenLastCalledWith("host");
    cards.get("child")!.attachedTo = undefined;
    inspect.mockClear();
    screen.perform("preview:attachments");
    expect(inspect).not.toHaveBeenCalled();
    expect(choose).not.toHaveBeenCalled();
    preview("host");
    expect(Reflect.get(screen, "sideAttachments").isVisible).toBe(false);
    Reflect.get(screen, "hideSidePreview").call(screen);
    expect(Reflect.get(screen, "sideAttachmentRef")).toBeNull();
  });
});
