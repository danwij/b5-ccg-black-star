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
   existing `match_snapshots` table, resume and idle unload. Check: a scripted table session gives the
   same messages from Node and Rust; a match saved by Node resumes in Rust; memory against Node with
   the same open matches. Behaviour to reproduce: [rust-server-gateway.md](rust-server-gateway.md).
   Parts:
   - **M3a** data and connection: the export adds the bundled decks (printings resolved, faction
     claims), the Phase 3 manifest and the built-in computer players; `/ws` with the cookie and
     origin check, message validation, the per-account budget, `authenticate`, error codes.
   - **M3b** lobbies: create, configure, join, start, the lobby view, faction seating, match setup
     (fresh state, setup commands, saved openings), acknowledge / submitDeck / selectOpening.
   - **M3c** play: commands, seat projections, preferences, snapshots, spectators, computer seats
     (planner, negotiation replies, the 1,024-decision limit).
   - **M3d** saves: `match_snapshots` / `match_events`, resume by match id and private code, idle unload.
   - **M3e** chat and voice relay.
   Left for M4: deck recipe validation for library decks and game recording.
   Checked 2026-12-14: the scripted table (two accounts, a computer seat, private code, setup,
   openings, chat, voice, error cases, 12 decisions) gives the same messages per player on all 60
   steps; Node and Rust each resume the other's saved match at version 17; after that table the
   Rust server used 59 MB against 223 MB for Node and its engine process. Evidence in the play
   checkout at `.b5-experiments/rust-server/m3/`.
4. **M4: the rest.** Practice, tutorial, lab, deck library, replays, measurement routes. Parts:
   - **M4a** deck library (done 2026-12-14): `/admin/decks` drafts, save, publish, archive and options,
     `readDeckRecipe` and `validateDeckRecipe` (the export carries the 65 ordered package manifests the
     validation setup uses), library decks in `/practice/decks` and the lobby, `/practice/players`.
     Check: 53 scripted admin and lobby steps answer the same from Node and Rust, including every
     bundled deck's validation and a match started on a published library deck.
   - **M4b** practice and mechanic lab tables, `/lab/placement` (done 2026-12-14). Check: 26 scripted
     placement, lab and practice steps give the same answers; 3 lab projections differ only in JSON key
     order (`manifest.mechanismOwners` and option fields follow the Rust model's field order). Messages
     the protocol check refuses (a one-seat lab, no extra influence) never reach the lab's own errors.
   - **M4c** tutorial (the scripted lesson layer in `tutorial.ts`) (done 2026-12-14). Check: the whole tutorial played through on both
     servers (67 scripted steps, including refusals and part 3/4 starts) gives identical guided projections,
     lessons and lobby messages. The lesson texts come from `TUTORIAL_TEXT` in the server data export.
   - **M4d** replays and game recording (done 2026-12-14; adds `flate2` 1.0.35, owner-approved, for the
     gzip frames). Check: each server read the other's archive (list, summaries, every frame, export, per-game
     and background cleanup) with answers identical to the recording server's own, 27/27 both ways; a lab
     recording matched Node's frame for frame (only `manifest.mechanismOwners` key order differs); a unit test
     replays an archived action missing from the save. Cleanup byte counts differ (another gzip encoder), and
     the export is built in memory where Node streams it.
   - **M4e** measurement routes (done 2026-12-14). Check: with `B5_MEASURE_GAMES` and `B5_MEASURE_UNTIMED=1`,
     a saved two-seat game (to its finish, version 200) and the ten-seat game 271 (64 decisions, stopped at the
     decision limit, version 94) give the same answers and the same recordings (195 and 65 frames, compared
     key-sorted) on both servers; the refusals and `/measure/stop` match. The final-state digest differs between
     the servers (the Rust model writes some keys in another order), so compare digests within one server only.
5. **Switch-over.** Image published (owner's go-ahead 2026-12-14): `.github/workflows/server-image.yml`
   builds the Dockerfile target `rust-runtime` on each master push and pushes it to
   `ghcr.io/danwij/b5-server` as `:latest` and `:<commit>`, replacing the Node image there
   (`tools/deploy/push-server-image.sh` is the manual fallback; the Dockerfile's default target still
   builds the Node image). It runs as uid 1000 on the same `/data` file names, so it opens a volume Node
   wrote. Checked: the local image ran the M4b practice/lab script on a fresh `/data` and on a copy of a
   Node-written one, 24/26 answers identical key-sorted to the probe build, the 2 others only naming the
   newer default computer player (turn-planning-0.69.1); healthy, 75 MB. Coolify changes are the owner's.
   Live on the Rust image since 2026-12-15. The Node server was then removed (owner's yes): `apps/server` keeps
   only the data modules `tools/server-data/export.ts` reads (practice decks, deck library rules, tutorial) and the
   engine parity tests; `npm run dev:server` exports the data and runs the crate.

## Reference figures

Memory measured 2026-12-11 for the same games: Node with the engine add-on 274–377 MB, pure Rust
90–170 MB, TypeScript engine 370–560 MB.
