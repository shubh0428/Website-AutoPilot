"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/toast";
import { Switch } from "@/components/settings/switch";
import { addFact, updateFact } from "@/app/(app)/[org]/sites/[siteId]/facts/actions";
import { factLabel, factText, placeLabel, shortDate } from "./fact-format";

export interface FactRow {
  id: string;
  key: string;
  value: unknown;
  source_url: string | null;
  confirmed: boolean;
  confirmed_by: string | null;
  valid_from: string;
  confirmed_at: string | null;
}

const COLS =
  "md:grid-cols-[minmax(120px,1fr)_minmax(160px,1.6fr)_minmax(140px,1.2fr)_88px_minmax(130px,1fr)]";

export function FactsTable({
  siteId,
  facts,
  canEdit,
  userId,
  emails,
}: {
  siteId: string;
  facts: FactRow[];
  canEdit: boolean;
  userId: string;
  /** Member emails by user id, from org_member_emails. */
  emails: Record<string, string>;
}) {
  const [rows, setRows] = useState(facts);
  const [prev, setPrev] = useState(facts);
  if (prev !== facts) {
    setPrev(facts);
    setRows(facts);
  }
  const toast = useToast();
  const router = useRouter();

  async function patch(id: string, change: Partial<FactRow>, send: { value?: string; confirmed?: boolean }) {
    const before = rows;
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)));
    const res = await updateFact(siteId, id, send);
    if (!res.ok) {
      setRows(before);
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    router.refresh();
  }

  return (
    <section aria-labelledby="registry-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="registry-h" className="text-[16px] font-semibold">
            Fact registry
          </h2>
          <p className="text-[13px] text-muted">
            {rows.length} {rows.length === 1 ? "fact" : "facts"}, {rows.filter((r) => r.confirmed).length}{" "}
            confirmed
          </p>
        </div>
        {canEdit ? <AddFact siteId={siteId} /> : null}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-line-strong p-5 text-[14px]">
          <p className="font-medium">No facts yet.</p>
          <p className="mt-1 text-muted">
            Ledger fills this in from your pages after the first full scan, or you can add your name, address,
            phone and prices yourself. Confirmed facts let Scribe, Architect and Marker write about your
            business without guessing.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-[10px] border border-line bg-surface">
          <div
            aria-hidden
            className={cn(
              "hidden gap-4 border-b border-line px-4 py-2.5 text-[12px] font-medium text-muted md:grid",
              COLS,
            )}
          >
            <span>Fact</span>
            <span>Value</span>
            <span>Found on</span>
            <span>Confirmed</span>
            <span>Confirmed by</span>
          </div>
          <ul className="divide-y divide-line">
            {rows.map((f) => (
              <FactItem
                key={f.id}
                fact={f}
                canEdit={canEdit}
                userId={userId}
                emails={emails}
                onValue={(text) => patch(f.id, { value: text }, { value: text })}
                onConfirm={(next) =>
                  patch(
                    f.id,
                    {
                      confirmed: next,
                      confirmed_by: next ? userId : null,
                      confirmed_at: next ? new Date().toISOString() : null,
                    },
                    { confirmed: next },
                  )
                }
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function FactItem({
  fact,
  canEdit,
  userId,
  emails,
  onValue,
  onConfirm,
}: {
  fact: FactRow;
  canEdit: boolean;
  userId: string;
  emails: Record<string, string>;
  onValue: (text: string) => void;
  onConfirm: (next: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const editBtn = useRef<HTMLButtonElement>(null);
  const label = factLabel(fact.key);
  const text = factText(fact.value);

  function save() {
    const next = draft.trim();
    setEditing(false);
    requestAnimationFrame(() => editBtn.current?.focus());
    if (next && next !== text) onValue(next);
  }

  const who = fact.confirmed
    ? fact.confirmed_by === userId
      ? "You"
      : fact.confirmed_by
        ? (emails[fact.confirmed_by] ?? "A former member")
        : "Not recorded"
    : null;

  return (
    <li className={cn("grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 md:items-center", COLS)}>
      <div className="col-span-2 min-w-0 md:col-span-1">
        <p className="text-[14px] font-medium">{label}</p>
        <p className="truncate font-mono text-[12px] text-muted">{fact.key}</p>
      </div>

      <div className="col-span-2 min-w-0 md:col-span-1">
        {editing ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <input
              autoFocus
              aria-label={`Value for ${label}`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                  requestAnimationFrame(() => editBtn.current?.focus());
                }
              }}
              className="h-9 min-w-0 flex-1 rounded-[8px] border border-line-strong bg-surface-2 px-2.5 text-[16px] md:text-[14px]"
            />
            <Button type="submit" size="sm" variant="primary">
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </form>
        ) : canEdit ? (
          <button
            ref={editBtn}
            type="button"
            onClick={() => {
              setDraft(text);
              setEditing(true);
            }}
            aria-label={`Edit ${label}: ${text}`}
            className="group touch-target -mx-2 flex min-h-8 w-[calc(100%+1rem)] items-center gap-2 rounded-[8px] px-2 text-left text-[14px] hover:bg-surface-2"
          >
            <span className="min-w-0 flex-1 break-words">{text}</span>
            <Pencil aria-hidden className="size-3.5 shrink-0 text-muted opacity-60 group-hover:opacity-100" />
          </button>
        ) : (
          <p className="text-[14px] break-words">{text}</p>
        )}
      </div>

      <div className="col-span-2 min-w-0 text-[13px] md:col-span-1">
        <span className="text-muted md:sr-only">Found on </span>
        {fact.source_url ? (
          <a
            href={fact.source_url}
            target="_blank"
            rel="noreferrer"
            className="touch-target inline-flex min-h-6 max-w-full items-center gap-1 text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg"
          >
            <span className="truncate">{placeLabel(fact.source_url)}</span>
            <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted" />
          </a>
        ) : (
          <span className="text-muted">Typed in, no page</span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[13px] text-muted md:sr-only">Confirmed</span>
        <Switch
          checked={fact.confirmed}
          disabled={!canEdit}
          label={`Confirmed: ${label}`}
          onChange={onConfirm}
        />
      </div>

      <p className="text-[13px]">
        {who ? (
          <>
            <span>{who}</span>
            <span className="tabular block text-muted">
              {fact.confirmed_at ? shortDate(fact.confirmed_at) : "Date not recorded"}
            </span>
          </>
        ) : (
          <span className="text-warn">Not confirmed, agents skip it</span>
        )}
      </p>
    </li>
  );
}

function AddFact({ siteId }: { siteId: string }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const router = useRouter();
  const opener = useRef<HTMLButtonElement>(null);

  if (!open)
    return (
      <Button ref={opener} variant="secondary" onClick={() => setOpen(true)}>
        <Plus aria-hidden className="size-4" />
        Add a fact...
      </Button>
    );

  return (
    <form
      aria-label="Add a fact"
      className="flex w-full flex-col gap-3 rounded-[10px] border border-line-strong bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        start(async () => {
          const res = await addFact(siteId, {
            label: String(fd.get("label") ?? ""),
            value: String(fd.get("value") ?? ""),
            sourceUrl: String(fd.get("source") ?? ""),
          });
          if (!res.ok) {
            setError(res.error);
            return;
          }
          setError(null);
          setOpen(false);
          toast.show({ message: "Fact added and confirmed. Agents can use it now." });
          router.refresh();
        });
      }}
    >
      <div className="grid gap-3 md:grid-cols-3">
        <Field name="label" label="Fact" placeholder="Opening hours" required autoFocus />
        <Field name="value" label="Value" placeholder="Mon to Fri, 9:00 to 17:00" required />
        <Field name="source" label="Page it appears on (optional)" placeholder="https://" type="url" />
      </div>
      {error ? (
        <p role="alert" className="text-[13px] text-bad">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={pending}>
          Add fact
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Field({ label, ...rest }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1.5 text-[13px]">
      <span className="font-medium">{label}</span>
      <input
        {...rest}
        className="h-10 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted/70 focus:border-line-strong md:text-[14px]"
      />
    </label>
  );
}
