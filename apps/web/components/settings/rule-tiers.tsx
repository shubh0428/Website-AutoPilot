"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/toast";
import { setRuleOverride } from "@/app/(app)/[org]/sites/[siteId]/settings/actions";
import { Switch } from "./switch";

type Tier = "green" | "amber" | "red";

export interface RuleRow {
  id: string;
  family: string;
  name: string;
  default_tier: Tier;
  owner_agents: string[];
}

export interface OverrideRow {
  rule_id: string;
  tier: Tier | null;
  enabled: boolean;
}

const TIER_NAME: Record<Tier, string> = { green: "Green", amber: "Amber", red: "Red" };

export function TierPill({ tier }: { tier: Tier }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium",
        tier === "green" && "border-ok/50 text-ok",
        tier === "amber" && "border-warn/50 text-warn",
        tier === "red" && "border-bad/50 text-bad",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          tier === "green" && "bg-ok",
          tier === "amber" && "bg-warn",
          tier === "red" && "bg-bad",
        )}
      />
      {TIER_NAME[tier]}
    </span>
  );
}

const COLS = "md:grid-cols-[minmax(0,1fr)_88px_200px_72px]";

export function RuleTiers({
  siteId,
  rules,
  overrides,
  canEdit,
}: {
  siteId: string;
  rules: RuleRow[];
  overrides: OverrideRow[];
  canEdit: boolean;
}) {
  const initial = Object.fromEntries(overrides.map((o) => [o.rule_id, o]));
  const [state, setState] = useState<Record<string, OverrideRow>>(initial);
  const [prev, setPrev] = useState(overrides);
  if (prev !== overrides) {
    setPrev(overrides);
    setState(initial);
  }
  const toast = useToast();
  const router = useRouter();

  async function save(rule: RuleRow, tier: Tier | null, enabled: boolean) {
    const before = state;
    setState((s) => ({ ...s, [rule.id]: { rule_id: rule.id, tier, enabled } }));
    const res = await setRuleOverride(siteId, rule.id, tier, enabled);
    if (!res.ok) {
      setState(before);
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    router.refresh();
  }

  const families = [...new Set(rules.map((r) => r.family))];
  const changed = Object.values(state).filter((o) => o.tier !== null || !o.enabled).length;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted">
        {changed === 0
          ? "Every rule runs with its default tier."
          : `${changed} ${changed === 1 ? "rule differs" : "rules differ"} from the defaults.`}{" "}
        Red rules cover prices, legal claims, deleting pages and private data. They always wait for a person,
        so they cannot be lowered.
      </p>
      <div className="overflow-hidden rounded-[10px] border border-line bg-surface">
        <div
          aria-hidden
          className={cn(
            "hidden gap-4 border-b border-line px-4 py-2.5 text-[12px] font-medium text-muted md:grid",
            COLS,
          )}
        >
          <span>Rule</span>
          <span>Default</span>
          <span>Tier on this site</span>
          <span>Runs</span>
        </div>
        {families.map((family) => (
          <section key={family} aria-label={family}>
            <h3 className="border-b border-line bg-surface-2 px-4 py-1.5 text-[12px] font-medium text-muted">
              {family}
            </h3>
            <ul className="divide-y divide-line border-b border-line">
              {rules
                .filter((r) => r.family === family)
                .map((r) => {
                  const o = state[r.id];
                  const tier = o?.tier ?? null;
                  const enabled = o?.enabled ?? true;
                  const locked = r.default_tier === "red";
                  return (
                    <li
                      key={r.id}
                      className={cn(
                        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3",
                        COLS,
                        !enabled && "opacity-70",
                      )}
                    >
                      <div className="col-span-2 min-w-0 md:col-span-1">
                        <p className="text-[14px]">
                          <span className="mr-2 font-mono text-[12px] text-muted">{r.id}</span>
                          {r.name}
                        </p>
                        {locked ? (
                          <p className="mt-0.5 flex items-center gap-1 text-[12px] text-muted">
                            <Lock aria-hidden className="size-3" />
                            Always a human. Green and Amber are not allowed for this rule.
                          </p>
                        ) : null}
                      </div>
                      <div className="hidden items-center md:flex">
                        <TierPill tier={r.default_tier} />
                      </div>
                      <div className="flex min-w-0 items-center">
                        <select
                          aria-label={`Tier for ${r.id} ${r.name}`}
                          value={tier ?? ""}
                          disabled={!canEdit}
                          onChange={(e) => save(r, (e.target.value || null) as Tier | null, enabled)}
                          className="touch-target h-9 min-w-0 flex-1 rounded-[8px] border border-line bg-surface-2 px-2 text-[16px] disabled:opacity-60 md:text-[14px]"
                        >
                          <option value="">Default ({TIER_NAME[r.default_tier]})</option>
                          <option value="green" disabled={locked}>
                            Green, automatic{locked ? " (not allowed)" : ""}
                          </option>
                          <option value="amber" disabled={locked}>
                            Amber, one click{locked ? " (not allowed)" : ""}
                          </option>
                          <option value="red">Red, always a human</option>
                        </select>
                      </div>
                      <div className="flex items-center">
                        <Switch
                          checked={enabled}
                          disabled={!canEdit}
                          label={`Run ${r.id} ${r.name}`}
                          onChange={(next) => save(r, tier, next)}
                        />
                      </div>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
