import { TouchGesture } from "./touch-gesture";

/** Intercept touch only; mouse, pen and renderer-specific drag paths remain intact. */
export function bindTouchTaps(canvas: HTMLCanvasElement, options: {
  enabled(event: PointerEvent): boolean;
  target(event: PointerEvent): string | null;
  activate(event: PointerEvent): void;
  pan?(dx: number, dy: number, event: PointerEvent): void;
  scroll?(delta: number, event: PointerEvent): void;
}): { cancel(): void; dispose(): void } {
  const gesture = new TouchGesture();
  const pointers = new Set<number>();
  let pending: { id: number; target: string | null } | null = null;
  const intercept = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || (!pointers.has(event.pointerId) && pointers.size === 0 && !options.enabled(event))) return false;
    event.stopImmediatePropagation();
    return true;
  };
  const down = (event: PointerEvent) => {
    if (!intercept(event)) return;
    pointers.add(event.pointerId);
    canvas.setPointerCapture(event.pointerId);
    pending = gesture.down(event.pointerId, event.clientX, event.clientY) && pointers.size === 1
      ? { id: event.pointerId, target: options.target(event) } : null;
  };
  const move = (event: PointerEvent) => {
    if (intercept(event)) {
      const delta = gesture.pan(event.pointerId, event.clientX, event.clientY);
      if (delta.x || delta.y) options.pan?.(delta.x,delta.y,event);
      if (delta.y) options.scroll?.(delta.y, event);
    }
  };
  const up = (event: PointerEvent) => {
    if (!intercept(event)) return;
    const tap = gesture.up(event.pointerId, event.clientX, event.clientY);
    const selected = pending;
    if (selected?.id === event.pointerId) pending = null;
    pointers.delete(event.pointerId);
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (tap && selected?.id === event.pointerId && selected.target && options.enabled(event) && options.target(event) === selected.target)
      options.activate(event);
  };
  const canceled = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return;
    gesture.cancel(event.pointerId); pointers.delete(event.pointerId); pending = null;
  };
  const handlers = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: canceled, lostpointercapture: canceled };
  for (const [name, handler] of Object.entries(handlers)) canvas.addEventListener(name, handler as EventListener, true);
  const cancel = () => { gesture.reset(); pending = null; };
  return { cancel, dispose() {
    cancel();
    for (const [name, handler] of Object.entries(handlers)) canvas.removeEventListener(name, handler as EventListener, true);
    for (const id of pointers) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    pointers.clear();
  } };
}
