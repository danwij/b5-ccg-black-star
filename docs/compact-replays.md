# Compact match recordings

New database recordings and JSON exports use card identifiers plus changing match state. Printed names, types, costs and rules text come from the installed card catalog during playback. Prose game logs and choice labels are omitted. Damage, rotation, attachments, effective abilities, ordering, command metadata and the rules manifest remain available for accurate recorded-view playback, without rerunning the rules engine.

Exports use `b5-game-recording` version 2. `frames[0].state` is the initial compact view; subsequent frames contain `changes`. `decodeReplayFrames` from `@b5/protocol` reconstructs the views; its optional catalog resolver supplies printed details. Export consumers expecting version 1 full observations must use this decoder. The server's `/frames` endpoint continues returning complete observations for the existing replay viewer. This is a view recording, not an executable match save.

Card views shared between hand, board and inspection lists reference one stored instance state. Different views of the same instance are preserved separately if necessary. Database checkpoints every 128 frames bound random seeking; downloads have one initial state and continuous deltas. The manifest is stored in the summary, rather than in every frame.

Known default values are omitted from compact checkpoints: zero damage, false rotation/neutralization flags, empty marks/traits, empty view collections, and default faction/global values. The decoder restores those defaults. A delta's `removed` entries explicitly remove a previously stored nondefault field, so damage returning to zero or a flag returning to false cannot inherit an earlier value. Optional fields removed by an effect become absent again. Unchanged fields inherit the preceding compact state. Full recorded views are reconstructed before rendering.

## Clean existing recordings

### Docker and online maintenance

Deploy the updated image, log in as an administrator, then open **Administration → Clean up existing recordings** from the home menu. No terminal access or server shutdown is required. The page shows processed recordings, frames, failures and space made reusable. **Cancel cleanup** stops between batches; closing the page leaves the server-owned job running, and reopening it shows the current progress. User management and signup codes remain available in Administration.

The job includes partial recordings. It captures each match's recorded prefix and rewrites at most four frames per transaction, yielding to the server event loop between batches. It never overwrites match summaries or newly appended actions. New recordings created after the job's identifier snapshot are picked up on the next run. Interrupted or failed jobs can be run again; already converted prefixes remain readable. Job progress is held in server memory and resets on process restart.

The authenticated admin API is `POST /replays/maintenance/compact` to start, `GET /replays/maintenance` for progress, and `POST /replays/maintenance/cancel` to cancel. Starts while a job is running return the existing job rather than creating a duplicate. These endpoints retain the replay namespace's admin authorization and origin checks.

Online cleanup releases SQLite pages for reuse, reducing future storage growth. It does **not** run a full `VACUUM` or promise an immediate reduction in filesystem size: that operation can hold the database write lock. Use the separate offline command below only when a maintenance window is available.

### Individual recordings and offline maintenance

In a finished match's replay menu choose **Clean up recording**. This converts the database rows in one transaction, removes redundant printed details and prose logs, preserves all frame sequence numbers and game summaries, and reports the reduction in compressed frame bytes. Existing recordings export in the compact format even before cleanup. Active matches cannot be cleaned through the UI.

For bulk maintenance, stop the server and evaluation workers using the archive, then run:

```powershell
npm run replays:compact -- --db replays.sqlite --all --vacuum
```

To select one match use `--id <UUID>` instead of `--all`. By default only finished recordings are cleaned; explicitly add `--include-partial` to include interrupted recordings after stopping their writers. Each match converts atomically. `--vacuum` returns SQLite's freed pages to the filesystem; UI cleanup leaves those pages available for future recordings. Printed catalog details must be available when decoding for display; the saved rules manifest and source provenance identify the recorded semantics. Retain the corresponding catalog/source for historical playback.

Do not bulk-convert retained experiment evidence as routine storage maintenance. Apply cleanup only to the archive you intend to change; preserve profiling results, seeds, manifests and frozen runtimes.
