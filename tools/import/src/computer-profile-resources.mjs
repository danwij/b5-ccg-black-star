/** Process CPU includes all threads. Heap peaks are sampled, not exact maxima. */
export function resourceInterval(start, end, decisions) {
  const cpuMs = Math.max(0, end.cpuUs - start.cpuUs) / 1000;
  const elapsedMs = Math.max(0, end.elapsedMs - start.elapsedMs);
  return {decisions, cpuMs, elapsedMs, cpuMsPerDecision: decisions ? cpuMs / decisions : null,
    elapsedMsPerDecision: decisions ? elapsedMs / decisions : null};
}
export function createProfileResourceMeter() {
  let sampledPeakHeapUsedBytes = 0, sampledPeakRssBytes = 0;
  const read = () => {
    const cpu = process.cpuUsage(), memory = process.memoryUsage();
    sampledPeakHeapUsedBytes = Math.max(sampledPeakHeapUsedBytes, memory.heapUsed);
    sampledPeakRssBytes = Math.max(sampledPeakRssBytes, memory.rss);
    return {cpuUs: cpu.user + cpu.system, elapsedMs: performance.now(), memory,
      sampledPeakHeapUsedBytes, sampledPeakRssBytes,
      processLifetimePeakRssBytes: process.resourceUsage().maxRSS * 1024};
  };
  const origin = read(); let windowStart = origin, previousDecisions = 0;
  return {sample: read, checkpoint(decisions) {
    if (!Number.isInteger(decisions) || decisions < previousDecisions) throw new Error('Decision count must be monotonic');
    const now = read();
    const result = {cumulative: resourceInterval(origin, now, decisions),
      interval: resourceInterval(windowStart, now, decisions - previousDecisions),
      memory: now.memory, sampledPeakHeapUsedBytes, sampledPeakRssBytes,
      processLifetimePeakRssBytes: now.processLifetimePeakRssBytes};
    windowStart = now; previousDecisions = decisions;
    return result;
  }};
}
