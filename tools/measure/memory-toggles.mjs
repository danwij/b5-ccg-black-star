// Memory-toggle matrix (docs/memory-toggles.md). Runs on the host with Docker; plays computer-only
// games through the real server in the image (POST /measure/game, enabled by B5_MEASURE_GAMES) and
// records, per toggle set and workload, in a fresh container each time:
//   - the container's cgroup memory.peak, and the VmHWM of the server and engine-service processes;
//   - wall time for the workload;
//   - a digest of every game's final state (identical decisions <=> identical digests);
//   - Node CPU profiles (--cpu-prof), the server log, the configuration and the image id.
// The Rust child is not CPU-profiled (no sampler in the image); results.json says so.
// Configurations run one at a time: all off, each toggle alone, then all on.
//
// usage: node tools/measure/memory-toggles.mjs --image b5-server:toggles --out .b5-experiments/memory-toggles-<date>
//          [--only all-off,planner-digest] [--workloads two-1,ten-271-256] [--dry-run]
// Takes .b5-experiments/rust-port-lanes/perf/timing.lock while it runs.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
// The main checkout (experiments and setups live there, also when this runs from a worktree).
const main = resolve(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: import.meta.dirname, encoding: "utf8" }).trim(), "..");
const image = option("image", "b5-server:toggles");
const out = resolve(option("out", join(main, ".b5-experiments", `memory-toggles-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`)));
const dryRun = argv.includes("--dry-run");
const lock = join(main, ".b5-experiments/rust-port-lanes/perf/timing.lock");

