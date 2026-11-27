// Registry of all 32 rule implementations (one file per rule, spec section 5).
import type { Rule } from "@autopilot/core";
import { R001 } from "./R001-js-only-content";
import { R002 } from "./R002-soft-404";
import { R003 } from "./R003-broken-links";
import { R004 } from "./R004-robots-bots";
import { R005 } from "./R005-redirects-duplicates";
import { R006 } from "./R006-sitemap";
import { R007 } from "./R007-entity-pages";
import { R008 } from "./R008-orphan-pages";
import { R009 } from "./R009-canonical";
import { R010 } from "./R010-hreflang";
import { R011 } from "./R011-titles-descriptions";
import { R012 } from "./R012-headings";
import { R013 } from "./R013-thin-content";
import { R014 } from "./R014-image-alt";
import { R015 } from "./R015-schema-missing";
import { R016 } from "./R016-schema-invalid";
import { R017 } from "./R017-fact-blocks";
import { R018 } from "./R018-llms-txt";
import { R019 } from "./R019-fact-conflicts";
import { R020 } from "./R020-nap-consistency";
import { R021 } from "./R021-third-party-proof";
import { R022 } from "./R022-buyer-questions";
import { R023 } from "./R023-ai-wrong-facts";
import { R024 } from "./R024-competitor-citations";
import { R025 } from "./R025-placeholders";
import { R026 } from "./R026-popups";
import { R027 } from "./R027-contrast";
import { R028 } from "./R028-legal-pages";
import { R029 } from "./R029-heavy-media";
import { R030 } from "./R030-core-web-vitals";
import { R031 } from "./R031-private-paths";
import { R032 } from "./R032-api-leaks";

export const ALL_RULES_IMPL: readonly Rule[] = [
  R001,
  R002,
  R003,
  R004,
  R005,
  R006,
  R007,
  R008,
  R009,
  R010,
  R011,
  R012,
  R013,
  R014,
  R015,
  R016,
  R017,
  R018,
  R019,
  R020,
  R021,
  R022,
  R023,
  R024,
  R025,
  R026,
  R027,
  R028,
  R029,
  R030,
  R031,
  R032,
];

/** Rules the free scan runs (spec section 25, P1). */
export const FREE_SCAN_RULE_IDS = [
  "R001",
  "R002",
  "R003",
  "R006",
  "R009",
  "R011",
  "R012",
  "R014",
  "R015",
  "R018",
  "R025",
  "R029",
  "R031",
] as const;

export const ruleById = (id: string): Rule | undefined => ALL_RULES_IMPL.find((r) => r.id === id);
