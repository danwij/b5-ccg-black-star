import { menuBackdrop2d } from "./menu-palette";
export interface User { id: string; username: string; role: "admin" | "user"; disabled: boolean }
type SignedInUser = User & { musicEnabled: boolean };
export async function accountRequest(path: string, data?: unknown): Promise<any> {
  const response = await fetch(`/auth/${path}`, data === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || "Account request failed."); return result;
}
interface Field {
  name: string; label: string; type?: string; value?: string; autocomplete?: string;
  required?: boolean; minLength?: number; maxLength?: number; readOnly?: boolean; selectOnFocus?: boolean;
}
interface PanelAction { id: string; label: string; run?: (values: Record<string, string>) => Promise<string> }
interface PanelOptions { id?: string; action?: string; onSubmit?: (values: Record<string, string>) => Promise<void> }
/** Canvas chrome with native, visible editors so autofill, selection and password-manager overlays work. */
export function accountPanel(title: string, note: string, fields: Field[], actions: PanelAction[], options: PanelOptions = {}): Promise<{ action: string; values: Record<string, string> }> {
  return new Promise(resolve => {
    const previous = document.activeElement as HTMLElement | null;
    const background = document.querySelector<HTMLElement>("#a11y");
    const hidden = background?.getAttribute("aria-hidden"); background?.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas"), bridge = document.createElement("form");
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, { position: "fixed", inset: "0", zIndex: "40", pointerEvents: "none" });
    Object.assign(bridge.style, { position: "fixed", inset: "0", zIndex: "41", overflowY: "auto" });
    bridge.id = options.id ?? "b5-account-panel"; bridge.name = bridge.id;
    bridge.method = "post"; bridge.action = options.action ?? location.pathname; bridge.autocomplete = "on";
    bridge.setAttribute("role", "dialog"); bridge.setAttribute("aria-modal", "true"); bridge.setAttribute("aria-label", title);
    const description = document.createElement("p"); description.textContent = note; description.id = `${bridge.id}-description`;
    description.setAttribute("aria-live", "polite");
    Object.assign(description.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", opacity: "0" });
    bridge.append(description); bridge.setAttribute("aria-describedby", description.id);
    const inputs = fields.map(field => {
      const input = document.createElement("input"), label = document.createElement("label");
      input.id = `${bridge.id}-${field.name}`; input.name = field.name; input.type = field.type ?? "text"; input.value = field.value ?? "";
      label.htmlFor = input.id; label.textContent = field.label;
      Object.assign(label.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", opacity: "0" });
      input.setAttribute("aria-label", field.label); input.setAttribute("autocomplete", field.autocomplete ?? "off");
      input.setAttribute("autocapitalize", "none"); input.setAttribute("autocorrect", "off");
      input.required = field.required ?? false; input.readOnly = field.readOnly ?? false;
      input.maxLength = field.maxLength ?? (field.type === "password" ? 128 : 100);
      if (field.minLength !== undefined) input.minLength = field.minLength;
      input.spellcheck = false;
      // Text is owned by the browser, including autofill changes that emit no input event.
      Object.assign(input.style, { position: "absolute", opacity: "1", font: "17px Arial", boxSizing: "border-box",
        color: "#ffffff", background: "#14241d", border: "1px solid #47695a", borderRadius: "6px", padding: "0 12px", outline: "none" });
      bridge.append(label, input); return input;
    });
    let closed = false, busy = false;
    const buttons = actions.map((action, index) => {
      const button = document.createElement("button"); button.type = index === 0 ? "submit" : "button"; button.textContent = action.label;
      Object.assign(button.style, { position: "absolute", opacity: "1", cursor: "pointer", background: index === 0 ? "#27463a" : "#1d3329", color: "#f7f3ea",
        border: `1px solid ${index === 0 ? "#8f7d4c" : "#47695a"}`, borderRadius: "6px", font: "16px Arial", textAlign: "left", padding: "0 12px", boxSizing: "border-box" });
      if (index !== 0) button.onclick = () => { void perform(action); };
      bridge.append(button); return button;
    });
    const values = () => Object.fromEntries(inputs.map(input => [input.name, input.value]));
    function finish(action: string, submitted = values()) {
      if (closed) return; closed = true;
      window.removeEventListener("resize", draw); window.visualViewport?.removeEventListener("resize", draw); document.removeEventListener("keydown", key, true);
      canvas.remove(); bridge.remove();
      if (background) { if (hidden == null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", hidden); }
      if (previous?.isConnected) previous.focus(); resolve({ action, values: submitted });
    }
    async function perform(action: PanelAction) {
      if (closed || busy) return;
      const submitted = values();
      if (!action.run && !(action === actions[0] && options.onSubmit)) { finish(action.id, submitted); return; }
      const focusedControl = document.activeElement;
      busy = true; bridge.setAttribute("aria-busy", "true");
      buttons.forEach(button => { button.disabled = true; });
      if (options.onSubmit && !action.run) inputs.forEach(input => { input.readOnly = true; });
      try {
        if (action.run) { note = await action.run(submitted); description.textContent = note; }
        else { await options.onSubmit!(submitted); finish(action.id, submitted); }
      } catch (error) {
        note = error instanceof Error ? error.message : "Unable to complete this action. Please try again.";
        description.textContent = note;
      } finally {
        busy = false; bridge.removeAttribute("aria-busy");
        buttons.forEach(button => { button.disabled = false; });
        inputs.forEach((input, i) => { input.readOnly = fields[i].readOnly ?? false; });
        if (!closed && focusedControl instanceof HTMLElement && document.activeElement === document.body) focusedControl.focus({ preventScroll: true });
        draw();
      }
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === "Tab") {
        const controls = [...inputs, ...buttons.filter(button => !button.disabled)];
        const index = controls.indexOf(document.activeElement as HTMLInputElement);
        // Leave normal editing and password-manager popup navigation to the browser.
        if (index >= 0 && (event.shiftKey && index === 0 || !event.shiftKey && index === controls.length - 1)) {
          event.preventDefault(); event.stopImmediatePropagation(); controls[event.shiftKey ? controls.length - 1 : 0]?.focus();
        }
      }
      if (event.key === "Escape" && actions.some(action => action.id === "back")) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!busy) finish("back");
      }
      // Enter uses the form's native submit event and built-in field validation.
    }
    function draw() {
      if (closed) return;
      const width = window.visualViewport?.width ?? innerWidth, height = window.visualViewport?.height ?? innerHeight, dpr = devicePixelRatio || 1;
      canvas.width = width * dpr; canvas.height = height * dpr; canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      // Software canvas: Firefox's accelerated 2D path left this full-screen canvas blank on some GPUs.
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!; ctx.scale(dpr, dpr); menuBackdrop2d(ctx, width, height);
      const w = Math.min(460, width - 32), x = (width - w) / 2;
      let y = 32 - bridge.scrollTop;
      const text = (value: string, size = 16, color = "#f4e7c5") => { ctx.font = `${size}px Arial`; ctx.fillStyle = color; ctx.fillText(value, x + 12, y, w - 24); };
      text(title, 26); y += 30;
      ctx.font = "15px Arial";
      for (const paragraph of note.split("\n")) {
        let line = "";
        for (const word of paragraph.split(" ")) { if (line && ctx.measureText(`${line} ${word}`).width > w - 24) { text(line, 15, "#c8d2c4"); y += 20; line = word; } else line += `${line ? " " : ""}${word}`; }
        text(line, 15, "#c8d2c4"); y += 22;
      }
      fields.forEach((field, i) => {
        y += 12; text(field.label, 14); y += 8;
        const input = inputs[i];
        Object.assign(input.style, { left: `${x}px`, top: `${y + bridge.scrollTop}px`, width: `${w}px`, height: "44px",
          borderColor: document.activeElement === input ? "#f4e7c5" : "#47695a" });
        y += 52;
      });
      buttons.forEach(button => {
        y += 10; Object.assign(button.style, { left: `${x}px`, top: `${y + bridge.scrollTop}px`, width: `${w}px`, height: "44px",
          outline: document.activeElement === button ? "2px solid #f4e7c5" : "none", outlineOffset: "-4px", cursor: button.disabled ? "wait" : "pointer" });
        y += 48;
      });
      bridge.style.height = `${height}px`;
    }
    bridge.onsubmit = event => { event.preventDefault(); void perform(actions[0]); };
    bridge.addEventListener("scroll", draw);
    [...inputs, ...buttons].forEach(control => { control.addEventListener("focus", () => { control.scrollIntoView({ block: "nearest" }); draw(); }); control.addEventListener("blur", draw); });
    inputs.forEach((input, i) => { if (fields[i].selectOnFocus) input.addEventListener("focus", () => input.select()); });
    document.body.append(canvas, bridge); document.addEventListener("keydown", key, true); window.addEventListener("resize", draw); window.visualViewport?.addEventListener("resize", draw);
    draw(); (inputs[0] ?? buttons[0])?.focus();
  });
}
export async function requireAccount(): Promise<SignedInUser> {
  const current = await accountRequest("me"); if (current.user) {
    if (["/login", "/signup"].includes(location.pathname)) history.replaceState(history.state, "", "/");
    return current.user;
  }
  let signup = location.pathname === "/signup";
  for (;;) {
    history.replaceState(history.state, "", signup ? "/signup" : "/login");
    let authenticated: SignedInUser | undefined;
    const result = await accountPanel(signup ? "Create account" : "Log in \u00b7 Babylon 5 CCG", signup ? "A signup code is required. Use a password of at least 12 characters." : "Welcome. Log in to play or create an account with a signup code.", [
      { name: "username", label: "Username", autocomplete: "username", required: true, maxLength: 32 },
      { name: "password", label: "Password", type: "password", autocomplete: signup ? "new-password" : "current-password", required: true, ...(signup ? { minLength: 12 } : {}) },
      ...(signup ? [{ name: "code", label: "Signup code", required: true }] : []),
    ], [{ id: "submit", label: signup ? "Create account" : "Log in" }, { id: "switch", label: signup ? "Back to login" : "Create an account" }], {
      id: signup ? "b5-signup" : "b5-login", action: signup ? "/auth/signup" : "/auth/login",
      onSubmit: async values => {
        authenticated = (await accountRequest(signup ? "signup" : "login", values)).user;
        // Navigation plus removal after success lets password managers recognize a completed sign-in.
        history.replaceState(history.state, "", "/");
      },
    });
    if (result.action === "switch") { signup = !signup; continue; }
    return authenticated!;
  }
}
export async function showSignupCode(code: string): Promise<void> {
  await accountPanel("Signup code created", "Copy this single-use code and share it with the person you want to invite.", [
    { name: "code", label: "Signup code", value: code, readOnly: true, selectOnFocus: true },
  ], [{ id: "copy", label: "Copy code", run: async () => {
    try { await navigator.clipboard.writeText(code); return "Signup code copied."; }
    catch { throw new Error("Clipboard access failed. Select the code and use Copy or Ctrl+C (Command+C on Mac)."); }
  } }, { id: "back", label: "Done" }]);
}
interface SignupCode { id: string; hint: string; createdAt: number | null; name: string | null }
const internalNameField = (value = ""): Field => ({ name: "name", label: "Internal name (only admins see it)", value, maxLength: 40 });
async function generateSignupCode(): Promise<void> {
  const named = await accountPanel("Generate signup code", "Optionally name the person you are sending it to. The name follows the code to the account that uses it.", [internalNameField()], [
    { id: "generate", label: "Generate signup code" }, { id: "back", label: "Cancel" },
  ]);
  if (named.action === "back") return;
  const { code } = await accountRequest("codes", { name: named.values.name }); await showSignupCode(code);
}
export async function manageSignupCodes(): Promise<void> {
  let page = 0, notice = "";
  for (;;) {
    try {
      const codes: SignupCode[] = await accountRequest("codes");
      page = Math.max(0, Math.min(page, Math.ceil(codes.length / 4) - 1));
      const result = await accountPanel("Unclaimed signup codes", notice || `${codes.length} unclaimed code${codes.length === 1 ? "" : "s"}. Select a code to name, review or revoke it. Full codes are shown only when generated.`, [], [
        ...codes.slice(page * 4, page * 4 + 4).map(code => ({ id: code.id, label: `${code.name ? `${code.name} - ` : ""}${code.hint} - ${code.createdAt === null ? "date unavailable" : new Date(code.createdAt).toLocaleDateString()}` })),
        { id: "generate", label: "Generate signup code" }, ...(page > 0 ? [{ id: "prev", label: "Previous codes" }] : []),
        ...((page + 1) * 4 < codes.length ? [{ id: "next", label: "More codes" }] : []), { id: "back", label: "Back to user management" },
      ]);
      if (result.action === "back") return;
      if (result.action === "next") { page++; continue; } if (result.action === "prev") { page--; continue; }
      if (result.action === "generate") {
        await generateSignupCode(); notice = ""; continue;
      }
      const code = codes.find(code => code.id === result.action)!;
      const reviewed = await accountPanel("Review unclaimed code", `${code.hint}. Created: ${code.createdAt === null ? "before date tracking was added" : new Date(code.createdAt).toLocaleString()}. Revoking prevents this code from creating an account.`, [internalNameField(code.name ?? "")], [
        { id: "name", label: "Save name" },
        { id: "revoke", label: "Revoke code" }, { id: "back", label: "Keep code" },
      ]);
      if (reviewed.action === "name") { await accountRequest("codes/name", { id: code.id, name: reviewed.values.name }); notice = "Signup code name saved."; }
      if (reviewed.action === "revoke") { await accountRequest("codes/revoke", { id: code.id }); notice = "Signup code revoked."; }
    } catch (error) {
      notice = error instanceof Error ? error.message : "Unable to manage signup codes.";
      await accountPanel("Signup codes", notice, [], [{ id: "back", label: "Return to user management" }]); return;
    }
  }
}
export async function manageUsers(): Promise<void> {
  // Each panel closes before the next request finishes; this backdrop keeps the menu behind from flashing through.
  const backdrop = document.createElement("canvas"), width = innerWidth, height = innerHeight;
  backdrop.setAttribute("aria-hidden", "true"); backdrop.width = width; backdrop.height = height;
  Object.assign(backdrop.style, { position: "fixed", inset: "0", width: "100%", height: "100%", zIndex: "39", pointerEvents: "none", background: "#102018" });
  const ctx = backdrop.getContext("2d"); if (ctx) menuBackdrop2d(ctx, width, height);
  document.body.append(backdrop);
  try { await userPanels(); } finally { backdrop.remove(); }
}
async function userPanels(): Promise<void> {
  let page = 0, notice = "Manage roles and account access. Signup codes can be used once.";
  for (;;) {
    try {
      const users: (User & { internalName: string | null })[] = await accountRequest("users");
      page = Math.max(0, Math.min(page, Math.ceil(users.length / 4) - 1));
      const result = await accountPanel("User management", notice, [], [
        ...users.slice(page * 4, page * 4 + 4).map(user => ({ id: user.id, label: `${user.username} \u00b7 ${user.role}${user.disabled ? " \u00b7 disabled" : ""}${user.internalName ? ` \u00b7 ${user.internalName}` : ""}` })),
        { id: "code", label: "Generate signup code" }, { id: "codes", label: "Manage unclaimed codes" }, ...(page > 0 ? [{ id: "prev", label: "Previous users" }] : []),
        ...((page + 1) * 4 < users.length ? [{ id: "next", label: "More users" }] : []), { id: "back", label: "Back to menu" },
      ]);
      if (result.action === "back") return;
      if (result.action === "next") { page++; continue; } if (result.action === "prev") { page--; continue; }
      if (result.action === "codes") { await manageSignupCodes(); continue; }
      if (result.action === "code") { await generateSignupCode(); continue; }
      const user = users.find(u => u.id === result.action)!;
      const edit = await accountPanel(user.username, `Role: ${user.role}. Account is ${user.disabled ? "disabled" : "active"}.`, [internalNameField(user.internalName ?? "")], [
        { id: "name", label: "Save name" },
        { id: "role", label: user.role === "admin" ? "Make regular user" : "Make admin" },
        { id: "status", label: user.disabled ? "Enable account" : "Disable account" }, { id: "back", label: "Back" },
      ]);
      if (edit.action === "back") continue;
      if (edit.action === "name") await accountRequest("users/name", { id: user.id, name: edit.values.name });
      else await accountRequest("users", { id: user.id, role: edit.action === "role" ? (user.role === "admin" ? "user" : "admin") : user.role, disabled: edit.action === "status" ? !user.disabled : user.disabled });
      notice = "Account updated.";
    } catch (e) { notice = (e as Error).message; if (notice.includes("Admin") || notice.includes("log in")) { await accountPanel("Account access", notice, [], [{ id: "back", label: "Return" }]); location.reload(); return; } }
  }
}
