export const enum CommandAdmission {
  Execute = 0,
  Duplicate = 1,
  Stale = 2,
}

export function commandAdmission(hasReceipt: boolean, version: number, expectedVersion: number): CommandAdmission {
  return hasReceipt ? CommandAdmission.Duplicate : version === expectedVersion ? CommandAdmission.Execute : CommandAdmission.Stale;
}
