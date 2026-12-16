import { expect, it, vi } from "vitest";
import { savedBoard } from "./recordings/saved-board";
import { TableScreen } from "./table-screen";
import { layoutMatchTable } from "./table-layout";
import { TablePreviewScreen } from "./table-preview/table-preview-screen";
import { createDemoState } from "./table-preview/demo-state";
import { liveMatchView } from "./table-preview/live-match-view";
import { phoneActions } from "./table-preview/phone-table";
import { MatchSession } from "./match-session";
import { matchResult } from "./match-result";

it.each([[390, 844], [1280, 800]])("opens the shared menu from the 2D pointer/touch target at %sx%s", (width, height) => {
  const observation = savedBoard("tutorial-table");
  const layout = layoutMatchTable(width, height, observation, 0, 0, true);
  const hit = layout.hits.find(hit => hit.id === "menu:home")!;
  expect(hit.label).toBe("Game menu");
  expect(hit.x).toBeGreaterThanOrEqual(0);
  expect(hit.x + hit.w).toBeLessThanOrEqual(width);
  const openMenu = vi.fn();
  const screen = Object.create(TableScreen.prototype) as TableScreen;
  Object.assign(screen, { hits: layout.hits, resourcesTop: 0, resourcesBottom: 0,
    browsingDiscardSeat: null, handlers: { onLeave: openMenu } });
  const x = hit.x + hit.w / 2, y = hit.y + hit.h / 2;
  expect(screen.touchTarget(x, y)).toBe("menu:home");
  screen.handlePointer(x, y);
  expect(openMenu).toHaveBeenCalledOnce();
});

it.each(["full", "reduced"] as const)("opens the shared menu from %s 3D, including the phone More sheet", quality => {
  const observation = savedBoard("tutorial-table");
  const openMenu = vi.fn();
  const live = liveMatchView(observation, [], "", quality, null, undefined,
    id => { if (id === "leave") openMenu(); }, () => {});
  const screen = new TablePreviewScreen({} as HTMLCanvasElement, { onExit: vi.fn(), onAccessibility: vi.fn(), onContextLost: vi.fn() });
  Object.assign(screen, { state: createDemoState([]), live });
  for (const compact of [false, true]) {
    Reflect.set(screen, "chromeLayout", () => ({ compact }));
    const actions = screen.getActions();
    expect(actions).toContainEqual({ id: "leave", label: "Game menu", disabled: false });
    if (compact) expect(phoneActions(actions, "more", new Set())).toContainEqual({ id: "leave", label: "Game menu", disabled: false });
    screen.perform("leave");
  }
  expect(openMenu).toHaveBeenCalledTimes(2);
});

it("sends the shared concede command at the observed version and shows the loss", () => {
  const session = new MatchSession();
  session.lobby = { matchId: "tutorial", seats: [{ seatId: "seat-1", controller: "human" },
    { seatId: "seat-2", controller: "computer" }] } as NonNullable<MatchSession["lobby"]>;
  session.observation = savedBoard("tutorial-table");
  const version = session.observation.version;
  const send = vi.fn(message => {
    expect(message.type).toBe("submitCommand");
    expect(message.command).toMatchObject({ kind: "finishGame", expectedVersion: version });
  });
  Reflect.set(session, "send", send);
  expect(session.canFinishGame()).toBe(true);
  session.finishGame();
  expect(send).toHaveBeenCalledOnce();
  session.observation = savedBoard("tutorial-conceded");
  expect(matchResult(session.observation)?.announcement).toContain("counts as a loss");
  expect(session.canFinishGame()).toBe(false);
  session.finishGame();
  expect(send).toHaveBeenCalledOnce();
});
