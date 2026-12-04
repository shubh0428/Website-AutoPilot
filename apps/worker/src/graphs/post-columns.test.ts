import { describe, expect, it } from "vitest";
import type { ContentTableConfig } from "@autopilot/connectors";
import { postRow } from "./content";

const POST = { title: "A good title", description: "A short summary.", slug: "a-good-title", bodyHtml: "<p>Body.</p>" };
const JSONLD = { "@type": "BlogPosting" };

describe("Writing a post into the client's own table", () => {
  it("uses the column names that table really has", () => {
    const table: ContentTableConfig = {
      table: "public.blog_posts",
      key: "id",
      publishColumn: "published",
      slugColumn: "slug",
      columns: { title: "title", description: "seo_description", body: "content", imageUrl: "cover_image" },
    };
    const row = postRow(table, POST, JSONLD, { url: "https://x/i.webp", alt: "A good title" });
    expect(row).toEqual({
      slug: "a-good-title",
      title: "A good title",
      seo_description: "A short summary.",
      content: "<p>Body.</p>",
      cover_image: "https://x/i.webp",
    });
  });

  it("leaves out a part the table has no column for, instead of failing the whole insert", () => {
    const table: ContentTableConfig = {
      table: "public.posts",
      key: "id",
      publishColumn: "live",
      columns: { title: "title", body: "body" },
    };
    const row = postRow(table, POST, JSONLD);
    expect(row).toEqual({ slug: "a-good-title", title: "A good title", body: "<p>Body.</p>" });
    expect(Object.keys(row)).not.toContain("jsonld");
    expect(Object.keys(row)).not.toContain("description");
  });
});
