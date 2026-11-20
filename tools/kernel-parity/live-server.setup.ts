import { installRustCommandAdmission } from "../../apps/server/src/rust-command-admission";

const addon = process.env.B5_RUST_KERNEL_ADDON;
if (!addon) throw new Error("Set B5_RUST_KERNEL_ADDON before running the hybrid server tests.");
installRustCommandAdmission(addon);
