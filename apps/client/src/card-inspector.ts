import { CanvasTextMetrics, Container, Graphics, Rectangle, Text, TextStyle, type FederatedPointerEvent } from "pixi.js";
import { CARD_FRAME_HEIGHT, CARD_FRAME_WIDTH, type OwnerCardFace } from "@b5/card-catalog/face";
import { formatCardPlainText } from "./card-text-fit";
import { composeCard } from "./card-view";
import { damageLesson, damageLessonText } from "./damage-lesson";
import type { MatchCardFace } from "./public-card-face";

export interface CardInspectorHandle {
  root: Container;
  plainText: string;
  dispose: () => void;
  focusAction?: (index: number) => void;
}

export interface CardInspectorOptions {
  navigation?: { label: string; previous: () => void; next: () => void };
  actions?: Array<{ label: string; invoke: () => void }>;
  /** Outer-panel header. Defaults to the card name. Catalog passes the printing edition. */
  headerText?: string;
  /** Esc hint under the card. Catalog large view omits it. */
  showUtilityRow?: boolean;
}

function typeLine(card: OwnerCardFace): string {
  if (card.race) return `${card.race} ${card.primaryType}`;
  return card.subtype ? `${card.primaryType} ${card.subtype}` : card.primaryType;
}

/** Card-search enlarged face. Catalog passes showUtilityRow false. */
export function enlargedCardSize(
  width: number,
  height: number,
  options: { showUtilityRow?: boolean; extraTop?: number } = {},
): { cardW: number; cardH: number } {
  const showUtilityRow = options.showUtilityRow ?? false;
  const phone = width < 800;
  const topChrome = 96 + (options.extraTop ?? 0);
  const bottomChrome = showUtilityRow ? 60 : 20;
  const margin = phone ? 12 : 24;
  const short = width < 1000 && width > height && height < 500;
  const maxCardH = Math.max(short ? 40 : 200, height - margin * 2 - topChrome - bottomChrome);
  const maxCardW = Math.max(160, width - margin * 2 - 24);
  const byHeight = maxCardH * (CARD_FRAME_WIDTH / CARD_FRAME_HEIGHT);
  const cardW = Math.min(phone ? maxCardW : 440, maxCardW, byHeight);
  const cardH = cardW * (CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH);
  return { cardW, cardH };
}

