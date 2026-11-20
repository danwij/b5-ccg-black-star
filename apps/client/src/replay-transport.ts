/** Bottom film bar. Visible controls stay on the canvas; this is only their geometry. */
export const REPLAY_TRANSPORT_HEIGHT = 100;
export const REPLAY_HEADER_HEIGHT = 72;

export function replayTransportHeight(width: number): number {
  return width < 480 ? 156 : REPLAY_TRANSPORT_HEIGHT;
}

export interface TransportRect { x: number; y: number; w: number; h: number }

export interface ReplayTransportLayout {
  back: TransportRect;
  perspective: TransportRect;
  export: TransportRect;
  bar: TransportRect;
  caption: TransportRect;
  play: TransportRect;
  previous: TransportRect;
  next: TransportRect;
  slider: TransportRect;
}

export type TransportControl = "archive" | "perspective" | "export" | "play" | "step-previous" | "step-next" | "slider" | "bar";

export interface ReplayTransportState {
  sequence: number;
  lastSequence: number;
  paused: boolean;
  ended: boolean;
  caption: string;
  perspectiveLabel?: string;
}

export function layoutReplayTransport(width: number, height: number): ReplayTransportLayout {
  const narrow = width < 640;
  const stacked = width < 480;
  const pad = 12;
  const gap = 8;
  const playW = narrow ? 76 : 104;
  const stepW = narrow ? 72 : 92;
  const controlH = 48;
  const barHeight = replayTransportHeight(width);
  const barY = Math.max(0, height - barHeight);
  const rowY = barY + 40;
  const buttonW = (width - pad * 2 - gap * 2) / 3;
  const play = { x: pad, y: rowY, w: stacked ? buttonW : playW, h: controlH };
  const previous = { x: play.x + play.w + gap, y: rowY, w: stacked ? buttonW : stepW, h: controlH };
  const next = { x: width - pad - (stacked ? buttonW : stepW), y: rowY, w: stacked ? buttonW : stepW, h: controlH };
  const sliderX = previous.x + previous.w + gap;
  const slider = stacked ? { x: pad, y: rowY + 56, w: width - pad * 2, h: controlH }
    : { x: sliderX, y: rowY, w: Math.max(44, next.x - gap - sliderX), h: controlH };
  const back = { x: pad, y: pad, w: stacked ? 76 : 104, h: controlH };
  const exportW = 104;
  const exportX = width - pad - exportW;
  const perspectiveX = back.x + back.w + gap;
  return {
    back,
    perspective: { x: perspectiveX, y: pad, w: Math.max(44, Math.min(360, exportX - gap - perspectiveX)), h: controlH },
    export: { x: exportX, y: pad, w: exportW, h: controlH },
    bar: { x: 0, y: barY, w: Math.max(0, width), h: barHeight },
    caption: { x: pad, y: barY + 6, w: Math.max(0, width - pad * 2), h: 28 },
    play, previous, next, slider,
  };
}

export function sequenceFromSlider(x: number, slider: TransportRect, lastSequence: number): number {
  if (lastSequence <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, (x - slider.x) / Math.max(1, slider.w)));
  return Math.round(ratio * lastSequence);
}

export function thumbCenter(sequence: number, slider: TransportRect, lastSequence: number): number {
  if (lastSequence <= 0) return slider.x;
  const ratio = Math.min(1, Math.max(0, sequence / lastSequence));
  return slider.x + ratio * slider.w;
}

function contains(rect: TransportRect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h;
}

/** Clicks on the bar never fall through to cards underneath. */
export function transportControl(layout: ReplayTransportLayout, x: number, y: number): TransportControl | null {
  if (contains(layout.back, x, y)) return "archive";
  if (contains(layout.perspective, x, y)) return "perspective";
  if (contains(layout.export, x, y)) return "export";
  if (contains(layout.play, x, y)) return "play";
  if (contains(layout.previous, x, y)) return "step-previous";
  if (contains(layout.next, x, y)) return "step-next";
  if (contains(layout.slider, x, y)) return "slider";
  if (contains(layout.bar, x, y)) return "bar";
  return null;
}
