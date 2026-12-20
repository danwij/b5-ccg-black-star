import { Container, Graphics, Text } from "pixi.js";
import { hitTest, type HitBox } from "./layout";
import { menuBackdrop, menuButton, menuHover, menuPanel } from "./menu-style";
import { activityLabel, type PresenceView } from "./presence";

export type HomeAction = "tutorial" | "rulebook" | "practice" | "catalog" | "lab" | "preview" | "host" | "join" | "reconnect" | "graphics" | "replay" | "users" | "logout" | "more" | "settings" | "music" | "score" | "listen" | "commands" | "follow" | "look" | "theme" | "panels" | "news" | "cards" | "size" | "back" | `part${number}` | `invite:${string}`;

/**
 * Canvas home: practice, private 2-player room, catalog, and reconnect.
 */
export class HomeScreen {
  readonly root = new Container();
  private readonly focusRing = new Graphics();
  private readonly hoverGlow = new Graphics();
  private hovered?: string;
  hits: HitBox[] = [];
  page = 0;

  show(width: number, height: number, status = "", canReconnect = false, graphics = "Full 3D", role: "admin" | "user" = "admin", settings = false, commands = false, musicEnabled = true, tutorialParts?: readonly string[], tableTheme = "Original", cardStyle = "Original", panels = "status right", news?: string, look = false, cardSize = "0%", musicScore = "Long Watch", listening = "Off", presence?: PresenceView, follow = true): void {
    for (const child of this.root.removeChildren()) if (child !== this.focusRing && child !== this.hoverGlow) child.destroy({ children: true });
    this.root.addChild(menuBackdrop(width, height));
    this.hovered = undefined;
    const phone = width < 900;
    const panelW = phone ? width - 48 : 420;
    const x = phone ? 24 : 48;
    const landscapePhone = phone && width >= 600 && height < 550;
    const shortPhone = phone && height < 700;
    let y = shortPhone ? 16 : phone ? 48 : 64;

    const title = new Text({
      text: settings && look ? "Table look" : settings ? "Settings" : tutorialParts ? "Learn to play" : "Babylon 5 CCG",
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: phone ? 28 : 36 },
    });
    title.x = x;
    title.y = y;
    this.root.addChild(title);
    y += shortPhone ? 40 : 48;

