"use client";
import { useState, useTransition } from "react";
import { Check } from "lucide-react";
import { confirmStack } from "@/app/(app)/onboarding/[org]/[siteId]/actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { STACK_FIELDS, type StackKey } from "./stack-fields";

/** The detected stack with confidence per field, a one click confirm and an edit form. */
export function StackConfirm({
  org,
  siteId,
  values,
  confidence,
  confirmed,
  canEdit,
}: {
  org: string;
  siteId: string;
  values: Record<StackKey, string | null>;
  confidence: Record<string, number>;
  confirmed: boolean;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const toast = useToast();
  const detected = STACK_FIELDS.some((f) => values[f.key]);

  const save = (edits: Record<string, string> | null) =>
    start(async () => {
      const res = await confirmStack(org, siteId, edits);
      if (res.ok) {
        setEditing(false);
        toast.show({ message: res.message ?? "Saved." });
      } else toast.show({ message: res.error, tone: "error" });
    });

  if (editing || !detected)
    return (
      <form
        className="flex flex-col gap-4 rounded-[10px] border border-line bg-surface p-4"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          save(Object.fromEntries(STACK_FIELDS.map((f) => [f.key, String(data.get(f.key) ?? "")])));
        }}
      >
        {!detected ? (
          <p className="text-[14px] text-muted">
            Nothing detected yet. Scout reads your headers, scripts and DNS during the full scan. If you know
            how your site is built, fill in what you know; empty fields are fine.
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {STACK_FIELDS.map((f) => (
            <div key={f.key} className="flex flex-col gap-1.5">
              <label htmlFor={`stack-${f.key}`} className="text-[13px] font-medium">
                {f.label}
              </label>
              <input
                id={`stack-${f.key}`}
                name={f.key}
                defaultValue={values[f.key] ?? ""}
                placeholder={f.hint}
                maxLength={60}
                className="h-11 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong md:h-9 md:text-[14px]"
              />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" loading={pending} disabled={!canEdit}>
            Save and confirm
          </Button>
          {detected ? (
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          ) : null}
        </div>
      </form>
    );

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {STACK_FIELDS.map((f) => {
          const conf = confidence[f.key];
          return (
            <div key={f.key} className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-4">
              <dt className="text-[13px] text-muted">{f.label}</dt>
              <dd className="flex flex-wrap items-baseline gap-2">
                <span className={values[f.key] ? "text-[16px] font-semibold" : "text-[14px] text-muted"}>
                  {values[f.key] ?? "Not found"}
                </span>
                {values[f.key] && typeof conf === "number" ? (
                  <span className="tabular text-[13px] text-muted">
                    {Math.round(conf <= 1 ? conf * 100 : conf)}% sure
                  </span>
                ) : null}
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        {confirmed ? (
          <p className="inline-flex items-center gap-1.5 text-[14px] text-ok">
            <Check aria-hidden className="size-4" strokeWidth={2} />
            Confirmed by you
          </p>
        ) : (
          <Button variant="secondary" loading={pending} disabled={!canEdit} onClick={() => save(null)}>
            This is right
          </Button>
        )}
        <Button variant="ghost" disabled={!canEdit} onClick={() => setEditing(true)}>
          Edit details...
        </Button>
      </div>
    </div>
  );
}
