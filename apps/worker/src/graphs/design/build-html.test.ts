import { describe, expect, it } from "vitest";
import { parseBuilt, wrapPage } from "./build-html";

describe("reading the model's reply", () => {
  it("reads a well formed reply", () => {
    const built = parseBuilt(`<<<CSS>>>
body { color: #39322d; }
<<<HTML>>>
<main><h1>Interior design in Noida</h1></main>
<<<END>>>`);
    expect(built.css).toBe("body { color: #39322d; }");
    expect(built.html).toBe("<main><h1>Interior design in Noida</h1></main>");
  });

  it("ignores anything the model says around the blocks", () => {
    const built = parseBuilt(`Here is the page you asked for.
<<<CSS>>>
h1 { font-size: 3rem; }
<<<HTML>>>
<main><h1>Hello</h1></main>
<<<END>>>
I hope that works.`);
    expect(built.html).toBe("<main><h1>Hello</h1></main>");
    expect(built.css).toBe("h1 { font-size: 3rem; }");
  });

  it("keeps quotes and angle brackets that would have broken JSON", () => {
    const built = parseBuilt(`<<<CSS>>>
a::after { content: "\\201C"; }
<<<HTML>>>
<main><h1 class="hero">A "quoted" heading</h1></main>
<<<END>>>`);
    expect(built.html).toContain(`A "quoted" heading`);
  });

  it("accepts a reply whose closing marker never arrived but which ends on a closed tag", () => {
    const built = parseBuilt(`<<<CSS>>>
body { margin: 0; }
<<<HTML>>>
<main><h1>Still complete</h1></main>`);
    expect(built.html).toBe("<main><h1>Still complete</h1></main>");
  });

  it("refuses a reply that was cut off in the middle of the page", () => {
    expect(() =>
      parseBuilt(`<<<CSS>>>
body { margin: 0; }
<<<HTML>>>
<main><h1>Half a page</h1><section class="gal`),
    ).toThrow(/cut off/);
  });

  it("refuses a reply in the wrong shape", () => {
    expect(() => parseBuilt(`{"html": "<main></main>", "css": ""}`)).toThrow(/format/);
  });

  it("refuses a reply with no markup at all", () => {
    expect(() => parseBuilt(`<<<CSS>>>\nbody {}\n<<<HTML>>>\n\n<<<END>>>`)).toThrow(/no markup/);
  });
});

describe("wrapping the page", () => {
  it("builds a document that stands on its own", () => {
    const page = wrapPage({ html: "<main><h1>Hi</h1></main>", css: "body{margin:0}" }, "Cornelian");
    expect(page).toContain("<!doctype html>");
    expect(page).toContain('<meta name="viewport"');
    expect(page).toContain("<style>body{margin:0}</style>");
    expect(page).toContain("<title>Cornelian</title>");
  });
});
