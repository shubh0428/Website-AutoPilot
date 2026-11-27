// Database connector, step one: map first, write later (spec section 11). Classifies tables from table and
// column NAMES only (never row data) and generates the exact SQL for a least privilege role.

export type TableLabel = "content" | "user" | "lead" | "payment" | "system";

export interface TableInfo {
  schema: string;
  name: string;
  columns: string[];
}

export interface TableClass {
  table: string; // schema.name
  label: TableLabel;
  reason: string;
  columns: string[];
}

const SENSITIVE_COLUMNS: [RegExp, TableLabel][] = [
  [/(^|_)(card|iban|amount|price_paid|payment|invoice|stripe|charge|refund)(_|$)/i, "payment"],
  [/(^|_)(lead|enquiry|inquiry|message_from|contact_request)(_|$)/i, "lead"],
  [/(^|_)(password|token|secret|session|otp|auth)(_|$)/i, "user"],
  [/(^|_)(email|phone|user_id|first_name|last_name|full_name|address_line|dob|ip_address)(_|$)/i, "user"],
];
const NAME_RULES: [RegExp, TableLabel][] = [
  [/(payment|invoice|order|transaction|subscription|billing|charge|refund)s?$/i, "payment"],
  [/(lead|enquir|inquir|contact|submission|booking|quote_request)/i, "lead"],
  [/^(users?|profiles?|accounts?|customers?|members?|auth_|sessions?)/i, "user"],
  [/^(schema_migrations|migrations|_prisma|knex_|audit|logs?|jobs?|queue|cache|settings|config)/i, "system"],
  [
    /(post|article|blog|page|project|product|listing|propert|category|tag|faq|author|testimonial|service|location|area|media|image|asset)/i,
    "content",
  ],
];

/** Heuristic label. Anything unclear is "system" (never written) until the client confirms. */
export function classifyTable(t: TableInfo): TableClass {
  const table = `${t.schema}.${t.name}`;
  for (const [re, label] of NAME_RULES.slice(0, 4))
    if (re.test(t.name)) return { table, label, reason: `table name "${t.name}"`, columns: t.columns };
  const hits = t.columns.flatMap((c) =>
    SENSITIVE_COLUMNS.filter(([re]) => re.test(c)).map(([, l]) => ({ c, l })),
  );
  // A content table that stores an author email is still content, but people tables are never content.
  const strong = hits.filter(
    (h) => h.l === "payment" || h.l === "lead" || /password|token|secret|session/i.test(h.c),
  );
  if (strong.length)
    return { table, label: strong[0]!.l, reason: `column "${strong[0]!.c}"`, columns: t.columns };
  const [, contentRule] = NAME_RULES[4]!;
  if (NAME_RULES[4]![0].test(t.name)) {
    const people = hits.filter((h) => h.l === "user");
    if (people.length >= 2)
      return {
        table,
        label: "user",
        reason: `personal data columns (${people.map((p) => p.c).join(", ")})`,
        columns: t.columns,
      };
    return { table, label: contentRule, reason: `table name "${t.name}"`, columns: t.columns };
  }
  if (hits.length) return { table, label: hits[0]!.l, reason: `column "${hits[0]!.c}"`, columns: t.columns };
  return {
    table,
    label: "system",
    reason: "not recognised: kept read only until you confirm",
    columns: t.columns,
  };
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * SQL the client runs in their own database to create the least privilege role (spec section 11,
 * "we generate the exact SQL for them to run"). The role can read and write ONLY confirmed content tables.
 */
export function scopedRoleSql(role: string, contentTables: string[]): string {
  const schemas = [...new Set(contentTables.map((t) => t.split(".")[0]!))];
  const lines = [
    "-- Autopilot Core: least privilege role. Run this as an admin in your database.",
    "-- Replace CHOOSE_A_STRONG_PASSWORD, then give Autopilot Core the connection string for this role only.",
    `create role ${ident(role)} login password 'CHOOSE_A_STRONG_PASSWORD';`,
    ...schemas.map((s) => `grant usage on schema ${ident(s)} to ${ident(role)};`),
    ...contentTables.map((t) => {
      const [s, n] = t.split(".");
      return `grant select, insert, update on ${ident(s!)}.${ident(n!)} to ${ident(role)};`;
    }),
    ...schemas.map((s) => `grant usage, select on all sequences in schema ${ident(s)} to ${ident(role)};`),
    "-- Nothing else is granted: user, lead, payment and system tables stay invisible to this role.",
  ];
  return `${lines.join("\n")}\n`;
}
