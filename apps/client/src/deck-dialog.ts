import { menuBackdrop2d, menuButton2d } from "./menu-palette";
import { CARD_FRAME_HEIGHT, CARD_FRAME_WIDTH, type OwnerCardFace } from "@b5/card-catalog/face";
import { renderFaceCanvases } from "./table-preview/card-textures";

const styles = `
.deck-dialog { position:fixed; inset:0; z-index:40; padding:12px; box-sizing:border-box; }
.deck-dialog, .deck-dialog button, .deck-dialog input, .deck-dialog textarea { font:16px/1.4 Arial,sans-serif; }
.deck-dialog canvas { position:absolute; inset:0; pointer-events:none; }
.deck-dialog-body { position:relative; margin:auto; max-width:1440px; height:100%; display:flex; flex-direction:column; gap:8px; color:transparent; }
.deck-dialog h1, .deck-dialog h2, .deck-dialog p { margin:0; overflow-wrap:anywhere; white-space:pre-line; }
.deck-dialog h1 { font:bold 24px/1.2 Georgia,serif; }
.deck-dialog h2 { font:bold 18px/1.3 Georgia,serif; }
.deck-dialog small { font-size:14px; }
.deck-dialog button, .deck-dialog input, .deck-dialog textarea, .deck-dialog select {
  min-height:44px; box-sizing:border-box; padding:8px 12px; border:0; outline:0; background:transparent;
}
.deck-dialog button { min-width:44px; color:transparent; cursor:pointer; text-align:left; white-space:pre-line; overflow-wrap:anywhere; }
.deck-dialog button:disabled { cursor:default; }
.deck-dialog input, .deck-dialog textarea, .deck-dialog select { color:#f7f3ea; caret-color:#f4e7c5; min-width:0; }
.deck-dialog select option { color:#f7f3ea; background:#14241d; }
.deck-dialog textarea { min-height:90px; resize:vertical; }
.deck-dialog .deck-row { display:flex; gap:6px; flex-wrap:wrap; align-items:center; }
.deck-dialog .deck-row > .grow { flex:1 1 120px; min-width:0; }
.deck-dialog .deck-scroll { overflow:auto; min-height:0; padding:4px; scrollbar-color:#47695a transparent; }
.deck-dialog .deck-stack { display:flex; flex-direction:column; gap:8px; }
.deck-dialog .deck-work { min-height:0; flex:1; display:flex; gap:14px; }
.deck-dialog .deck-work > * { flex:1; min-width:0; }
.deck-dialog .deck-list-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px; align-items:center; }
.deck-dialog .deck-status { color:transparent; min-height:1.4em; }
.deck-dialog .deck-status:empty { display:none; }
.deck-dialog .deck-field { display:flex; flex-direction:column; gap:3px; }
.deck-dialog .deck-tab { flex:1; text-align:center; padding-inline:4px; }
.deck-dialog .deck-face { display:block; flex:none; width:68px; max-width:100%; align-self:start; aspect-ratio:${CARD_FRAME_WIDTH}/${CARD_FRAME_HEIGHT}; }
.deck-dialog .deck-face-large { width:min(100%, 310px); }
.deck-dialog .deck-face-row { display:flex; align-items:center; gap:12px; }
.deck-dialog button.deck-face-button { position:relative; min-height:calc(68px * ${CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH} + 12px); padding-left:86px; }
.deck-dialog .deck-face-button > .deck-face { position:absolute; inset:6px auto auto 6px; }
.deck-dialog button.deck-face-button[data-control^="result:"] { min-height:calc(92px * ${CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH} + 12px); padding-left:110px; }
.deck-dialog button[data-control^="result:"] > .deck-face { width:92px; }
.deck-dialog .deck-option { width:100%; }
@media(max-height:540px) { .deck-dialog h1 {font-size:18px;} .deck-dialog {padding:6px;} .deck-dialog-body {gap:4px;} }
`;

export function deckText(text: string, tag: "p" | "h1" | "h2" | "small" | "span" = "p") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.dataset.paint = tag;
  return element;
}

export function deckGroup(className: string, ...children: Node[]) {
  const element = document.createElement("div");
  element.className = className;
  element.append(...children);
  return element;
}

export function deckButton(id: string, label: string, action: () => void, options: { disabled?: boolean; selected?: boolean; accessible?: string } = {}) {
  const element = document.createElement("button");
  element.type = "button";
  element.dataset.paint = "button";
  element.dataset.control = id;
  element.textContent = label;
  element.disabled = Boolean(options.disabled);
  if (options.accessible) element.setAttribute("aria-label", options.accessible);
  if (options.selected !== undefined) element.setAttribute("aria-pressed", String(options.selected));
  element.onclick = action;
  return element;
}

