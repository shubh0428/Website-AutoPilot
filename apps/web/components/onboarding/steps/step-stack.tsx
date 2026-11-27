import { suggestedMode } from "@autopilot/rules";
import { supabaseServer } from "@/lib/supabase/server";
import { StackConfirm } from "../stack-confirm";
import { STACK_FIELDS, type StackKey } from "../stack-fields";
import { StepFooter } from "../step-footer";
import type { StepProps } from "./types";

const MODE: Record<"github" | "cms" | "edge" | "fix_pack", { title: string; plain: string }> = {
  github: {
    title: "Pull requests on GitHub",
    plain:
      "Agents change your code in a branch, open a pull request with a preview link and wait for the checks. Connect GitHub and your host in the next step.",
  },
  cms: {
    title: "Drafts in your CMS",
    plain:
      "Agents write changes into your CMS as drafts and publish them only after the Judge passes them. Connect your CMS in the next step.",
  },
  edge: {
    title: "Edge layer in front of your builder",
    plain:
      "Your site builder does not let anyone change the code, so fixes are served by a small layer on Cloudflare in front of it. Connect DNS or edge in the next step.",
  },
  fix_pack: {
    title: "Fix packs for your developer",
    plain:
      "We could not tell how your site is built, so fixes arrive as a ready made pack for your developer until you connect a key in the next step.",
  },
};

export async function StepStack({ org, siteId, base, canEdit }: StepProps) {
  const sb = await supabaseServer();
  const { data: row } = await sb
    .from("site_stack")
    .select("host, framework, cms, database, builder, cdn, confidence, confirmed")
    .eq("site_id", siteId)
    .maybeSingle();
  const values = Object.fromEntries(
    STACK_FIELDS.map((f) => {
      const v: unknown = row?.[f.key];
      return [f.key, typeof v === "string" && v ? v : null];
    }),
  ) as Record<StackKey, string | null>;
  const confidence: Record<string, number> = {};
  const rawConfidence: unknown = row?.confidence;
  if (rawConfidence && typeof rawConfidence === "object")
    for (const [k, v] of Object.entries(rawConfidence)) if (typeof v === "number") confidence[k] = v;
  const mode =
    MODE[
      suggestedMode({
        host: values.host,
        framework: values.framework,
        cms: values.cms,
        builder: values.builder,
      })
    ];

  return (
    <>
      <StackConfirm
        org={org}
        siteId={siteId}
        values={values}
        confidence={confidence}
        confirmed={Boolean(row?.confirmed)}
        canEdit={canEdit}
      />
      <section
        aria-labelledby="mode-h"
        className="max-w-[720px] rounded-[10px] border border-line bg-surface p-4"
      >
        <p className="text-[13px] text-muted">Suggested way to ship changes</p>
        <h2 id="mode-h" className="mt-1 text-[16px] font-semibold">
          {mode.title}
        </h2>
        <p className="mt-1 text-[14px] text-muted">{mode.plain}</p>
      </section>
      <StepFooter org={org} siteId={siteId} step={3} backHref={`${base}/2`} canEdit={canEdit} />
    </>
  );
}
