export interface User { id: string; username: string; role: "admin" | "user"; disabled: boolean }
export async function accountRequest(path: string, data?: unknown): Promise<any> {
  const response = await fetch(`/auth/${path}`, data === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || "Account request failed."); return result;
}
interface Field { name: string; label: string; type?: string; value?: string; autocomplete?: string }
/** Canvas-owned dialog with transparent native controls for editing, keyboard and assistive technology. */
export function accountPanel(title: string, note: string, fields: Field[], actions: { id: string; label: string }[]): Promise<{ action: string; values: Record<string, string> }> {
  return new Promise(resolve => {
    const previous = document.activeElement as HTMLElement | null;
    const background = document.querySelector<HTMLElement>("#a11y");
    const hidden = background?.getAttribute("aria-hidden"); background?.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas"), bridge = document.createElement("form");
    Object.assign(canvas.style, { position: "fixed", inset: "0", zIndex: "40", pointerEvents: "none" });
    Object.assign(bridge.style, { position: "fixed", inset: "0", zIndex: "41", overflowY: "auto" });
    bridge.setAttribute("role", "dialog"); bridge.setAttribute("aria-modal", "true"); bridge.setAttribute("aria-label", title);
    const description = document.createElement("p"); description.textContent = note; description.id = "account-description";
    Object.assign(description.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", opacity: "0" });
    bridge.append(description); bridge.setAttribute("aria-describedby", description.id);
    const inputs = fields.map(field => {
      const input = document.createElement("input"); input.name = field.name; input.type = field.type ?? "text"; input.value = field.value ?? "";
      input.setAttribute("aria-label", field.label); input.setAttribute("autocomplete", field.autocomplete ?? "off");
      input.maxLength = field.type === "password" ? 128 : 100; input.spellcheck = false;
      Object.assign(input.style, { position: "absolute", opacity: "0", fontSize: "16px", boxSizing: "border-box" });
      bridge.append(input); return input;
    });
    let closed = false;
    const buttons = actions.map(action => {
      const button = document.createElement("button"); button.type = "button"; button.textContent = action.label;
      Object.assign(button.style, { position: "absolute", opacity: "0", cursor: "pointer" });
      button.onclick = () => finish(action.id); bridge.append(button); return button;
    });
    function finish(action: string) {
      if (closed) return; closed = true;
      const values = Object.fromEntries(inputs.map(input => [input.name, input.value]));
      window.removeEventListener("resize", draw); window.visualViewport?.removeEventListener("resize", draw); document.removeEventListener("keydown", key, true);
      canvas.remove(); bridge.remove();
      if (background) { if (hidden == null) background.removeAttribute("aria-hidden"); else background.setAttribute("aria-hidden", hidden); }
      if (previous?.isConnected) previous.focus(); resolve({ action, values });
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === "Tab") {
        event.preventDefault(); event.stopImmediatePropagation();
        const controls = [...inputs, ...buttons], index = controls.indexOf(document.activeElement as HTMLInputElement);
        controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
      }
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); if (actions.some(a => a.id === "back")) finish("back"); }
      if (event.key === "Enter" && document.activeElement instanceof HTMLInputElement) { event.preventDefault(); event.stopImmediatePropagation(); finish(actions[0].id); }
    }
    function draw() {
      if (closed) return;
      const width = window.visualViewport?.width ?? innerWidth, height = window.visualViewport?.height ?? innerHeight, dpr = devicePixelRatio || 1;
      canvas.width = width * dpr; canvas.height = height * dpr; canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d")!; ctx.scale(dpr, dpr); ctx.fillStyle = "#102018"; ctx.fillRect(0, 0, width, height);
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
        Object.assign(input.style, { left: `${x}px`, top: `${y + bridge.scrollTop}px`, width: `${w}px`, height: "44px" });
        ctx.fillStyle = "#1b3026"; ctx.fillRect(x, y, w, 44); ctx.strokeStyle = document.activeElement === input ? "#f4e7c5" : "#6f8876"; ctx.strokeRect(x, y, w, 44);
        y += 28; text(input.type === "password" ? "•".repeat(input.value.length) : input.value, 17, "#ffffff"); y += 24;
      });
      buttons.forEach((button, i) => {
        y += 10; Object.assign(button.style, { left: `${x}px`, top: `${y + bridge.scrollTop}px`, width: `${w}px`, height: "44px" });
        ctx.fillStyle = "#3d5c49"; ctx.fillRect(x, y, w, 44);
        if (document.activeElement === button) { ctx.strokeStyle = "#f4e7c5"; ctx.strokeRect(x + 2, y + 2, w - 4, 40); }
        y += 28; text(actions[i].label, 16, "#ffffff"); y += 20;
      });
      bridge.style.height = `${height}px`;
    }
    bridge.onsubmit = event => { event.preventDefault(); finish(actions[0].id); };
    bridge.addEventListener("scroll", draw); inputs.forEach(input => input.addEventListener("input", draw));
    [...inputs, ...buttons].forEach(control => { control.addEventListener("focus", () => { control.scrollIntoView({ block: "nearest" }); draw(); }); control.addEventListener("blur", draw); });
    document.body.append(canvas, bridge); document.addEventListener("keydown", key, true); window.addEventListener("resize", draw); window.visualViewport?.addEventListener("resize", draw);
    draw(); (inputs[0] ?? buttons[0])?.focus();
  });
}
export async function requireAccount(): Promise<User> {
  const current = await accountRequest("me"); if (current.user) return current.user;
  let signup = false, error = "";
  for (;;) {
    const result = await accountPanel(signup ? "Create account" : "Log in · Babylon 5 CCG", error || (signup ? "A signup code is required. Use a password of at least 12 characters." : "Welcome. Log in to play or create an account with a signup code."), [
      { name: "username", label: "Username", autocomplete: "username" },
      { name: "password", label: "Password", type: "password", autocomplete: signup ? "new-password" : "current-password" },
      ...(signup ? [{ name: "code", label: "Signup code" }] : []),
    ], [{ id: "submit", label: signup ? "Create account" : "Log in" }, { id: "switch", label: signup ? "Back to login" : "Create an account" }]);
    if (result.action === "switch") { signup = !signup; error = ""; continue; }
    try { return (await accountRequest(signup ? "signup" : "login", result.values)).user; }
    catch (e) { error = (e as Error).message; }
  }
}
export async function manageUsers(): Promise<void> {
  let page = 0, notice = "Manage roles and account access. Signup codes can be used once.";
  for (;;) {
    try {
      const users: User[] = await accountRequest("users");
      page = Math.max(0, Math.min(page, Math.ceil(users.length / 4) - 1));
      const result = await accountPanel("User management", notice, [], [
        ...users.slice(page * 4, page * 4 + 4).map(user => ({ id: user.id, label: `${user.username} · ${user.role}${user.disabled ? " · disabled" : ""}` })),
        { id: "code", label: "Generate signup code" }, ...(page > 0 ? [{ id: "prev", label: "Previous users" }] : []),
        ...((page + 1) * 4 < users.length ? [{ id: "next", label: "More users" }] : []), { id: "back", label: "Back to menu" },
      ]);
      if (result.action === "back") return;
      if (result.action === "next") { page++; continue; } if (result.action === "prev") { page--; continue; }
      if (result.action === "code") {
        const { code } = await accountRequest("codes", {});
        await accountPanel("Signup code created", "Copy this single-use code and share it with the person you want to invite.", [{ name: "code", label: "Signup code", value: code }], [{ id: "back", label: "Done" }]); continue;
      }
      const user = users.find(u => u.id === result.action)!;
      const edit = await accountPanel(user.username, `Role: ${user.role}. Account is ${user.disabled ? "disabled" : "active"}.`, [], [
        { id: "role", label: user.role === "admin" ? "Make regular user" : "Make admin" },
        { id: "status", label: user.disabled ? "Enable account" : "Disable account" }, { id: "back", label: "Back" },
      ]);
      if (edit.action !== "back") await accountRequest("users", { id: user.id, role: edit.action === "role" ? (user.role === "admin" ? "user" : "admin") : user.role, disabled: edit.action === "status" ? !user.disabled : user.disabled });
      notice = "Account updated.";
    } catch (e) { notice = (e as Error).message; if (notice.includes("Admin") || notice.includes("log in")) { await accountPanel("Account access", notice, [], [{ id: "back", label: "Return" }]); location.reload(); return; } }
  }
}
