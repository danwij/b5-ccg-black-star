import { installRustCommandAdmission } from "./rust-command-admission";

const addon = process.env.B5_RUST_KERNEL_ADDON;
if (!addon) throw new Error("Set B5_RUST_KERNEL_ADDON to the compiled native addon before starting this server.");
installRustCommandAdmission(addon);
process.env.B5_BIND_HOST ??= "127.0.0.1";
console.log("Rust command admission enabled.");
await import("./index");
