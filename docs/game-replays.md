# Recorded games

The home screen's **Recorded games** opens the canvas archive. Entries include the game's permanent UUID, play time, decks, human involvement, match status and action count. The UUID also appears in replay details, with a **Copy game UUID** button for referencing it. This is the same UUID used by the replay API and it survives server restarts. Select a game, then Play or Next action. Each action stays visible for at least two seconds, with additional time for loading/rendering. Playback uses the match table's existing animations and never sends a game command.

The board stays in the first faction's perspective. The opponent selector changes which opposing board is displayed without changing perspective. Each player has a direct **Inspect hand** button. **Inspect all players’ cards / hands** opens a paginated card browser including every player's hand, deck, board and discard. Hover previews and card inspectors pause playback; resume explicitly with Play.

## Storage

The server and evaluation constructors record accepted commands, full archival board views and timestamps into `replays.sqlite`, independently of `matches.sqlite` and the card catalog. Set `REPLAY_DB_PATH` to use another location; use the same path for the server and evaluation processes. Each compressed frame and its summary commit together. Rejected or duplicate commands do not create frames. Restarted live matches append to the same archive ID. Historical recovery snapshots cannot reconstruct past actions, so recording begins when this feature is installed.

Summaries preserve exact submitted deck lists, human/computer controllers, rules/content manifest, seed when available, and process provenance. Frozen evaluations also preserve the frozen manifest path and digest. New frozen snapshots remember their source checkout so recordings land in that checkout's replay database by default. Evaluations retain their existing CPU profiles, phase timings, memory samples, seeds and source provenance alongside their normal reports; recording does not disable profiling. No evaluation batch was run as part of implementing this feature.

Every frame commits during play, so an interrupted evaluation remains viewable as a partial recording. Its last action is the archive's boundary; the viewer does not invent an outcome. A partial replay does not imply a finalized CPU profile exists. If recording fails, further commands on that engine are blocked rather than continuing without a recording.

## Read boundary

`GET /replays?offset=N` lists summaries. `GET /replays/:id` returns metadata and `GET /replays/:id/frames?after=N` reads the next frame. There are no replay mutation endpoints or playback command senders. Full archive projection is separate from live seat projection. Human matches remain listed but their frames, seed and deck contents are unavailable through this API until the game finishes, preventing replay from revealing live hands. Bot evaluation checkpoints and mechanic lab recordings can be inspected immediately.

Frames contain projected visual state, so viewing old games does not execute today's rules against old commands. Original artwork is loaded from the normal card catalog/assets. The viewer currently supports archive schema version 1.
