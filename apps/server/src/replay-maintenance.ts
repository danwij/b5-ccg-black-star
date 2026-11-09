import type { ReplayStore } from "../../../tools/import/src/game-recording";
import type { ReplayMaintenanceStatus } from "@b5/protocol";
const idle = (): ReplayMaintenanceStatus => ({ status: "idle", totalGames: 0, completedGames: 0, failedGames: 0,
  frames: 0, beforeBytes: 0, afterBytes: 0 });

/** One server-owned job; closing the admin page does not stop maintenance. */
export class ReplayMaintenance {
  private current = idle();
  private cancelled = false;
  private work: Promise<void> = Promise.resolve();
  constructor(private readonly store: ReplayStore) {}
  status(): ReplayMaintenanceStatus { return { ...this.current }; }
  start(): ReplayMaintenanceStatus {
    if (this.current.status === "running") return this.status();
    this.cancelled = false;
    this.current = { ...idle(), status: "running", startedAt: new Date().toISOString() };
    this.work = this.run();
    return this.status();
  }
  cancel(): ReplayMaintenanceStatus { this.cancelled = true; return this.status(); }
  async settled(): Promise<void> { await this.work; }
  private async run(): Promise<void> {
    try {
      // Return HTTP 202 before doing archive work. No transaction spans a yield.
      await new Promise<void>(resolve => setImmediate(resolve));
      const ids = this.store.ids();
      this.current.totalGames = ids.length;
      for (const id of ids) {
        if (this.cancelled) break;
        try {
          await this.store.compactOnline(id, batch => {
            this.current.frames += batch.frames;
            this.current.beforeBytes += batch.beforeBytes;
            this.current.afterBytes += batch.afterBytes;
          }, () => this.cancelled);
          if (!this.cancelled) this.current.completedGames++;
        } catch (error) {
          this.current.failedGames++;
          this.current.error = error instanceof Error ? error.message : "Recording cleanup failed.";
        }
      }
      this.current.status = this.cancelled ? "cancelled" : this.current.failedGames ? "failed" : "complete";
    } catch (error) {
      this.current.status = "failed";
      this.current.error = error instanceof Error ? error.message : "Recording cleanup failed.";
    } finally { this.current.completedAt = new Date().toISOString(); }
  }
}
