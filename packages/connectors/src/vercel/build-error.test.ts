import { describe, expect, it } from "vitest";
import { pickBuildError } from "./types";

describe("pickBuildError", () => {
  it("picks the cause, not the exit code, from a real failing build", () => {
    const log = [
      "Running build in Washington, D.C.",
      "failed to load config from /vercel/path0/vite.config.ts",
      "error during build:",
      "Error: Cannot find module 'ajv/dist/compile/codegen'",
      'Error: [BUILD_UTILS_SPAWN_1] Command "npm run build" exited with 1',
    ];
    expect(pickBuildError(log)).toBe("Error: Cannot find module 'ajv/dist/compile/codegen'");
  });

  it("picks the dependency conflict out of npm noise", () => {
    const log = [
      "npm error code ERESOLVE",
      "npm error ERESOLVE could not resolve",
      'npm error peerOptional @nuxt/kit@">=3.0.0" from lenis@1.3.29',
      "npm error A complete log of this run can be found in: /vercel/.npm/_logs/x.log",
      'Error: [BUILD_UTILS_SPAWN_1] Command "npm install" exited with 1',
    ];
    expect(pickBuildError(log)).toContain("ERESOLVE");
  });

  it("falls back to the exit line when nothing better was printed, and to nothing when the log is clean", () => {
    expect(
      pickBuildError(["Build completed", 'Error: [BUILD_UTILS_SPAWN_1] Command "x" exited with 1']),
    ).toContain("exited with 1");
    expect(pickBuildError(["Build completed", "Deployment ready"])).toBeNull();
    expect(pickBuildError([])).toBeNull();
  });
});
