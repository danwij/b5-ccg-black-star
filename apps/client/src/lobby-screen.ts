import { Container, Graphics, Text } from "pixi.js";
import type { LobbyView } from "@b5/protocol";
import type { SeatObservation } from "@b5/rules-api";
import { hitTest, type HitBox } from "./layout";

export type LobbyAction = "ready" | "opening" | "home";

/**
 * Setup shell before the dual-sided table: acknowledge, Phase-2 deck, opening hand.
 */
export class LobbyScreen {
  readonly root = new Container();
  hits: HitBox[] = [];

  show(width: number, height: number, lobby: LobbyView | null, observation: SeatObservation | null, status: string): void {
    this.root.removeChildren();
    const phone = width < 900;
    const x = phone ? 24 : 48;
    const panelW = phone ? width - 48 : 440;
    let y = 48;

    const title = new Text({
      text: lobby?.practice === false ? "Private table" : "Practice lobby",
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 28 },
    });
    title.x = x;
    title.y = y;
    this.root.addChild(title);
    y += 44;

    const codeLine = lobby?.privateCode ? `\nJoin code: ${lobby.privateCode}` : "";
    const rules = lobby?.rulesTitle ?? "Published original rules";
    const detail = new Text({
      text: `${status || "Preparing seat…"}\n${rules}${codeLine}${lobby?.matchId ? `\nMatch ${lobby.matchId.slice(0, 8)}…` : ""}`,
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 15, wordWrap: true, wordWrapWidth: panelW },
    });
    detail.x = x;
    detail.y = y;
    this.root.addChild(detail);
    y += lobby?.privateCode ? 110 : 88;

    if (lobby) {
      for (const seat of lobby.seats) {
        const line = new Text({
          text: `${seat.displayName} · ${seat.race}${seat.designations?.length ? ` [${seat.designations.join(", ")}]` : ""} · ${seat.controller}${seat.deckReady ? " · deck ready" : ""}${seat.acknowledged ? " · acknowledged" : ""}`,
          style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
        });
        line.x = x;
        line.y = y;
        this.root.addChild(line);
        y += 28;
      }
      y += 16;
      if (lobby.practice === false && lobby.seats.filter((seat) => seat.controller === "human").length < 2) {
        const wait = new Text({
          text: "Waiting for the second player to join with the code…",
          style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
        });
        wait.x = x;
        wait.y = y;
        this.root.addChild(wait);
        y += 36;
      }
    }

    this.hits = [{ id: "menu:home", x: width - 150, y: 16, w: 130, h: 36, label: "Leave", kind: "menu" }];
    const setup = !observation || observation.status === "setup";
    const readyForDeck = !lobby || lobby.practice !== false || lobby.seats.filter((seat) => seat.controller === "human").length >= 2;
    if (setup && readyForDeck) {
      this.hits.push({ id: "menu:ready", x, y, w: panelW, h: 48, label: "Acknowledge and submit Phase-2 deck", kind: "menu" });
      y += 60;
      if (observation && observation.hand.length > 0) {
        this.hits.push({ id: "menu:opening", x, y, w: panelW, h: 48, label: "Select opening cards", kind: "menu" });
      }
    }

    for (const hit of this.hits) {
      const row = new Graphics();
      row.roundRect(hit.x, hit.y, hit.w, hit.h, 6).fill(hit.id === "menu:home" ? 0x2a3d32 : 0x3d5c49);
      this.root.addChild(row);
      const label = new Text({
        text: hit.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14 },
      });
      label.x = hit.x + 14;
      label.y = hit.y + (hit.h - 18) / 2;
      this.root.addChild(label);
    }
  }

  hit(x: number, y: number): LobbyAction | null {
    const box = hitTest(this.hits, x, y);
    if (box?.id === "menu:ready") return "ready";
    if (box?.id === "menu:opening") return "opening";
    if (box?.id === "menu:home") return "home";
    return null;
  }

  dispose(): void {
    this.root.destroy({ children: true });
  }
}
