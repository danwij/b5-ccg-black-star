import { expect, it } from "vitest";
import { configureServerKernel } from "./kernel-backend";

it("runs matches in the engine-service by default and in TypeScript on request", () => {
  expect(configureServerKernel("typescript", undefined)).toEqual({ backend: "typescript" });
  expect(() => configureServerKernel("rust-process", "")).toThrow("B5_RUST_ENGINE_SERVICE");
  expect(() => configureServerKernel("rust-process", "engine-service")).toThrow("absolute path");
  expect(() => configureServerKernel("rust-resident", "")).toThrow("B5_KERNEL_BACKEND must be rust-process or typescript");
  const previous = process.env.B5_KERNEL_BACKEND;
  delete process.env.B5_KERNEL_BACKEND;
  try {
    expect(() => configureServerKernel(undefined, "")).toThrow("B5_RUST_ENGINE_SERVICE");
  } finally {
    if (previous !== undefined) process.env.B5_KERNEL_BACKEND = previous;
  }
});
