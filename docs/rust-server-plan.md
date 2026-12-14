# Rust server (stage 2 of the server move)

Goal: one Rust process replaces the Node server (`apps/server`) and its `engine-service` child.
Match state lives once, in the engine; players, saved games and the browser client see no change.

Decided 2026-12-14:

- New standalone crate `crates/b5-server`, path dependency on `crates/b5-kernel` (no Cargo
  workspace, so kernel target paths stay). Server crates live only here: `tokio`, `axum`,
  `tower-http`, `rusqlite` (bundled SQLite), `scrypt`, `rand`, `uuid`, each pinned to an exact version.
- The client stays TypeScript. Card data that TypeScript generates today (the engine catalog,
  mechanic summaries) is written to JSON at build time and read by the server.
- Stage 1 (removing the TypeScript match mirror inside Node) is folded in here: the Node gateway
  and tutorial edit that mirror directly, so porting them once, to Rust, avoids doing it twice.

## What the Node server does today

| Area | Node source | Rust milestone |
|---|---|---|
| Static client, card art, errata PDF, `/health` | `index.ts`, `static-encoding.ts` | M1 |
| Owner catalog (`data.sqlite`), `/catalog`, `/catalog/ranges`, `/lab/mechanic` | `index.ts`, `@b5/card-catalog` | M1 |
| Accounts, invites, sessions, login limits (scrypt N=2^15 r=8 p=3) | `auth.ts`, `auth-api.ts`, `access-control.ts`, `bootstrap-accounts.ts` | M2 |
| WebSocket, lobbies, seats, live matches, computer seats, chat, voice signalling | `gateway.ts`, `websocket-connection.ts`, `chat-room.ts`, `private-voice.ts`, `faction-seating.ts`, `computer-players.ts` | M3 |
| Saved matches, resume, idle unload | `sqlite-match-store.ts`, `store.ts` | M3 |
| Practice decks, tutorial, mechanic lab, visual placement | `practice-decks.ts`, `tutorial.ts`, `visual-placement.ts` | M4 |
| Deck library admin, replays and recordings | `deck-library.ts`, `deck-api.ts`, `replay-api.ts`, `replay-maintenance.ts`, `tools/import/src/game-recording.ts`, `@b5/protocol` compact replay | M4 |
| Measurement routes (`B5_MEASURE_GAMES`) | `index.ts`, `gateway.measureGame` | M4 |

## Milestones

Each milestone ends with the matching Node behaviour reproduced and checked, then a commit.

1. **M1: skeleton.** Crate, HTTP server, static and pre-compressed client files with the same
   headers, card art, errata PDF, `/health`, owner catalog routes. Check: same status, headers and
   bodies as Node for a fixed list of requests.
2. **M2: accounts.** Opens the existing auth database unchanged; login, signup with invite codes,
   sessions, rate limits, admin rights, bootstrap code. Check: ported `auth`/`access-control` tests,
   and a database created by Node logs in through Rust.
3. **M3: tables.** WebSocket protocol (`@b5/protocol` messages), lobbies, seats, live matches on the
   in-process engine, computer seats on the Rust planner, chat and voice relay, saved matches in the
   existing `match_snapshots` table, resume and idle unload. Check: ported gateway and lobby tests;
   a match saved by Node resumes in Rust; memory against Node with the same open matches.
4. **M4: the rest.** Practice, tutorial, lab, deck library, replays, measurement routes.
5. **Switch-over.** Docker image built by GitHub Actions (workflow and image publishing need the
   owner's go-ahead), Rust and Node side by side, then the Node server retires. Coolify changes are
   the owner's.

## Reference figures

Memory measured 2026-12-11 for the same games: Node with the engine add-on 274–377 MB, pure Rust
90–170 MB, TypeScript engine 370–560 MB.
