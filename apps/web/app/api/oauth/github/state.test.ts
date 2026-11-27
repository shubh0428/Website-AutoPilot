import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signState, verifyState } from "./state";

vi.mock("server-only", () => ({}));

const SITE = "3f0c6a9e-6a3c-4f55-9f1e-2a8b7c1d0e11";
const USER = "8d2b1f4a-0c7e-4b9a-a1d2-5e6f7a8b9c0d";
const OTHER = "1b2c3d4e-5f60-4718-9a0b-c1d2e3f4a5b6";

describe("GitHub install state", () => {
  beforeEach(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role"));
  afterEach(() => vi.unstubAllEnvs());

  it("round trips for the same user before it expires", () => {
    expect(verifyState(signState(SITE, USER, 1_000), USER, 2_000)).toBe(SITE);
  });

  it("rejects another user, an expired state and a tampered one", () => {
    const state = signState(SITE, USER, 1_000);
    expect(verifyState(state, OTHER, 2_000)).toBeNull();
    expect(verifyState(state, USER, 1_000 + 31 * 60 * 1000)).toBeNull();
    const [body, sig] = state.split(".");
    const forged = Buffer.from(JSON.stringify({ s: OTHER, u: USER, e: 9e12 })).toString("base64url");
    expect(verifyState(`${forged}.${sig}`, USER, 2_000)).toBeNull();
    expect(verifyState(`${body}.x${sig!.slice(1)}`, USER, 2_000)).toBeNull();
    expect(verifyState(null, USER)).toBeNull();
  });

  it("prefers GITHUB_STATE_SECRET when it is set", () => {
    const state = signState(SITE, USER, 1_000);
    vi.stubEnv("GITHUB_STATE_SECRET", "own-secret");
    expect(verifyState(state, USER, 2_000)).toBeNull();
    expect(verifyState(signState(SITE, USER, 1_000), USER, 2_000)).toBe(SITE);
  });
});
