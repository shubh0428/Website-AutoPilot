// Architect, R028: a plain privacy policy and terms of use built only from confirmed facts (brand, address,
// email), linked from the home page footer. Red tier: a person always reads legal pages before they go live.
import { NeedsCodingAgentError } from "../fix/types";
import type { Fixer, FixInput } from "../fix/types";
import { renderPage, shellFrom } from "./architect";
import { brandOf, confirmedFact, draftFor, esc, repoContext, urlPathForFile } from "./common";

const PRIVACY_FILES = [
  "privacy.html",
  "privacy/index.html",
  "privacy-policy.html",
  "privacy-policy/index.html",
];
const TERMS_FILES = [
  "terms.html",
  "terms/index.html",
  "terms-of-use.html",
  "terms-and-conditions.html",
  "terms-of-service.html",
];

interface LegalFacts {
  brand: string;
  address?: string;
  email?: string;
  contactPath?: string;
}

function contactLine(f: LegalFacts): string {
  if (f.email) return `email us at <a href="mailto:${esc(f.email)}">${esc(f.email)}</a>`;
  if (f.contactPath) return `use our <a href="${esc(f.contactPath)}">contact page</a>`;
  return "contact us through this website";
}

export function privacyBody(f: LegalFacts, today: string): string {
  const who = `${esc(f.brand)}${f.address ? `, ${esc(f.address)}` : ""}`;
  return [
    `      <h1>Privacy policy</h1>`,
    `      <p>Last updated: ${today}</p>`,
    `      <h2>Who we are</h2>`,
    `      <p>This website is run by ${who}. We are responsible for the personal data described on this page.</p>`,
    `      <h2>What we collect and why</h2>`,
    `      <p>When you contact us, we receive the details you choose to send, such as your name, email address and message. We use them only to answer you and to provide the service you ask for.</p>`,
    `      <h2>How long we keep it</h2>`,
    `      <p>We keep your details only for as long as we need them for that purpose or as the law requires.</p>`,
    `      <h2>Your rights</h2>`,
    `      <p>You can ask us to show, correct or delete the personal data we hold about you, and you can object to how we use it.</p>`,
    `      <h2>Contact</h2>`,
    `      <p>For any question about your data, ${contactLine(f)}.</p>`,
  ].join("\n");
}

export function termsBody(f: LegalFacts, today: string): string {
  return [
    `      <h1>Terms of use</h1>`,
    `      <p>Last updated: ${today}</p>`,
    `      <h2>About these terms</h2>`,
    `      <p>These terms apply to your use of the ${esc(f.brand)} website${f.address ? `. ${esc(f.brand)} is based at ${esc(f.address)}` : ""}.</p>`,
    `      <h2>Content</h2>`,
    `      <p>The text and images on this website belong to ${esc(f.brand)} unless stated otherwise. Please ask before you reuse them.</p>`,
    `      <h2>Accuracy</h2>`,
    `      <p>We take care to keep the information on this website correct, but it can change. Please check with us before you rely on it.</p>`,
    `      <h2>Links to other websites</h2>`,
    `      <p>We are not responsible for the content of other websites we link to.</p>`,
    `      <h2>Contact</h2>`,
    `      <p>For any question about these terms, ${contactLine(f)}.</p>`,
  ].join("\n");
}

/** Adds footer links to the legal pages that are not linked yet, and repoints legal links that go to "#". */
export function linkInFooter(html: string, links: { href: string; text: string; re: RegExp }[]): string {
  let out = html;
  const missing: typeof links = [];
  for (const l of links) {
    const dead = new RegExp(
      `<a([^>]*?)href=["'](?:#[^"']*|javascript:[^"']*)["']([^>]*)>(\\s*[^<]*${l.re.source}[^<]*)</a>`,
      "i",
    );
    if (dead.test(out)) {
      out = out.replace(dead, `<a$1href="${l.href}"$2>$3</a>`);
      continue;
    }
    const linked = new RegExp(`<a[^>]+href=["'][^"']*${l.href.replace(/^\//, "")}(\\.html)?["']`, "i").test(
      out,
    );
    if (!linked) missing.push(l);
  }
  if (!missing.length) return out;
  const anchors = missing.map((l) => `<a href="${l.href}">${l.text}</a>`).join(" ");
  if (/<\/footer>/i.test(out)) return out.replace(/<\/footer>/i, ` ${anchors}</footer>`);
  return out.replace(/<\/body>/i, `    <footer>${anchors}</footer>\n  </body>`);
}

export const architectLegal: Fixer = async (i: FixInput) => {
  const { files, kind, pub } = await repoContext(i);
  if (kind !== "static")
    throw new NeedsCodingAgentError("Legal pages for this kind of site need the coding agent");
  const indexFile = `${pub}index.html`;
  const index = (await i.repo.read(indexFile)) ?? "";
  const facts: LegalFacts = {
    brand: brandOf(i),
    address: confirmedFact(i.facts, "office_address") ?? confirmedFact(i.facts, "address"),
    email: confirmedFact(i.facts, "email"),
    contactPath: files.find((f) => f === `${pub}contact.html` || f === `${pub}contact/index.html`)
      ? "/contact"
      : undefined,
  };
  const today = new Date().toISOString().slice(0, 10);
  const shell = shellFrom(index, i.site.language || "en");
  const existingPrivacy = PRIVACY_FILES.map((f) => pub + f).find((f) => files.includes(f));
  const existingTerms = TERMS_FILES.map((f) => pub + f).find((f) => files.includes(f));
  const privacyPath = existingPrivacy ? urlPathForFile(existingPrivacy, pub) : "/privacy";
  const termsPath = existingTerms ? urlPathForFile(existingTerms, pub) : "/terms";

  const created: { path: string; content: string }[] = [];
  if (!existingPrivacy) {
    created.push({
      path: `${pub}privacy.html`,
      content: renderPage({
        shell,
        title: `Privacy policy | ${facts.brand}`,
        description: `How ${facts.brand} handles personal data sent through this website, how long it is kept and how to ask for it to be changed or deleted.`,
        path: "/privacy",
        jsonld: [],
        body: privacyBody(facts, today),
      }),
    });
  }
  if (!existingTerms) {
    created.push({
      path: `${pub}terms.html`,
      content: renderPage({
        shell,
        title: `Terms of use | ${facts.brand}`,
        description: `The terms for using the ${facts.brand} website: who owns the content, how accurate it is and how to contact us with questions.`,
        path: "/terms",
        jsonld: [],
        body: termsBody(facts, today),
      }),
    });
  }
  const nextIndex = linkInFooter(index, [
    { href: privacyPath, text: "Privacy", re: /privacy/ },
    { href: termsPath, text: "Terms", re: /terms|conditions/ },
  ]);
  if (!created.length && nextIndex === index) return null;
  // The home page comes first so the Judge's visual check compares a page that already exists.
  const edits = [...(nextIndex !== index ? [{ path: indexFile, content: nextIndex }] : []), ...created];
  const names = created.map((c) => (c.path.endsWith("privacy.html") ? "a privacy policy" : "terms of use"));
  return draftFor(
    i,
    "Architect",
    names.length
      ? `Add ${names.join(" and ")} and link ${names.length > 1 ? "them" : "it"} in the footer`
      : "Link the legal pages in the footer",
    `Visitors and search engines look for a privacy policy and terms before they trust a business. The new pages are a plain starting point built only from your confirmed name${facts.address ? ", address" : ""}${facts.email ? " and email" : ""}. Legal pages always wait for a person: please check them, ideally with your adviser, before approving.`,
    edits,
  );
};
