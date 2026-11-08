import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AuthStore } from "./auth";
const path = process.env.AUTH_DB_PATH ?? join(process.cwd(), ".b5-auth", "accounts.sqlite");
const store = new AuthStore(path);
try {
  const code = store.bootstrap(process.env.AUTH_INITIAL_SIGNUP_CODE);
  const secret = join(dirname(path), "initial-signup-code.txt");
  if (code) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(secret, code + "\n", { mode: 0o600 }); }
  if (store.users().length) console.log("Accounts already exist. An admin can generate more signup codes in Manage users.");
  else if (existsSync(secret)) console.log(`Initial signup code: ${readFileSync(secret, "utf8").trim()}\nSaved to ${secret}`);
  else console.log("A signup code already exists. Use the previously generated code.");
} finally { store.close(); }
