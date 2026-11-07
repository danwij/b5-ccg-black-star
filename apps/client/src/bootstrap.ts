// Keep startup feedback independent of the graphics engine and catalog imports.
const loading = document.querySelector<HTMLCanvasElement>("#loading")!;
const context = loading.getContext("2d")!;
let message = "Loading...";

function drawLoading(): void {
  const { width, height } = loading.getBoundingClientRect();
  const resolution = window.devicePixelRatio || 1;
  loading.width = Math.round(width * resolution);
  loading.height = Math.round(height * resolution);
  context.setTransform(resolution, 0, 0, resolution, 0, 0);
  context.fillStyle = "#102018";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#f4e7c5";
  context.font = "24px Georgia, serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(message, width / 2, height / 2, Math.max(1, width - 32));
}

drawLoading();
window.addEventListener("resize", drawLoading);
window.visualViewport?.addEventListener("resize", drawLoading);
// Let the browser paint before evaluating the application's module graph.
await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
try {
  await import("./main");
  window.removeEventListener("resize", drawLoading);
  window.visualViewport?.removeEventListener("resize", drawLoading);
  loading.remove();
} catch (error) {
  message = "Unable to load. Please reload.";
  loading.setAttribute("aria-label", message);
  loading.textContent = message;
  drawLoading();
  console.error(error);
}

export {};
