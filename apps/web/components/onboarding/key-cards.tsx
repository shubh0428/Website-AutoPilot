"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Copy, ExternalLink } from "lucide-react";
import {
  markAdded,
  saveGithubRepo,
  saveKey,
  type ActionResult,
} from "@/app/(app)/onboarding/[org]/[siteId]/actions";
import { ConnectionPill } from "@/components/connections/connection-cards";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Drawer } from "@/components/ui/drawer";
import { DatabaseMap } from "./database-map";
import { CMS_PLATFORMS, KEY_FORMS, MARK_FORMS, type KeyField, type KeyFormSpec } from "./key-fields";
import type { ConnStatus, KeyKind, MappedTable, MarkKind } from "./types";

export type CardId = "github" | "vercel" | "cms" | "database" | "gsc" | "ga4" | "bing" | "gbp" | "edge";

export interface KeyCardData {
  id: CardId;
  title: string;
  need: string;
  unlocks: string;
  status: ConnStatus;
  detail?: string;
  /** Plain English result of the last access check, when it failed. */
  problem?: string;
}

export interface KeyContext {
  org: string;
  siteId: string;
  siteUrl: string;
  domain: string;
  canEdit: boolean;
  githubAppReady: boolean;
  serviceEmail: string | null;
  /** Non secret settings already saved, by connection type. */
  meta: Record<string, Record<string, unknown>>;
  cmsDefault: KeyKind;
  savedMap: MappedTable[];
  notice: { tone: "ok" | "error"; text: string } | null;
}

const INPUT =
  "h-11 w-full rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong md:h-9 md:text-[14px]";

export function KeyCards({ cards, ctx }: { cards: KeyCardData[]; ctx: KeyContext }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("key");
  const open = cards.find((c) => c.id === openId) ?? null;
  const returnTo = useRef<string | null>(open?.id ?? null);

  // The drawer follows the URL; focus returns to the card that opened it once the key leaves the URL.
  useEffect(() => {
    if (openId || !returnTo.current) return;
    const id = returnTo.current;
    returnTo.current = null;
    const t = setTimeout(() => document.querySelector<HTMLElement>(`[data-opener="${id}"]`)?.focus(), 0);
    return () => clearTimeout(t);
  }, [openId]);

  function select(id: CardId | null) {
    if (id) returnTo.current = id;
    const next = new URLSearchParams(params.toString());
    next.delete("error");
    next.delete("connected");
    if (id) next.set("key", id);
    else next.delete("key");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <li
            key={c.id}
            data-key={c.id}
            className={cn(
              "flex flex-col gap-3 rounded-[10px] border bg-surface p-4",
              c.status === "needs_attention" ? "border-warn/50" : "border-line",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold">{c.title}</h3>
                <p className="text-[13px] text-muted">{c.need}</p>
              </div>
              <ConnectionPill status={c.status} />
            </div>
            <p className="text-[13px]">
              <span className="text-muted">Unlocks: </span>
              {c.unlocks}
            </p>
            {c.detail ? <p className="truncate font-mono text-[12px] text-muted">{c.detail}</p> : null}
            {c.problem && c.status !== "connected" ? (
              <p role="status" className="text-[13px] text-warn">
                {c.problem}
              </p>
            ) : null}
            <Button
              variant="secondary"
              data-opener={c.id}
              className="mt-auto self-start"
              onClick={() => select(c.id)}
            >
              {c.status === "not_connected" ? "Set up..." : "Change..."}
            </Button>
          </li>
        ))}
      </ul>
      <Drawer
        open={open !== null}
        onClose={() => select(null)}
        title={open?.title ?? ""}
        description={open ? `Unlocks: ${open.unlocks}` : undefined}
        width={open?.id === "database" ? "max-w-[760px]" : "max-w-[480px]"}
      >
        {open ? <KeyPanel id={open.id} ctx={ctx} onDone={() => select(null)} /> : null}
      </Drawer>
    </>
  );
}