    const blurb = new Text({
      text: settings && look ? "The preview shows a sample match with your choices. Each theme keeps its own panel places." : settings ? "Match music is saved to your account." : tutorialParts ? "Start at the beginning, jump to a part, or read the rules." : role === "user" ? "Choose how to play." : "Choose how to play. 3D Table Preview is a visual demo.",
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: shortPhone ? 14 : 16, wordWrap: true, wordWrapWidth: panelW },
    });
    blurb.x = x;
    blurb.y = y;
    this.root.addChild(blurb);
    y += blurb.height + (shortPhone ? 12 : 20);

    const entries = [
      { id: "menu:tutorial", label: "Learn to play" },
      { id: "menu:practice", label: "Practice against computer" },
      { id: "menu:host", label: "Host private table" },
      { id: "menu:join", label: "Join with code" },
      { id: "menu:replay", label: "Recorded games" },
      { id: "menu:catalog", label: "Card catalog" },
      { id: "menu:lab", label: "Mechanic lab" },
      { id: "menu:preview", label: "3D Table Preview" },
      { id: "menu:settings", label: "Settings" },
    ];
    if (role === "user") {
      const allowed = new Set(["menu:tutorial", "menu:practice", "menu:host", "menu:join", "menu:catalog", "menu:settings"]);
      for (let i = entries.length - 1; i >= 0; i--) if (!allowed.has(entries[i].id)) entries.splice(i, 1);
    } else entries.push({ id: "menu:users", label: "Administration" });
    entries.push({ id: "menu:logout", label: "Log out" });
    if (settings) entries.splice(0, entries.length,
      { id: "menu:graphics", label: `Graphics: ${graphics}` },
      { id: "menu:look", label: `Table look: ${tableTheme}, ${cardStyle} cards` },
      { id: "menu:music", label: `Match music: ${musicEnabled ? "On" : "Off"}` },
      { id: "menu:score", label: `Music score: ${musicScore}` },
      { id: "menu:listen", label: `Listen to score: ${listening}` },
      { id: "menu:follow", label: `Follow active player: ${follow ? "On" : "Off"}` },
      ...(role === "admin" ? [{ id: "menu:commands", label: `Match command menu: ${commands ? "On" : "Off"}` }] : []),
      { id: "menu:back", label: "Back to main menu" });
    // The table's look has a section of its own, shown beside a preview of the table.
    if (settings && look) entries.splice(0, entries.length,
      { id: "menu:theme", label: `Table theme: ${tableTheme}` },
      // Each theme keeps its own places, so both rows name the theme they change; only a theme with a news strip has one to place.
      { id: "menu:panels", label: `${tableTheme} panels: ${panels}` },
      ...(news ? [{ id: "menu:news", label: `${tableTheme} news strip: ${news}` }] : []),
      { id: "menu:cards", label: `Card style: ${cardStyle}` },
      { id: "menu:size", label: `Card size: ${cardSize}` },
      { id: "menu:back", label: "Back to settings" });
    if (tutorialParts) entries.splice(0, entries.length,
      ...tutorialParts.map((title, index) => ({ id: `menu:part${index + 1}`, label: `${index + 1}. ${title}` })),
      { id: "menu:rulebook", label: "Rulebook" },
      { id: "menu:back", label: "Back to main menu" });
    if (!settings && !tutorialParts) entries.unshift(...(presence?.invites ?? []).map(invite => ({ id: `menu:invite:${invite.code}`, label: `Join ${invite.from}'s table` })));
    if (canReconnect && !settings && !tutorialParts) entries.unshift({ id: "menu:reconnect", label: "Reconnect to match" });
    const columns = landscapePhone ? 2 : 1;
    const maxRows = Math.max(2, Math.floor((height - y - 16) / (phone ? 48 : 56)));
    const capacity = columns * maxRows;
    if (entries.length > capacity) {
      const count = capacity - 1, pages = Math.ceil(entries.length / count);
      this.page %= pages;
      entries.splice(0, entries.length, ...entries.slice(this.page * count, (this.page + 1) * count),
        { id: "menu:more", label: this.page === pages - 1 ? "Back to first menu page" : "More menu options" });
    } else this.page = 0;
    const rows = Math.ceil(entries.length / columns);
    const phonePitch = Math.max(44, Math.min(56, (height - y - 16) / rows));
    this.hits = entries.map((entry, index) => ({
      id: entry.id,
      x: x + index % columns * ((panelW + 12) / columns),
      y: phone ? y + Math.floor(index / columns) * phonePitch : y + index * Math.min(56, Math.max(34, (height - y - 30) / entries.length)),
      w: (panelW - (columns - 1) * 12) / columns,
      h: phone ? Math.max(44, Math.min(48, phonePitch - 4)) : Math.min(48, Math.max(30, (height - y - 30) / entries.length - 6)),
      label: entry.label,
      kind: "menu" as const,
    }));
    const play = new Set(["menu:reconnect", "menu:tutorial", "menu:practice", "menu:host", "menu:join", "menu:part1"]);
    const quiet = new Set(["menu:logout", "menu:back", "menu:more"]);
    for (const hit of this.hits) this.root.addChild(menuButton(hit, play.has(hit.id) || hit.id.startsWith("menu:invite:") ? "primary" : quiet.has(hit.id) ? "quiet" : "normal"));

    const last = this.hits[this.hits.length - 1];
    if (!phone && last) this.root.addChildAt(menuPanel(x - 24, 40, panelW + 48, Math.min(height - 48, last.y + last.h + (status ? 64 : 24) - 40)), 1);
    this.root.addChild(new Graphics().rect(x, y - (shortPhone ? 7 : 11), 72, 2).fill(0xe0bd6a));
    if (status && last) {
      const note = new Text({
        text: status,
        style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
      });
      note.x = x;
      note.y = last.y + last.h + 16;
      this.root.addChild(note);
    }
    this.root.addChild(this.hoverGlow.clear(), this.focusRing.clear());
    // Where a preview of the table fits: beside the menu, or under it on a narrow screen.
    const under = (last ? last.y + last.h : y) + 16;
    this.previewArea = phone ? { x: 24, y: under, w: width - 48, h: height - under - 16 } : { x: x + panelW + 48, y: 40, w: width - x - panelW - 72, h: height - 80 };
    if (presence && !settings && !tutorialParts) this.showPlayers(presence, phone && status ? { ...this.previewArea, y: this.previewArea.y + 40, h: this.previewArea.h - 40 } : this.previewArea);
  }

  /** Who else is signed in and what each is doing, in as many lines as fit. */
  private showPlayers(presence: PresenceView, area: { x: number; y: number; w: number; h: number }): void {
    const w = Math.min(area.w, 360), lineH = 24, rows = Math.floor((area.h - 64) / lineH);
    if (w < 200 || rows < 1) return;
    const lines = presence.users.length ? presence.users.map(activityLabel) : ["No one else is online."];
    const shown = lines.length > rows ? [...lines.slice(0, rows - 1), `and ${lines.length - rows + 1} more`] : lines;
    this.root.addChildAt(menuPanel(area.x, area.y, w, 56 + shown.length * lineH), 1);
    const heading = new Text({ text: "PLAYERS ONLINE", style: { fill: "#9ebcb8", fontFamily: "Georgia, serif", fontSize: 13 } });
    heading.position.set(area.x + 18, area.y + 16);
    this.root.addChild(heading);
    shown.forEach((line, index) => {
      const text = new Text({ text: line, style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 15, wordWrap: true, wordWrapWidth: w - 36 } });
      text.position.set(area.x + 18, area.y + 42 + index * lineH);
      this.root.addChild(text);
    });
  }
  previewArea = { x: 0, y: 0, w: 0, h: 0 };

  /** Highlights the button under the pointer; true when the highlight changed. */
  hover(x: number, y: number): boolean {
    const hit = hitTest(this.hits, x, y) ?? undefined;
    if (hit?.id === this.hovered) return false;
    this.hovered = hit?.id;
    menuHover(this.hoverGlow, hit);
    return true;
  }

  focus(id?: string): void {
    this.focusRing.clear();
    const hit = this.hits.find(entry => entry.id === id);
    if (hit) this.focusRing.roundRect(hit.x + 2, hit.y + 2, hit.w - 4, hit.h - 4, 5).stroke({ color: 0xf4e7c5, width: 2 });
  }

  hit(x: number, y: number): HomeAction | null {
    const box = hitTest(this.hits, x, y);
    if (box?.id === "menu:settings") return "settings";
    if (box?.id === "menu:music") return "music";
    if (box?.id === "menu:score") return "score";
    if (box?.id === "menu:listen") return "listen";
    if (box?.id === "menu:commands") return "commands";
    if (box?.id === "menu:follow") return "follow";
    if (box?.id === "menu:look") return "look";
    if (box?.id === "menu:theme") return "theme";
    if (box?.id === "menu:panels") return "panels";
    if (box?.id === "menu:news") return "news";
    if (box?.id === "menu:cards") return "cards";
    if (box?.id === "menu:size") return "size";
    if (box?.id === "menu:back") return "back";
    if (box?.id === "menu:more") return "more";
    if (box?.id === "menu:users") return "users";
    if (box?.id === "menu:logout") return "logout";
    if (box?.id === "menu:tutorial") return "tutorial";
    if (box?.id === "menu:rulebook") return "rulebook";
    if (box?.id.startsWith("menu:part") || box?.id.startsWith("menu:invite:")) return box.id.slice(5) as HomeAction;
    if (box?.id === "menu:graphics") return "graphics";
    if (box?.id === "menu:practice") return "practice";
    if (box?.id === "menu:replay") return "replay";
    if (box?.id === "menu:host") return "host";
    if (box?.id === "menu:join") return "join";
    if (box?.id === "menu:catalog") return "catalog";
    if (box?.id === "menu:lab") return "lab";
    if (box?.id === "menu:preview") return "preview";
    if (box?.id === "menu:reconnect") return "reconnect";
    return null;
  }

  dispose(): void {
    this.root.destroy({ children: true });
  }
}
