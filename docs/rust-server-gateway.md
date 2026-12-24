# Node table layer: behaviour the Rust server reproduces (M3)

Source: `apps/server/src` as of 2026-12-14 (`gateway.ts` = G, `index.ts` = I). Line numbers drift; names do not.

## State

- `sessions` token → displayName (never removed). `lobbies` id → lobby. `tokenLobby` token → lobby id
  (one per token, last writer wins). `codeLobby` UPPERCASE code → lobby id.
- Lobby: id, seats, engine, matchId, privateCode, practice, lab, chat, voiceMuted (seat → bool),
  capacity?, manualStart?, rosterLocked?. Single-flight computer run, table-call set and private calls
  per lobby; `lastActive` ms.
- Seat: token, seatId `seat-N`, displayName, race, designations, controller human|computer,
  acknowledged, deck, humanDeckId?, computerDeckId?, openingRecipe?, computerPolicy "heuristic"?,
  computerPlayerId?, computerPlayerHash?, deckName?, deckSelectionId?. Computer tokens `computer-<uuid>`.
- Ids are UUID v4. Private code = first 6 hex of a UUID, uppercase, no collision check.

## Message handling (`GameGateway.handle`)

Result: `direct` messages to the calling socket, `projections` {token, message} to every socket of a token.

- `authenticate` first; otherwise no session → error `auth` "Authenticate before using the table.";
  a lobby touch sets lastActive.
- **Tail** for branches that do not return early: publish the match projections, run computers
  (failure → direct error `computer` with its message), push `lobby` view, return projections. For
  joinLobby / acknowledge / submitDeck / selectOpening every other human seat also gets its own lobby view.
  createLobby pushes a lobby view in its branch too, so the caller receives two.
- Projections: none without engine+matchId; per human seat `{type:"projection", matchId, sequence,
  observation: project(seat)}` (tutorial adds `tutorial`).
- Helper throws (`requireLobby` "You are not seated at this table.", engine setup in join/acknowledge)
  surface as error code `server` with the message.

**authenticate**: rebind the token to the first lobby seat holding it if no mapping; no session →
`auth` "Unknown session."; else `session{token, seatId: own seat or token}`; with a lobby: lobby view,
match projections if started, chat history + table voice roster if chat-eligible. No tail.

**createLobby** (`lobby` errors): race from the deck if `humanDeckId`; capacity integer 2–10 else
"Choose 2–10 players."; faction claim → race, designations; seat-1 human (acknowledged false, deck
null, deckName = deck title); privateCode = shortCode() (practice: none, plus a scripted computer
seat-2); capacity ?? 2, manualStart = capacity given, rosterLocked false. No save.

**configureLobby** (`lobby`): guard `(!host && !humanDeckId) || engine || practice || lab` →
"Only the host may configure an unlocked lobby."; exactly one change else "Make one lobby
configuration change at a time.":
- humanDeckId on own human seat ("Only your own human deck can be selected.") → selectFactionDeck.
- updateComputerSeat ("Choose a computer seat."): deck and/or player ("Choose an installed computer player version.").
- capacity: integer, max(2, seats) ≤ c ≤ 10 else "Capacity must fit all seats and be between 2 and 10."
- removeComputerSeat ("Only computer seats may be removed.").
- add computer: both race and deck → "Choose one computer faction deck."; full → "This table is full.";
  seat-(max suffix+1), "Computer · <label>", heuristic, player ?? default, acknowledged, deck from
  defaultDeck(race) when no deck id; faction check against others.
- Success sets manualStart. No save.

selectFactionDeck: claim, load (validates), faction check; sets race, designations, deck id, deck
null, deckName, openingRecipe cleared, acknowledged = computer; computer renamed "Computer · <label>".

Faction errors: "This deck is no longer available. Refresh the deck choices and choose again.",
"<label> is already taken. Choose a different faction.", "Choose saved faction decks for all seats
sharing a race.", "A starting or secondary ambassador is already reserved by another faction."
factionKey `race:role` (role psi-corps | home-faction | babylon-5; Non-Aligned `race:ambassadorIdentity`).

**joinLobby** (`lobby`): by lobbyId, else resumeByPrivateCode then codeLobby[trim upper];
"That table is not open." (missing, or status not setup/playing), "Practice tables are not
joinable.", "Mechanic labs are not joinable."; already seated → map token, lobby view + projections,
no tail; "That match has already started." (rosterLocked or playing); "This table is full.";
deck load, race, designations, faction check → push human seat (displayName from the session);
map token; ensureEngine (throw → `server`, seat stays); save; tail.