export function deckField(id: string, label: string, value: string, change: (value: string) => void,
  options?: { multiline?: boolean; choices?: ReadonlyArray<readonly [string, string]>; max?: number }) {
  const group = document.createElement("label");
  group.className = "deck-field";
  const field = options?.choices ? document.createElement("select") : options?.multiline ? document.createElement("textarea") : document.createElement("input");
  if (field instanceof HTMLSelectElement) {
    for (const [value, name] of options!.choices!) field.add(new Option(name, value));
    field.onchange = () => change(field.value);
  } else {
    if (options?.max) field.maxLength = options.max;
    field.oninput = event => { if (!(event as InputEvent).isComposing) change(field.value); };
    field.addEventListener("compositionend", () => change(field.value));
  }
  field.dataset.paint = "field";
  field.dataset.control = id;
  field.value = value;
  group.append(deckText(label, "span"), field);
  return group;
}

const cardFaces = new WeakMap<HTMLElement, OwnerCardFace>();

export function deckFace(face: OwnerCardFace, large = false) {
  const slot = document.createElement("span");
  slot.className = large ? "deck-face deck-face-large" : "deck-face";
  slot.dataset.paint = "face";
  slot.setAttribute("aria-hidden", "true");
  cardFaces.set(slot, face);
  return slot;
}

export function withDeckFace(button: HTMLButtonElement, face?: OwnerCardFace) {
  if (face) {
    button.classList.add("deck-face-button");
    button.append(deckFace(face));
  }
  return button;
}

