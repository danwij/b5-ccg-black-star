import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const encoder = new TextEncoder();

/**
 * The name a seat is given for a card it may not identify, at a table with a private random key.
 * It is keyed by that key and covers one stay in a hidden place (the secret key changes when the
 * card is hidden again), so it tells nothing about the instance id, the deck list or earlier sightings.
 */
export function hiddenAlias(key: string, id: string, secretKey: string): string {
  return "hid-" + bytesToHex(hmac(sha256, hexToBytes(key), encoder.encode(`b5/hidden-ref/v1\0${id}\0${secretKey}`))).slice(0, 20);
}

export const INSTANCE_REF = /inst-\d+/g;
export const HIDDEN_REF = /hid-[0-9a-f]{20}/g;

/** Passes every string value and object key through `text`. Branches without a change keep their identity. */
export function mapStrings<T>(value: T, text: (value: string) => string): T {
  if (typeof value === "string") return text(value) as T;
  if (Array.isArray(value)) {
    let changed = false;
    const mapped = value.map(item => { const next = mapStrings(item, text); changed ||= next !== item; return next; });
    return changed ? mapped as T : value;
  }
  if (value && typeof value === "object") {
    let changed = false;
    const mapped: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const nextKey = text(key), next = mapStrings(item, text);
      changed ||= nextKey !== key || next !== item;
      mapped[nextKey] = next;
    }
    return changed ? mapped as T : value;
  }
  return value;
}
