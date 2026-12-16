import { readFileSync } from "node:fs";
import type { SeatObservation } from "@b5/rules-api";

/**
 * Boards as the server showed them to one seat, for client tests; a fresh copy each time.
 * Saved on 2026-12-16 from the client tests that ran the frozen TypeScript engine.
 */
export const savedBoard = (name: string) => savedValue<SeatObservation>(name);

export const savedValue = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../../saved-boards/${name}.json`, import.meta.url), "utf8")) as T;
