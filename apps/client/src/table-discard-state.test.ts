import { expect, it, vi } from "vitest";
import { TableScreen } from "./table-screen";

it("notifies the host immediately when discard controls must be rebuilt", () => {
  const announcedSeats: Array<string | null> = [];
  const screen = new TableScreen({ onLeave: vi.fn(), onAction: vi.fn(), onInspect: vi.fn(),
    onViewChange: () => announcedSeats.push(screen.discardBrowserSeat()) });
  try {
    screen.openDiscard("seat-2");
    expect(announcedSeats).toEqual(["seat-2"]);
    screen.handleKey({ key: "Escape", preventDefault: vi.fn() } as unknown as KeyboardEvent);
    expect(announcedSeats).toEqual(["seat-2", null]);
    screen.openDiscard("seat-1"); screen.closeDiscard();
    expect(announcedSeats).toEqual(["seat-2", null, "seat-1", null]);
  } finally { screen.dispose(); }
});
