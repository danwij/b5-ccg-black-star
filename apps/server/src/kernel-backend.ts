import { loadRustProcessAuthority, type ProcessAuthority } from "./rust-process-authority";

/** The Rust engine-service child process by default; `B5_KERNEL_BACKEND=typescript` runs matches in TypeScript. */
export function configureServerKernel(
  backend = process.env.B5_KERNEL_BACKEND ?? "rust-process",
  service = process.env.B5_RUST_ENGINE_SERVICE,
): { backend: "typescript" | "rust-process"; authority?: ProcessAuthority } {
  if (backend === "typescript") return { backend };
  if (backend !== "rust-process") throw new Error("B5_KERNEL_BACKEND must be rust-process or typescript.");
  if (!service) throw new Error("Set B5_RUST_ENGINE_SERVICE to the compiled engine-service binary, or B5_KERNEL_BACKEND=typescript.");
  return { backend, authority: loadRustProcessAuthority(service) };
}
