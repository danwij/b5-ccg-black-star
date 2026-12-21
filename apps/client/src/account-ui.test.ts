import { afterEach, expect, it, vi } from "vitest";
import { requireAccount, showSignupCode, manageSignupCodes, manageUsers } from "./account-ui";

afterEach(() => vi.unstubAllGlobals());
function fixture() {
  let active: Element | null = null;
  const context = new Proxy({ createRadialGradient: () => ({ addColorStop() {} }), measureText: (text: string) => ({ width: text.length * 8 }) }, {
    get: (target, key) => key in target ? Reflect.get(target, key) : () => {},
  });
  class Element extends EventTarget {
    style: Record<string, string> = {}; attributes = new Map<string, string>(); children: Element[] = [];
    parent: Element | null = null; isConnected = false; value = ""; textContent = ""; id = ""; name = ""; type = "";
    disabled = false; readOnly = false; required = false; minLength = -1; maxLength = -1;
    method = ""; action = ""; autocomplete = ""; htmlFor = ""; scrollTop = 0; selectionStart = 0; selectionEnd = 0;
    onclick?: (event: Event) => void; onsubmit?: (event: Event) => void;
    constructor(readonly tag: string) { super(); }
    setAttribute(key: string, value: string) { this.attributes.set(key, value); }
    getAttribute(key: string) { return this.attributes.get(key) ?? null; }
    removeAttribute(key: string) { this.attributes.delete(key); }
    append(...nodes: Element[]) { for (const node of nodes) { node.parent = this; node.isConnected = true; this.children.push(node); } }
    remove() { this.isConnected = false; this.children.forEach(child => { child.isConnected = false; }); if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
    focus() { active = this; this.dispatchEvent(new Event("focus")); }
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
    scrollIntoView() {}
    getContext() { return context; }
  }
  const body = new Element("body"), background = new Element("background"), created: Element[] = [];
  body.append(background); background.focus();
  const doc = Object.assign(new EventTarget(), { body, get activeElement() { return active; },
    querySelector: () => background,
    createElement: (tag: string) => { const el = new Element(tag); created.push(el); return el; },
  });
  // Object.assign would snapshot an activeElement getter, so expose the live focus explicitly.
  Object.defineProperty(doc, "activeElement", { get: () => active });
  const location = { pathname: "/" };
  vi.stubGlobal("document", doc); vi.stubGlobal("HTMLElement", Element); vi.stubGlobal("HTMLInputElement", Element);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844, devicePixelRatio: 1 }));
  vi.stubGlobal("innerWidth", 390); vi.stubGlobal("innerHeight", 844); vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("location", location);
  vi.stubGlobal("history", { state: null, replaceState: (_state: unknown, _unused: string, path: string) => { location.pathname = path; } });
  const writeText = vi.fn(async (_code: string) => {}); vi.stubGlobal("navigator", { clipboard: { writeText } });
  const form = () => [...created].reverse().find(el => el.tag === "form" && el.isConnected)!;
  const field = (name: string) => form().children.find(el => el.tag === "input" && el.name === name)!;
  const button = (name: string) => form().children.find(el => el.tag === "button" && el.textContent === name)!;
  const click = (name: string) => { const el = button(name); if (el.type === "submit") submit(); else el.onclick?.(new Event("click")); };
  const submit = () => form().onsubmit?.(new Event("submit", { cancelable: true }));
  const note = () => form().children.find(el => el.tag === "p")!.textContent;
  return { created, form, field, button, click, submit, note, location, writeText, doc };
}
const response = (value: unknown, ok = true) => ({ ok, json: async () => value });
it("keeps the same credential fields during pending/failed login and submits silent autofill values only once", async () => {
  const ui = fixture();
  let complete: (value: ReturnType<typeof response>) => void = () => {};
  const fetch = vi.fn().mockResolvedValueOnce(response({ user: null }))
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce(response({ user: { id: "owner", username: "owner", role: "admin", disabled: false } }));
  vi.stubGlobal("fetch", fetch);
  const result = requireAccount(); await vi.waitFor(() => expect(ui.form()).toBeDefined());
  const form = ui.form(), username = ui.field("username"), password = ui.field("password");
  expect([form.id, form.method, form.action, form.autocomplete]).toEqual(["b5-login", "post", "/auth/login", "on"]);
  expect(password.getAttribute("autocomplete")).toBe("current-password");
  expect(username.getAttribute("autocomplete")).toBe("username");
  expect(form.children.some(el => el.tag === "label" && el.htmlFor === password.id)).toBe(true);
  expect(ui.button("Log in").type).toBe("submit");
  const escape = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }); ui.doc.dispatchEvent(escape);
  expect(escape.defaultPrevented).toBe(false);
  expect([username.style.opacity, password.style.opacity]).toEqual(["1", "1"]);
  // Some password managers set .value without dispatching input/change events.
  username.value = "owner"; password.value = "autofilled-password";
  ui.submit(); ui.submit();
  expect(fetch).toHaveBeenCalledTimes(2); expect(form.isConnected).toBe(true); expect(password.readOnly).toBe(true);
  complete(response({ error: "Invalid username or password." }, false));
  await vi.waitFor(() => expect(ui.note()).toContain("Invalid username"));
  expect(ui.form()).toBe(form); expect(ui.field("password")).toBe(password); expect(password.readOnly).toBe(false);
  expect(password.value).toBe("autofilled-password"); expect(ui.location.pathname).toBe("/login");
  password.value = "correct-autofilled-password"; ui.submit();
  expect((await result).username).toBe("owner"); expect(form.isConnected).toBe(false); expect(ui.location.pathname).toBe("/");
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ username: "owner", password: "correct-autofilled-password" });
});
it("exposes a distinct signup form with new-password hints and accepts a generated password", async () => {
  const ui = fixture();
  const fetch = vi.fn().mockResolvedValueOnce(response({ user: null }))
    .mockResolvedValueOnce(response({ user: { id: "player", username: "player", role: "user", disabled: false } }));
  vi.stubGlobal("fetch", fetch);
  const result = requireAccount(); await vi.waitFor(() => expect(ui.form()).toBeDefined());
  const login = ui.form(); ui.click("Create an account");
  await vi.waitFor(() => expect(ui.form().id).toBe("b5-signup"));
  expect(login.isConnected).toBe(false); expect(ui.form().action).toBe("/auth/signup");
  const password = ui.field("password");
  expect(password.getAttribute("autocomplete")).toBe("new-password"); expect(password.minLength).toBe(12); expect(password.maxLength).toBe(128);
  expect(ui.field("code").getAttribute("autocomplete")).toBe("off");
  ui.field("username").value = "player"; password.value = "generated!long!password"; ui.field("code").value = "single-use-invite";
  ui.submit(); expect((await result).role).toBe("user");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ username: "player", password: "generated!long!password", code: "single-use-invite" });
});
it("copies the full readonly signup code without dismissing the dialog and preserves native text selection", async () => {
  const ui = fixture(), code = "entire-single-use-signup-code";
  const result = showSignupCode(code), input = ui.field("code");
  expect(input.readOnly).toBe(true); expect(input.style.opacity).toBe("1");
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, code.length]);
  ui.click("Copy code"); expect(ui.writeText).toHaveBeenCalledWith(code);
  await vi.waitFor(() => expect(ui.note()).toBe("Signup code copied."));
  expect(ui.field("code")).toBe(input); expect(input.isConnected).toBe(true);
  const copy = Object.assign(new Event("keydown", { cancelable: true }), { key: "c", ctrlKey: true }); ui.doc.dispatchEvent(copy);
  expect(copy.defaultPrevented).toBe(false);
  ui.click("Done"); await result; expect(input.isConnected).toBe(false);
});
it("keeps the selectable code available when clipboard permission is denied", async () => {
  const ui = fixture(); ui.writeText.mockRejectedValueOnce(new Error("denied"));
  const result = showSignupCode("still-selectable-code"); ui.click("Copy code");
  await vi.waitFor(() => expect(ui.note()).toContain("Select the code"));
  expect(ui.field("code").value).toBe("still-selectable-code"); expect(ui.button("Copy code").disabled).toBe(false);
  ui.click("Done"); await result;
});

