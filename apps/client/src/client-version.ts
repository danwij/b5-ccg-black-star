// After a redeploy the page keeps running the client it loaded; a reconnect reaches the new server.
// When the server now serves another client build, reload so the player runs it, and resume the match.
const RESUME_KEY = "b5.resumeAfterUpdate";

/** The page's module entry (`/assets/index-<hash>.js` in a build), from index.html text. */
export function moduleEntry(html: string): string | undefined {
  return /<script[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/.exec(html)?.[1];
}

/** Reloads the page (and returns true) when the server's client build differs from the running one. */
export async function reloadIfClientChanged(): Promise<boolean> {
  const running = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src");
  if (!running) return false;
  const served = await fetch("/", { cache: "no-store" })
    .then(async (response) => (response.ok ? moduleEntry(await response.text()) : undefined))
    .catch(() => undefined);
  if (!served || served === running) return false;
  sessionStorage.setItem(RESUME_KEY, "1");
  location.reload();
  return true;
}

/** Whether this page load follows such a reload; clears the mark. */
export function takeResumeAfterUpdate(): boolean {
  const resume = sessionStorage.getItem(RESUME_KEY) === "1";
  sessionStorage.removeItem(RESUME_KEY);
  return resume;
}
