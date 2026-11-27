// C14 brand voice memory (spec section 14): learn from approvals and rejections. decide_approval writes an
// experiments row (kind fix_outcome, variant {agent, kind}, result {decision, reason}) for every rejection;
// these helpers stop proposing what the client keeps rejecting and feed their reasons back into prompts.

export interface VoiceHistoryItem {
  kind: string; // experiments.kind
  variant: { agent?: string | null; kind?: string | null } | null;
  result: { decision?: string | null; reason?: string | null } | null;
  created_at: string;
}

const WINDOW_DAYS = 60;
const MAX_REJECTIONS = 2;

const isRejection = (h: VoiceHistoryItem) => h.kind === "fix_outcome" && h.result?.decision === "rejected";

/** False when the client rejected this agent and kind of change 2 or more times in the last 60 days. */
export function shouldPropose(
  agent: string,
  kind: string,
  history: VoiceHistoryItem[],
  now: Date = new Date(),
): boolean {
  const since = now.getTime() - WINDOW_DAYS * 86_400_000;
  const rejections = history.filter(
    (h) =>
      isRejection(h) &&
      h.variant?.agent === agent &&
      (h.variant?.kind ?? null) === kind &&
      Date.parse(h.created_at) >= since,
  ).length;
  return rejections < MAX_REJECTIONS;
}

/** The client's own words when they rejected something, newest first, to add to Scribe and Herald prompts. */
export function voiceNotes(history: VoiceHistoryItem[], max = 10): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of [...history]
    .filter(isRejection)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    const reason = (h.result?.reason ?? "").replace(/\s+/g, " ").trim();
    if (!reason || seen.has(reason.toLowerCase())) continue;
    seen.add(reason.toLowerCase());
    out.push(reason.slice(0, 300));
    if (out.length >= max) break;
  }
  return out;
}

/** A short prompt block with the notes, or an empty string when there are none. */
export function voicePrompt(history: VoiceHistoryItem[]): string {
  const notes = voiceNotes(history);
  if (!notes.length) return "";
  return `The client rejected earlier drafts for these reasons. Respect them:\n${notes.map((n) => `- ${n}`).join("\n")}`;
}
