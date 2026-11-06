/** Bottom film bar. Visible controls stay on the canvas; this is only their geometry. */
export const REPLAY_TRANSPORT_HEIGHT = 100;

export interface TransportRect { x: number; y: number; w: number; h: number }

export interface ReplayTransportLayout {
  bar: TransportRect;
  caption: TransportRect;
  play: TransportRect;
  previous: TransportRect;
  next: TransportRect;
  slider: TransportRect;
}

export type TransportControl = "play" | "step-previous" | "step-next" | "slider" | "bar";

export interface ReplayTransportState {
  sequence: number;
  lastSequence: number;
  paused: boolean;
  ended: boolean;
  caption: string;
}

export function layoutReplayTransport(width: number, height: number): ReplayTransportLayout {
  const narrow = width < 640;
  const pad = 12;
  const gap = 8;
  const playW = narrow ? 76 : 104;
  const stepW = narrow ? 72 : 92;
  const controlH = 48;
  const barY = Math.max(0, height - REPLAY_TRANSPORT_HEIGHT);
  const rowY = barY + 40;
  const play = { x: pad, y: rowY, w: playW, h: controlH };
  const previous = { x: play.x + play.w + gap, y: rowY, w: stepW, h: controlH };
  const next = { x: Math.max(previous.x + previous.w + gap, width - pad - stepW), y: rowY, w: stepW, h: controlH };
  const sliderX = previous.x + previous.w + gap;
  const slider = { x: sliderX, y: rowY, w: Math.max(44, next.x - gap - sliderX), h: controlH };
  return {
    bar: { x: 0, y: barY, w: Math.max(0, width), h: REPLAY_TRANSPORT_HEIGHT },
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
  if (contains(layout.play, x, y)) return "play";
  if (contains(layout.previous, x, y)) return "step-previous";
  if (contains(layout.next, x, y)) return "step-next";
  if (contains(layout.slider, x, y)) return "slider";
  if (contains(layout.bar, x, y)) return "bar";
  return null;
}
