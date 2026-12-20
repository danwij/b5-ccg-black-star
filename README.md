# Babylon 5 CCG in the browser

A browser version of the Babylon 5 collectible card game. The rules are enforced automatically: the game works out costs, legal actions, targets and bookkeeping, and asks players only for the choices that matter.

- **Canvas UI.** The client (`apps/client`, Vite) draws the table, cards, menus and dialogs on canvas.
- **One authoritative server.** The Rust server (`crates/b5-server`) runs every match and sends each seat only what that seat may see. It also handles accounts, lobbies, deck libraries and replays.
- **Computer players** take seats through the same observation and decision interface as people.
- **Rust rules engine** (`crates/b5-kernel`), which the server runs. The older TypeScript engine (`packages/engine-kernel`) is frozen and [being removed](docs/typescript-engine-retirement-plan.md); its own tests, the self-play setups and the case and parity tools still use it.
- **Rules:** the published original rules (`published-original-v1`, from rulebook R1) with the *Original constructed* format. Optional modules: Crusade expansion, Interstellar Alliance, Home Factions, Psi Corps and Drakh. The descriptors are in `packages/formats` and `packages/rules-variants`.

The full product and rules specification is [`Babylon5_CCG_Canvas_Rules_Implementation_Spec.md`](Babylon5_CCG_Canvas_Rules_Implementation_Spec.md).

## Getting it running

Prerequisites:
- A Rust toolchain (the image uses 1.97), for the server, the rules engine and the computer player.
- Node.js 24 (the version the `Dockerfile` uses) and npm, for the client, for writing the card data the server reads, and for the card and test tools.

Install the dependencies:

```sh
npm ci
```

Start the server (port 8787). It is the Rust crate [`crates/b5-server`](crates/b5-server); the script first writes the card data it serves to `dist/server-data`, then builds and runs it (needs a Rust toolchain):

```sh
npm run dev:server
```

