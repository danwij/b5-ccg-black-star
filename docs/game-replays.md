# Recorded games

The home screen's **Recorded games** opens the canvas archive. Entries include the game's permanent UUID, play time, decks, human involvement, match status and action count. The UUID also appears in replay details, with a **Copy game UUID** button for referencing it. This is the same UUID used by the replay API and it survives server restarts. Select a game to open it paused on the dealt board, the first recorded action where the match is already playing, so ambassadors and opening hands are visible immediately. Earlier setup actions remain on the timeline. A film bar along the bottom has Play, Pause, previous action, next action, and a left-to-right slider. Play holds each action for at least two seconds, with additional time for loading/rendering. Previous, next, and the slider move one recorded action at a time without that wait. Dragging the slider pauses playback until Play. Playback uses the match table's existing animations and never sends a game command. Space toggles play and pause. Left and Right move one action.

The board stays in the first faction's perspective. The opponent selector changes which opposing board is displayed without changing perspective. Each player has a direct **Inspect hand** button. **Inspect all players’ cards / hands** opens a paginated card browser including every player's hand, deck, board and discard. Hover previews and card inspectors pause playback; resume explicitly with Play.

## Storage

The server and evaluation constructors record accepted commands, full archival board views and timestamps into `replays.sqlite`, independently of `matches.sqlite` and the card catalog. Set `REPLAY_DB_PATH` to use another location; use the same path for the server and evaluation processes. Each compressed frame and its summary commit together. Rejected or duplicate commands do not create frames. Restarted live matches append to the same archive ID. Historical recovery snapshots cannot reconstruct past actions, so recording begins when this feature is installed.

### Docker persistence

The Docker image sets `MATCH_DB_PATH=/data/matches.sqlite` and `REPLAY_DB_PATH=/data/replays.sqlite`. Mount a named volume or host directory at `/data`, and reuse that same mount across deployments. The Dockerfile's `VOLUME` declaration alone does not ensure a replacement container reuses its predecessor's anonymous volume. For example, use `-v b5-data:/data` when running the container, or configure an equivalent persistent mount in your hosting platform.

Older images did not set `REPLAY_DB_PATH`, so recordings were written to `/app/replays.sqlite` in the container's writable layer. Replacing that container loses those recordings even if `/data` persists. Before replacing an old container, preserve its archive with SQLite's backup API (or stop database writes and copy the database together with its existing `-wal` and `-shm` files). Place the recovered archive at `/data/replays.sqlite` before starting the updated server; do not overwrite an existing archive. Changing the path does not migrate old recordings automatically, and match recovery snapshots cannot reconstruct lost action history.

Summaries preserve exact submitted deck lists, human/computer controllers, rules/content manifest, seed when available, and process provenance. Frozen evaluations also preserve the frozen manifest path and digest. New frozen snapshots remember their source checkout so recordings land in that checkout's replay database by default. Evaluations retain their existing CPU profiles, phase timings, memory samples, seeds and source provenance alongside their normal reports; recording does not disable profiling. No evaluation batch was run as part of implementing this feature.

Every frame commits during play, so an interrupted evaluation remains viewable as a partial recording. Its last action is the archive's boundary; the viewer does not invent an outcome. A partial replay does not imply a finalized CPU profile exists. If recording fails, further commands on that engine are blocked rather than continuing without a recording.

## Read boundary

`GET /replays?offset=N` lists summaries. `GET /replays/:id` returns metadata and `GET /replays/:id/frames?after=N` reads the next frame. `limit` can request up to 16 frames so the viewer can find the dealt opening without downloading the match. There are no replay mutation endpoints or playback command senders. Full archive projection is separate from live seat projection. Human matches remain listed but their frames, seed and deck contents are unavailable through this API until the game finishes, preventing replay from revealing live hands. Bot evaluation checkpoints and mechanic lab recordings can be inspected immediately.

Frames contain projected visual state, so viewing old games does not execute today's rules against old commands. Original artwork is loaded from the normal card catalog/assets. The viewer currently supports archive schema version 1.
