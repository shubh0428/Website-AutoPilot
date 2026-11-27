import { describe, expect, it } from "vitest";
import { hasDashes } from "@autopilot/core";
import {
  gbpPostDraft,
  linksTo,
  maskContactLabel,
  outreachDraft,
  reviewReplyTemplate,
  reviewRequestDraft,
} from "./herald";

describe("Herald drafts", () => {
  it("writes review replies that add no details", () => {
    const good = reviewReplyTemplate({ brand: "Studio Nord", rating: 5, reviewer: "Anna Berg" });
    expect(good).toMatch(/^Hi Anna, thank you/);
    expect(reviewReplyTemplate({ brand: "Studio Nord", rating: 2, reviewer: null })).toContain(
      "get in touch",
    );
    expect(hasDashes(good)).toBe(false);
  });

  it("drafts plain link requests, review requests and posts", () => {
    const o = outreachDraft({
      brand: "Studio Nord",
      siteUrl: "https://studionord.dk/",
      mentionUrl: "https://news.example/a",
      mentionTitle: "Best studios",
    });
    expect(o.body).toContain('"Best studios"');
    expect(o.body).toContain("https://studionord.dk/");
    expect(
      reviewRequestDraft({ brand: "Studio Nord", reviewUrl: null, channel: "whatsapp" }).subject,
    ).toBeNull();
    expect(
      reviewRequestDraft({ brand: "Studio Nord", reviewUrl: "https://g.page/r", channel: "email" }).body,
    ).toContain("https://g.page/r");
    expect(
      gbpPostDraft({ brand: "Studio Nord", type: "award", title: "Danish Design Award 2026" }).body,
    ).toBe("Studio Nord has received Danish Design Award 2026.");
  });

  it("checks links and masks contacts", () => {
    expect(linksTo('<a href="https://www.studionord.dk/about">us</a>', "studionord.dk")).toBe(true);
    expect(
      linksTo('<a href="/studionord.dk">x</a><a href="https://notstudionord.dk">y</a>', "studionord.dk"),
    ).toBe(false);
    expect(maskContactLabel("anna@example.com")).toBe("a***@example.com");
    expect(maskContactLabel("+45 20 30 40 50")).toBe("Phone ending 050");
    expect(maskContactLabel("A. B.")).toBe("A. B.");
  });
});
