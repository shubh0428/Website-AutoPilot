import { describe, expect, it } from "vitest";
import { guessPageType } from "./structure";

// The real list, as it is seeded. Nothing in the code may know what is in it.
const TYPES = [
  { id: "home", name: "Home" },
  { id: "about", name: "About" },
  { id: "services_list", name: "Services list" },
  { id: "products_list", name: "Products list" },
  { id: "portfolio_list", name: "Portfolio or projects list" },
  { id: "contact", name: "Contact" },
  { id: "blog_list", name: "Blog list" },
  { id: "pricing", name: "Pricing" },
  { id: "careers", name: "Careers" },
];

describe("working out what kind of page this is", () => {
  it("knows the home page by its address", () => {
    expect(guessPageType("/", "Anything at all", TYPES)).toBe("home");
  });

  it("reads the address when it names the kind of page", () => {
    expect(guessPageType("/contact", null, TYPES)).toBe("contact");
    expect(guessPageType("/services", null, TYPES)).toBe("services_list");
    expect(guessPageType("/careers", null, TYPES)).toBe("careers");
  });

  it("reads the title when the address gives nothing away", () => {
    expect(guessPageType("/page-7", "Contact us today", TYPES)).toBe("contact");
    expect(guessPageType("/p/42", "Our pricing", TYPES)).toBe("pricing");
  });

  it("matches a word from the type's own name, not a word baked into the code", () => {
    // "projects" appears only in the type's name, never in our source.
    expect(guessPageType("/projects", null, TYPES)).toBe("portfolio_list");
  });

  it("admits it does not know rather than guessing", () => {
    expect(guessPageType("/x7", null, TYPES)).toBeNull();
    expect(guessPageType("/zyx", "Zyx", TYPES)).toBeNull();
  });

  it("works for a trade nothing in the code has heard of", () => {
    // A funeral director's site. The same list, no special cases.
    expect(guessPageType("/about", "About our family firm", TYPES)).toBe("about");
    expect(guessPageType("/contact", "Arrange a visit", TYPES)).toBe("contact");
  });

  it("returns nothing when the list it was given is empty", () => {
    expect(guessPageType("/contact", "Contact", [])).toBeNull();
  });
});
