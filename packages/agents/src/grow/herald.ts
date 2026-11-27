// Herald (spec sections 6 and 14, R020, R021, R023, C08, C09, C10, T12): plain English drafts for review
// replies, link requests, review requests, Business Profile posts and dated fact pages. Templates never
// invent details: they use only the brand name and what the source said. Nothing here sends anything.
import { stripDashes } from "@autopilot/core";

export interface Draft {
  subject: string | null;
  body: string;
}

/** Short review reply that thanks the reviewer and adds no details the review did not give. */
export function reviewReplyTemplate(input: {
  brand: string;
  rating: number | null;
  reviewer?: string | null;
}): string {
  const first = input.reviewer?.trim().split(/\s+/)[0];
  const hello = first && /^[\p{L}'-]{2,30}$/u.test(first) ? `Hi ${first}, thank you` : "Thank you";
  if (input.rating !== null && input.rating <= 3)
    return `${hello} for your feedback. We are sorry your experience with ${input.brand} was not what you hoped for. Please get in touch with us directly so we can understand what happened and put it right.`;
  return `${hello} for taking the time to leave a review. Everyone at ${input.brand} is glad you were happy, and we hope to work with you again.`;
}

/** C08: a polite request to turn a mention into a link. */
export function outreachDraft(input: {
  brand: string;
  siteUrl: string;
  mentionUrl: string;
  mentionTitle: string | null;
}): Draft {
  const what = input.mentionTitle ? `your article "${input.mentionTitle.trim()}"` : "your article";
  return {
    subject: `Thank you for mentioning ${input.brand}`,
    body: stripDashes(
      [
        "Hello,",
        "",
        `Thank you for mentioning ${input.brand} in ${what} (${input.mentionUrl}).`,
        `Would you consider linking our name to our website, ${input.siteUrl}? It helps your readers find us and takes only a moment.`,
        "",
        "Thank you for your time either way.",
        "",
        `The ${input.brand} team`,
      ].join("\n"),
    ),
  };
}

/** C09: review request after a closed deal. reviewUrl is the Google write review link when known. */
export function reviewRequestDraft(input: {
  brand: string;
  reviewUrl: string | null;
  channel: "email" | "whatsapp";
}): Draft {
  const ask = input.reviewUrl
    ? `If you were happy with our work, would you leave us a short review on Google? It takes a minute: ${input.reviewUrl}`
    : "If you were happy with our work, would you leave us a short review on Google? It helps other people find us.";
  const body = [`Thank you for choosing ${input.brand}.`, ask, "", `Thank you, the ${input.brand} team`].join(
    input.channel === "whatsapp" ? " " : "\n",
  );
  return {
    subject: input.channel === "email" ? `How did we do, from ${input.brand}` : null,
    body: stripDashes(body.replace(/ {2,}/g, " ")),
  };
}

/** C10: a Business Profile post for a launch or an award, using only the event's own words. */
export function gbpPostDraft(input: {
  brand: string;
  type: "launch" | "award";
  title: string;
  detail?: string | null;
  url?: string | null;
}): Draft {
  const lead =
    input.type === "award"
      ? `${input.brand} has received ${input.title}.`
      : `New from ${input.brand}: ${input.title}.`;
  const parts = [lead, input.detail?.trim() ?? "", input.url ? `Read more: ${input.url}` : ""].filter(
    Boolean,
  );
  return {
    subject: input.type === "award" ? "Award post" : "Launch post",
    body: stripDashes(parts.join(" ")).slice(0, 1500),
  };
}

/** R023: a dated fact page idea for the content calendar, so assistants have one clear source. */
export function factPageIdea(input: { brand: string; date: Date }): {
  topic: string;
  target_query: string;
  intent: string;
} {
  const day = input.date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return {
    topic: `${input.brand} facts: key details, updated ${day}`,
    target_query: `${input.brand} facts`.toLowerCase(),
    intent: "brand",
  };
}

/** True when the page links to the client's domain (any subdomain, http or https). */
export function linksTo(html: string, domain: string): boolean {
  const host = domain.replace(/^www\./, "").toLowerCase();
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const h = new URL(m[1]!).hostname.toLowerCase();
      if (h === host || h.endsWith(`.${host}`)) return true;
    } catch {
      // relative link: points at the mention's own site
    }
  }
  return false;
}

/** Google star rating enum to a number. */
export function starRating(r: string | number | null | undefined): number | null {
  if (typeof r === "number") return r;
  const map: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
  return r ? (map[r] ?? null) : null;
}

/** A recipient label that never shows a full email address or phone number. */
export function maskContactLabel(label: string | null | undefined): string {
  const s = (label ?? "").trim();
  if (!s) return "Customer";
  const email = s.match(/([^\s@]+)@([^\s@]+\.[^\s@]+)/);
  if (email) return s.replace(email[0], `${email[1]!.slice(0, 1)}***@${email[2]}`);
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 6) return `Phone ending ${digits.slice(-3)}`;
  return s.slice(0, 60);
}