In a second terminal, start the client (Vite dev server on http://localhost:5173, which proxies the API and WebSocket to port 8787):

```sh
npm run dev:client
```

### First sign-in

Every feature needs an account, and creating one needs a sign-up code. On first start the server creates the account database and writes a single-use code to `initial-signup-code.txt` next to it (by default `.b5-auth/initial-signup-code.txt`). You can also set your own in `AUTH_INITIAL_SIGNUP_CODE`. The first account created becomes the admin, who can then issue codes for other players. See [`docs/accounts.md`](docs/accounts.md).

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | Server port. |
| `AUTH_DB_PATH` | `.b5-auth/accounts.sqlite` | Accounts and sessions. Keep it private. |
| `AUTH_INITIAL_SIGNUP_CODE` | generated | Initial sign-up code (24–100 characters). |
| `MATCH_DB_PATH` | `matches.sqlite` | Saved matches. |
| `REPLAY_DB_PATH` | `replays.sqlite` | Game replays. |
| `DECK_DB_PATH` | `.b5-decks/decks.sqlite` | Player deck libraries. |
| `CLIENT_DIST` | `apps/client/dist` | Built client served by the server. |
| `B5_SERVER_DATA` | `dist/server-data` | Card data written by `tools/server-data/export.ts`. |

Paths are relative to the directory the server starts in. Card art is read from `card_images/` and `graphics/` there.

### Docker

The [`Dockerfile`](Dockerfile) builds the client, exports the card data and compiles the Rust server. The image keeps its databases in `/data`, listens on port 8787 and has a `/health` check. Mount persistent storage at `/data` (a named volume, or in Coolify a Persistent Storage entry): without it every new container starts with empty databases, losing accounts, decks, saved games and replays.

You only need Docker for this, not Node.js or Rust. From the repository root, build the image (the first build compiles the client and the Rust server and takes several minutes):

```sh
docker build -t b5-server .
```

Run it with a named volume for the databases. `B5_TRUST_PROXY=0` is needed when the port is published directly rather than behind a reverse proxy, since otherwise login limits trust a forgeable `X-Forwarded-For` header:

```sh
docker run -d --name b5 -p 8787:8787 -v b5-data:/data -e B5_TRUST_PROXY=0 b5-server
```

Open http://localhost:8787. The client is served by the same server, so there is no separate dev server. On first start the server writes the sign-up code for the first (admin) account into the volume; read it with:

```sh
docker exec b5 cat /data/initial-signup-code.txt
```

Or pass your own with `-e AUTH_INITIAL_SIGNUP_CODE=...`. Any variable from the table above can be overridden with `-e`. The image sets `NODE_ENV=production`, which marks login cookies `Secure`: they work on `http://localhost`, but other machines must reach the server over HTTPS (a reverse proxy) to sign in.

Stop and start it with `docker stop b5` / `docker start b5`. To update, rebuild the image, then `docker rm -f b5` and run it again with the same volume; the data in `b5-data` is kept.

Each push to `master` builds the image with GitHub Actions ([`.github/workflows/server-image.yml`](.github/workflows/server-image.yml)), pushes `ghcr.io/danwij/b5-server:<commit>` and `:latest`, and asks Coolify to redeploy (repository secrets `COOLIFY_WEBHOOK` and `COOLIFY_TOKEN`). Players in a match reconnect on their own after a redeploy. [`tools/deploy/push-server-image.sh`](tools/deploy/push-server-image.sh) does the same by hand from a clean checkout of one commit (default `origin/master`).

## What it contains

| Path | Contents |
| --- | --- |
| `apps/client` | Canvas browser client (Vite). |
| `crates/b5-server` | Authoritative match server (Rust, axum): WebSocket gateway, accounts, lobbies, decks, replays, computer seats. |
| `crates/b5-kernel` | The rules kernel: commands, timing, choices, damage and snapshots. Used by the server ([README](crates/b5-kernel/README.md)). |
| `crates/b5-player` | The computer player, its settings, the self-play program (`selfplay`) and the `engine-service` binary the parity tests drive. |
| `packages/rules-api` | Shared rules types and interfaces used by the engines, server and client. |
| `packages/rules-original` | Published original rules: sources, clarifications and decisions. |
| `packages/rules-variants` | Optional rules modules and expansions. |
| `packages/formats` | Format descriptors (deck minimums, dependencies). |
| `packages/card-catalog` | Loads the card collection (text, printings, images). |
| `packages/card-behaviors` | Card effects implemented on top of the kernel. |
| `packages/rules-fixtures` | Rule test case files (`cases`) that the Rust engine runs, and the frozen TypeScript per-card matrix. |
| `packages/protocol` | Client–server message types. |
| `packages/engine-kernel` | Frozen TypeScript rules kernel, being removed. |
| `tools/` | Card import and triage, computer-player benchmarks, engine test cases (`cases`), TypeScript/Rust parity (`kernel-parity`), the card data, practice decks and tutorial script the server reads (`server-data`), default decks, deploy scripts, memory measurements. |
| `docs/` | Design notes, card mechanics and testing guides, rulings and plans ([index](docs/README.md)). |
| `rule_books/` | Rulebook text used to settle rules questions ([README](rule_books/README.md)). |
| `card_text/`, `card_images/`, `card_artwork/`, `graphics/`, `data.sqlite` | Card text, images and graphics used by the game. |
| `default-decks.sqlite` | Curated starter decks ([README](tools/default-decks/README.md)). |

## AI-assisted development

This project was built with assistance from AI agents operating under human direction. Human contributors wrote code, reviewed, tested, and approved AI-assisted changes, and remain responsible for the final work.

## Testing

Rules engine, computer player and server. A rules change must pass the engine tests and the lint; a computer player change also runs the player tests.

```sh
cargo test --locked --manifest-path crates/b5-kernel/Cargo.toml  # rules engine tests and shared cases (first: npm run cases:bases)
cargo test --locked --manifest-path crates/b5-player/Cargo.toml  # computer player tests
npm run lint:kernel:rust  # Clippy on the rules engine and the computer player; any warning fails
B5_SERVER_DATA=dist/server-data cargo test --manifest-path crates/b5-server/Cargo.toml  # server tests (after npm run dev:server or the export)
```

Client and tools:

```sh
npx vitest run apps/client  # client tests
npm run typecheck           # TypeScript type check
```

`npm test` and `npm run test:matrix` also run the frozen TypeScript engine's tests, which can fail on a correct Rust-only change; they are no longer a gate.

[`docs/card-testing.md`](docs/card-testing.md) describes how cards are tested and what an enabled card must pass. [`docs/card-mechanics.md`](docs/card-mechanics.md) describes how card text becomes rules behavior.

## Further reading

- [`Babylon5_CCG_Canvas_Rules_Implementation_Spec.md`](Babylon5_CCG_Canvas_Rules_Implementation_Spec.md): product and rules specification.
- [`docs/README.md`](docs/README.md): documentation index.
- [`RUST_PORT_COMPLETION_PLAN.md`](RUST_PORT_COMPLETION_PLAN.md) and [`docs/rust-kernel-migration-plan.md`](docs/rust-kernel-migration-plan.md): the Rust port.
- [`docs/tutorial.md`](docs/tutorial.md): the in-game guided tutorial.

## Legal

The code and everything else made for this project is under the [MIT license](LICENSE). Card images, card text, rulebooks and other material made by others is not covered; see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

Babylon 5 and related names are trademarks of their respective owners. This is an unofficial fan project, not affiliated with or endorsed by them.
