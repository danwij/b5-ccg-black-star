# Babylon 5 CCG in the browser

A browser version of the Babylon 5 collectible card game. The rules are enforced automatically: the game works out costs, legal actions, targets and bookkeeping, and asks players only for the choices that matter.

- **Canvas UI.** The client (`apps/client`, Vite) draws the table, cards, menus and dialogs on canvas.
- **One authoritative server.** `apps/server` runs every match and sends each seat only what that seat may see. It also handles accounts, lobbies, deck libraries and replays.
- **Computer players** take seats through the same observation and decision interface as people.
- **Two rules engines.** The TypeScript engine (`packages/engine-kernel`) and its Rust port (`crates/b5-kernel`), which runs as a child process of the server. Parity tests check that both engines produce the same games.
- **Rules:** the published original rules (`published-original-v1`, from rulebook R1) with the *Original constructed* format. Optional modules: Crusade expansion, Interstellar Alliance, Home Factions, Psi Corps and Drakh. The descriptors are in `packages/formats` and `packages/rules-variants`.

The full product and rules specification is [`Babylon5_CCG_Canvas_Rules_Implementation_Spec.md`](Babylon5_CCG_Canvas_Rules_Implementation_Spec.md).

## Getting it running

Prerequisites:
- Node.js 24 (the version the `Dockerfile` uses) and npm.
- A Rust toolchain (the image uses 1.97), but only for the Rust engine. Without it, run the server on the TypeScript engine.

Install the dependencies:

```sh
npm ci
```

Start the server (port 8787) on the TypeScript engine:

```sh
B5_KERNEL_BACKEND=typescript npm run dev:server
```

In PowerShell, run `$env:B5_KERNEL_BACKEND = "typescript"` first. To use the Rust engine instead, build it and point the server at the binary:

```sh
npm run build:kernel:rust
B5_RUST_ENGINE_SERVICE=crates/b5-kernel/target/release/engine-service npm run dev:server
```

In a second terminal, start the client (Vite dev server on http://localhost:5173, which proxies the API and WebSocket to port 8787):

```sh
npm run dev:client
```

### First sign-in

Every feature needs an account, and creating one needs a sign-up code. On first start the server creates the account database and writes a single-use code to `initial-signup-code.txt` next to it (by default `.b5-auth/initial-signup-code.txt`). You can also run `npm run auth:bootstrap` to print the code, or set your own in `AUTH_INITIAL_SIGNUP_CODE`. The first account created becomes the admin, who can then issue codes for other players. See [`docs/accounts.md`](docs/accounts.md).

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `B5_KERNEL_BACKEND` | `rust-process` | Which engine runs matches: `rust-process` or `typescript`. |
| `B5_RUST_ENGINE_SERVICE` | none | Path to the compiled `engine-service` binary (required for `rust-process`). |
| `PORT` | `8787` | Server port. |
| `AUTH_DB_PATH` | `.b5-auth/accounts.sqlite` | Accounts and sessions. Keep it private. |
| `AUTH_INITIAL_SIGNUP_CODE` | generated | Initial sign-up code (24–100 characters). |
| `MATCH_DB_PATH` | `matches.sqlite` | Saved matches. |
| `REPLAY_DB_PATH` | `replays.sqlite` | Game replays. |
| `DECK_DB_PATH` | `.b5-decks/decks.sqlite` | Player deck libraries. |
| `CLIENT_DIST` | `apps/client/dist` | Built client served by the server. |

Paths are relative to the directory the server starts in. The card collection is read from `data.sqlite`, `card_images/` and `graphics/` there.

### Docker

The [`Dockerfile`](Dockerfile) builds the client, compiles the server to one ES module, and builds the Rust `engine-service`. The image runs matches on the Rust engine, keeps its databases in the `/data` volume, listens on port 8787 and has a `/health` check.

```sh
docker build -t b5-server .
docker run -p 8787:8787 -v b5-data:/data b5-server
```

`docker build --target engine-parity .` additionally checks that games on the Linux Rust binary match the TypeScript engine.

Releases are built from a clean checkout of one commit with [`tools/deploy/push-server-image.sh`](tools/deploy/push-server-image.sh) (default `origin/master`). The script stamps the build time and commit into the image and pushes `ghcr.io/danwij/b5-server:<commit>` and `:latest`.

## What it contains

| Path | Contents |
| --- | --- |
| `apps/client` | Canvas browser client (Vite). |
| `apps/server` | Authoritative match server: WebSocket gateway, accounts, lobbies, decks, replays, computer seats. |
| `packages/engine-kernel` | TypeScript rules kernel: commands, timing, choices, damage, snapshots. |
| `packages/rules-api` | Shared rules types and interfaces used by the engines, server and client. |
| `packages/rules-original` | Published original rules: sources, clarifications and decisions. |
| `packages/rules-variants` | Optional rules modules and expansions. |
| `packages/formats` | Format descriptors (deck minimums, dependencies). |
| `packages/card-catalog` | Loads the card collection (text, printings, images). |
| `packages/card-behaviors` | Card effects implemented on top of the kernel. |
| `packages/rules-fixtures` | Rules fixtures and the per-card test matrix. |
| `packages/protocol` | Client–server message types. |
| `crates/b5-kernel` | Rust port of the rules kernel and the `engine-service` binary ([README](crates/b5-kernel/README.md)). |
| `tools/` | Card import and triage, computer-player benchmarks, engine test cases (`cases`), TypeScript/Rust parity (`kernel-parity`), default decks, Docker and deploy scripts, memory measurements. |
| `docs/` | Design notes, card mechanics and testing guides, rulings and plans ([index](docs/README.md)). |
| `rule_books/` | Rulebook text used to settle rules questions ([README](rule_books/README.md)). |
| `card_text/`, `card_images/`, `card_artwork/`, `graphics/`, `data.sqlite` | Card text, images and graphics used by the game. |
| `default-decks.sqlite` | Curated starter decks ([README](tools/default-decks/README.md)). |

## Testing

```sh
npm test                  # all Vitest suites
npm run typecheck         # TypeScript type check
npm run test:matrix       # per-card test matrix
npm run cases             # shared engine test cases (TypeScript side)
npm run lint:kernel:rust  # Clippy on the Rust kernel; any warning fails
```

[`docs/card-testing.md`](docs/card-testing.md) describes how cards are tested and what an enabled card must pass. [`docs/card-mechanics.md`](docs/card-mechanics.md) describes how card text becomes rules behavior.

## Further reading

- [`Babylon5_CCG_Canvas_Rules_Implementation_Spec.md`](Babylon5_CCG_Canvas_Rules_Implementation_Spec.md): product and rules specification.
- [`docs/README.md`](docs/README.md): documentation index.
- [`RUST_PORT_COMPLETION_PLAN.md`](RUST_PORT_COMPLETION_PLAN.md) and [`docs/rust-kernel-migration-plan.md`](docs/rust-kernel-migration-plan.md): the Rust port.
- [`docs/tutorial.md`](docs/tutorial.md): the in-game guided tutorial.

## Legal

Babylon 5 and related names are trademarks of their respective owners. This is an unofficial fan project, not affiliated with or endorsed by them.