**acknowledge / submitDeck / selectOpening**: requireLobby, ensureEngine; no seat/engine → `lobby`
"Wait for another player before preparing a deck."; submitDeck without deck id or deck → "Choose a
faction deck before preparing your seat."; command `{matchId, commandId: uuid, expectedVersion:
state.version, kind, args}`; refusal → restore seat fields, `commandResult{commandId, ok:false,
error, version}`; success sends no commandResult. Always save; tail.

**startMatch**: only with manualStart; caller seats[0] and seats = capacity ?? 2 else `lobby` "The
host can start when every seat is filled."; rosterLocked, ensureEngine, save; throw → unlock, `lobby`
message or "Could not start setup.".

**submitCommand**: no engine → `match` "No active match."; not seated → `auth` "You are not
seated."; drop args.actorId; finishGame only for this match with exactly one human else `match` "You
can only finish your own solo game early."; apply; `commandResult{commandId, ok, error, version}`;
save; the receipt is published before computers move; tail.

**requestSnapshot / spectate**: lobby by matchId (first), else resume and retry; `match` "Unknown
match."; spectate → direct `projection` of "spectator", no tail; requestSnapshot needs a human seat
(`auth` "You are not seated at this match."), lab needs admin (`forbidden` "Admin access required."),
map token, chat history + roster if eligible, tail.

**setPreference**: `match` "No active match." / "Match mismatch."; command setPreference
{autoDeclineOptional}; refusal → `match` error; save; tail.

**Chat and voice** (no tail, no save): needs engine and a human seat (`chatError match` "No active
human seat for chat/voice.", "Match mismatch."). Eligible = not lab, ≥ 2 humans, status playing, else
`chatError lobby` "Chat and voice need at least two human seats." (voiceCall leave/decline exempt).
Chat: trimmed, 1–280 UTF-16 units ("Message is empty.", "Message exceeds 280 characters."), 8 per 5 s
per seat ("Sending too quickly. Wait a moment."), last 100 kept; DM target human and not self
("Cannot message that seat.", "Cannot DM yourself."), other channels "Unknown chat channel.";
`chatMessage` to all humans or sender+target. Voice: private calls (invite/accept/decline/leave,
"That private voice peer is not available.", "That private voice call is not available.", at most
200 kept), table call set, `voicePeer{matchId, peers[{seatId, muted}], iceServers, you, callId?}`,
`voiceSignal` to one recipient ("Invalid voice peer."), speaking/mute to all recipients;
"Finish the private call before joining table voice.". ICE servers from `B5_ICE_SERVERS`, default
Google STUN. Last socket of a token closing ends its calls and leaves the table call.

## Race against race (2026-12-17, Rust only)

Not in the Node server. House rules: [Race against race](same-race-team-play-plan.md).

- Not released yet: only an admin may turn the mode on (`forbidden` otherwise), and only admins see it in the lobby. Anyone
  with the join code can play at an admin's race table.
- `configureLobby` takes two more changes, host only. `raceTeams: {power, lead}` turns the mode on (30-40 and 10-20,
  checked here) and raises the capacity to an even number of at least 4; `null` turns it off. `fillComputers: true`
  gives every race but the host's two computer factions, or changes nothing and says why.
- With the mode on, capacity is 4, 6, 8 or 10, no race may take a third seat, and `startMatch` refuses until every race has
  exactly two. The lobby view carries `raceTeams: {power, lead, problem}`.
- `joinLobby` without a deck or race, in either mode, seats the player on the first saved deck that fits: the host's partner
  first in race against race. The client then opens the deck chooser.
- The match manifest is `raceManifest` from the exported data with the two values put in and its hash recomputed. A resumed
  match reads the mode and values from its saved manifest.

## Match setup (`ensureEngine`)

Skip with an engine, < 2 seats, or manualStart without rosterLocked. Faction check per seat; decks
loaded pinned; manifest = resolvePackages(PHASE3 ∪ required, "sample-enabled"); setups
`{seatId, race, factionId: lower(race)-seatId, designations, displayName}`; matchId uuid; non-bundled
decks first run a preview engine (seed 11; failures "<title>: <msg>", "The saved decks require an
additional setup choice."); seed random u32; privateRandom `{hmac-sha256-counter-v1, 32-byte hex key,
0}`. Per seat: computer setPreference{autoDeclineOptional:true} (+promptConflictInfluence for
ambassador owner:1692 with a player id); acknowledged → acknowledge; deck → submitDeck; computer
with a deck → selectOpening (saved opening, or first starting ambassador of its race + first
character, fleet, event; Non-Aligned adds a secondary of another species; failure "No legal default
opening for <race>. Choose a compatible computer deck."). Setup refusals throw "Could not prepare the
seat."; opening refusals throw.

## Computer seats

Single flight per lobby, ≤ 1,024 decisions: negotiation replies first (once per
seat/context/revision/op, commandId `computer-negotiation-<version>-<n>`), then the pending chooser if
it is a computer seat: planner (192 steps, 1,000 ms) → command `computer-<version>-<n>`; stale
version → retry; other refusal → "Computer decision rejected: <msg>. Reconnect to retry."; save and
publish after each move; still pending at the limit → "Computer reached its decision limit.
Reconnect to continue." Seats without a policy (practice scripted seat) pass.

## Saves

`match_snapshots(match_id PK, version, snapshot, lobby_id, seats_json, private_code)` upsert and
`match_events(match_id, sequence, payload {version})` insert-or-ignore, after every accepted move and
the steps above; never for unstarted lobbies. Saved seat = seat without acknowledged/deck, plus
resolvedDeck when deckSelectionId. Resume: hydrate from the save (seed 11 + restore), check computer
player hashes ("The saved computer player artifact has changed. Restore its original version to
resume."), acknowledged from the snapshot, deck = submitted list ?? resolvedDeck; capacity,
manualStart, rosterLocked are not restored. Idle unload every 60 s when `B5_IDLE_UNLOAD_MINUTES` > 0:
skip labs and running computers; connected humans refresh lastActive; save, then drop.

## Socket layer

`/ws`, 64 KiB messages, same origin + valid cookie at upgrade. Messages are handled in order per
socket. Each message: cookie re-check (close 1008 "Please log in."), JSON + shape validation
(`protocol` "Invalid table request."), non-admin budget 1,200/min and 30/10 min for create/join
(`rate` "Too many requests. Wait a moment and try again."), access (`forbidden` "Admin access
required."), authenticate token = the account's game token (else close 1008 "Invalid session."),
not yet bound → `auth` "Send authenticate first.". Plain errors → `server` with the message, others
"Server error.". Every outbound message re-checks the cookie (close 1008 "Account access changed.").
No ping or timeouts of its own.