function KeyPanel({ id, ctx, onDone }: { id: CardId; ctx: KeyContext; onDone: () => void }) {
  const [cms, setCms] = useState<KeyKind>(ctx.cmsDefault);
  return (
    <div className="flex flex-col gap-5">
      {ctx.notice ? (
        <p
          role={ctx.notice.tone === "error" ? "alert" : "status"}
          className={cn(
            "rounded-[8px] border p-3 text-[13px]",
            ctx.notice.tone === "error" ? "border-bad/60 text-bad" : "border-ok/50 text-ok",
          )}
        >
          {ctx.notice.text}
        </p>
      ) : null}
      {!ctx.canEdit ? (
        <p className="text-[13px] text-muted">Only owners and admins can add keys for this site.</p>
      ) : null}
      {id === "github" ? <GithubPanel ctx={ctx} onDone={onDone} /> : null}
      {id === "vercel" || id === "bing" || id === "edge" ? (
        <KeyForm kind={id} spec={KEY_FORMS[id]} ctx={ctx} onDone={onDone} />
      ) : null}
      {id === "cms" ? (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="cms-platform" className="text-[13px] font-medium">
              Your CMS or store
            </label>
            <select
              id="cms-platform"
              value={cms}
              onChange={(e) => setCms(e.target.value as KeyKind)}
              className={INPUT}
            >
              {CMS_PLATFORMS.map((p) => (
                <option key={p.kind} value={p.kind}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <KeyForm key={cms} kind={cms} spec={KEY_FORMS[cms]} ctx={ctx} onDone={onDone} />
        </>
      ) : null}
      {id === "gsc" || id === "ga4" || id === "gbp" ? <MarkForm kind={id} ctx={ctx} onDone={onDone} /> : null}
      {id === "database" ? (
        <DatabaseMap org={ctx.org} siteId={ctx.siteId} canEdit={ctx.canEdit} saved={ctx.savedMap} />
      ) : null}
    </div>
  );
}

function HowTo({ steps }: { steps: string[] }) {
  return (
    <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-[14px] text-muted marker:text-muted">
      {steps.map((s) => (
        <li key={s}>{s}</li>
      ))}
    </ol>
  );
}

function prefill(f: KeyField, ctx: KeyContext, saved: Record<string, unknown>): string {
  const v = saved[f.name];
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.join(", ");
  if (f.prefill === "site_url") return ctx.siteUrl.replace(/\/$/, "");
  if (f.prefill === "route") return `${ctx.domain}/*`;
  if (f.prefill === "property") return `sc-domain:${ctx.domain}`;
  return "";
}

function Fields({
  spec,
  ctx,
  saved,
  prefix,
}: {
  spec: KeyFormSpec;
  ctx: KeyContext;
  saved: Record<string, unknown>;
  prefix: string;
}) {
  return (
    <>
      {spec.fields.map((f) => {
        const id = `${prefix}-${f.name}`;
        return (
          <div key={f.name} className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-[13px] font-medium">
              {f.label}
              {f.optional ? <span className="font-normal text-muted"> (optional)</span> : null}
            </label>
            {f.options ? (
              <select
                id={id}
                name={f.name}
                defaultValue={prefill(f, ctx, saved) || f.options[0]?.value}
                className={INPUT}
              >
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                name={f.name}
                type={f.secret ? "password" : "text"}
                required={!f.optional}
                autoComplete="off"
                spellCheck={false}
                // Secrets are never sent back to the browser, so their fields always start empty.
                defaultValue={f.secret ? "" : prefill(f, ctx, saved)}
                placeholder={f.secret ? "Paste it here" : f.placeholder}
                aria-describedby={f.help ? `${id}-help` : undefined}
                className={cn(INPUT, "font-mono")}
              />
            )}
            {f.help ? (
              <p id={`${id}-help`} className="text-[13px] text-muted">
                {f.help}
              </p>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function useSubmit(onDone: () => void) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const run = (fn: () => Promise<ActionResult>, form?: HTMLFormElement) =>
    start(async () => {
      const res = await fn();
      if (res.ok) {
        toast.show({ message: res.message ?? "Saved." });
        form?.reset();
        onDone();
      } else toast.show({ message: res.error, tone: "error" });
    });
  return { pending, run };
}

const formValues = (form: HTMLFormElement) =>
  Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));

export function KeyForm({
  kind,
  spec,
  ctx,
  onDone,
}: {
  kind: KeyKind;
  spec: KeyFormSpec;
  ctx: KeyContext;
  onDone: () => void;
}) {
  const { pending, run } = useSubmit(onDone);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const values = formValues(form);
        run(() => saveKey(ctx.org, ctx.siteId, kind, values), form);
      }}
    >
      <HowTo steps={spec.how} />
      <Fields spec={spec} ctx={ctx} saved={ctx.meta[kind] ?? {}} prefix={kind} />
      <p className="text-[13px] text-muted">
        Keys go straight into an encrypted vault. Only the agent that needs a key can read it, and it is never
        shown again here.
      </p>
      <Button
        type="submit"
        variant="primary"
        loading={pending}
        disabled={!ctx.canEdit}
        className="self-start"
      >
        Save key
      </Button>
    </form>
  );
}

function CopyLine({ text }: { text: string }) {
  const toast = useToast();
  return (
    <div className="flex items-center gap-2 rounded-[8px] border border-line bg-surface-2 p-2 pl-3">
      <code className="min-w-0 flex-1 truncate font-mono text-[13px]">{text}</code>
      <Button
        size="sm"
        variant="ghost"
        aria-label="Copy the email"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => toast.show({ message: "Copied." }),
            () => toast.show({ message: "Copying did not work. Select the text instead.", tone: "error" }),
          )
        }
      >
        <Copy aria-hidden className="size-4" strokeWidth={1.75} />
        Copy
      </Button>
    </div>
  );
}

function MarkForm({ kind, ctx, onDone }: { kind: MarkKind; ctx: KeyContext; onDone: () => void }) {
  const { pending, run } = useSubmit(onDone);
  const spec = MARK_FORMS[kind];
  if (!ctx.serviceEmail)
    return (
      <p className="text-[14px] text-muted">
        Our Google service account is not set up yet, so there is no email to add today. Nothing else waits on
        it: come back to this card once it is ready.
      </p>
    );
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const values = formValues(e.currentTarget);
        run(() => markAdded(ctx.org, ctx.siteId, kind, values));
      }}
    >
      <HowTo steps={spec.how} />
      <CopyLine text={ctx.serviceEmail} />
      <Fields spec={spec} ctx={ctx} saved={ctx.meta[kind] ?? {}} prefix={kind} />
      <Button
        type="submit"
        variant="primary"
        loading={pending}
        disabled={!ctx.canEdit}
        className="self-start"
      >
        I added it
      </Button>
    </form>
  );
}