// Saved self-play setups (match state at the first decision), as in the earlier rust-process runs.
const twoSeat = join(main, ".claude/worktrees/stage-f-resident-17770e/.b5-experiments/rust-selfplay-df3e2739-20261208/setups");
const tenSeat = join(main, ".b5-experiments/rust-selfplay-ten-20261210/setups");
const parity = ["centauri-home-intrigue__human-diplomacy__11", "centauri-shadows__non-aligned-coalition__12", "narn-war__non-aligned-coalition__12"];
const more = ["human-diplomacy__minbari-fleets__11", "minbari-fleets__narn-war__12", "psi-corps-control__drakh-pawns__11", "narn-home-peace__centauri-shadows__12", "non-aligned-coalition__human-home-politics__11"];
// The ten-seat game stops after the same 256 computer decisions in every configuration.
const workloads = {
  "two-1": parity.slice(0, 1).map(game => join(twoSeat, `${game}.json`)),
  "two-8": [...parity, ...more].map(game => join(twoSeat, `${game}.json`)),
  "ten-271-256": [join(tenSeat, "ten-seat__271.json")],
};
const decisionsFor = workload => workload.endsWith("-256") ? "256" : "1024";
const toggles = {
  "server-compiled": { B5_SERVER_RUN: "compiled" },
  "mimalloc": { B5_ENGINE_ALLOCATOR: "mimalloc" },
  "catalog-single": { B5_CATALOG_SINGLE_COPY: "1" },
  "health-curl": { B5_HEALTHCHECK: "curl" },
  "planner-digest": { B5_PLANNER_KNOWN: "digest" },
};
const configs = { "all-off": {}, ...toggles, "all-on": Object.assign({}, ...Object.values(toggles)) };
const pick = (all, list) => list ? Object.fromEntries(list.split(",").map(name => { if (!all[name]) throw new Error(`unknown: ${name}`); return [name, all[name]]; })) : all;
const runConfigs = pick(configs, option("only"));
const runWorkloads = pick(workloads, option("workloads"));
for (const files of Object.values(runWorkloads)) for (const file of files) if (!existsSync(file)) throw new Error(`missing setup ${file}`);

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
if (dryRun) {
  for (const [config, env] of Object.entries(runConfigs)) for (const workload of Object.keys(runWorkloads)) console.log(config, workload, JSON.stringify(env));
  process.exit(0);
}
if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty: use a fresh results directory.`);
mkdirSync(out, { recursive: true });
mkdirSync(lock);
writeFileSync(join(lock, "owner.txt"), `memory-toggles ${out}\n`);
process.on("exit", () => rmSync(lock, { recursive: true, force: true }));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));

const imageId = docker("image", "inspect", "--format", "{{.Id}}", image);
writeFileSync(join(out, "config.json"), JSON.stringify({ image, imageId, configs: runConfigs, workloads: runWorkloads,
  untimed: "B5_MEASURE_UNTIMED=1 (the Rust search ignores its deadline, so runs are comparable)", started: new Date().toISOString(),
  host: { node: process.version, platform: process.platform } }, null, 2));
const results = join(out, "results.jsonl");

// Peak memory of the container cgroup and VmHWM per process (kB), read inside the container.
const peaks = name => {
  const script = `cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo none; for p in /proc/[0-9]*; do c=$(cat $p/comm 2>/dev/null); `
    + `h=$(grep VmHWM $p/status 2>/dev/null | tr -s ' ' | cut -d' ' -f2); [ -n "$h" ] && echo "$c $h"; done`;
  const [cgroup, ...rest] = docker("exec", name, "sh", "-c", script).split("\n");
  return { cgroupPeakBytes: cgroup === "none" ? null : Number(cgroup), processHwmKb: rest.map(line => line.split(" ")).map(([comm, kb]) => ({ comm, kb: Number(kb) })) };
};
const wait = ms => new Promise(done => setTimeout(done, ms));

for (const [config, env] of Object.entries(runConfigs)) {
  for (const [workload, files] of Object.entries(runWorkloads)) {
    const run = `${config}__${workload}`, dir = join(out, run), data = join(dir, "data");
    mkdirSync(join(data, "prof"), { recursive: true });
    const token = randomBytes(16).toString("hex"), name = `b5-measure-${process.pid}`;
    const envArgs = Object.entries({ ...env, B5_MEASURE_GAMES: token, B5_MEASURE_UNTIMED: "1", NODE_OPTIONS: "--cpu-prof --cpu-prof-dir=/data/prof" })
      .flatMap(([key, value]) => ["-e", `${key}=${value}`]);
    docker("run", "-d", "--name", name, "-p", "127.0.0.1::8787", "-v", `${data}:/data`, ...envArgs, image);
    const record = { run, config, workload, env, games: [], error: undefined };
    try {
      const port = docker("port", name, "8787/tcp").split("\n")[0].split(":").pop();
      const base = `http://127.0.0.1:${port}`;
      for (let tries = 0; ; tries += 1) {
        try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not listening yet */ }
        if (tries > 600) throw new Error("server did not start");
        await wait(100);
      }
      record.idle = peaks(name);
      const started = performance.now();
      record.games = await Promise.all(files.map(async file => {
        const body = JSON.stringify(JSON.parse(readFileSync(file, "utf8")).state);
        const begun = performance.now();
        // node:http, not fetch: fetch gives up after 300 s without response headers, and 8 games take longer.
        const reply = await new Promise((done, fail) => {
          const sent = request(`${base}/measure/game`, { method: "POST", headers: { "x-b5-measure": token, "x-b5-measure-decisions": decisionsFor(workload), "content-type": "application/json" } }, response => {
            let text = ""; response.setEncoding("utf8"); response.on("data", chunk => { text += chunk; });
            response.on("end", () => done({ status: response.statusCode, text })); response.on("error", fail);
          });
          sent.on("error", fail); sent.end(body);
        });
        return { setup: file.split(/[\\/]/).pop(), httpStatus: reply.status, wallMs: performance.now() - begun, ...JSON.parse(reply.text) };
      }));
      record.wallMs = performance.now() - started;
      record.peak = peaks(name);
      await fetch(`${base}/measure/stop`, { method: "POST", headers: { "x-b5-measure": token } }).catch(() => undefined);
      for (let tries = 0; tries < 300 && docker("inspect", "--format", "{{.State.Running}}", name) === "true"; tries += 1) await wait(100);
    } catch (error) {
      record.error = error instanceof Error ? error.message : String(error);
    } finally {
      writeFileSync(join(dir, "server.log"), execFileSync("docker", ["logs", name], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
      docker("rm", "-f", name);
    }
    record.cpuProfiles = readdirSync(join(data, "prof"));
    record.rustProfile = "not profiled: the image has no sampler for the engine-service child";
    if (!record.cpuProfiles.length) record.profileMissing = "no Node CPU profile was written (the server did not exit cleanly)";
    appendFileSync(results, JSON.stringify(record) + "\n");
    console.log(run, record.error ?? `${Math.round(record.wallMs)} ms, cgroup peak ${Math.round((record.peak?.cgroupPeakBytes ?? 0) / 1048576)} MB`);
  }
}

// Same decisions: every game's final-state digest must match the all-off run of the same workload.
const rows = readFileSync(results, "utf8").trim().split("\n").map(line => JSON.parse(line));
const summary = rows.map(row => {
  const base = rows.find(other => other.config === "all-off" && other.workload === row.workload);
  const same = base && row.games.length === base.games.length && row.games.every((game, at) => game.digest && game.digest === base.games[at].digest);
  return { run: row.run, wallMs: Math.round(row.wallMs ?? 0), cgroupPeakMB: row.peak?.cgroupPeakBytes ? +(row.peak.cgroupPeakBytes / 1048576).toFixed(1) : null,
    engineHwmMB: +((row.peak?.processHwmKb ?? []).filter(p => p.comm.startsWith("engine-service")).reduce((sum, p) => sum + p.kb, 0) / 1024).toFixed(1),
    nodeHwmMB: +((row.peak?.processHwmKb ?? []).filter(p => p.comm === "node" || p.comm === "MainThread").reduce((sum, p) => sum + p.kb, 0) / 1024).toFixed(1),
    sameDecisionsAsAllOff: base ? Boolean(same) : "no all-off run", errors: [row.error, ...row.games.map(game => game.error)].filter(Boolean) };
});
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2));
console.table(summary);
console.log("digest of results.jsonl", createHash("sha256").update(readFileSync(results)).digest("hex"));
