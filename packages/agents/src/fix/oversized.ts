// Shrinking a picture that is far larger than the space it is shown in.
//
// This is the one fault in the speed rules that no amount of editing source code can fix: the file
// itself carries detail nobody sees, and the only remedy is to send fewer bytes. On the client this
// was found on, a logo 1024 pixels wide is drawn at 44, which every visitor downloads in full.

import { stripDashes } from "@autopilot/core";
import { RULE_META_BY_ID } from "@autopilot/rules";
import type { FileEdit, Fixer } from "./types";
import { NeedsCodingAgentError } from "./types";

/** One picture the check measured, as it has to be recorded for a fix to be possible. */
export interface OversizedImage {
  url: string;
  naturalWidth: number;
  shownWidth: number;
}

/** "https://site/assets/logo-mark-BvKKd6rN.png (1024px wide, shown at 44px)" as the check writes it. */
export function parseOversized(text: string): OversizedImage | null {
  const url = /https?:\/\/\S+/.exec(text)?.[0];
  const natural = /(\d+)px wide/.exec(text)?.[1];
  const shown = /shown at (\d+)px/.exec(text)?.[1];
  if (!url || !natural || !shown) return null;
  return { url, naturalWidth: Number(natural), shownWidth: Number(shown) };
}

/**
 * Finds the file a built asset came from.
 *
 * A built site serves `logo-mark-BvKKd6rN.png`, where the middle part is a fingerprint added at
 * build time and changes on every build. The source is `logo-mark.png` somewhere under the project,
 * so the fingerprint is stripped and the rest matched on. A name that matches more than one file is
 * left alone rather than guessed at.
 */
export function sourceFileFor(assetUrl: string, files: string[]): string | null {
  const served = assetUrl.split("/").pop() ?? "";
  const dot = served.lastIndexOf(".");
  if (dot <= 0) return null;
  const extension = served.slice(dot);
  const stem = served.slice(0, dot).replace(/-[A-Za-z0-9_-]{6,12}$/, "");
  if (!stem) return null;
  const matches = files.filter((f) => {
    const name = f.split("/").pop() ?? "";
    return name.toLowerCase() === `${stem}${extension}`.toLowerCase();
  });
  return matches.length === 1 ? matches[0]! : null;
}

/** Twice the space it is drawn in, so it stays sharp on a retina screen, and never larger. */
export const targetWidth = (image: OversizedImage): number =>
  Math.min(image.naturalWidth, Math.max(image.shownWidth * 2, 96));

/**
 * Rewrites each oversized picture at the size it is actually shown.
 *
 * Nothing is cropped and nothing is recoloured: the same picture is stored with the detail no
 * screen can show removed. A picture whose source cannot be identified is skipped rather than
 * guessed at, because overwriting the wrong file is far worse than leaving a slow one alone.
 */
export const sprinterResize: Fixer = async (i) => {
  if (!i.images || !i.repo.readBytes)
    throw new NeedsCodingAgentError("this fix needs to rewrite a picture, which is not available here");

  const wanted = (i.issue.evidence?.snippets ?? [])
    .filter((s) => /oversized/i.test(s.label))
    .map((s) => parseOversized(s.text))
    .filter((x): x is OversizedImage => x !== null);
  if (!wanted.length) return null;

  const files = await i.repo.list();
  const edits: FileEdit[] = [];
  const saved: string[] = [];
  const seen = new Set<string>();

  for (const image of wanted) {
    const path = sourceFileFor(image.url, files);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const bytes = await i.repo.readBytes(path);
    if (!bytes) continue;
    const width = targetWidth(image);
    if (width >= image.naturalWidth) continue;
    const smaller = await i.images.shrink(bytes, width);
    // Never write a file that did not get smaller: a fix that adds bytes is not a fix.
    if (!smaller || smaller.bytes.length >= bytes.length) continue;
    edits.push({ path, content: smaller.bytes.toString("base64"), encoding: "base64" });
    saved.push(
      `${path.split("/").pop()}: ${Math.round(bytes.length / 1024)} KB to ${Math.round(smaller.bytes.length / 1024)} KB, ${image.naturalWidth}px to ${smaller.width}px`,
    );
  }

  if (!edits.length)
    throw new NeedsCodingAgentError(
      "the pictures on this page could not be traced back to files in the repository, so they cannot be rewritten safely",
    );

  const ruleId = i.issue.ruleId;
  return {
    agent: "Sprinter",
    ruleId,
    ruleName: RULE_META_BY_ID[ruleId]?.name ?? ruleId,
    tier: RULE_META_BY_ID[ruleId]?.defaultTier ?? "amber",
    titlePlain: stripDashes(
      `Store ${edits.length} picture${edits.length === 1 ? "" : "s"} at the size ${edits.length === 1 ? "it is" : "they are"} actually shown`,
    ),
    whyPlain: stripDashes(
      `${edits.length === 1 ? "This picture carries" : "These pictures carry"} far more detail than any screen displays, and every visitor downloads all of it. Rewritten at twice the size shown, so ${edits.length === 1 ? "it stays" : "they stay"} sharp on a high resolution screen. ${saved.join("; ")}.`,
    ),
    files: edits,
  };
};
