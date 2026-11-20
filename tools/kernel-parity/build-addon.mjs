import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const crate = new URL("../../crates/b5-kernel/", import.meta.url);
const filename = {win32:"b5_kernel.dll", linux:"libb5_kernel.so", darwin:"libb5_kernel.dylib"}[process.platform];
if (!filename) throw new Error("No Rust kernel addon build for " + process.platform);
const build = spawnSync("cargo", ["build", "--locked", "--release", "--features", "node", "--lib"], {
  cwd: fileURLToPath(crate),
  env: {...process.env, CARGO_TARGET_DIR: fileURLToPath(new URL("target/", crate))},
  stdio: "inherit",
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const output = new URL("target/release/b5_kernel.node", crate);
copyFileSync(new URL("target/release/" + filename, crate), output);
console.log(fileURLToPath(output));
