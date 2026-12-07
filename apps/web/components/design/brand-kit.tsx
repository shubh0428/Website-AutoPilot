"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert } from "lucide-react";
import { approveBrandKit } from "@/app/(app)/[org]/sites/[siteId]/design/actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { MOTION_TEXT, type BrandKitRow } from "./types";

/** Colour tokens are stored as primary, colour2, colour3 and so on. */
function colourLabel(key: string): string {
  if (key === "primary") return "Main colour";
  const n = /^colour(\d+)$/.exec(key);
  if (n) return `Colour ${n[1]}`;
  return key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

const niceDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-[13px] font-semibold">{title}</h3>
      <ul className="flex flex-col gap-1 text-[13px] text-muted">
        {items.map((item) => (
          <li key={item} className="flex gap-2">
            <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-line-strong" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The brand kit Muse drafted from the site the client already has: logo, colours, fonts, how they
 * write, what their pictures should look like, and how much movement they want. Nothing is designed
 * on it until the client says it is right.
 */
export function BrandKit({
  siteId,
  kit,
  logoUrls,
  canEdit,
}: {
  siteId: string;
  kit: BrandKitRow | null;
  logoUrls: string[];
  canEdit: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const router = useRouter();

  if (!kit) {
    return (
      <section aria-labelledby="brand-kit-title" className="rounded-[10px] border border-line bg-surface p-4">
        <h2 id="brand-kit-title" className="text-[16px] font-semibold">
          Your brand kit
        </h2>
        <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
          We have not read your brand yet. Muse looks at the site you already have and drafts your colours,
          fonts, logo and the way you write, so every design uses your brand and not a template. Send the
          brief above and it starts there.
        </p>
      </section>
    );
  }

  const colours = Object.entries(kit.colour_tokens ?? {}).filter(([, hex]) => typeof hex === "string");
  const heading = kit.fonts?.heading?.trim();
  const body = kit.fonts?.body?.trim();

  async function approve() {
    setSaving(true);
    const res = await approveBrandKit(siteId);
    setSaving(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({ message: "Your brand kit is approved. Designs can be built on it now." });
    router.refresh();
  }

  return (
    <section aria-labelledby="brand-kit-title" className="rounded-[10px] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="brand-kit-title" className="text-[16px] font-semibold">
            Your brand kit
          </h2>
          <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
            This is your brand as we read it off your site. Check it, because every design is built from it.
          </p>
        </div>
        {kit.approved ? (
          <p className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[13px]">
            <Check aria-hidden className="size-4 text-ok" strokeWidth={1.75} />
            Approved {kit.approved_at ? `on ${niceDate(kit.approved_at)}` : ""}
          </p>
        ) : null}
      </div>

      {kit.approved ? null : (
        <p className="mt-3 flex max-w-[68ch] items-start gap-2 rounded-[10px] border border-line bg-surface-2 p-3 text-[13px]">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" strokeWidth={1.75} />
          <span>
            Nothing will be designed until you confirm this is right. If a colour, a font or the tone is
            wrong, tell us before you approve it.
          </span>
        </p>
      )}

      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <h3 className="text-[13px] font-semibold">Logo</h3>
            {logoUrls.length ? (
              <ul className="flex flex-wrap gap-3">
                {logoUrls.map((src) => (
                  <li
                    key={src}
                    className="grid h-16 w-32 place-items-center rounded-[8px] border border-line bg-surface-2 p-2"
                  >
                    {/* Logos come from the client's own site or our private bucket, so no fixed host. */}
                    <img src={src} alt="Your logo as we found it" className="max-h-12 max-w-full" />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted">
                We did not find a logo on your site. Send us the file and we will use it as it is.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="text-[13px] font-semibold">Colours</h3>
            {colours.length ? (
              <ul className="flex flex-wrap gap-3">
                {colours.map(([key, hex]) => (
                  <li key={key} className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className="size-9 rounded-[8px] border border-line-strong"
                      style={{ backgroundColor: hex }}
                    />
                    <span className="flex flex-col">
                      <span className="text-[13px]">{colourLabel(key)}</span>
                      <span className="tabular font-mono text-[12px] text-muted">{hex}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-muted">No colours were picked up from your site yet.</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <h3 className="text-[13px] font-semibold">Fonts</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
              <dt className="text-muted">Headings</dt>
              <dd>{heading || "Not picked up yet"}</dd>
              <dt className="text-muted">Body text</dt>
              <dd>{body || "Not picked up yet"}</dd>
            </dl>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[13px] font-semibold">How you write</h3>
            <p className="text-[13px] text-muted">
              {kit.tone_of_voice || "We have not described your tone of voice yet."}
            </p>
          </div>
          <List title="Pictures" items={kit.imagery_rules ?? []} />
          <List title="Do" items={kit.dos ?? []} />
          <List title="Do not" items={kit.donts ?? []} />
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[13px] font-semibold">Movement</h3>
            <p className="text-[13px] text-muted">{MOTION_TEXT[kit.motion_level] ?? "Not set yet."}</p>
          </div>
        </div>
      </div>

      {kit.approved ? null : (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button variant="primary" loading={saving} disabled={!canEdit} onClick={approve}>
            This is right, approve it
          </Button>
          <p className="text-[13px] text-muted">
            {canEdit
              ? "Approving lets the design team start. You can still change your mind later."
              : "Only owners and admins can approve the brand kit."}
          </p>
        </div>
      )}
    </section>
  );
}
