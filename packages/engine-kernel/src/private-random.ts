import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { hexToBytes } from "@noble/hashes/utils.js";

/** Authoritative-only replay state. Never include in a recipient observation. */
export interface PrivateRandomState {
  algorithm: "hmac-sha256-counter-v1";
  key: string;
  counter: number;
}

const domain = new TextEncoder().encode("b5/game-random/v1\0");

/** Deterministic keyed stream; entropy is supplied by the host, not this kernel. */
export function privateRandomWord(state: PrivateRandomState): number {
  if (state.algorithm !== "hmac-sha256-counter-v1" || !/^[0-9a-f]{64}$/.test(state.key) ||
      !Number.isSafeInteger(state.counter) || state.counter < 0 || state.counter >= Number.MAX_SAFE_INTEGER)
    throw new Error("Invalid private random state.");
  const input = new Uint8Array(domain.length + 8);
  input.set(domain);
  const view = new DataView(input.buffer);
  view.setBigUint64(domain.length, BigInt(state.counter), false);
  const output = hmac(sha256, hexToBytes(state.key), input);
  const word = new DataView(output.buffer, output.byteOffset, output.byteLength).getUint32(0, false);
  state.counter++;
  return word;
}
