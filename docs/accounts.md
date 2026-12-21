# Accounts and access

All site features require login. Choose **Create an account**, enter a username, a password of 12–128 characters and a signup code. Usernames contain 3–32 letters, digits, underscores or hyphens and are case insensitive.

Server startup provisions the account database if needed and saves the initial single-use code in `initial-signup-code.txt` alongside the account database. The first successful signup becomes admin; all later signups become regular users. Keep this code private until creating your account.

Admins have all main-menu features plus **Manage users and signup codes**. They can issue single-use codes, promote or demote users, and enable or disable accounts. At least one active admin must remain. Disabling an account revokes its login sessions. Use **Manage unclaimed codes** to review creation dates and revoke unused invitations, including codes issued before this feature. Claimed and revoked codes disappear from that list. A code can carry an internal name of up to 40 characters for the person it is sent to, set when generating it or later while it is unclaimed. The account that uses the code takes over the name. User management shows it and can change it at any time, on any account; only admins ever receive it. Full code values cannot be recovered later because only their hashes are stored. Account deletion and password recovery are not included. Generated codes are shown in a selectable, read-only field; use **Copy code**, the field's Copy menu, or Ctrl+C / Command+C.

Regular users have tutorial, computer training matches, host/join private tables and card search. Reconnect and logout are also available. Admin-only endpoints and WebSocket operations are enforced on the server. Existing anonymous game sessions cannot be claimed by new accounts.

Open **Administration → Deck library** to create a deck or copy a bundled list. Save an unfinished draft at any time. Once the list and opening pass **Check readiness**, publish it for signed-in players to select in practice and private tables. Archiving removes it from new selections and retains versions already selected by seats.

## Persistence and deployment

The admin deck library uses `DECK_DB_PATH`. It defaults to `.b5-decks/decks.sqlite` locally and `/data/decks.sqlite` in Docker. Back it up with the account and match databases to retain drafts and published revisions.

- `AUTH_DB_PATH`: account, invitation and session database. Defaults to `.b5-auth/accounts.sqlite`; Docker uses `/data/accounts.sqlite` in the persistent data volume. Back this database up with the match data. Never replace it during deployment.
- `AUTH_INITIAL_SIGNUP_CODE`: optional secret of 24–100 characters to provision a specific initial code on a fresh database. Set this when using a locally generated code on a fresh remote deployment. It has no effect after codes or accounts already exist. Remove it after provisioning.
- `NODE_ENV=production` enables Secure cookies and requires HTTPS at the browser. `AUTH_COOKIE_SECURE=true` also enables Secure cookies in other environments. Local HTTP development works without either setting. Keep the original Host header through the reverse proxy so same-origin checks agree with the browser.
- `.b5-auth/` is ignored by git and contains secrets. Do not publish it or serve it as static content. The bootstrap text file may be removed after the first account is created; the database stores only hashed invitation/session tokens.

Login sessions expire after seven days. Passwords use salted scrypt (N=32768, r=8, p=3); cookies use HttpOnly and SameSite=Strict. Authentication requests have bounded password work, a small body limit and per-IP throttling. Configuration follows the [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

The login and signup screens use native browser form fields with username/current-password/new-password autofill hints and separate stable form identities. Password managers can fill or generate passwords, and failed requests preserve the same inputs for retrying. Successful authentication removes the form after the server accepts it.

## Request authorization

Only the login/signup application shell, static assets and a minimal health response are public. Login, signup and current-login status are intentionally available before authentication; all other data endpoints require an active account. Lab, replay and account/code administration endpoints require an admin. Unknown future application endpoints require login by default. Authenticated responses are not cached, and requests with another origin are rejected.

WebSocket upgrades require a valid login cookie and origin. Each message rechecks the current account, validates its message shape and permissions, and binds the game token to that account. Snapshots and setup commands require actual table membership; private session tokens never appear in membership errors. Chat/voice and preferences must reference the account's current match. A regular account cannot restore an admin-only lab. Logout, account disabling, session expiry and role changes apply to existing connections, including outgoing game updates.

Login allows at most five failed attempts per username in a rolling five-minute window, shared across IP addresses and persisted in SQLite. Usernames are trimmed and matched without case differences; unknown usernames use the same limit. HTTP 429 includes a `Retry-After` header and remaining seconds. Successful login clears earlier failed attempts. The existing per-IP limit remains in effect as well.
