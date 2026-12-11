// Recognising the same change twice.
//
// A navigation bar or a footer appears on every page, so one fault in it is reported against every
// page it was seen on. Without this, each of those opened its own pull request: two arrived for a
// single footer image, and twenty two problems of that shape were outstanding on one client, so
// left alone overnight the owner's queue would have filled with copies of one change.

import { createHash } from "node:crypto";
import type { FileEdit } from "@autopilot/agents/fix/types";

/**
 * A fingerprint of what a change actually does to the files.
 *
 * Only the paths and their new contents count. Two fixes reached from different pages, carrying
 * different titles and raised against different problems, are the same change if they would leave
 * the repository in the same state, and the owner should be asked once.
 */
export function changeHash(files: Pick<FileEdit, "path" | "content" | "encoding">[]): string {
  const normalised = [...files]
    .map((f) => ({ path: f.path, content: f.content, encoding: f.encoding ?? "utf-8" }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return createHash("sha256").update(JSON.stringify(normalised)).digest("hex");
}
