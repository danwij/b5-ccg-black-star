/// <reference types="vite/client" />
import { menuButton2d, menuPanel2d, type MenuTone } from "./menu-palette";
import { parseRulebook, type RulebookSection } from "./rulebook";
import { bindTouchTaps } from "./touch-tap";

type Line = { text: string; y: number; font: string; color: string; x: number } | { image: HTMLImageElement; y: number; w: number; h: number };
type Control = { id: string; label: string; tone: MenuTone; button: HTMLButtonElement; x: number; y: number; w: number; h: number; inList: boolean };

let book: Promise<{ sections: RulebookSection[]; diagram: HTMLImageElement }> | undefined;
/** The rulebook is its own download, fetched the first time someone opens it. */
function loadBook() {
  return book ??= Promise.all([
    import("../../../rule_books/1. B5r13.md?raw"),
    import("../../../rule_books/Playing field.png?url"),
  ]).then(async ([text, image]) => {
    const diagram = new Image(); diagram.src = image.default;
    await diagram.decode();
    return { sections: parseRulebook(text.default), diagram };
  }).catch(error => { book = undefined; throw error; });
}

/** Full-screen canvas reader for the printed rulebook, with an invisible keyboard and screen-reader bridge. */
export async function openRulebook(background: HTMLElement, signal: AbortSignal): Promise<void> {
  const { sections, diagram } = await loadBook();
  if (signal.aborted) return;
  return new Promise(resolve => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const hidden = background.getAttribute("aria-hidden");
    background.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas"), bridge = document.createElement("section");
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, { position: "fixed", inset: "0", zIndex: "20", touchAction: "none" });
    bridge.setAttribute("role", "dialog"); bridge.setAttribute("aria-modal", "true"); bridge.setAttribute("aria-label", "Rulebook");
    Object.assign(bridge.style, { position: "fixed", left: "-10000px", width: "1px", height: "1px", overflow: "hidden" });
    document.body.append(canvas, bridge);
    const ctx = canvas.getContext("2d")!;
    /** The open page, or null for the contents list. */
    let page: number | null = null, lastPage = 0, scroll = 0, maxScroll = 0, done = false;
    let controls: Control[] = [], lines: Line[] = [];
    let body = { x: 0, y: 0, w: 0, h: 0 };

    function close(): void {
      if (done) return; done = true;
      signal.removeEventListener("abort", close); touch.dispose();
      window.removeEventListener("keydown", key, true); window.removeEventListener("resize", layout);
      window.visualViewport?.removeEventListener("resize", layout);
      canvas.remove(); bridge.remove();
      if (hidden === null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", hidden);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      resolve();
    }
    function perform(id: string): void {
      if (id === "close") close();
      else if (id === "contents") show(null);
      else show(Number(id));
    }
    function show(next: number | null): void {
      page = next; scroll = 0;
      if (next !== null) lastPage = next;
      bridge.replaceChildren(); controls = [];
      const add = (id: string, label: string, tone: MenuTone = "normal", inList = false) => {
        const button = document.createElement("button"); button.textContent = label;
        const control: Control = { id, label, tone, button, inList, x: 0, y: 0, w: 0, h: 44 };
        button.onclick = () => perform(id);
        button.onfocus = () => { reveal(control); draw(); };
        bridge.append(button); controls.push(control);
      };
      if (next === null) sections.forEach((section, index) => add(String(index), section.title, "normal", true));
      else {
        const article = document.createElement("article"), section = sections[next]!;
        for (const [tag, text] of [["h1", section.title], ...section.blocks.map(block => [block.kind === "heading" ? "h2" : "p", block.text])]) {
          const element = document.createElement(tag!); element.textContent = text!; article.append(element);
        }
        bridge.append(article);
        add("contents", "Contents");
        if (next > 0) add(String(next - 1), "← Previous");
        if (next < sections.length - 1) add(String(next + 1), "Next →", "primary");
      }
      add("close", "Close", "quiet");
      touch.cancel(); layout();
      // Contents reopen at the page just read; a page starts on its forward button.
      const first = next === null ? controls[lastPage] : controls.find(control => control.tone === "primary");
      (first ?? controls[0]!).button.focus({ preventScroll: true });
    }
    function wrap(text: string, font: string, width: number): string[] {
      ctx.font = font;
      const result: string[] = []; let line = "";
      for (const word of text.split(" ")) {
        if (line && ctx.measureText(`${line} ${word}`).width > width) { result.push(line); line = word; }
        else line += `${line ? " " : ""}${word}`;
      }
      return [...result, line];
    }
    function layout(): void {
      const width = window.visualViewport?.width || window.innerWidth, height = window.visualViewport?.height || window.innerHeight;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.ceil(width * dpr); canvas.height = Math.ceil(height * dpr);
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = Math.min(760, width - 16), x = (width - w) / 2, pad = width < 600 ? 14 : 24;
      const footer = page === null ? 0 : 56;
      body = { x: x + pad, y: 72, w: w - pad * 2, h: height - 8 - footer - 80 };
      lines = []; let y = 0;
      const put = (text: string, font: string, color: string, step: number, indent = 0) => {
        for (const part of wrap(text, font, body.w - 12 - indent)) { lines.push({ text: part, y: y + step * 0.75, font, color, x: indent }); y += step; }
      };
      const closeButton = controls.find(control => control.id === "close")!;
      Object.assign(closeButton, { x: x + w - pad - 76, y: 18, w: 76 });
      if (page === null) {
        let chapter = "";
        sections.forEach((section, index) => {
          if (section.chapter !== chapter) { chapter = section.chapter; y += 14; put(chapter, "bold 17px Georgia", "#e0bd6a", 30); }
          Object.assign(controls[index]!, { x: body.x, y, w: body.w - 12 }); y += 48;
        });
      } else {
        for (const block of sections[page]!.blocks) {
          if (block.kind === "heading") { y += 6; put(block.text, "bold 17px Georgia", "#e0bd6a", 24); y += 4; }
          else if (block.kind === "image") {
            const w = Math.min(body.w - 12, diagram.naturalWidth), h = w * diagram.naturalHeight / diagram.naturalWidth;
            lines.push({ image: diagram, y, w, h }); y += h + 14;
          } else {
            const bullet = block.text.startsWith("•");
            put(block.text, "17px Georgia", "#e4ece9", 25, bullet ? 14 : 0); y += bullet ? 4 : 10;
          }
        }
        const row = controls.filter(control => control.id !== "close"), step = (w - pad * 2 + 8) / row.length;
        row.forEach((control, index) => Object.assign(control, { x: x + pad + index * step, y: height - 60, w: step - 8 }));
      }
      maxScroll = Math.max(0, y - body.h);
      scroll = Math.min(scroll, maxScroll);
      draw();
    }
    const screenY = (control: Control) => control.inList ? body.y + control.y - scroll : control.y;
    function reveal(control: Control): void {
      if (control.inList) scroll = Math.min(maxScroll, Math.max(control.y + control.h - body.h, Math.min(scroll, control.y)));
    }
    function draw(): void {
      if (done) return;
      const width = canvas.width / (window.devicePixelRatio || 1), height = canvas.height / (window.devicePixelRatio || 1);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#000b"; ctx.fillRect(0, 0, width, height);
      const w = Math.min(760, width - 16);
      menuPanel2d(ctx, { x: (width - w) / 2, y: 8, w, h: height - 16 });
      const section = page === null ? undefined : sections[page]!;
      const title = fit(section?.title ?? "Rulebook", "bold 20px Georgia", body.w - 88);
      ctx.fillStyle = "#c8d2c4"; ctx.font = "13px Arial";
      ctx.fillText(fit(section ? section.chapter || "Rulebook" : "Version 1.3b, 10 March 2000", "13px Arial", body.w - 88), body.x, 30);
      ctx.fillStyle = "#f4e7c5"; ctx.font = "bold 20px Georgia"; ctx.fillText(title, body.x, 54);
      const button = (control: Control) => {
        const rect = { ...control, y: screenY(control) };
        menuButton2d(ctx, rect, control.tone, document.activeElement === control.button);
        ctx.font = "bold 15px Arial"; ctx.fillText(fit(control.label, ctx.font, control.w - 22), rect.x + 12, rect.y + 28);
      };
      ctx.save(); ctx.beginPath(); ctx.rect(body.x, body.y, body.w, body.h); ctx.clip();
      for (const line of lines) {
        const y = body.y + line.y - scroll;
        if ("image" in line) ctx.drawImage(line.image, body.x, y, line.w, line.h);
        else if (y > body.y - 30 && y < body.y + body.h + 30) { ctx.font = line.font; ctx.fillStyle = line.color; ctx.fillText(line.text, body.x + line.x, y); }
      }
      for (const control of controls) if (control.inList && screenY(control) < body.y + body.h && screenY(control) + control.h > body.y) button(control);
      ctx.restore();
      for (const control of controls) if (!control.inList) button(control);
      if (maxScroll) {
        const bar = Math.max(30, body.h * body.h / (body.h + maxScroll));
        ctx.fillStyle = "#8f7d4c"; ctx.fillRect(body.x + body.w - 4, body.y + (body.h - bar) * scroll / maxScroll, 4, bar);
      }
    }
    function fit(text: string, font: string, width: number): string {
      ctx.font = font;
      if (ctx.measureText(text).width <= width) return text;
      while (text.length > 4 && ctx.measureText(`${text}…`).width > width) text = text.slice(0, -1);
      return `${text.trimEnd()}…`;
    }
    function scrollBy(delta: number): void { scroll = Math.min(maxScroll, Math.max(0, scroll + delta)); draw(); }
    function key(event: KeyboardEvent): void {
      if (event.isComposing) return;
      event.stopImmediatePropagation();
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const pages: Record<string, number> = { ArrowDown: 50, ArrowUp: -50, PageDown: body.h - 40, PageUp: 40 - body.h, Home: -Infinity, End: Infinity };
      const index = controls.findIndex(control => control.button === document.activeElement);
      if (event.key === "Escape") close();
      else if (event.key === "Tab") controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]!.button.focus({ preventScroll: true });
      else if (event.key === "Enter" || event.key === " ") { if (controls[index]) perform(controls[index].id); }
      else if (event.key in pages) scrollBy(pages[event.key]!);
      else return;
      event.preventDefault();
    }
    function target(event: PointerEvent): string | null {
      const bounds = canvas.getBoundingClientRect(), x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      return controls.find(control => x >= control.x && x <= control.x + control.w && y >= screenY(control) && y <= screenY(control) + control.h
        && (!control.inList || y >= body.y && y <= body.y + body.h))?.id ?? null;
    }
    const activate = (event: PointerEvent) => { const id = target(event); if (id) perform(id); };
    const touch = bindTouchTaps(canvas, { enabled: () => !done, target, activate, scroll: scrollBy });
    canvas.addEventListener("pointerdown", event => {
      event.preventDefault(); event.stopPropagation();
      if (event.pointerType !== "touch") activate(event);
    });
    canvas.addEventListener("wheel", event => { event.preventDefault(); event.stopPropagation(); scrollBy(event.deltaMode === 1 ? event.deltaY * 25 : event.deltaY); }, { passive: false });
    window.addEventListener("keydown", key, true); window.addEventListener("resize", layout);
    window.visualViewport?.addEventListener("resize", layout);
    signal.addEventListener("abort", close, { once: true });
    show(null);
  });
}