/** Native controls provide layout, focus, text editing and scrolling. Canvas paints the interface. */
export function openDeckDialog(background: HTMLElement, title: string, escape: () => void) {
  const previous = document.activeElement as HTMLElement | null;
  const hidden = background.getAttribute("aria-hidden"), inert = background.inert;
  background.inert = true;
  background.setAttribute("aria-hidden", "true");
  const root = deckGroup("deck-dialog"), body = deckGroup("deck-dialog-body");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", title);
  const canvas = document.createElement("canvas"), sheet = document.createElement("style");
  canvas.setAttribute("aria-hidden", "true");
  sheet.textContent = styles;
  root.append(sheet, canvas, body);
  document.body.append(root);
  const context = canvas.getContext("2d")!;
  let frame = 0;
  let closed = false, composing = false;
  const renderedFaces = new Map<string, HTMLCanvasElement>();
  const scrollPositions = new Map<string | undefined, number>();
  function paint() {
    frame = 0;
    const visibleFaces = new Map<string, { face: OwnerCardFace; outputWidth: number }>();
    const bounds = root.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const width = Math.ceil(bounds.width * dpr), height = Math.ceil(bounds.height * dpr);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    canvas.style.width = `${bounds.width}px`;
    canvas.style.height = `${bounds.height}px`;
    context.setTransform(dpr, 0, 0, dpr, -bounds.x * dpr, -bounds.y * dpr);
    context.save(); context.translate(bounds.x, bounds.y);
    menuBackdrop2d(context, bounds.width, bounds.height);
    context.restore();
    for (const element of body.querySelectorAll<HTMLElement>("[data-paint]")) {
      const box = element.getBoundingClientRect(), clip = element.closest(".deck-scroll")?.getBoundingClientRect() ?? bounds;
      if (box.bottom <= clip.top || box.top >= clip.bottom || !box.width || !box.height) continue;
      context.save();
      context.beginPath();
      context.rect(clip.x, clip.y, clip.width, clip.height);
      context.clip();
      const kind = element.dataset.paint;
      if (kind === "face") {
        const face = cardFaces.get(element)!;
        const outputWidth = element.classList.contains("deck-face-large") ? 768 : 192;
        const key = `${outputWidth}:${face.id}`;
        const image = renderedFaces.get(key);
        if (image) {
          renderedFaces.delete(key);
          renderedFaces.set(key, image);
          context.drawImage(image, box.x, box.y, box.width, box.height);
        } else {
          visibleFaces.set(key, { face, outputWidth });
          context.fillStyle = "#14241d";
          context.fillRect(box.x, box.y, box.width, box.height);
        }
        context.restore();
        continue;
      }
      if (kind === "button" || kind === "field") {
        const focused = element === document.activeElement;
        if (kind === "button") menuButton2d(context, { x: box.x, y: box.y, w: box.width, h: box.height },
          (element as HTMLButtonElement).disabled ? "disabled" : element.getAttribute("aria-pressed") === "true" ? "selected" : "normal", focused);
        else { context.fillStyle = "#14241d"; context.fillRect(box.x, box.y, box.width, box.height); }
        if (kind === "field") {
          context.strokeStyle = focused ? "#f4e7c5" : "#47695a";
          context.lineWidth = focused ? 2 : 1;
          context.strokeRect(box.x + 1, box.y + 1, box.width - 2, box.height - 2);
        }
      }
      if (kind !== "field") {
        // Native text layout supplies wrapped line positions, including at browser zoom.
        const node = element.firstChild;
        if (node instanceof Text) {
          const computed = getComputedStyle(element);
          context.font = `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
          context.fillStyle = element.classList.contains("deck-status") ? "#ffd49e" :
            (element as HTMLButtonElement).disabled ? "#9badad" : "#f4e7c5";
          context.textBaseline = "middle";
          const range = document.createRange();
          let start = 0, line: DOMRect | undefined;
          const drawLine = (end: number) => {
            if (line) context.fillText(node.data.slice(start, end).trimEnd(), line.x, line.y + line.height / 2);
          };
          for (const word of node.data.matchAll(/\S+|[^\S\n]+|\n/g)) {
            const index = word.index;
            range.setStart(node, index);
            range.setEnd(node, index + word[0].length);
            const next = range.getBoundingClientRect();
            if (line && next.y > line.y + 1) { drawLine(index); start = index; line = undefined; }
            if (!line) line = next;
          }
          drawLine(node.length);
        }
      }
      context.restore();
    }
    if (!composing && visibleFaces.size) {
      composing = true;
      // Render a few visible printings at a time. A fresh paint supplies the next
      // batch after scrolling, filtering, or switching to the inspector.
      const outputWidth = Math.max(...[...visibleFaces.values()].map(entry => entry.outputWidth));
      const batch = [...visibleFaces.values()].filter(entry => entry.outputWidth === outputWidth).slice(0, 8);
      void renderFaceCanvases(batch.map(entry => entry.face), "off", "Original", true, outputWidth, () => !closed, {
        onFace(face, image) {
          renderedFaces.set(`${outputWidth}:${face.id}`, image);
          if (renderedFaces.size > 64) renderedFaces.delete(renderedFaces.keys().next().value!);
          redraw();
        },
      }).then(() => { composing = false; redraw(); }, () => { composing = false; });
    }
  }
  const redraw = () => { if (!closed && !frame) frame = requestAnimationFrame(paint); };
  function size() {
    const viewport = window.visualViewport;
    root.style.height = `${viewport?.height ?? window.innerHeight}px`;
    root.style.top = `${viewport?.offsetTop ?? 0}px`;
    redraw();
  }
  function key(event: KeyboardEvent) {
    if (event.isComposing) return;
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); escape(); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const active = event.target;
      const list = active instanceof HTMLButtonElement ? active.closest(".deck-scroll") : null;
      if (list?.hasAttribute("data-arrow-list")) {
        const items = [...list.querySelectorAll<HTMLButtonElement>("button[data-list-item]:not(:disabled)")];
        const index = items.findIndex(item => item === active);
        if (index >= 0) {
          event.preventDefault();
          items[Math.max(0, Math.min(items.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
        }
      }
    }
    if (event.key !== "Tab") return;
    const controls = [...body.querySelectorAll<HTMLElement>("button:not(:disabled), input, textarea, select")];
    if (!controls.length) return;
    const first = controls[0]!, last = controls.at(-1)!;
    if (!root.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
  root.addEventListener("keydown", key);
  for (const event of ["focusin", "focusout", "scroll", "load", "error"]) root.addEventListener(event, redraw, true);
  window.addEventListener("resize", size);
  window.visualViewport?.addEventListener("resize", size);
  window.visualViewport?.addEventListener("scroll", size);
  size();
  function focus(id: string) { body.querySelector<HTMLElement>(`[data-control="${CSS.escape(id)}"]`)?.focus(); }
  return {
    focus, redraw, width: () => root.clientWidth,
    /** Steps aside so the full-screen card inspector behind it can take input. */
    hide(away: boolean) {
      root.hidden = away;
      background.inert = away ? inert : true;
      if (!away) background.setAttribute("aria-hidden", "true");
      else if (hidden === null) background.removeAttribute("aria-hidden");
      else background.setAttribute("aria-hidden", hidden);
      if (!away) redraw();
    },
    render(...nodes: Node[]) {
      const active = document.activeElement as HTMLElement | null;
      const id = active?.dataset.control;
      const selection = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] : null;
      for (const element of body.querySelectorAll<HTMLElement>("[data-scroll]"))
        scrollPositions.set(element.dataset.scroll, element.scrollTop);
      body.replaceChildren(...nodes);
      for (const element of body.querySelectorAll<HTMLElement>("[data-scroll]")) element.scrollTop = scrollPositions.get(element.dataset.scroll) ?? 0;
      if (id) {
        const next = body.querySelector<HTMLInputElement>(`[data-control="${CSS.escape(id)}"]`);
        next?.focus({ preventScroll: true });
        if (next && selection?.[0] != null && selection[1] != null) next.setSelectionRange(selection[0], selection[1]);
      }
      redraw();
    },
    close() {
      closed = true;
      cancelAnimationFrame(frame);
      renderedFaces.clear();
      window.removeEventListener("resize", size);
      window.visualViewport?.removeEventListener("resize", size);
      window.visualViewport?.removeEventListener("scroll", size);
      root.remove();
      background.inert = inert;
      if (hidden === null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", hidden);
      previous?.focus({ preventScroll: true });
    },
  };
}
