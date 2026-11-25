import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const crate = new URL("../../crates/b5-kernel/", import.meta.url);
const filename = {win32:"b5_kernel.dll", linux:"libb5_kernel.so", darwin:"libb5_kernel.dylib"}[process.platform];
if (!filename) throw new Error("No Rust kernel addon build for " + process.platform);
// `--profile probe` builds the quick-rebuild profile for shadow-harness correctness runs into
// target/probe/; the default is the release build that timing and the server use.
const profileArgument = process.argv.indexOf("--profile");
const profile = profileArgument === -1 ? "release" : process.argv[profileArgument + 1];
if (!profile || !["release", "probe"].includes(profile)) throw new Error("--profile takes release or probe");
const build = spawnSync("cargo", ["build", "--locked", "--profile", profile, "--features", "node", "--lib"], {
  cwd: fileURLToPath(crate),
  env: {...process.env, CARGO_TARGET_DIR: fileURLToPath(new URL("target/", crate))},
  stdio: "inherit",
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const output = new URL(`target/${profile}/b5_kernel.node`, crate);
copyFileSync(new URL(`target/${profile}/${filename}`, crate), output);
console.log(fileURLToPath(output));
