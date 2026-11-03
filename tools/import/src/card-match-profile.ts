import { Session } from "node:inspector/promises";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";

export interface CommandTimingContext {
  ordinal: number; turn: number; phase: string; substep: string; seat: string;
  kind: string; flow?: string; optionIds: string[];
}
export interface SlowCommand extends CommandTimingContext { startedMs: number; durationMs: number }

export interface MatchProfile {
  status: "complete" | "partial" | "failed";
  error?: string;
  elapsedMs: number;
  cpuMs: number;
  sampledPeakHeapBytes: number;
  sampledPeakRssBytes: number;
  environment: { node: string; cpu: string; logicalCpus: number };
  samplingIntervalUs: number;
  phases: Record<string, { calls: number; totalMs: number; p50Ms: number; p95Ms: number; maxMs: number }>;
  /** Offline diagnostics: the 20 slowest commands, never controller input. */
  slowCommands?: SlowCommand[];
  /** Approximate Profiler.start completion offset, for correlating raw CPU samples. */
  cpuProfileStartedMs?: number;
  hotspots?: { name: string; url: string; line: number; selfMs: number }[];
  rawProfilePath?: string;
}

/** Offline diagnostics only. Ten-millisecond CPU samples keep profiling bounded. */
export class CardMatchProfiler {
  private session?: Session;
  private error?: string;
  private readonly started = performance.now();
  private readonly cpu = process.cpuUsage();
  private readonly phases = new Map<string, number[]>();
  private readonly slowCommands: SlowCommand[] = [];
  private cpuProfileStartedMs?: number;
  private heap = 0;
  private rss = 0;
  private readonly environment = { node: process.version, cpu: cpus()[0]?.model ?? "unknown", logicalCpus: cpus().length };
  async start() {
    try {
      this.session = new Session(); this.session.connect();
      await this.session.post("Profiler.enable");
      await this.session.post("Profiler.setSamplingInterval", { interval: 10000 });
      await this.session.post("Profiler.start");
      this.cpuProfileStartedMs = performance.now() - this.started;
    } catch (cause) { this.error = String(cause); this.session?.disconnect(); this.session = undefined; }
    this.sampleMemory();
  }
  record(phase: string, started: number) {
    const samples = this.phases.get(phase) ?? [];
    samples.push(performance.now() - started); this.phases.set(phase, samples);
  }
  recordCommand(started: number, context: CommandTimingContext) {
    const durationMs = performance.now() - started;
    const samples = this.phases.get("apply") ?? [];
    samples.push(durationMs); this.phases.set("apply", samples);
    if (this.slowCommands.length === 20 && durationMs <= this.slowCommands[19].durationMs) return;
    this.slowCommands.push({...context, optionIds: [...context.optionIds], startedMs: started - this.started, durationMs});
    this.slowCommands.sort((a, b) => b.durationMs - a.durationMs);
    this.slowCommands.length = Math.min(20, this.slowCommands.length);
  }
  sampleMemory() {
    const memory = process.memoryUsage();
    this.heap = Math.max(this.heap, memory.heapUsed); this.rss = Math.max(this.rss, memory.rss);
  }
  checkpoint(): MatchProfile {
    this.sampleMemory();
    const cpu = process.cpuUsage(this.cpu);
    return { status: this.error ? "failed" : "partial", error: this.error,
      elapsedMs: performance.now() - this.started, cpuMs: (cpu.user + cpu.system) / 1000,
      sampledPeakHeapBytes: this.heap, sampledPeakRssBytes: this.rss, environment: this.environment,
      samplingIntervalUs: 10000, cpuProfileStartedMs: this.cpuProfileStartedMs,
      slowCommands: this.slowCommands.map(row => ({...row, optionIds: [...row.optionIds]})),
      phases: Object.fromEntries([...this.phases].map(([phase, values]) => {
        const sorted = [...values].sort((a, b) => a - b);
        return [phase, { calls: sorted.length, totalMs: sorted.reduce((a, b) => a + b, 0),
          p50Ms: sorted[Math.ceil(sorted.length * .5) - 1] ?? 0,
          p95Ms: sorted[Math.ceil(sorted.length * .95) - 1] ?? 0, maxMs: sorted.at(-1) ?? 0 }];
      })) };
  }
  async finish(rawProfilePath?: string): Promise<MatchProfile> {
    const result = this.checkpoint();
    try {
      if (this.session) {
        const { profile } = await this.session.post("Profiler.stop");
        const nodes = new Map(profile.nodes.map(node => [node.id, node]));
        const hotspots = new Map<string, NonNullable<MatchProfile["hotspots"]>[number]>();
        for (const [index, sample] of (profile.samples ?? []).entries()) {
          const frame = nodes.get(sample)?.callFrame;
          if (!frame) continue;
          const key = JSON.stringify([frame.functionName, frame.url, frame.lineNumber]);
          const row = hotspots.get(key) ?? { name: frame.functionName || "(anonymous)", url: frame.url, line: frame.lineNumber + 1, selfMs: 0 };
          row.selfMs += (profile.timeDeltas?.[index] ?? 0) / 1000; hotspots.set(key, row);
        }
        result.hotspots = [...hotspots.values()].sort((a, b) => b.selfMs - a.selfMs).slice(0, 30);
        if (rawProfilePath) { writeFileSync(rawProfilePath, JSON.stringify(profile), { flag: "wx" }); result.rawProfilePath = rawProfilePath; }
        result.status = "complete";
      }
    } catch (cause) { result.status = "failed"; result.error = String(cause); }
    finally { this.session?.disconnect(); }
    return result;
  }
}

export function summarizeMatchProfiles(profiles: (MatchProfile | undefined)[]) {
  const measured = profiles.filter((p): p is MatchProfile => !!p);
  return { measuredMatches: measured.length, unprofiledMatches: profiles.length - measured.length,
    complete: measured.filter(p => p.status === "complete").length,
    partial: measured.filter(p => p.status === "partial").length,
    failed: measured.filter(p => p.status === "failed").length,
    totalCpuMs: measured.reduce((n, p) => n + p.cpuMs, 0),
    totalMatchElapsedMs: measured.reduce((n, p) => n + p.elapsedMs, 0),
    maxSampledHeapBytes: Math.max(0, ...measured.map(p => p.sampledPeakHeapBytes)),
    maxSampledRssBytes: Math.max(0, ...measured.map(p => p.sampledPeakRssBytes)) };
}
