# Accounts and access

All site features require login. Choose **Create an account**, enter a username, a password of 12–128 characters and a signup code. Usernames contain 3–32 letters, digits, underscores or hyphens and are case insensitive.

Run `npm run auth:bootstrap` to provision the account database and print the initial single-use code before starting the server. Server startup also provisions it automatically if needed, saving the code in `initial-signup-code.txt` alongside the account database. The first successful signup becomes admin; all later signups become regular users. Keep this code private until creating your account.

Admins have all main-menu features plus **Manage users and signup codes**. They can issue single-use codes, promote or demote users, and enable or disable accounts. At least one active admin must remain. Disabling an account revokes its login sessions. Account deletion and password recovery are not included.

Regular users have tutorial, computer training matches, host/join private tables and card search. Reconnect and logout are also available. Admin-only endpoints and WebSocket operations are enforced on the server. Existing anonymous game sessions cannot be claimed by new accounts.

## Persistence and deployment

- `AUTH_DB_PATH`: account, invitation and session database. Defaults to `.b5-auth/accounts.sqlite`; Docker uses `/data/accounts.sqlite` in the persistent data volume. Back this database up with the match data. Never replace it during deployment.
- `AUTH_INITIAL_SIGNUP_CODE`: optional secret of 24–100 characters to provision a specific initial code on a fresh database. Set this when using a locally generated code on a fresh remote deployment. It has no effect after codes or accounts already exist. Remove it after provisioning.
- `NODE_ENV=production` enables Secure cookies and requires HTTPS at the browser. `AUTH_COOKIE_SECURE=true` also enables Secure cookies in other environments. Local HTTP development works without either setting. Keep the original Host header through the reverse proxy so same-origin checks agree with the browser.
- `.b5-auth/` is ignored by git and contains secrets. Do not publish it or serve it as static content. The bootstrap text file may be removed after the first account is created; the database stores only hashed invitation/session tokens.

Login sessions expire after seven days. Passwords use salted scrypt (N=32768, r=8, p=3); cookies use HttpOnly and SameSite=Strict. Authentication requests have bounded password work, a small body limit and per-IP throttling. Configuration follows the [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