/** Canvas inspector: large composed card face with compact chrome (not a full-height empty panel). */
export async function buildCardInspector(
  card: MatchCardFace,
  width: number,
  height: number,
  onClose: () => void,
  onRender?: () => void,
  options: CardInspectorOptions = {},
): Promise<CardInspectorHandle> {
  const showUtilityRow = options.showUtilityRow !== false;
  const phone = width < 800;
  const actions = options.actions ?? [];
  const landscape = actions.length > 0 && (width >= 1000 || (width > height && height < 500));
  const lesson = card.damageReadout ? damageLesson(card.damageReadout) : null;
  const lessonBody = lesson ? damageLessonText(lesson) : "";
  const lessonWrap = Math.max(160, Math.min(width - (phone ? 24 : 48) * 2, phone ? width - 48 : 488) - 32);
  const lessonStyle = new TextStyle({
    fill: card.damageReadout?.kind === "neutralized" ? "#ffb4a2" : "#ffe08a",
    fontFamily: "Arial, Helvetica, sans-serif",
    fontSize: 14,
    fontWeight: "700",
    wordWrap: true,
    wordWrapWidth: lessonWrap,
  });
  const lessonHeight = lessonBody ? Math.ceil(CanvasTextMetrics.measureText(lesson!.title, lessonStyle).height) + 12 : 0;
  const readable = Boolean(card.readableText || lessonBody);
  const extraTop = lessonHeight + (lessonHeight && card.rulings?.length ? 44 : 0) + (readable ? 12 : 0);
  const topChrome = 96 + extraTop;
  const bottomChrome = showUtilityRow || options.navigation ? 60 : 20;
  const margin = landscape || phone ? 12 : 24;
  // Keep the decision readable even when the card shrinks to fit a short viewport.
  const actionPanelW = landscape ? width - margin * 2 : Math.min(width - margin * 2, phone ? width - margin * 2 : 488);
  const landscapeCardH = Math.max(40, height - margin * 2 - topChrome - bottomChrome);
  const landscapeCardW = Math.min(actionPanelW * 0.4, landscapeCardH * CARD_FRAME_WIDTH / CARD_FRAME_HEIGHT);
  const actionWidth = landscape ? actionPanelW - landscapeCardW - 64 : actionPanelW - 32;
  const actionStyle = new TextStyle({ fill: "#f7f3ea", fontFamily: "Arial", fontSize: 13,
    wordWrap: true, wordWrapWidth: actionWidth - 20 });
  const rowHeights = actions.map(action => Math.max(44, Math.ceil(CanvasTextMetrics.measureText(action.label, actionStyle).height) + 16));
  const actionHeight = actions.length && !landscape ? Math.min(Math.max(112, height * 0.36), rowHeights.reduce((sum, h) => sum + h + 6, 0) + 60) : 0;
  const { cardW, cardH } = landscape ? { cardW: landscapeCardW, cardH: landscapeCardW * CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH }
    : enlargedCardSize(width, height - actionHeight, { showUtilityRow: showUtilityRow || Boolean(options.navigation), extraTop });

  const panelW = landscape ? actionPanelW : actions.length ? actionPanelW : Math.min(width - margin * 2, Math.max(cardW + 40, phone ? width - margin * 2 : cardW + 48));
  const panelH = landscape ? height - margin * 2 : Math.min(height - margin * 2, cardH + topChrome + bottomChrome + actionHeight);
  const panelX = (width - panelW) / 2;
  const panelY = Math.max(margin, (height - panelH) / 2);

  const plainText = [formatCardPlainText({
    name: card.name,
    typeLine: typeLine(card),
    boldText: card.boldText,
    rulesText: card.readableText ?? card.rulesText,
    flavorText: card.flavorText,
  }), lessonBody].filter(Boolean).join("\n\n");

  const root = new Container();
  root.eventMode = "static";
  root.sortableChildren = true;
  root.zIndex = 1000;

  const dim = new Graphics();
  dim.rect(0, 0, width, height).fill({ color: 0x000000, alpha: 0.55 });
  dim.eventMode = "static";
  dim.on("pointertap", onClose);
  root.addChild(dim);

  const panel = new Graphics();
  panel.roundRect(panelX, panelY, panelW, panelH, 8).fill(0x1a2420);
  panel.eventMode = "static";
  panel.on("pointertap", (event) => event.stopPropagation());
  root.addChild(panel);

  const close = new Container();
  close.position.set(panelX + panelW - 52, panelY + 12);
  close.addChild(new Graphics().roundRect(0, 0, 36, 32, 4).fill(0x3d5c49));
  // The cross and background share one touch target; decorative text must not intercept taps.
  close.hitArea = new Rectangle(-4, -6, 44, 44);
  close.interactiveChildren = false;
  close.eventMode = "static";
  close.cursor = "pointer";
  close.on("pointertap", (event) => {
    event.stopPropagation();
    onClose();
  });
  root.addChild(close);
  const closeLabel = new Text({
    text: "✕",
    style: { fill: "#f7f3ea", fontFamily: "Arial, sans-serif", fontSize: 16 },
  });
  closeLabel.anchor.set(0.5);
  closeLabel.position.set(18, 16);
  close.addChild(closeLabel);

  const title = new Text({
    text: options.headerText ?? card.name,
    style: {
      fill: "#f4e7c5",
      fontFamily: "Georgia, serif",
      fontSize: phone ? 18 : 20,
      fontWeight: "700",
      wordWrap: true,
      wordWrapWidth: panelW - 80,
    },
  });
  title.x = panelX + 16;
  title.y = panelY + 14;
  root.addChild(title);

  if (lessonBody) {
    const lessonLabel = new Text({
      text: lesson!.title,
      style: lessonStyle,
    });
    lessonLabel.x = panelX + 16;
    lessonLabel.y = panelY + 48;
    root.addChild(lessonLabel);
  }

  const face = await composeCard(card, cardW, onRender);
  face.x = landscape && actions.length ? panelX + 16 : panelX + (panelW - cardW) / 2;
  face.y = panelY + topChrome;
  face.eventMode = "static";
  face.on("pointertap", (event) => event.stopPropagation());
  root.addChild(face);

  if (options.navigation) {
    const navigation = options.navigation;
    const y = face.y + cardH + 8;
    const buttonWidth = panelW < 336 ? 44 : 84;
    const button = (label: string, x: number, invoke: () => void) => {
      const control = new Container(); control.position.set(x, y);
      control.addChild(new Graphics().roundRect(0, 0, buttonWidth, 44, 4).fill(0x3d5c49));
      const caption = new Text({ text: label, style: { fill: "#f7f3ea", fontFamily: "Arial", fontSize: 14 } });
      caption.anchor.set(0.5); caption.position.set(buttonWidth / 2, 22); control.addChild(caption);
      control.eventMode = "static"; control.cursor = "pointer";
      control.on("pointertap", event => { event.stopPropagation(); invoke(); });
      root.addChild(control);
    };
    button(buttonWidth === 44 ? "←" : "← Previous", panelX + 16, navigation.previous);
    button(buttonWidth === 44 ? "→" : "Next →", panelX + panelW - buttonWidth - 16, navigation.next);
    const position = new Text({ text: navigation.label, style: { fill: "#c8d2c4", fontFamily: "Arial", fontSize: 14 } });
    position.anchor.set(0.5); position.position.set(width / 2, y + 22); root.addChild(position);
    let start: { x: number; y: number; pointerId: number } | undefined;
    face.on("pointerdown", (event: FederatedPointerEvent) => {
      if (event.button !== 0) return;
      start = { x: event.global.x, y: event.global.y, pointerId: event.pointerId };
    });
    const finish = (event: FederatedPointerEvent) => {
      if (!start || start.pointerId !== event.pointerId) return;
      const dx = event.global.x - start.x, dy = event.global.y - start.y;
      start = undefined;
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      event.stopPropagation();
      if (dx < 0) navigation.next(); else navigation.previous();
    };
    face.on("pointerup", finish);
    face.on("pointerupoutside", finish);
    face.on("pointercancel", () => { start = undefined; });
  }

  const rulings = card.rulings ?? [];
  let removeRulingKeyboard = () => {};
  if (rulings.length || readable) {
    let controls: Array<{ control: Container; action: () => void }> = [];
    let focused = -1;
    const button = (parent: Container, label: string, x: number, y: number, w: number, action: () => void) => {
      const activate = () => {
        action();
        onRender?.();
      };
      const control = new Container();
      control.addChild(new Graphics().roundRect(0, 0, w, readable ? 44 : 36, 4).fill(0x3d5c49));
      const caption = new Text({ text: label, style: { fill: "#f7f3ea", fontSize: 14, fontFamily: "Arial" } });
      caption.position.set(10, readable ? 13 : 9);
      control.addChild(caption);
      control.position.set(x, y);
      control.eventMode = "static";
      control.cursor = "pointer";
      control.on("pointertap", (event) => { event.stopPropagation(); activate(); });
      parent.addChild(control);
      controls.push({ control, action: activate });
    };
    let page = readable ? -1 : 0;
    const overlay = new Container();
    overlay.zIndex = 10;
    overlay.visible = false;
    root.addChild(overlay);
    const showRuling = () => {
      controls = controls.filter(({ control }) => control.parent !== overlay);
      focused = -1;
      overlay.removeChildren().forEach((child) => child.destroy({ children: true }));
      overlay.visible = true;
      const background = new Graphics().roundRect(panelX, panelY, panelW, panelH, 8).fill(0x1a2420);
      background.eventMode = "static";
      background.on("pointertap", (event) => event.stopPropagation());
      overlay.addChild(background);
      const ruling = page >= 0 ? rulings[page] : undefined;
      const viewport = new Container();
      viewport.position.set(panelX + 16, panelY + 58);
      const viewHeight = Math.max(40, panelH - (ruling ? 166 : 90));
      const mask = new Graphics().rect(panelX + 16, panelY + 58, panelW - 32, viewHeight).fill(0xffffff);
      overlay.addChild(mask, viewport);
      viewport.mask = mask;
      const content = new Text({
        text: ruling ? `${ruling.kind.toUpperCase()} ${page + 1}/${rulings.length}\n${card.name}\n\n${ruling.text}\n\nRuleset: ${ruling.ruleset}\n${ruling.sourceTitle}\n${ruling.locator}\nRuling date: ${ruling.rulingDate ?? "not recorded"}` : plainText,
        style: { fill: "#f7f3ea", fontSize: 16, fontFamily: "Arial", wordWrap: true, wordWrapWidth: panelW - 40 },
      });
      viewport.addChild(content);
      const scroll = (amount: number) => { content.y = Math.max(Math.min(0, viewHeight - content.height), Math.min(0, content.y + amount)); };
      viewport.eventMode = "static";
      viewport.on("wheel", event => { event.preventDefault(); event.stopPropagation(); scroll(-event.deltaY); onRender?.(); });
      let drag: { id: number; y: number } | undefined;
      viewport.on("pointerdown", event => { drag = { id: event.pointerId, y: event.global.y }; event.stopPropagation(); });
      viewport.on("pointermove", event => {
        if (drag?.id !== event.pointerId) return;
        scroll(event.global.y - drag.y); drag.y = event.global.y; onRender?.();
      });
      for (const name of ["pointerup", "pointerupoutside", "pointercancel"] as const) viewport.on(name, () => { drag = undefined; });
      button(overlay, "Back to card", panelX + 16, panelY + 12, 130, () => { overlay.visible = false; });
      button(overlay, "↑", panelX + panelW - (readable ? 112 : 100), panelY + 12, readable ? 44 : 36, () => scroll(120));
      button(overlay, "↓", panelX + panelW - (readable ? 60 : 56), panelY + 12, readable ? 44 : 36, () => scroll(-120));
      if (ruling) button(overlay, "Open citation", panelX + 16, panelY + panelH - 100, 140, () => {
        const url = new URL(ruling.sourceUrl, window.location.origin);
        if (url.protocol === "https:" || (url.origin === window.location.origin && url.pathname.startsWith("/sources/"))) {
          window.open(url.href, "_blank", "noopener,noreferrer");
        }
      });
      if (ruling) {
        button(overlay, "Previous", panelX + 16, panelY + panelH - 52, 100, () => { page = (page + rulings.length - 1) % rulings.length; showRuling(); });
        button(overlay, "Next", panelX + panelW - 116, panelY + panelH - 52, 100, () => { page = (page + 1) % rulings.length; showRuling(); });
      }
    };
    const readerWidth = readable && rulings.length ? (panelW - 40) / 2 : panelW - 32;
    const readerY = lessonHeight ? panelY + 44 + lessonHeight : panelY + 54;
    if (rulings.length) button(root, `Rulings (${rulings.length}) · open`, panelX + 16, readerY, readable ? readerWidth : 210, () => { page = 0; showRuling(); });
    if (readable) button(root, "Read rules / status", panelX + 16 + (rulings.length ? readerWidth + 8 : 0), readerY, readerWidth, () => { page = -1; showRuling(); });
    // Keep the ruling panel above the card and its trigger.
    root.setChildIndex(overlay, root.children.length - 1);
    const keyboard = (event: KeyboardEvent) => {
      if ((actions.length || options.navigation) && !overlay.visible) return; // Let native controls retain keyboard access.
      const available = controls.filter(({ control }) => overlay.visible ? control.parent === overlay : control.parent === root);
      if (event.key === "Tab") {
        event.preventDefault();
        event.stopImmediatePropagation();
        focused = (focused + (event.shiftKey ? -1 : 1) + available.length) % available.length;
        controls.forEach(({ control }) => { control.alpha = 1; });
        available[focused]!.control.alpha = 0.65;
        onRender?.();
      } else if ((event.key === "Enter" || event.key === " ") && focused >= 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        available[focused]?.action();
      } else if (event.key === "Escape" && overlay.visible) {
        event.preventDefault();
        event.stopImmediatePropagation();
        overlay.visible = false;
        focused = -1;
        onRender?.();
      }
    };
    window.addEventListener("keydown", keyboard, true);
    removeRulingKeyboard = () => window.removeEventListener("keydown", keyboard, true);
  }

  if (showUtilityRow && !options.navigation) {
    const hint = new Text({
      text: "Esc closes",
      style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 12 },
    });
    hint.anchor.set(1, 0.5);
    hint.x = panelX + panelW - 16;
    hint.y = face.y + cardH + 28;
    root.addChild(hint);
  }

  let removeActionKeyboard = () => {};
  let focusAction: ((index: number) => void) | undefined;
  if (actions.length) {
    const actionLayer = new Container();
    root.addChild(actionLayer);
    const x = landscape ? face.x + cardW + 32 : panelX + 16;
    const y = landscape ? panelY + topChrome : panelY + panelH - actionHeight;
    const viewportHeight = Math.max(44, (landscape ? panelY + panelH - 16 - y : actionHeight) - 52);
    const content = new Container();
    const clip = new Graphics().rect(x, y, actionWidth, viewportHeight).fill(0xffffff);
    actionLayer.addChild(clip, content); content.mask = clip;
    const offsets: number[] = [];
    let total = 0, scroll = 0, drag: {y:number; scroll:number; moved:boolean} | undefined;
    const buttons: Container[] = [];
    const update = () => { content.y = -scroll; onRender?.(); };
    const move = (delta: number) => { scroll = Math.max(0, Math.min(Math.max(0, total - viewportHeight), scroll + delta)); update(); };
      const button = (label: string, x: number, y: number, w: number, h: number, invoke: () => void) => {
        const control = new Container();
        control.position.set(x, y);
        control.addChild(new Graphics().roundRect(0, 0, w, h, 4).fill(0x3d5c49));
        const text = new Text({ text: label, style: { fill: "#f7f3ea", fontFamily: "Arial", fontSize: 13, wordWrap: true, wordWrapWidth: w - 20 } });
        text.position.set(10, 8); control.addChild(text);
        control.eventMode = "static"; control.cursor = "pointer";
        control.on("pointertap", event => { event.stopPropagation(); if (!drag?.moved) invoke(); });
        content.addChild(control); buttons.push(control);
      };
    actions.forEach((action, index) => {
      offsets.push(total); button(action.label, x, y + total, actionWidth, rowHeights[index]!, action.invoke);
      total += rowHeights[index]! + 6;
    });
    // The clipped viewport owns touch gestures so a scroll cannot submit an action.
    content.eventMode = "static";
    content.on("wheel", event => { event.stopPropagation(); move(event.deltaY); });
    content.on("pointerdown", event => { drag = {y:event.global.y, scroll, moved:false}; });
    content.on("globalpointermove", event => {
      if (!drag || !event.buttons) return;
      const distance = event.global.y - drag.y;
      if (Math.abs(distance) > 8) drag.moved = true;
      if (drag.moved) { scroll = Math.max(0, Math.min(Math.max(0, total - viewportHeight), drag.scroll - distance)); update(); }
    });
    content.on("pointercancel", () => { if (drag) drag.moved = true; });
    const scrollControl = (label: string, bx: number, delta: number) => {
      const control = new Container(); control.position.set(bx, y + viewportHeight + 4);
      control.addChild(new Graphics().roundRect(0, 0, 72, 44, 4).fill(0x3d5c49));
      const text = new Text({text:label,style:{fill:"#f7f3ea",fontSize:16}}); text.position.set(24, 10); control.addChild(text);
      control.eventMode = "static"; control.cursor = "pointer";
      control.on("pointertap", event => {event.stopPropagation(); move(delta);}); actionLayer.addChild(control);
    };
    if (total > viewportHeight) {
      scrollControl("↑", x, -viewportHeight * 0.8);
      scrollControl("↓", x + actionWidth - 72, viewportHeight * 0.8);
      const hint = new Text({text:`${actions.length} choices · scroll`,style:{fill:"#c8d2c4",fontSize:12}});
      hint.anchor.set(0.5); hint.position.set(x + actionWidth / 2, y + viewportHeight + 26); actionLayer.addChild(hint);
    }
    focusAction = index => {
      if (!buttons[index]) return;
      const offset = offsets[index]!, bottom = offset + rowHeights[index]!;
      if (offset < scroll) scroll = offset;
      else if (bottom > scroll + viewportHeight) scroll = bottom - viewportHeight;
      buttons.forEach((button, i) => {button.alpha = i === index ? 0.65 : 1;}); update();
    };
    const keyboard = (event: KeyboardEvent) => {
      if (root.children.some(child => child.zIndex === 10 && child.visible)) return;
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || /INPUT|TEXTAREA|SELECT/.test((event.target as HTMLElement)?.tagName ?? "")) return;
      if (event.key === "PageDown" || event.key === "PageUp") {event.preventDefault(); move(viewportHeight * (event.key === "PageDown" ? 0.8 : -0.8));}
    };
    window.addEventListener("keydown", keyboard);
    removeActionKeyboard = () => window.removeEventListener("keydown", keyboard);
  }

  return {
    root,
    plainText,
    focusAction,
    dispose: () => {
      removeRulingKeyboard();
      removeActionKeyboard();
      root.destroy({ children: true });
    },
  };
}
