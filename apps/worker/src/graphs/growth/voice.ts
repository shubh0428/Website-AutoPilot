// C14: the rejection history shouldPropose and voiceNotes read (experiments written by decide_approval).
import type { Db } from "@autopilot/core";
import type { VoiceHistoryItem } from "@autopilot/agents/grow/index";

export async function loadVoiceHistory(db: Db, siteId: string): Promise<VoiceHistoryItem[]> {
  const since = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const { data } = await db
    .from("experiments")
    .select("kind, variant, result, created_at")
    .eq("site_id", siteId)
    .eq("kind", "fix_outcome")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(500);
  return (data ?? []) as VoiceHistoryItem[];
}