it("reviews an unclaimed code, revokes it, and refreshes the list", async () => {
  const ui = fixture(), code = { id: "invite-id", hint: "Ending in ABC123", createdAt: 0 };
  const fetch = vi.fn().mockResolvedValueOnce(response([code])).mockResolvedValueOnce(response({ ok: true })).mockResolvedValueOnce(response([]));
  vi.stubGlobal("fetch", fetch);
  const result = manageSignupCodes(); await vi.waitFor(() => expect(ui.form()).toBeDefined());
  const entry = ui.form().children.find(el => el.tag === "button" && el.textContent.startsWith("Ending in"))!;
  ui.click(entry.textContent);
  await vi.waitFor(() => expect(ui.button("Revoke code")).toBeDefined()); ui.click("Revoke code");
  await vi.waitFor(() => expect(ui.note()).toBe("Signup code revoked."));
  expect(fetch.mock.calls[1][0]).toBe("/auth/codes/revoke"); expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ id: "invite-id" });
  expect(ui.form().children.some(el => el.textContent.startsWith("Ending in"))).toBe(false);
  ui.click("Back to user management"); await result;
});

it("names a new code, renames an unclaimed one, and edits the internal name of an account", async () => {
  const ui = fixture(), code = { id: "invite-id", hint: "Ending in ABC123", createdAt: 0, name: "Anna" };
  const user = { id: "u", username: "starfury", role: "user", disabled: false, internalName: "Anna B" };
  const fetch = vi.fn().mockResolvedValueOnce(response([])).mockResolvedValueOnce(response({ code: "new-code" }))
    .mockResolvedValueOnce(response([code])).mockResolvedValueOnce(response({ ok: true })).mockResolvedValueOnce(response([]));
  vi.stubGlobal("fetch", fetch);
  const entry = (start: string) => ui.form()?.children.find(el => el.tag === "button" && el.textContent.startsWith(start));
  const codes = manageSignupCodes(); await vi.waitFor(() => expect(entry("Generate")).toBeDefined());
  ui.click("Generate signup code"); await vi.waitFor(() => expect(ui.field("name")).toBeDefined());
  ui.field("name").value = "Anna"; ui.submit();
  await vi.waitFor(() => expect(ui.field("code")?.value).toBe("new-code"));
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ name: "Anna" });
  ui.click("Done"); await vi.waitFor(() => expect(entry("Anna - Ending in ABC123")).toBeDefined());
  ui.click(entry("Anna")!.textContent); await vi.waitFor(() => expect(ui.field("name")?.value).toBe("Anna"));
  ui.field("name").value = "Anna B"; ui.submit();
  await vi.waitFor(() => expect(ui.note()).toBe("Signup code name saved."));
  expect(fetch.mock.calls[3][0]).toBe("/auth/codes/name");
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({ id: "invite-id", name: "Anna B" });
  ui.click("Back to user management"); await codes;
  fetch.mockResolvedValue(response([user]));
  const users = manageUsers(); await vi.waitFor(() => expect(entry("starfury")).toBeDefined());
  expect(entry("starfury")!.textContent).toBe("starfury \u00b7 user \u00b7 Anna B");
  ui.click(entry("starfury")!.textContent); await vi.waitFor(() => expect(ui.field("name")?.value).toBe("Anna B"));
  ui.field("name").value = "Anna C"; ui.submit();
  await vi.waitFor(() => expect(ui.note()).toBe("Account updated."));
  const saved = fetch.mock.calls.find(call => call[0] === "/auth/users/name")!;
  expect(JSON.parse(saved[1].body)).toEqual({ id: "u", name: "Anna C" }); ui.click("Back to menu"); await users;
});
