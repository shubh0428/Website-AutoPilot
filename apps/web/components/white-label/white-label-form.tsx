"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { contrastRatio, dark, light } from "@autopilot/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/toast";
import { saveWhiteLabel } from "@/app/(app)/[org]/white-label/actions";
import { checkAccent, checkLogoUrl, type WhiteLabelField } from "@/lib/white-label";

type Values = Record<WhiteLabelField, string>;

const FIELDS: { id: WhiteLabelField; label: string; hint: string; placeholder: string; type: string }[] = [
  {
    id: "name",
    label: "Brand name",
    hint: "Shown in the dashboard header, reports and approval pages.",
    placeholder: "Nord Digital",
    type: "text",
  },
  {
    id: "logoUrl",
    label: "Logo address",
    hint: "A public image starting with https://. Square or wide logos work best, about 32 px high.",
    placeholder: "https://youragency.com/logo.svg",
    type: "url",
  },
  {
    id: "accent",
    label: "Accent colour",
    hint: "Used on buttons and highlights. It needs at least 3 to 1 contrast on both the dark and the light background.",
    placeholder: "#2F6FEB",
    type: "text",
  },
  {
    id: "domain",
    label: "Custom domain",
    hint: "For example reports.youragency.com. We switch the domain on once its DNS record points to us.",
    placeholder: "reports.youragency.com",
    type: "text",
  },
];

export function WhiteLabelForm({
  orgSlug,
  initial,
  canEdit,
}: {
  orgSlug: string;
  initial: Values;
  canEdit: boolean;
}) {
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Partial<Record<WhiteLabelField, string>>>({});
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  const accentCheck = values.accent.trim() ? checkAccent(values.accent) : null;
  const accent = accentCheck?.ok ? accentCheck.value : null;
  const logo = values.logoUrl.trim() ? checkLogoUrl(values.logoUrl) : null;
  const dirty = (Object.keys(values) as WhiteLabelField[]).some((k) => values[k] !== initial[k]);

  const set = (id: WhiteLabelField, v: string) => {
    setValues((s) => ({ ...s, [id]: v }));
    setErrors((e) => ({ ...e, [id]: undefined }));
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <form
        noValidate
        className="flex flex-col gap-5 rounded-[10px] border border-line bg-surface p-4 md:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const res = await saveWhiteLabel(orgSlug, values);
            if (!res.ok) {
              if (res.field) setErrors({ [res.field]: res.error });
              toast.show({ message: res.error, tone: "error" });
              return;
            }
            toast.show({ message: "White label saved." });
            router.refresh();
          });
        }}
      >
        {FIELDS.map((f) => {
          const live = f.id === "accent" && accentCheck && !accentCheck.ok ? accentCheck.error : null;
          const error = errors[f.id] ?? live;
          return (
            <div key={f.id} className="flex flex-col gap-1.5">
              <label htmlFor={`wl-${f.id}`} className="text-[13px] font-medium">
                {f.label}
                {f.id === "name" ? null : <span className="font-normal text-muted"> (optional)</span>}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id={`wl-${f.id}`}
                  name={f.id}
                  type={f.type}
                  inputMode={f.type === "url" ? "url" : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={f.placeholder}
                  value={values[f.id]}
                  disabled={!canEdit}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={`wl-${f.id}-hint${error ? ` wl-${f.id}-error` : ""}`}
                  onChange={(e) => set(f.id, e.target.value)}
                  className={cn(
                    "h-10 w-full min-w-0 rounded-[8px] border bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong disabled:opacity-60 md:text-[14px]",
                    error ? "border-bad" : "border-line",
                  )}
                />
                {f.id === "accent" ? (
                  <input
                    type="color"
                    aria-label="Pick the accent colour"
                    disabled={!canEdit}
                    value={(accent ?? "#2F6FEB").toLowerCase()}
                    onChange={(e) => set("accent", e.target.value.toUpperCase())}
                    className="touch-target h-10 w-12 shrink-0 cursor-pointer rounded-[8px] border border-line bg-surface-2 p-1 text-[16px] disabled:cursor-not-allowed"
                  />
                ) : null}
              </div>
              <p id={`wl-${f.id}-hint`} className="text-[13px] text-muted">
                {f.hint}
              </p>
              {error ? (
                <p id={`wl-${f.id}-error`} role="alert" className="text-[13px] text-bad">
                  {error}
                </p>
              ) : null}
            </div>
          );
        })}
        {canEdit ? (
          <div className="border-t border-line pt-4">
            <Button type="submit" variant="primary" loading={pending} disabled={!dirty}>
              Save white label
            </Button>
          </div>
        ) : (
          <p className="border-t border-line pt-4 text-[13px] text-muted">
            Only owners and admins can change the white label.
          </p>
        )}
      </form>

      <section aria-labelledby="wl-preview" className="flex flex-col gap-3">
        <h2 id="wl-preview" className="text-[16px] font-semibold">
          Preview
        </h2>
        {[
          { theme: "Dark", bg: dark.bg, fg: dark.text, line: dark.border },
          { theme: "Light", bg: light.bg, fg: light.text, line: light.border },
        ].map((t) => (
          <div
            key={t.theme}
            className="flex flex-col gap-4 rounded-[10px] border p-4"
            style={{ backgroundColor: t.bg, color: t.fg, borderColor: t.line }}
          >
            <div className="flex items-center gap-2">
              {logo?.ok ? (
                <img src={logo.value} alt="" className="h-8 w-auto max-w-[120px] object-contain" />
              ) : null}
              <span className="truncate text-[14px] font-semibold">{values.name.trim() || "Your brand"}</span>
              <span className="ml-auto text-[12px]">{t.theme} theme</span>
            </div>
            <div className="flex items-center gap-3" aria-hidden>
              <span
                className="h-9 w-28 rounded-[8px] border"
                style={{ backgroundColor: accent ?? "transparent", borderColor: accent ?? t.line }}
              />
              <span className="h-1 w-16 rounded-full" style={{ backgroundColor: accent ?? t.line }} />
            </div>
          </div>
        ))}
        <p className="tabular text-[13px] text-muted">
          {accent
            ? `Contrast ${contrastRatio(accent, dark.bg).toFixed(1)} to 1 on dark and ${contrastRatio(accent, light.bg).toFixed(1)} to 1 on light.`
            : "Without an accent colour your clients see our standard accent."}
        </p>
      </section>
    </div>
  );
}
