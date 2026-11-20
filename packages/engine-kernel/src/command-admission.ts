/** Numeric values also form the v1 native command-admission ABI. */
export const enum CommandAdmission {
  Execute = 0,
  Duplicate = 1,
  Stale = 2,
}

export type CommandAdmissionBackend = (hasReceipt: boolean, version: number, expectedVersion: number) => CommandAdmission;

const reference: CommandAdmissionBackend = (hasReceipt, version, expectedVersion) =>
  hasReceipt ? CommandAdmission.Duplicate : version === expectedVersion ? CommandAdmission.Execute : CommandAdmission.Stale;

let backend = reference;

/** The server selects its backend once at startup, before accepting matches. */
export function installCommandAdmissionBackend(candidate: CommandAdmissionBackend): void {
  if (backend !== reference) throw new Error("Command admission backend is already installed.");
  backend = candidate;
}

export function commandAdmission(hasReceipt: boolean, version: number, expectedVersion: number): CommandAdmission {
  return backend(hasReceipt, version, expectedVersion);
}
