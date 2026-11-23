import { configureKernelBackend } from "../../apps/server/src/kernel-backend";

const addon = process.env.B5_RUST_KERNEL_ADDON;
if (!addon) throw new Error("Set B5_RUST_KERNEL_ADDON before running the hybrid server tests.");
configureKernelBackend("rust", addon);
process.env.B5_KERNEL_BACKEND = "rust";
