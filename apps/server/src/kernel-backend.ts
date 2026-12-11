import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import {
  installCommandAdmissionBackend, installInfluencePaymentPlanner,
  type CommandAdmissionBackend, type InfluencePaymentPlanner,
} from "@b5/engine-kernel";
import { loadRustMatchAuthority, loadRustPlacement, type MatchAuthority } from "./rust-match-authority";
import { loadRustProcessAuthority } from "./rust-process-authority";
import type { NativePlacement } from "./visual-placement";

export function installRustKernel(path: string): void {
  if (!isAbsolute(path)) throw new Error("B5_RUST_KERNEL_ADDON must be an absolute path to the compiled .node file.");
  const binding: { abi?: number; admit?: CommandAdmissionBackend; planInfluencePayment?: InfluencePaymentPlanner } =
    createRequire(import.meta.url)(path);
  const { admit, planInfluencePayment } = binding;
  if (binding.abi !== 2 || typeof admit !== "function" || typeof planInfluencePayment !== "function" ||
      admit(false, 7, 7) !== 0 || admit(true, 7, 6) !== 1 || admit(false, 7, 6) !== 2 ||
      planInfluencePayment(3, 2, 1, 2, 0, 0, true) !== 1) {
    throw new Error("Rust kernel addon has an incompatible ABI. Rebuild it with npm run build:kernel:rust.");
  }
  installCommandAdmissionBackend((hasReceipt, version, expectedVersion) =>
    admit(hasReceipt, version, typeof expectedVersion === "number" ? expectedVersion : NaN));
  installInfluencePaymentPlanner(planInfluencePayment);
}

export function configureKernelBackend(
  backend = process.env.B5_KERNEL_BACKEND ?? "typescript",
  addon = process.env.B5_RUST_KERNEL_ADDON,
): "typescript" | "rust" {
  if (backend === "typescript") return backend;
  if (backend !== "rust") throw new Error("B5_KERNEL_BACKEND must be typescript or rust.");
  if (!addon) throw new Error("Set B5_RUST_KERNEL_ADDON to the compiled native addon.");
  installRustKernel(addon);
  return backend;
}

export function configureServerKernel(
  backend = process.env.B5_KERNEL_BACKEND ?? "typescript",
  addon = process.env.B5_RUST_KERNEL_ADDON,
  service = process.env.B5_RUST_ENGINE_SERVICE,
): { backend: "typescript" | "rust" | "rust-resident" | "rust-process"; authority?: MatchAuthority; placement?: NativePlacement } {
  if (backend === "rust-process") {
    if (!service) throw new Error("Set B5_RUST_ENGINE_SERVICE to the compiled engine-service binary.");
    return { backend, authority: loadRustProcessAuthority(service) };
  }
  if (backend === "rust-resident") {
    if (!addon) throw new Error("Set B5_RUST_KERNEL_ADDON to the compiled native addon.");
    return { backend, authority: loadRustMatchAuthority(addon), placement: loadRustPlacement(addon) };
  }
  if (backend !== "typescript" && backend !== "rust") {
    throw new Error("B5_KERNEL_BACKEND must be typescript, rust, rust-resident, or rust-process.");
  }
  return { backend: configureKernelBackend(backend, addon) };
}
