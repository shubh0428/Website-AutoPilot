import { describe, expect, it } from "vitest";
import { parseOversized, sourceFileFor, sprinterResize, targetWidth } from "./oversized";
import { NeedsCodingAgentError, type FixInput } from "./types";

const FILES = [
  "src/assets/logo-mark.png",
  "src/assets/hero.jpg",
  "src/components/Footer.tsx",
  "public/email/logo-mark.png",
];

const input = (over: Partial<FixInput> = {}): FixInput =>
  ({
    site: { id: "s1", name: "Northgate", url: "https://northgate.example", domain: "northgate.example" },
    issue: {
      id: "i1",
      ruleId: "R029",
      titlePlain: "2 of 2 images are much bigger than the size shown on screen",
      pageUrl: "https://northgate.example/",
      evidence: {
        urls: [],
        snippets: [
          {
            label: "Oversized image",
            text: "https://northgate.example/assets/hero-BvKKd6rN.jpg (1600px wide, shown at 400px)",
          },
        ],
      },
    },
    repo: {
      list: async () => FILES,
      read: async () => null,
      readBytes: async () => Buffer.alloc(50_000, 1),
    },
    facts: [],
    pages: [],
    images: {
      shrink: async (_b: Buffer, width: number) => ({ bytes: Buffer.alloc(9_000, 2), width }),
    },
    ...over,
  }) as unknown as FixInput;

describe("reading what the check measured", () => {
  it("takes the address and both widths", () => {
    expect(
      parseOversized("https://x.example/assets/logo-BvKKd6rN.png (1024px wide, shown at 44px)"),
    ).toEqual({ url: "https://x.example/assets/logo-BvKKd6rN.png", naturalWidth: 1024, shownWidth: 44 });
  });

  it("gives nothing when the widths are missing", () => {
    expect(parseOversized("https://x.example/a.png is too big")).toBeNull();
  });
});

describe("finding the file a served picture came from", () => {
  it("strips the fingerprint a build adds", () => {
    expect(sourceFileFor("https://x.example/assets/hero-BvKKd6rN.jpg", FILES)).toBe("src/assets/hero.jpg");
  });

  it("refuses when the name matches more than one file", () => {
    expect(sourceFileFor("https://x.example/assets/logo-mark-BvKKd6rN.png", FILES)).toBeNull();
  });

  it("refuses when nothing matches", () => {
    expect(sourceFileFor("https://x.example/assets/nothing-BvKKd6rN.svg", FILES)).toBeNull();
  });
});

describe("choosing a width", () => {
  it("doubles the space it is shown in, for a sharp screen", () => {
    expect(targetWidth({ url: "", naturalWidth: 1600, shownWidth: 400 })).toBe(800);
  });

  it("never makes a picture larger than it already is", () => {
    expect(targetWidth({ url: "", naturalWidth: 300, shownWidth: 400 })).toBe(300);
  });
});

describe("rewriting the picture", () => {
  it("writes the smaller file as bytes, not as text", async () => {
    const d = await sprinterResize(input());
    expect(d!.files[0]!.path).toBe("src/assets/hero.jpg");
    expect(d!.files[0]!.encoding, "a picture written as text is corrupted").toBe("base64");
  });

  it("says what was saved, in the owner's terms", async () => {
    const d = await sprinterResize(input());
    expect(d!.whyPlain).toContain("49 KB to 9 KB");
    expect(d!.whyPlain).toContain("1600px to 800px");
  });

  it("will not write a file that did not get smaller", async () => {
    await expect(
      sprinterResize(
        input({ images: { shrink: async () => ({ bytes: Buffer.alloc(80_000, 2), width: 800 }) } } as never),
      ),
    ).rejects.toBeInstanceOf(NeedsCodingAgentError);
  });

  it("stops rather than guessing when the picture cannot be traced to a file", async () => {
    await expect(
      sprinterResize(
        input({
          issue: {
            id: "i",
            ruleId: "R029",
            titlePlain: "x",
            pageUrl: null,
            evidence: {
              urls: [],
              snippets: [
                {
                  label: "Oversized image",
                  text: "https://northgate.example/assets/logo-mark-BvKKd6rN.png (1024px wide, shown at 44px)",
                },
              ],
            },
          },
        } as never),
      ),
    ).rejects.toThrow(/could not be traced back/);
  });

  it("says so when it has no way to resize a picture at all", async () => {
    await expect(sprinterResize(input({ images: undefined } as never))).rejects.toBeInstanceOf(
      NeedsCodingAgentError,
    );
  });
});