function GithubPanel({ ctx, onDone }: { ctx: KeyContext; onDone: () => void }) {
  const { pending, run } = useSubmit(onDone);
  const meta = ctx.meta.github ?? {};
  const installation = meta.installation_id;
  const repo =
    typeof meta.owner === "string" && typeof meta.repo === "string" ? `${meta.owner}/${meta.repo}` : "";
  if (!ctx.githubAppReady && !installation)
    return (
      <p className="text-[14px] text-muted">
        Our GitHub App is not set up yet, so GitHub cannot be connected today. Until it is, fixes for code
        sites arrive as a ready made pack for your developer.
      </p>
    );
  return (
    <div className="flex flex-col gap-4">
      <HowTo
        steps={[
          "Install the Autopilot Core GitHub App and pick only this site's repository. It cannot see anything else.",
          "Every change then arrives as a pull request with a preview link. Agents never merge their own work.",
        ]}
      />
      {installation ? (
        <p className="text-[14px]">
          Installed. Installation <span className="font-mono">{String(installation)}</span>.
        </p>
      ) : null}
      {ctx.githubAppReady ? (
        <a
          href={`/api/oauth/github/install?site=${ctx.siteId}`}
          aria-disabled={!ctx.canEdit || undefined}
          className={cn(
            "touch-target inline-flex h-9 items-center gap-2 self-start rounded-[8px] px-3.5 text-[14px] font-medium",
            installation
              ? "border border-line bg-surface-2 hover:border-line-strong"
              : "bg-accent text-accent-ink hover:brightness-110",
            !ctx.canEdit && "pointer-events-none opacity-60",
          )}
        >
          {installation ? "Change repositories on GitHub" : "Install the GitHub App"}
          <ExternalLink aria-hidden className="size-4" strokeWidth={1.75} />
        </a>
      ) : null}
      {installation ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const value = String(new FormData(e.currentTarget).get("repo") ?? "");
            run(() => saveGithubRepo(ctx.org, ctx.siteId, value));
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor="github-repo" className="text-[13px] font-medium">
              Which repository holds this site?
            </label>
            <input
              id="github-repo"
              name="repo"
              required
              defaultValue={repo}
              placeholder="owner/name"
              autoComplete="off"
              spellCheck={false}
              className={cn(INPUT, "font-mono")}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            loading={pending}
            disabled={!ctx.canEdit}
            className="self-start"
          >
            Use this repository
          </Button>
        </form>
      ) : null}
    </div>
  );
}
