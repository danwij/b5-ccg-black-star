import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { installCommandAdmissionBackend, type CommandAdmissionBackend } from "@b5/engine-kernel";

export function installRustCommandAdmission(path: string): void {
  if (!isAbsolute(path)) throw new Error("B5_RUST_KERNEL_ADDON must be an absolute path to the compiled .node file.");
  const binding: { abi?: number; admit?: CommandAdmissionBackend } = createRequire(import.meta.url)(path);
  const { admit } = binding;
  if (binding.abi !== 1 || typeof admit !== "function" ||
      admit(false, 7, 7) !== 0 || admit(true, 7, 6) !== 1 || admit(false, 7, 6) !== 2) {
    throw new Error("Rust command admission addon has an incompatible ABI.");
  }
  installCommandAdmissionBackend((hasReceipt, version, expectedVersion) =>
    admit(hasReceipt, version, typeof expectedVersion === "number" ? expectedVersion : NaN));
}
