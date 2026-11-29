import { describe, expect, it } from "vitest";
import { GoogleApiError } from "@autopilot/connectors";
import { plainGoogleError } from "./google-status";

const EMAIL = "radar@example.iam.gserviceaccount.com";

describe("plainGoogleError", () => {
  it("tells a client what to add when Google says there is no access", () => {
    const err = new GoogleApiError("x", 403, "no_access", "forbidden");
    const msg = plainGoogleError("gsc", err, EMAIL);
    expect(msg).toContain(EMAIL);
    expect(msg).toContain("Full user");
    expect(plainGoogleError("ga4", err, EMAIL)).toContain("Viewer");
  });

  it("separates a switched off Google service from missing access", () => {
    const msg = plainGoogleError(
      "ga4",
      new GoogleApiError("x", 403, "api_disabled", "SERVICE_DISABLED"),
      EMAIL,
    );
    expect(msg).toContain("our side");
    expect(msg).not.toContain("Add it as");
  });

  it("never leaves the card without a message for unexpected errors", () => {
    expect(plainGoogleError("gsc", new Error("socket hang up"), EMAIL)).toContain("socket hang up");
  });
});
