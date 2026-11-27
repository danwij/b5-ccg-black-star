export type CallIconId = "join" | "mic" | "sound" | "leave";

/** Fill colors for the round call buttons. State is never shown by color alone: "off" also draws a slash. */
export const CALL_ICON_COLORS = { on: "#2f6b45", off: "#6b3d3d", leave: "#9a3636", disabled: "#344044", ink: "#f4f1e8" };

/** Which fill a call control takes for the current call state. */
export function callIconFill(id: CallIconId, state: { micMuted: boolean; micBlocked: boolean; soundMuted: boolean }): string {
  if (id === "join") return CALL_ICON_COLORS.on;
  if (id === "leave") return CALL_ICON_COLORS.leave;
  if (id === "sound") return state.soundMuted ? CALL_ICON_COLORS.off : CALL_ICON_COLORS.on;
  return state.micBlocked ? CALL_ICON_COLORS.disabled : state.micMuted ? CALL_ICON_COLORS.off : CALL_ICON_COLORS.on;
}

type IconContext = Pick<CanvasRenderingContext2D,
  "save" | "restore" | "beginPath" | "closePath" | "arc" | "fill" | "stroke" | "moveTo" | "lineTo" | "roundRect" | "translate" | "rotate"
  | "fillStyle" | "strokeStyle" | "lineWidth" | "lineCap" | "lineJoin">;

/**
 * One call control as a 32px round icon button, drawn with strokes so it needs no icon font:
 * a telephone handset to join, the handset laid flat on red to leave, a microphone and a loudspeaker.
 * A diagonal slash means "off".
 */
export function drawCallIcon(c: IconContext, id: CallIconId, cx: number, cy: number, fill: string, off: boolean, outlined = false): void {
  const ink = CALL_ICON_COLORS.ink;
  c.save();
  c.fillStyle = fill; c.beginPath(); c.arc(cx, cy, 16, 0, Math.PI * 2); c.fill();
  if (outlined) { c.strokeStyle = ink; c.lineWidth = 1.5; c.stroke(); }
  c.fillStyle = ink; c.strokeStyle = ink; c.lineCap = "round"; c.lineJoin = "round";
  if (id === "join" || id === "leave") {
    // Handset: an arched grip with an earpiece and a mouthpiece. Tilted it is "call"; flat it is "hang up".
    c.translate(cx, cy + (id === "leave" ? 1 : 0)); c.rotate(id === "join" ? -Math.PI * 0.75 : 0);
    c.lineWidth = 3.4; c.beginPath(); c.arc(0, 6, 9, Math.PI * 1.2, Math.PI * 1.8); c.stroke();
    c.beginPath(); c.roundRect(-10.5, -1, 6.5, 6.5, 2); c.roundRect(4, -1, 6.5, 6.5, 2); c.fill();
  } else if (id === "mic") {
    c.beginPath(); c.roundRect(cx - 3.5, cy - 9.5, 7, 12, 3.5); c.fill();
    c.lineWidth = 1.8; c.beginPath(); c.arc(cx, cy - 1, 6.5, 0, Math.PI); c.stroke();
    c.beginPath(); c.moveTo(cx, cy + 5.5); c.lineTo(cx, cy + 9); c.moveTo(cx - 4, cy + 9); c.lineTo(cx + 4, cy + 9); c.stroke();
  } else {
    // Loudspeaker: box and cone, with two sound waves while sound is on.
    c.beginPath(); c.moveTo(cx - 9, cy - 3); c.lineTo(cx - 5, cy - 3); c.lineTo(cx, cy - 8); c.lineTo(cx, cy + 8); c.lineTo(cx - 5, cy + 3); c.lineTo(cx - 9, cy + 3); c.closePath(); c.fill();
    if (!off) {
      c.lineWidth = 1.8;
      c.beginPath(); c.arc(cx + 1, cy, 4.5, -Math.PI / 4, Math.PI / 4); c.stroke();
      c.beginPath(); c.arc(cx + 1, cy, 8.5, -Math.PI / 4, Math.PI / 4); c.stroke();
    }
  }
  if (off && (id === "mic" || id === "sound")) {
    // The slash is outlined in the button color so it reads over the icon.
    c.beginPath(); c.moveTo(cx - 9, cy - 9); c.lineTo(cx + 9, cy + 9);
    c.strokeStyle = fill; c.lineWidth = 5; c.stroke();
    c.strokeStyle = ink; c.lineWidth = 2.2; c.stroke();
  }
  c.restore();
}
